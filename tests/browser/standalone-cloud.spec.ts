import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
  type Board,
} from '../../src/board/model';
import { download, open } from './standalone.helpers';

const site = 'https://bordje.dev/';
const control = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
const title = (page: Page) => page.locator('.board-name');
async function saved(page: Page) {
  await expect(page.locator('#sync')).toHaveText('Saved');
  // The tab's unsaved marker tracks confirmation even during quiet saves.
  await expect(page).not.toHaveTitle(/^\* /);
}
async function rename(page: Page, name: string) {
  await title(page).dblclick();
  const input = page.getByLabel('Board name');
  await input.fill(name);
  await input.press('Enter');
  await expect(title(page)).toHaveText(name);
}

function service() {
  const boards = new Map<
    string,
    {
      owner: string;
      revision: string;
      board: Board;
      blockRequests: boolean;
      members: Map<string, 'viewer' | 'editor'>;
      requests: Map<string, { status: 'pending' | 'blocked'; created: number }>;
      links: Map<
        string,
        {
          id: string;
          token: string;
          role: 'viewer' | 'editor';
          created: number;
        }
      >;
    }
  >();
  return async (page: Page) => {
    const encoder = new TextEncoder();
    const boardBytes = (board: Board) =>
      encoder.encode(JSON.stringify(board)).length;
    const session = {
      login: 'github:alice',
      fail: false,
      prompt: '',
      bytesLimit: 100 * 1024 * 1024,
      maxBoardBytes: 10 * 1024 * 1024,
      baseUsedBytes: 0,
    };
    const usedBytes = (owner: string) =>
      session.baseUsedBytes +
      [...boards.values()]
        .filter((b) => b.owner === owner)
        .reduce((sum, b) => sum + boardBytes(b.board), 0);
    page.on('dialog', (dialog) =>
      dialog.accept(
        dialog.type() === 'prompt'
          ? session.prompt || dialog.defaultValue()
          : undefined,
      ),
    );
    await page.route(site + '**', async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const owner = session.login;
      if (path === '/')
        return route.fulfill({
          path: 'builds/bordje.html',
          contentType: 'text/html',
        });
      if (!owner) return route.fulfill({ status: 401 });
      const [provider, login] = owner.includes(':')
        ? [owner.split(':')[0], owner.split(':').at(-1)!]
        : ['github', owner];
      if (path === '/v1/session')
        return route.fulfill({
          json: { id: owner, provider, login },
        });
      if (req.headers()['x-bordje-account'] !== owner)
        return route.fulfill({ status: 401 });
      if (path === '/v1/usage') {
        const bytesUsed = usedBytes(owner);
        return route.fulfill({
          json: {
            boards: [...boards.values()].filter((b) => b.owner === owner)
              .length,
            limit: 100,
            bytesUsed,
            bytesLimit: session.bytesLimit,
            bytesRemaining: Math.max(0, session.bytesLimit - bytesUsed),
            maxBoardBytes: session.maxBoardBytes,
          },
        });
      }
      const parts = path.split('/').slice(3);
      const boardId = parts[0] || randomUUID();
      const current = boards.get(boardId);
      const method = req.method();
      const describeUser = (userId: string) => ({
        userId,
        provider: userId.split(':')[0],
        login: userId.split(':').at(-1),
      });
      const accessJson = (entry: NonNullable<typeof current>) => ({
        blockRequests: entry.blockRequests,
        members: [...entry.members].map(([userId, role]) => ({
          ...describeUser(userId),
          displayName: userId === 'google:carol' ? 'Carol Wong' : undefined,
          role,
        })),
        requests: [...entry.requests].map(([userId, info]) => ({
          ...describeUser(userId),
          ...info,
        })),
        links: [...entry.links.values()].map(({ id, role, created }) => ({
          id,
          role,
          created,
        })),
      });

      if (parts.length === 2 && parts[1] === 'share') {
        if (method !== 'POST') return route.fulfill({ status: 405 });
        const token = req.postDataJSON()?.token;
        if (typeof token !== 'string') return route.fulfill({ status: 400 });
        const link =
          current &&
          [...current.links.values()].find((entry) => entry.token === token);
        if (
          !current ||
          !link ||
          current.requests.get(owner)?.status === 'blocked'
        )
          return route.fulfill({ status: 404 });
        if (current.owner === owner)
          return route.fulfill({ json: { boardId, role: 'owner' } });
        const existing = current.members.get(owner);
        const role =
          existing === 'editor' || link.role === 'editor' ? 'editor' : 'viewer';
        current.members.set(owner, role);
        if (current.requests.get(owner)?.status === 'pending')
          current.requests.delete(owner);
        return route.fulfill({ json: { boardId, role } });
      }

      if (parts.length === 2 && parts[1] === 'requests') {
        if (method !== 'POST') return route.fulfill({ status: 405 });
        if (
          current &&
          current.owner !== owner &&
          !current.blockRequests &&
          !current.members.has(owner) &&
          !current.requests.has(owner) &&
          [...current.requests.values()].filter((r) => r.status === 'pending')
            .length < 50
        ) {
          current.requests.set(owner, {
            status: 'pending',
            created: Date.now(),
          });
        }
        return route.fulfill({ status: 202, json: { accepted: true } });
      }
      if (parts.length >= 2) {
        if (
          !current ||
          (current.owner !== owner && !current.members.has(owner))
        )
          return route.fulfill({ status: 404 });
        if (current.owner !== owner) return route.fulfill({ status: 403 });
        if (parts.length === 2 && parts[1] === 'access') {
          if (method === 'GET')
            return route.fulfill({ json: accessJson(current) });
          if (method === 'PATCH') {
            current.blockRequests = !!req.postDataJSON().blockRequests;
            return route.fulfill({ json: accessJson(current) });
          }
          return route.fulfill({ status: 405 });
        }
        if (parts.length === 2 && parts[1] === 'links') {
          if (method !== 'POST') return route.fulfill({ status: 405 });
          const role = req.postDataJSON()?.role;
          if (!['viewer', 'editor'].includes(role))
            return route.fulfill({ status: 400 });
          if (current.links.size >= 20) return route.fulfill({ status: 409 });
          const id = randomUUID();
          const token = randomUUID().replaceAll('-', '').padEnd(43, 'x');
          const created = Date.now();
          current.links.set(id, { id, token, role, created });
          return route.fulfill({
            status: 201,
            json: {
              link: { id, role, created, token },
              access: accessJson(current),
            },
          });
        }
        const targetUser = decodeURIComponent(parts[2] ?? '');
        if (parts[1] === 'links') {
          if (method !== 'DELETE') return route.fulfill({ status: 405 });
          current.links.delete(targetUser);
          return route.fulfill({ json: accessJson(current) });
        }
        if (parts[1] === 'members') {
          if (method === 'DELETE') {
            current.members.delete(targetUser);
            return route.fulfill({ json: accessJson(current) });
          }
          if (method === 'PUT') {
            if (!['viewer', 'editor'].includes(req.postDataJSON().role))
              return route.fulfill({ status: 400 });
            if (
              !current.members.has(targetUser) &&
              current.requests.get(targetUser)?.status !== 'pending'
            )
              return route.fulfill({ status: 404 });
            current.requests.delete(targetUser);
            current.members.set(targetUser, req.postDataJSON().role);
            return route.fulfill({ json: accessJson(current) });
          }
        }
        if (parts[1] === 'requests') {
          if (method === 'DELETE') {
            current.requests.delete(targetUser);
            return route.fulfill({ json: accessJson(current) });
          }
          if (method === 'PUT') {
            if (
              !current.requests.has(targetUser) &&
              !current.members.has(targetUser)
            )
              return route.fulfill({ status: 404 });
            current.members.delete(targetUser);
            current.requests.set(targetUser, {
              status: 'blocked',
              created: Date.now(),
            });
            return route.fulfill({ json: accessJson(current) });
          }
        }
        return route.fulfill({ status: 405 });
      }

      if (method === 'GET' && path === '/v1/boards')
        return route.fulfill({
          json: [...boards]
            .filter(([, b]) => b.owner === owner || b.members.has(owner))
            .map(([boardId, b]) => ({
              boardId,
              name: b.board.name,
              role: b.owner === owner ? 'owner' : b.members.get(owner),
              modified:
                b.board.name === 'Untitled' ? Date.now() : Date.now() - 300000,
              revision: b.revision,
            })),
        });
      const role =
        current?.owner === owner ? 'owner' : current?.members.get(owner);
      if (method !== 'POST' && !role) return route.fulfill({ status: 404 });
      if (method === 'GET')
        return route.fulfill({
          json: {
            boardId,
            role,
            board: current!.board,
            revision: current!.revision,
          },
        });
      if (session.fail) return route.fulfill({ status: 503 });
      if (method === 'DELETE' && role !== 'owner')
        return route.fulfill({ status: 403 });
      if (method === 'PUT' && role === 'viewer')
        return route.fulfill({ status: 403 });
      if (
        current &&
        req.headers()['if-match'] !== JSON.stringify(current.revision)
      )
        return route.fulfill({ status: 412 });
      if (method === 'DELETE') {
        boards.delete(boardId);
        return route.fulfill({ status: 204 });
      }
      const board = req.postDataJSON();
      const nextBytes = boardBytes(board);
      if (nextBytes > session.maxBoardBytes)
        return route.fulfill({ status: 413, body: 'Board exceeds 10 MiB.' });
      const targetOwner = current ? current.owner : owner;
      const oldBytes = current ? boardBytes(current.board) : 0;
      if (usedBytes(targetOwner) - oldBytes + nextBytes > session.bytesLimit)
        return route.fulfill({
          status: 413,
          body: 'Cloud storage limit reached.',
        });
      const revision = randomUUID();
      if (current) {
        current.board = board;
        current.revision = revision;
      } else {
        boards.set(boardId, {
          board,
          revision,
          owner,
          blockRequests: false,
          members: new Map(),
          requests: new Map(),
          links: new Map(),
        });
      }
      return route.fulfill({
        status: current ? 200 : 201,
        json: { boardId, role: current ? role : 'owner', board, revision },
      });
    });
    return session;
  };
}

