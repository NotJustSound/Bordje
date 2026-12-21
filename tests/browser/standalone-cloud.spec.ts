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
const saved = (page: Page) => expect(page.locator('#sync')).toHaveText('Saved');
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
    { owner: string; revision: string; board: Board }
  >();
  return async (page: Page) => {
    const session = { login: 'github:alice', fail: false, prompt: '' };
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
      if (path === '/v1/session')
        return route.fulfill({
          json: { id: owner, login: owner.split(':').at(-1) },
        });
      if (req.headers()['x-bordje-account'] !== owner)
        return route.fulfill({ status: 401 });
      const boardId = path.split('/')[3] || randomUUID();
      const current = boards.get(boardId);
      const method = req.method();
      if (method === 'GET' && path === '/v1/boards')
        return route.fulfill({
          json: [...boards]
            .filter(([, b]) => b.owner === owner)
            .map(([boardId, b]) => ({
              boardId,
              name: b.board.name,
              modified:
                b.board.name === 'Untitled' ? Date.now() : Date.now() - 300000,
              revision: b.revision,
            })),
        });
      if (method !== 'POST' && current?.owner !== owner)
        return route.fulfill({ status: 404 });
      if (method === 'GET')
        return route.fulfill({
          json: { boardId, board: current!.board, revision: current!.revision },
        });
      if (session.fail) return route.fulfill({ status: 503 });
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
      const revision = randomUUID();
      boards.set(boardId, { board, revision, owner });
      return route.fulfill({
        status: current ? 200 : 201,
        json: { boardId, board, revision },
      });
    });
    return session;
  };
}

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
  await expect(page.locator('#sync')).toHaveText('Board unavailable.');
  await control(page, 'Boards').click();
  await expect(page.locator('#library')).toContainText('No boards');
});

test('retry unsaved edits after reload and session expiry, duplicate and delete', async ({
  page,
}) => {
  const session = await service()(page);
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New cloud board').click();
  await saved(page);
  session.fail = true;
  await rename(page, 'Pending save');
  await expect(page.locator('#sync')).toHaveText('Cloud request failed.');
  await page.reload();
  await expect(title(page)).toHaveText('Pending save');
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

test('a late save cannot switch the current board or clear its recovery', async ({
  page,
}) => {
  await service()(page);
  await page.goto(site);
  await control(page, 'Boards').click();
  await control(page, 'New cloud board').click();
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
  await rename(page, 'Delayed');
  await expect(page.locator('#sync')).toHaveText('Saving…');
  await control(page, 'Boards').click();
  await control(page, 'New cloud board').click();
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
  await control(page, 'New cloud board').click();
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
  await service()(page);
  await page.goto(site);
  await rename(page, 'In memory');
  await control(page, 'Boards').click();
  await control(page, 'New cloud board').click();
  await saved(page);
  await expect(page.locator('#storage-warning')).toBeHidden();
  expect(
    await page.evaluate(() =>
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    ),
  ).toBe(false);
  await control(page, 'Boards').click();
  await control(page, 'Return to browser draft').click();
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
  await control(page, 'New cloud board').click();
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
  await expect(page.locator('#sync')).toHaveText('Browser draft');
  await control(page, 'Boards').click();
  await control(page, 'New cloud board').click();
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
