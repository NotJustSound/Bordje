import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createBoard, serializeBoard, type Board } from '../../src/board/model';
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
    const session = { login: 'alice', fail: false };
    page.on('dialog', (dialog) =>
      dialog.accept(
        dialog.type() === 'prompt' ? dialog.defaultValue() : undefined,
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
        return route.fulfill({ json: { id: owner, login: owner } });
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
              modified: 1,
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
  await control(page, 'My boards').click();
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
  session.login = 'bob';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(title(page)).toHaveText('Imported');
  await page.goto(url);
  await expect(page.locator('#sync')).toHaveText('Board unavailable.');
  await control(page, 'My boards').click();
  await expect(page.locator('#library')).toContainText('No boards');
});

test('retry unsaved edits after reload and session expiry, duplicate and delete', async ({
  page,
}) => {
  const session = await service()(page);
  await page.goto(site);
  await control(page, 'My boards').click();
  await control(page, 'New cloud board').click();
  await saved(page);
  session.fail = true;
  await rename(page, 'Pending save');
  await expect(page.locator('#sync')).toHaveText('Cloud request failed.');
  await page.reload();
  await expect(title(page)).toHaveText('Pending save');
  session.login = '';
  await control(page, 'Retry save').click();
  await expect(page.locator('#account')).toContainText('Sign in again');
  await expect(title(page)).toHaveText('Untitled');
  session.login = 'alice';
  session.fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(title(page)).toHaveText('Pending save');
  await saved(page);
  await control(page, 'My boards').click();
  await control(page, 'Duplicate').click();
  await expect(title(page)).toHaveText('Pending save copy');
  await rename(page, 'Separate');
  await saved(page);
  await control(page, 'My boards').click();
  await page
    .locator('#board-list section')
    .filter({ hasText: 'Separate' })
    .getByText('Delete')
    .click();
  await expect(control(page, 'Open')).toHaveCount(1);
  await control(page, 'Open').click();
  await expect(title(page)).toHaveText('Pending save');
});

test('a late save cannot switch the current board or clear its recovery', async ({
  page,
}) => {
  await service()(page);
  await page.goto(site);
  await control(page, 'My boards').click();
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
  await control(page, 'My boards').click();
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
  await control(page, 'My boards').click();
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
  await control(page, 'My boards').click();
  await control(page, 'New cloud board').click();
  await saved(page);
  await expect(page.locator('#storage-warning')).toBeHidden();
  expect(
    await page.evaluate(() =>
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    ),
  ).toBe(false);
  await control(page, 'My boards').click();
  await control(page, 'Return to browser draft').click();
  await expect(title(page)).toHaveText('In memory');
  await expect(page.locator('#storage-warning')).toBeVisible();
});