test('a visit resumes the last board, respecting explicit links and local files', async ({
  page,
}) => {
  await service()(page);
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await rename(page, 'First');
  await saved(page);
  const first = page.url();
  await page.goto(site);
  await expect(page).toHaveURL(first);
  await expect(title(page)).toHaveText('First');

  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await rename(page, 'Second');
  await saved(page);
  const second = page.url();
  await page.goto(site);
  await expect(page).toHaveURL(second);
  await expect(title(page)).toHaveText('Second');
  await page.goto(first);
  await expect(title(page)).toHaveText('First');
  await page.goto(site);
  await expect(page).toHaveURL(first);
  await expect(title(page)).toHaveText('First');

  await open(page, serializeBoard(createBoard(randomUUID(), 'Sketch')));
  await expect(page).toHaveTitle('Sketch · Bordje');
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await expect(title(page)).toHaveText('Sketch');
  await expect(page).toHaveURL(site);
});

test('another account and an unavailable last board fall back to the browser draft', async ({
  page,
}) => {
  const session = await service()(page);
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await open(page, serializeBoard(createBoard(randomUUID(), 'Sketch')));
  await expect(page).toHaveTitle('Sketch · Bordje');
  await rename(page, 'Private');
  await saved(page);
  const privateUrl = page.url();
  let requests = 0;
  await page.route('**/v1/boards/*', (route) => {
    requests++;
    return route.fulfill({ status: 404 });
  });
  session.login = 'github:bob';
  await page.goto(site);
  await expect(page.locator('#profile')).toHaveText('bob');
  await expect(title(page)).toHaveText('Sketch');
  expect(requests).toBe(0);
  session.login = 'github:alice';
  await page.goto(site);
  await expect.poll(() => requests).toBe(1);
  await expect(title(page)).toBeVisible();
  await expect(title(page)).toHaveText('Sketch');
  await expect(page).toHaveURL(site);
  await page.reload();
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  expect(requests).toBe(1);
  await page.goto(privateUrl);
  await expect(page.locator('#access-gate')).toBeVisible();
});

async function leaveSavePending(page: Page) {
  const session = await service()(page);
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await rename(page, 'Online');
  await saved(page);
  session.fail = true;
  await rename(page, 'Unsent');
  await expect(page.locator('#sync')).toHaveText('Cloud request failed.');
}

test('dismiss removes only the confirmed recovery and leaves the online board intact', async ({
  page,
}) => {
  await leaveSavePending(page);
  await open(page, serializeBoard(createBoard(randomUUID(), 'Sketch')));
  await expect(page).toHaveTitle('Sketch · Bordje');
  const key = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((key) =>
      key.startsWith('bordje:pending:'),
    )!;
    const copy = JSON.parse(localStorage.getItem(key)!);
    copy.text = copy.text.replace('Unsent', 'Other session');
    localStorage.setItem(key + '-other', JSON.stringify(copy));
    return key;
  });
  await control(page, 'Boards').click();
  const dismiss = control(page, 'Dismiss recovery for Unsent');
  await expect(dismiss.locator('svg')).toBeVisible();
  page.removeAllListeners('dialog');
  page.once('dialog', (dialog) => dialog.dismiss());
  await dismiss.click();
  await expect(dismiss).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await dismiss.click();
  await expect(dismiss).toHaveCount(0);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), key),
  ).toBeNull();
  await page.reload();
  await expect(title(page)).toHaveText('Sketch');
  await control(page, 'Boards').click();
  await expect(control(page, 'Open Online')).toBeVisible();
  await expect(dismiss).toHaveCount(0);
  await expect(
    control(page, 'Dismiss recovery for Other session'),
  ).toBeVisible();
  await expect(control(page, 'Recover')).toHaveCount(1);
});

test('resuming keeps pending edits separate and a stale dismissal preserves newer edits', async ({
  page,
}) => {
  await leaveSavePending(page);
  await control(page, 'Boards').click();
  await expect(control(page, 'Open Online')).toBeVisible();
  await expect(control(page, 'Recover')).toHaveCount(0);
  await page.goto(site);
  await expect(title(page)).toHaveText('Online');
  await control(page, 'Boards').click();
  const dismiss = control(page, 'Dismiss recovery for Unsent');
  await expect(dismiss).toBeVisible();
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((key) =>
      key.startsWith('bordje:pending:'),
    )!;
    const before = localStorage.getItem(key)!;
    localStorage.setItem(key, before.replace('Unsent', 'Newer'));
  });
  await dismiss.click();
  await expect(page.locator('#library')).toContainText('Could not dismiss');
  await page.locator('#library .settings-close').click();
  await control(page, 'Boards').click();
  await expect(control(page, 'Dismiss recovery for Newer')).toBeVisible();
  await control(page, 'Recover').click();
  await expect(title(page)).toHaveText('Newer');
});

test('blocked local storage still allows cloud links and local drafts', async ({
  page,
}) => {
  await service()(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('Denied', 'SecurityError');
      },
    });
  });
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await rename(page, 'Online');
  await saved(page);
  await page.reload();
  await expect(title(page)).toHaveText('Online');
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await expect(title(page)).toHaveText('Untitled');
});

test('import, resume in a second profile, resolve conflict and isolate accounts', async ({
  page,
  browser,
}) => {
  const connect = service();
  const session = await connect(page);
  await page.goto(site);
  await open(page, serializeBoard(createBoard(randomUUID(), 'Imported')));
  await expect(title(page)).toHaveText('Imported');
  await control(page, 'Boards').click();
  await expect(page.locator('#library')).toContainText('No boards');
  await control(page, 'Save browser draft to cloud').click();
  await saved(page);
  const url = page.url();
  await rename(page, 'Private');
  await saved(page);
  const other = await browser.newPage();
  await connect(other);
  await other.goto(url);
  await expect(title(other)).toHaveText('Private');
  expect((await download(other)).name).toBe('Private');
  await rename(other, 'Remote');
  await saved(other);
  await rename(page, 'Concurrent');
  await expect(page.locator('#sync')).toContainText('Another version');
  await control(page, 'Save as copy').click();
  await saved(page);
  expect(page.url()).not.toBe(url);
  await other.reload();
  await expect(title(other)).toHaveText('Remote');
  await other.close();
  session.login = 'google:alice';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(title(page)).toHaveText('Imported');
  await page.goto(url);
  await expect(page.locator('#access-gate')).toContainText(
    'Permission required to view board',
  );
  await expect(page).toHaveTitle('Permission required · Bordje');
  await control(page, 'Boards').click();
  await expect(page.locator('#library')).toContainText('No boards');
});

test('retry unsaved edits after reload and session expiry, duplicate and delete', async ({
  page,
}) => {
  const session = await service()(page);
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  session.fail = true;
  await rename(page, 'Pending save');
  await expect(page.locator('#sync')).toHaveText('Cloud request failed.');
  await page.reload();
  await expect(title(page)).toHaveText('Pending save');
  await expect(page.locator('#sync')).toHaveText('Cloud request failed.');
  session.login = '';
  await control(page, 'Retry save').click();
  await expect(page.locator('#sync')).toContainText('Sign in');
  await expect(title(page)).toHaveText('Untitled');
  session.login = 'github:alice';
  session.fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(title(page)).toHaveText('Pending save');
  await saved(page);
  await control(page, 'Boards').click();
  await control(page, 'Actions for Pending save').click();
  await control(page, 'Duplicate').click();
  await expect(title(page)).toHaveText('Pending save copy');
  await rename(page, 'Separate');
  await saved(page);
  await control(page, 'Boards').click();
  await control(page, 'Open Separate').click({ button: 'right' });
  await control(page, 'Delete').click();
  await expect(page.locator('#board-list .board-card')).toHaveCount(1);
  await control(page, 'Open Pending save').click();
  await expect(title(page)).toHaveText('Pending save');
});

test('autosave stays quiet for five seconds from the first edit', async ({
  page,
}) => {
  const session = await service()(page);
  await page.clock.install();
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await page.clock.pauseAt(
    new Date((await page.evaluate(() => Date.now())) + 1000),
  );
  const actions = page.locator(
    '#account > button:visible:not(#share, #boards, #profile)',
  );
  const label = page.locator('#sync');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/boards/*', async (route) => {
    await gate;
    await route.fallback();
  });
  const sent = page.waitForRequest((request) => request.method() === 'PUT');
  await rename(page, 'First');
  await expect(label).toHaveText('Saved');
  await expect(actions).toHaveCount(0);
  await page.clock.fastForward(450);
  await sent;
  await rename(page, 'Second');
  await page.clock.fastForward(4549);
  await expect(label).toHaveText('Saved');
  await expect(actions).toHaveCount(0);
  await page.clock.fastForward(1);
  await expect(label).toHaveText('Pending');
  await expect(control(page, 'Retry save')).toBeVisible();
  const download = page.waitForEvent('download');
  await control(page, 'Save local copy').click();
  expect(
    parseBoard(await readFile(await (await download).path(), 'utf8')).name,
  ).toBe('Second');
  session.fail = true;
  release();
  await expect(label).toHaveText('Cloud request failed.');
  session.fail = false;
  await control(page, 'Retry save').click();
  await expect(label).toHaveText('Saved');
  await expect(actions).toHaveCount(0);
  await rename(page, 'Fast');
  await expect(label).toHaveText('Saved');
  await expect(actions).toHaveCount(0);
  await page.clock.fastForward(450);
  await saved(page);
  await page.clock.fastForward(5000);
  await expect(label).toHaveText('Saved');
  await expect(actions).toHaveCount(0);
});

test('a late save cannot switch the current board or clear its recovery', async ({
  page,
}) => {
  await service()(page);
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  const first = page.url();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/v1/boards/*', async (route) => {
    if (route.request().method() === 'PUT') await gate;
    await route.fallback();
  });
  const sent = page.waitForRequest((request) => request.method() === 'PUT');
  await rename(page, 'Delayed');
  await sent;
  await expect(page.locator('#sync')).toHaveText('Saved');
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await expect(page).not.toHaveURL(first);
  await rename(page, 'Other board');
  release();
  await saved(page);
  await page.reload();
  await expect(title(page)).toHaveText('Other board');
});

test('undo and redo commit cloud revisions and reconnect retries pending changes', async ({
  page,
  context,
}) => {
  await service()(page);
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await rename(page, 'Online');
  await saved(page);
  await control(page, 'Undo').click();
  await expect(title(page)).toHaveText('Untitled');
  await saved(page);
  await control(page, 'Redo').click();
  await expect(title(page)).toHaveText('Online');
  await saved(page);
  await context.setOffline(true);
  await rename(page, 'Reconnected');
  await expect(page.locator('#sync')).toHaveText('Offline');
  await context.setOffline(false);
  await saved(page);
  await page.reload();
  await expect(title(page)).toHaveText('Reconnected');
});

test('a guest draft without browser storage stays protected while viewing a cloud board', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', { value: undefined }),
  );
  const session = await service()(page);
  session.login = '';
  await page.goto(site);
  await rename(page, 'In memory');
  session.login = 'github:alice';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await expect(page.locator('#storage-warning')).toBeHidden();
  expect(
    await page.evaluate(() =>
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    ),
  ).toBe(false);
  session.login = '';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(title(page)).toHaveText('In memory');
  await expect(page.locator('#storage-warning')).toBeVisible();
});

test('fit previews and manage another board without changing the open document', async ({
  page,
}) => {
  const session = await service()(page);
  await page.goto(site);
  const board = createBoard(randomUUID(), 'Diagram');
  for (const x of [-500, 500]) {
    const id = randomUUID();
    board.nodes.push({ id, text: 'Step' });
    board.layout.objects[id] = defaultVisual({ x, y: 200 }, 'rectangle');
  }
  await open(page, serializeBoard(board));
  await expect(title(page)).toHaveText('Diagram');
  await control(page, 'Boards').click();
  await control(page, 'Save browser draft to cloud').click();
  await saved(page);
  const url = page.url();
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await expect(page).not.toHaveURL(url);
  const current = page.url();
  const viewport = page.locator('#root .react-flow__viewport');
  const before = await viewport.getAttribute('style');
  await control(page, 'Boards').click();
  const image = page.locator('.board-preview img');
  await expect(image).toBeVisible();
  await expect(control(page, 'Open Untitled')).toContainText('Empty board');
  await expect(control(page, 'Open Diagram')).toContainText(
    'edited 5 minutes ago',
  );
  await expect(
    page.locator('#board-list .board-card').first(),
  ).toHaveAccessibleName('Open Untitled');
  await page
    .context()
    .route(site + '**', (route) =>
      route.fulfill({ body: 'Board tab', contentType: 'text/plain' }),
    );
  await control(page, 'Actions for Diagram').press('Enter');
  await expect(control(page, 'Rename')).toBeFocused();
  session.prompt = 'Revised';
  await control(page, 'Rename').press('Enter');
  await control(page, 'Open Revised').click({ button: 'right' });
  const event = page.waitForEvent('download');
  await control(page, 'Download').click();
  const file = await event;
  expect(parseBoard(await readFile(await file.path(), 'utf8')).name).toBe(
    'Revised',
  );
  await control(page, 'Actions for Revised').click();
  const popup = page.context().waitForEvent('page');
  await control(page, 'Open in new tab').click();
  const tab = await popup;
  expect(tab.url()).toBe(url);
  await tab.close();
  await page.locator('#library .settings-close').click();
  await expect(title(page)).toHaveText('Untitled');
  expect(page.url()).toBe(current);
  expect(await viewport.getAttribute('style')).toBe(before);
});

test('renaming the active card updates the gallery and preserves Undo', async ({
  page,
}) => {
  const session = await service()(page);
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await control(page, 'Boards').click();
  session.prompt = 'Active';
  await control(page, 'Actions for Untitled').click();
  await control(page, 'Rename').click();
  await expect(control(page, 'Open Active')).toBeVisible();
  await control(page, 'Open Active').click();
  await expect(title(page)).toHaveText('Active');
  await control(page, 'Undo').click();
  await expect(title(page)).toHaveText('Untitled');
  await saved(page);
});

test('guests can open, download and replace a board without signing in', async ({
  page,
}) => {
  const session = await service()(page);
  session.login = '';
  await page.goto(site);
  await expect(control(page, 'Boards').locator('rect')).toHaveCount(4);
  await open(page, serializeBoard(createBoard(randomUUID(), 'Local')));
  await expect(title(page)).toHaveText('Local');
  await rename(page, 'Edited');
  expect((await download(page)).name).toBe('Edited');
  await control(page, 'Boards').click();
  await expect(control(page, 'New cloud board')).toBeHidden();
  for (const name of ['Save local copy', 'Open local board']) {
    const button = control(page, name);
    await expect(button).toHaveText('');
    await expect(button.locator('svg')).toBeVisible();
  }
  const first = page.locator('.board-grid .board-card').first();
  await expect(first).toHaveAccessibleName('New board');
  await expect(first.locator('.board-preview svg')).toBeVisible();
  await expect(first.locator('strong')).toHaveText('New board');
  await control(page, 'New board').click();
  await expect(title(page)).toHaveText('Untitled');
});

test('first signed-in edit creates one cloud board and keeps edits and Undo during creation', async ({
  page,
}) => {
  const session = await service()(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let posts = 0;
  await page.route('**/v1/boards', async (route) => {
    if (route.request().method() === 'POST') {
      posts++;
      await gate;
    }
    await route.fallback();
  });
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  expect(posts).toBe(0);
  await rename(page, 'First');
  await expect.poll(() => posts).toBe(1);
  await rename(page, 'Second');
  release();
  await saved(page);
  await expect(page).toHaveURL(/\?board=/);
  await control(page, 'Undo').click();
  await expect(title(page)).toHaveText('First');
  await saved(page);
  await page.reload();
  await expect(title(page)).toHaveText('First');
  expect(posts).toBe(1);
  session.login = '';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(title(page)).toHaveText('Untitled');
});

test('New board defaults to cloud and offers a persistent local board only at quota', async ({
  page,
}) => {
  await service()(page);
  page.removeAllListeners('dialog');
  const messages: string[] = [];
  let accept = false;
  page.on('dialog', (dialog) => {
    messages.push(dialog.message());
    return accept ? dialog.accept() : dialog.dismiss();
  });
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await control(page, 'Boards').click();
  await expect(control(page, 'New cloud board')).toHaveCount(0);
  await expect(control(page, 'New board')).toContainText('Cloud board');
  await control(page, 'New board').click();
  await saved(page);
  await expect(title(page)).toHaveText('Untitled');
  await rename(page, 'Keep me');
  await saved(page);
  const url = page.url();
  let attempts = 0;
  await page.route('**/v1/boards', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    attempts++;
    return route.fulfill({ status: 409 });
  });
  await control(page, 'Boards').click();
  await expect(control(page, 'Return to browser draft')).toHaveCount(0);
  await control(page, 'New board').click();
  await expect
    .poll(() => messages)
    .toEqual([expect.stringMatching(/limit.*new local board/i)]);
  await expect(page).toHaveURL(url);
  await expect(title(page)).toHaveText('Keep me');
  accept = true;
  await control(page, 'New board').click();
  await expect(page).toHaveURL(site);
  await expect(title(page)).toHaveText('Untitled');
  await expect(page.locator('#sync')).toHaveText('Local only');
  await rename(page, 'Offline draft');
  await expect(page).toHaveTitle('Offline draft · Bordje');
  await page.reload();
  await expect(title(page)).toHaveText('Offline draft');
  await expect(page.locator('#sync')).toHaveText('Local only');
  await rename(page, 'Still local');
  await expect(page).toHaveTitle('Still local · Bordje');
  expect(attempts).toBe(2);
  await page.goto(url);
  await expect(title(page)).toHaveText('Keep me');
});

test('a failed creation keeps the current board and only quota offers local storage', async ({
  page,
}) => {
  await service()(page);
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');
  await open(page, serializeBoard(createBoard(randomUUID(), 'Imported')));
  await expect(title(page)).toHaveText('Imported');
  let status = 503;
  let attempts = 0;
  await page.route('**/v1/boards', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    attempts++;
    return route.fulfill({ status });
  });
  await control(page, 'Boards').click();
  await expect(page.locator('#library')).toContainText('No boards');
  await control(page, 'New board').click();
  await expect(page.locator('#library')).toContainText('Cloud request failed');
  await page.locator('#library .settings-close').click();
  await expect(title(page)).toHaveText('Imported');
  status = 409;
  await rename(page, 'At limit');
  await expect(page.locator('#sync')).toContainText('Board limit reached');
  await expect(page).toHaveTitle('At limit · Bordje');
  await rename(page, 'Local changes');
  await expect(page).toHaveTitle('Local changes · Bordje');
  expect(attempts).toBe(2);
  await page.reload();
  await expect(title(page)).toHaveText('Local changes');
  await expect(page.locator('#sync')).toHaveText('Local only');
});

test('Account counts new, duplicated and deleted cloud boards and clears stale usage', async ({
  page,
}) => {
  const session = await service()(page);
  await page.goto(site);
  const usage = page.locator('#usage');
  async function check(n: number) {
    await control(page, 'Account').click();
    await expect(usage).toContainText(n + ' of 100 cloud boards');
    await expect(usage).toContainText('100 MiB');
    await expect(usage).toContainText('10 MiB');
    await expect(usage).toContainText('remaining');
    await expect(usage.locator('#usage-boards-meter')).toHaveAttribute(
      'value',
      String(n),
    );
    await expect(usage.locator('#usage-storage-meter')).toBeVisible();
    await page.locator('.shape-manager .settings-close').click();
  }
  await check(0);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await check(1);
  await control(page, 'Boards').click();
  await control(page, 'Actions for Untitled').click();
  await control(page, 'Duplicate').click();
  await saved(page);
  await check(2);
  await control(page, 'Boards').click();
  await control(page, 'Actions for Untitled').click();
  await control(page, 'Delete').click();
  await expect(control(page, 'Open Untitled')).toHaveCount(0);
  await page.locator('#library .settings-close').click();
  await check(1);
  await page.route(site + 'v1/usage', (r) =>
    r.fulfill({ json: { boards: 100, limit: 100 } }),
  );
  await control(page, 'Account').click();
  await expect(usage).toContainText('100 of 100 cloud boards');
  await expect(usage.locator('#usage-boards-meter')).toHaveAttribute(
    'value',
    '100',
  );
  await expect(usage.locator('#usage-storage-meter')).toBeHidden();
  await page.locator('.shape-manager .settings-close').click();
  await page.route(site + 'v1/usage', (r) => r.fulfill({ status: 503 }));
  await control(page, 'Account').click();
  await expect(usage).toContainText('unavailable');
  await expect(usage.locator('#usage-boards-meter')).toBeHidden();
  await expect(usage.locator('#usage-storage-meter')).toBeHidden();
  session.login = '';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(usage).toBeHidden();
});

test('board larger than 1 MiB saves within pooled allowance and quota failure preserves previous version', async ({
  page,
}) => {
  const session = await service()(page);
  await page.goto(site);
  await expect(page.locator('#sync')).toHaveText('Edits save to cloud');

  // Import a >1 MiB board via local open -> save to cloud inside 100 MiB allowance.
  const largeBoard = {
    ...createBoard(randomUUID(), 'Over One MiB'),
    comment: 'x'.repeat(1_200_000),
  };
  await open(page, serializeBoard(largeBoard));
  await expect(title(page)).toHaveText('Over One MiB');
  await control(page, 'Boards').click();
  await control(page, 'Save browser draft to cloud').click();
  await saved(page);
  await control(page, 'Account').click();
  await expect(page.locator('#usage')).toContainText('1.1 MiB');
  await expect(page.locator('#usage')).toContainText('98.9 MiB remaining');
  await page.locator('.shape-manager .settings-close').click();

  // Replace with an edit that exceeds remaining allowance; previous version stays saved.
  session.bytesLimit = 1_200_000;
  await rename(page, 'Over quota title');
  await expect(page.locator('#sync')).toHaveText(
    'Cloud storage limit reached.',
  );
  await expect(control(page, 'Save local copy')).toBeVisible();
  await expect(control(page, 'Reload remote')).toBeVisible();
  await expect(control(page, 'Retry save')).toBeVisible();

  // Recovery survives reload.
  await page.reload();
  await expect(title(page)).toHaveText('Over quota title');
  await expect(page.locator('#sync')).toHaveText(
    'Cloud storage limit reached.',
  );

  // Reload remote restores the preserved previous version cleanly.
  await control(page, 'Reload remote').click();
  await expect(title(page)).toHaveText('Over One MiB');
  await saved(page);
});

test('private image survives failed save, recovery, duplication and local round trip', async ({
  page,
  browser,
}) => {
  const connect = service();
  const session = await connect(page);
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  const original = page.url();
  session.fail = true;
  const chooser = page.waitForEvent('filechooser');
  await control(page, 'Import image').click();
  await (await chooser).setFiles('src/test/fixtures/images/sample.png');
  const picture = page.locator('#root .object-image');
  await expect(picture).toHaveJSProperty('naturalWidth', 8);
  await expect(page.locator('#sync')).toHaveText('Cloud request failed.');
  await page.reload();
  await expect(picture).toHaveJSProperty('naturalWidth', 8);
  await expect(page.locator('#sync')).toHaveText('Cloud request failed.');
  session.fail = false;
  await control(page, 'Retry save').click();
  await saved(page);
  await control(page, 'Boards').click();
  await control(page, 'Actions for Untitled').click();
  await control(page, 'Duplicate').click();
  await expect(title(page)).toHaveText('Untitled copy');
  await expect(picture).toHaveJSProperty('naturalWidth', 8);
  const copy = await download(page);
  expect(copy.nodes[0].image).toMatch(/^data:image\/png;base64,/);
  await picture.click({ force: true });
  await page.keyboard.press('Delete');
  await expect(picture).toHaveCount(0);
  await saved(page);
  expect(JSON.stringify(await download(page))).not.toContain('base64');
  const other = await browser.newPage();
  await connect(other);
  await other.goto(original);
  await expect(other.locator('.object-image')).toHaveJSProperty(
    'naturalWidth',
    8,
  );
  await other.close();
  await open(page, serializeBoard(copy));
  await expect(picture).toHaveJSProperty('naturalWidth', 8);
});

test('cloud links retain URL text and reload automatically', async ({
  page,
}) => {
  await service()(page);
  const url = 'https://example.org/a.png?x=1';
  let requests = 0;
  await page.route(url, async (route) => {
    requests++;
    await route.fulfill({
      contentType: 'image/png',
      body: await readFile('src/test/fixtures/images/sample.png'),
    });
  });
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await page.locator('.canvas').evaluate((canvas, src) => {
    const data = new DataTransfer();
    data.setData('text/plain', src);
    canvas.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, url);
  await expect(page.locator('.object-image')).toHaveJSProperty(
    'naturalWidth',
    8,
  );
  await saved(page);
  await page.reload();
  await expect(control(page, 'Load image from example.org')).toHaveCount(0);
  await expect(page.locator('.object-image')).toHaveJSProperty(
    'naturalWidth',
    8,
  );
  expect(requests).toBe(2);
  const board = await download(page);
  expect(board.nodes[0].image).toBe(url);
  expect(JSON.stringify(board)).not.toContain('base64');
});

test('an open Share dialog receives requests on return and while visible', async ({
  page,
  browser,
}) => {
  const connect = service();
  await connect(page);
  await page.clock.install();
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await control(page, 'Share').click();
  const requests = page.locator('#share-requests-list');
  await expect(requests).toHaveText('No pending requests.');

  const visitor = await browser.newPage();
  const account = await connect(visitor);
  account.login = 'google:carol';
  await visitor.goto(await page.locator('#share-link').inputValue());
  // An unavailable request endpoint must not look like a successful submission.
  await visitor.route(
    '**/v1/boards/*/requests',
    (route) => route.fulfill({ status: 404 }),
    { times: 1 },
  );
  await control(visitor, 'Request permission').click();
  await expect(visitor.locator('#access-gate-status')).toContainText(
    'Could not send',
  );
  await control(visitor, 'Retry request').click();
  await expect(control(visitor, 'Request sent')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(requests).toContainText('Google · carol');

  await control(page, 'Deny Google · carol').click();
  await expect(requests).toHaveText('No pending requests.');
  await visitor.reload();
  await control(visitor, 'Request permission').click();
  await expect(control(visitor, 'Request sent')).toBeVisible();
  await page.clock.fastForward(30_000);
  await expect(requests).toContainText('Google · carol');
  await control(page, 'Approve Google · carol').click();
  const members = page.locator('#share-members-list');
  await expect(members.locator('.share-row span')).toHaveText([
    'You',
    'Carol Wong',
  ]);
  await expect(members).not.toContainText('Google');
  await control(page, 'Block Carol Wong').click();
  await expect(members).not.toContainText('Carol Wong');
  await control(page, 'Unblock Google · carol').click();
  await expect(page.locator('#share-blocked')).toBeHidden();
  await visitor.close();
});

test('share a private board with signed-in viewers, block requests and revoke an open viewer', async ({
  page,
  browser,
}) => {
  const connect = service();
  await connect(page);
  await page.goto(site);

  // Alice creates a private board with a private embedded PNG image, plus an unrelated private board.
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await rename(page, 'Team Plan');
  await saved(page);
  const chooser = page.waitForEvent('filechooser');
  await control(page, 'Import image').click();
  await (await chooser).setFiles('src/test/fixtures/images/sample.png');
  await expect(page.locator('#root .object-image')).toHaveJSProperty(
    'naturalWidth',
    8,
  );
  await saved(page);
  await page.locator('#root .object.has-image').click();
  await control(page, 'Add comment').click();
  await page.getByLabel('Object comment').fill('Review notes');
  await page.getByLabel('Object comment').blur();
  await saved(page);
  const sharedUrl = page.url();

  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await rename(page, 'Alice Secret');
  await saved(page);
  const secretUrl = page.url();
  await page.goto(sharedUrl);
  await expect(title(page)).toHaveText('Team Plan');

  // Guest visitor sees sign-in requirement with no board title or existence leak.
  const bob = await browser.newPage();
  const bobSession = await connect(bob);
  bobSession.login = '';
  await bob.goto(sharedUrl);
  const bobGate = bob.locator('#access-gate');
  await expect(bobGate).toBeVisible();
  await expect(bobGate).toContainText('Permission required to view board');
  await expect(bobGate).not.toContainText('Team Plan');
  await expect(bob).toHaveTitle('Permission required · Bordje');
  await expect(bobGate.getByRole('link', { name: /Sign in/ })).toHaveCount(3);
  await expect(bob.locator('#request-access')).toBeHidden();
  await control(bob, 'Account').click();
  await expect(bob.locator('#access-account')).toContainText('Guest');
  await bob.keyboard.press('Escape');

  // Signed-in Bob sees identical permission screen and uniform confirmation for missing and real boards.
  bobSession.login = 'github:bob';
  await bob.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(bobGate).toBeVisible();
  await expect(bobGate).not.toContainText('Team Plan');
  await control(bob, 'Request permission').click();
  await expect(bob.locator('#access-gate-status')).toHaveText(
    'Request sent. If this board accepts requests, the owner can grant view access.',
  );
  const expectedConfirmation = await bob
    .locator('#access-gate-status')
    .textContent();

  await bob.goto(site + '?board=' + randomUUID());
  await expect(bobGate).toContainText('Permission required to view board');
  await control(bob, 'Request permission').click();
  await expect(bob.locator('#access-gate-status')).toHaveText(
    expectedConfirmation!,
  );

  // Alice denies Bob first (so Bob can re-request), blocks Carol, and toggles block-new-requests.
  const carol = await browser.newPage();
  const carolSession = await connect(carol);
  carolSession.login = 'google:carol';
  await carol.goto(sharedUrl);
  await control(carol, 'Request permission').click();
  await expect(carol.locator('#access-gate-status')).toHaveText(
    expectedConfirmation!,
  );

  await control(page, 'Share').click();
  const shareDialog = page.locator('#share-dialog');
  await expect(shareDialog.locator('#share-link')).toHaveValue(sharedUrl);
  await expect(shareDialog).toContainText('@bob');
  await expect(shareDialog).toContainText('Google · carol');
  await control(page, 'Deny @bob').click();
  await expect(shareDialog.locator('#share-requests-list')).not.toContainText(
    '@bob',
  );
  await control(page, 'Block Google · carol').click();
  await expect(shareDialog.locator('#share-blocked')).toContainText(
    'Google · carol',
  );

  // Blocked Carol gets the identical response without re-entering pending requests.
  await carol.reload();
  await control(carol, 'Request permission').click();
  await expect(carol.locator('#access-gate-status')).toHaveText(
    expectedConfirmation!,
  );

  // Per-board block toggle drops new requests with the identical response.
  await shareDialog.getByLabel('Block new access requests').check();
  await bob.goto(sharedUrl);
  await control(bob, 'Request permission').click();
  await expect(bob.locator('#access-gate-status')).toHaveText(
    expectedConfirmation!,
  );
  await shareDialog.locator('.settings-close').click();
  await control(page, 'Share').click();
  await expect(shareDialog.locator('#share-requests-list')).toContainText(
    'No pending requests.',
  );

  // Re-enable requests, let Bob re-request, and approve Bob as viewer.
  await shareDialog.getByLabel('Block new access requests').uncheck();
  await bob.reload();
  await control(bob, 'Request permission').click();
  await shareDialog.locator('.settings-close').click();
  await control(page, 'Share').click();
  await expect(shareDialog.locator('#share-requests-list')).toContainText(
    '@bob',
  );
  await control(page, 'Approve @bob').click();
  const permission = shareDialog.getByRole('combobox', {
    name: 'Permission for bob',
  });
  await expect(permission).toHaveAttribute('title', 'Can view');
  await permission.selectOption('editor');
  await expect(permission).toBeEnabled();
  await expect(permission).toHaveAttribute('title', 'Can edit');

  // A failed change must restore the confirmed permission, including its tooltip.
  await page.route(
    '**/v1/boards/*/members/*',
    (route) => route.fulfill({ status: 503 }),
    { times: 1 },
  );
  await permission.selectOption('viewer');
  await expect(shareDialog.locator('#share-status')).toBeVisible();
  await expect(permission).toHaveValue('editor');
  await expect(permission).toHaveAttribute('title', 'Can edit');
  await permission.selectOption('viewer');
  await expect(permission).toBeEnabled();
  await expect(permission).toHaveAttribute('title', 'Can view');

  // Bob focuses tab: board opens in View only mode with private image, 0 quota usage, no Share/Delete/edit.
  await bob.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(bobGate).toBeHidden();
  await expect(title(bob)).toHaveText('Team Plan');
  await expect(bob.locator('#sync')).toHaveText('View only');
  await expect(bob.locator('#root .object-image')).toHaveJSProperty(
    'naturalWidth',
    8,
  );
  await expect(title(bob)).toBeDisabled();
  await expect(bob.locator('#share')).toBeHidden();
  await bob.locator('#root .object.has-image').click();
  await control(bob, 'View comment').click();
  const comment = bob.getByLabel('Object comment');
  await expect(comment).toHaveValue('Review notes');
  await expect(comment).not.toBeEditable();
  await comment.press('Escape');
  await bob.keyboard.press('Delete');
  await expect(bob.locator('#root .object-image')).toHaveCount(1);
  await control(bob, 'Account').click();
  await expect(bob.locator('#usage')).toContainText('0 of 100 cloud boards');
  await bob.locator('.shape-manager .settings-close').click();
  await control(bob, 'Boards').click();
  await expect(control(bob, 'Open Team Plan')).toContainText('View only ·');
  await control(bob, 'Actions for Team Plan').click();
  await expect(control(bob, 'Delete')).toHaveCount(0);
  await expect(control(bob, 'Rename')).toHaveCount(0);
  await expect(control(bob, 'Share…')).toHaveCount(0);
  await bob.locator('#library .settings-close').click();

  // Unrelated board stays private to Alice.
  await bob.goto(secretUrl);
  await expect(bobGate).toContainText('Permission required to view board');
  await bob.goto(sharedUrl);
  await expect(title(bob)).toHaveText('Team Plan');

  // Losing access clears an open viewer, including its private image.
  await shareDialog.getByRole('button', { name: 'Revoke bob' }).click();
  await expect(permission).toHaveCount(0);
  await bob.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(bobGate).toBeVisible();
  await expect(bob).toHaveTitle('Permission required · Bordje');
  await expect(bob.locator('#root .object-image')).toHaveCount(0);
  await expect(bob.locator('body')).not.toContainText('Team Plan');
  await control(bob, 'Request permission').click();
  await expect(bob.locator('#access-gate-status')).toHaveText(
    expectedConfirmation!,
  );
  await shareDialog.locator('.settings-close').click();
  await control(page, 'Share').click();
  await control(page, 'Approve @bob').click();
  await expect(permission).toHaveValue('viewer');
  await bob.reload();
  await expect(bob.locator('#sync')).toHaveText('View only');

  await expect(title(bob)).toBeDisabled();
  await expect(permission).toHaveAttribute('title', 'Can view');
  await bob.close();
  await carol.close();
});

test('Share keeps the one-time URL, permission and icon actions together', async ({
  page,
}) => {
  await service()(page);
  await page.context().grantPermissions(['clipboard-write', 'clipboard-read']);
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await control(page, 'Share').click();
  await page.setViewportSize({ width: 351, height: 760 });
  const dialog = page.getByRole('dialog', { name: 'Share board' });
  await expect(
    dialog.locator('#share-requests').getByLabel('Block new access requests'),
  ).toBeVisible();
  const copy = control(page, 'Copy link');
  await expect(copy.locator('svg')).toBeVisible();
  await copy.click();
  await expect(copy).toHaveAttribute('title', 'Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    page.url(),
  );

  const role = dialog.getByRole('combobox', { name: 'Share link permission' });
  await expect(role).toHaveAttribute('title', 'Can view');
  await role.click();
  for (const name of ['Can view', 'Can edit']) {
    await expect(
      role.getByRole('option', { name }).locator('svg'),
    ).toBeVisible();
  }
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(role).toHaveAttribute('title', 'Can edit');
  await control(page, 'Create share link').click();
  const url = dialog.getByLabel('Created share link');
  await expect(url).toHaveValue(/#share=/);
  const created = await url.inputValue();
  const copyShare = control(page, 'Copy share link');
  const revoke = control(page, 'Revoke share link');
  await expect(copyShare.locator('svg')).toBeVisible();
  await expect(revoke.locator('svg')).toBeVisible();
  const centers = await Promise.all(
    [role, url, copyShare, revoke].map((item) =>
      item.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return Math.round(box.top + box.height / 2);
      }),
    ),
  );
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
  await copyShare.click();
  await expect(copyShare).toHaveAttribute('title', 'Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    created,
  );

  // Selecting a different permission prepares a new link without altering the first.
  await role.selectOption('viewer');
  await expect(url).toBeHidden();
  await expect(dialog.locator('#share-links-list')).toContainText(
    'Can edit link',
  );
  await role.selectOption('editor');
  await expect(url).toBeVisible();
  await expect(url).toHaveValue(created);
  await expect(dialog.locator('#share-links-list .share-row')).toHaveCount(0);
  await revoke.click();
  await expect(url).toBeHidden();
  await expect(url).toHaveValue('');
  await expect(dialog.locator('#share-links-list')).toHaveText(
    'No active share links.',
  );
});

test('share links grant immediate viewer or editor access, scrub tokens, respect blocks and revoke cleanly', async ({
  page,
  browser,
}) => {
  const connect = service();
  await connect(page);
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New board').click();
  await saved(page);
  await rename(page, 'Direct Link Board');
  await saved(page);

  const boardUrl = page.url();
  await control(page, 'Share').click();
  const shareDialog = page.locator('#share-dialog');
  await shareDialog.getByLabel('Block new access requests').check();
  await expect(shareDialog.locator('#share-links-list')).toContainText(
    'No active share links.',
  );

  // Create a Can view link and a Can edit link.
  await shareDialog.getByLabel('Share link permission').selectOption('viewer');
  await control(page, 'Create share link').click();
  await expect(shareDialog.locator('#share-created-link')).toBeVisible();
  await expect(shareDialog.locator('#share-created-url')).toHaveValue(
    /#share=/,
  );
  const viewShareUrl = await shareDialog
    .locator('#share-created-url')
    .inputValue();
  expect(new URL(viewShareUrl).searchParams.get('share')).toBeNull();

  await shareDialog.getByLabel('Share link permission').selectOption('editor');
  await control(page, 'Create share link').click();
  await expect(shareDialog.locator('#share-created-url')).not.toHaveValue(
    viewShareUrl,
  );
  const editShareUrl = await shareDialog
    .locator('#share-created-url')
    .inputValue();
  expect(editShareUrl).toContain('#share=');
  await expect(shareDialog.locator('#share-links-list')).toContainText(
    'Can view link',
  );
  await expect(shareDialog.locator('#share-links-list .share-row')).toHaveCount(
    1,
  );

  // Closing and reopening Share hides the one-time token input.
  await shareDialog.locator('.settings-close').click();
  await control(page, 'Share').click();
  await expect(shareDialog.locator('#share-created-link')).toBeHidden();
  await expect(shareDialog.locator('#share-created-url')).toHaveValue('');
  await expect(shareDialog.locator('#share-links-list')).toContainText(
    'Can edit link',
  );
  await expect(
    shareDialog.locator('#share-links-list .share-row > svg'),
  ).toHaveCount(2);

  // Guest opens the view link, sees sign-in gate without title leak, signs in as Bob, and opens directly as View only.
  const bob = await browser.newPage();
  const bobSession = await connect(bob);
  bobSession.login = '';
  await bob.goto(viewShareUrl);
  await expect(bob.locator('#access-gate')).toContainText(
    'Sign in to open this shared board.',
  );
  await expect(bob.locator('body')).not.toContainText('Direct Link Board');
  bobSession.login = 'github:bob';
  await bob.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(title(bob)).toHaveText('Direct Link Board');
  await expect(bob.locator('#sync')).toHaveText('View only');
  await expect(title(bob)).toBeDisabled();
  expect(bob.url()).toBe(boardUrl);
  expect(bob.url()).not.toContain('share=');

  // Bob opens the edit link -> upgraded to editor. Opening view link again does not downgrade.
  await bob.goto(editShareUrl);
  await expect(title(bob)).toBeEnabled();
  await expect(bob.locator('#sync')).toHaveText('Saved');
  await rename(bob, 'Edited By Link');
  await saved(bob);
  await bob.goto(viewShareUrl);
  await expect(title(bob)).toBeEnabled();
  await expect(title(bob)).toHaveText('Edited By Link');

  // Alice revokes the Can edit link; Carol sees invalid/revoked notice and Bob keeps access.
  await shareDialog
    .getByRole('button', { name: 'Revoke Can edit link' })
    .click();
  await expect(shareDialog.locator('#share-links-list')).not.toContainText(
    'Can edit link',
  );
  const carol = await browser.newPage();
  const carolSession = await connect(carol);
  carolSession.login = 'google:carol';
  await carol.goto(editShareUrl);
  await expect(carol.locator('#access-gate')).toBeVisible();
  await expect(carol.locator('#access-gate-status')).toContainText(
    'invalid or has been revoked',
  );
  await expect(control(carol, 'Request permission')).toBeVisible();
  expect(carol.url()).not.toContain('share=');
  await expect(title(bob)).toHaveText('Edited By Link');

  // Blocked user cannot redeem an active share link.
  await shareDialog.getByLabel('Block new access requests').uncheck();
  await control(carol, 'Request permission').click();
  await expect(control(carol, 'Request sent')).toBeVisible();
  await shareDialog.locator('.settings-close').click();
  await control(page, 'Share').click();
  await shareDialog
    .getByRole('button', { name: 'Block Google · carol' })
    .click();
  await expect(shareDialog.locator('#share-blocked')).toContainText(
    'Google · carol',
  );
  await carol.goto(viewShareUrl);
  await expect(carol.locator('#access-gate')).toBeVisible();
  await expect(carol.locator('#access-gate-status')).toContainText(
    'invalid or has been revoked',
  );

  await bob.close();
  await carol.close();
});
