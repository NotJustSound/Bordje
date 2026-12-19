import { chromium, expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createBoard, defaultVisual } from '../../src/board/model';
import { emptyCatalog } from '../../src/board/legend/types';
import { download, open } from './standalone.helpers';

const url = 'https://bordje.test/';

async function visit(page: Page, name = 'Untitled') {
  await page.route(url, (route) =>
    route.fulfill({ path: 'builds/bordje.html', contentType: 'text/html' }),
  );
  await page.goto(url);
  await expect(page.locator('.board-name')).toHaveText(name);
}

async function rename(page: Page, name: string) {
  await page.locator('.board-name').dblclick();
  await page.getByLabel('Board name').fill(name);
  await page.getByLabel('Board name').press('Enter');
  await expect(page.locator('.board-name')).toHaveText(name);
}

test('hosted drafts survive a browser restart with the same profile', async () => {
  const info = test.info();
  const board = createBoard(randomUUID(), 'Imported');
  const source = randomUUID();
  const target = randomUUID();
  const edge = randomUUID();
  board.nodes.push(
    { id: source, text: 'Start', typeId: 'Step' },
    { id: target, text: 'Finish' },
  );
  board.layout.objects[source] = defaultVisual({ x: 10, y: 15 }, 'rectangle');
  board.layout.objects[target] = defaultVisual({ x: 400, y: 15 }, 'rectangle');
  board.edges.push({
    id: edge,
    source,
    target,
    label: 'next',
    direction: 'forward',
  });
  board.layout.connectors[edge] = {
    routing: 'elbow',
    sourceSide: 'right',
    targetSide: 'left',
    color: '#abcdef',
  };
  board.legend = {
    ...emptyCatalog(),
    types: [
      {
        id: 'Step',
        name: 'Step',
        description: 'Workflow step',
        style: { shape: 'rectangle', width: 180, height: 80, fill: '#345678' },
      },
    ],
  };
  const launch = () =>
    chromium.launchPersistentContext(
      info.outputPath('profile'),
      info.project.use.launchOptions,
    );
  const first = await launch();
  try {
    const page = await first.newPage();
    await visit(page);
    await open(page, JSON.stringify(board));
    await expect(page.locator('.board-name')).toHaveText('Imported');
    await rename(page, 'Revised');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page).toHaveTitle('Imported · Bordje');
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect(page).toHaveTitle('Revised · Bordje');
    await page.close();
  } finally {
    await first.close();
  }
  const second = await launch();
  try {
    const page = await second.newPage();
    await visit(page, 'Revised');
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    await expect(
      page.getByRole('button', { name: 'Add Step', exact: true }),
    ).toBeVisible();
    expect(await download(page)).toEqual({ ...board, name: 'Revised' });
  } finally {
    await second.close();
  }
});

test('hosted New and Open only replace the draft on confirmation', async ({
  page,
}) => {
  await visit(page);
  await rename(page, 'First');
  await rename(page, 'Second');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page).toHaveTitle('First · Bordje');
  await page.reload();
  await expect(page.locator('.board-name')).toHaveText('First');
  const imported = JSON.stringify(createBoard(randomUUID(), 'Replacement'));
  const dialogs: string[] = [];
  let accept = false;
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.type());
    if (accept) await dialog.accept();
    else await dialog.dismiss();
  });
  await page.getByRole('button', { name: 'New board' }).click();
  await open(page, imported);
  await expect.poll(() => dialogs).toEqual(['confirm', 'confirm']);
  await page.reload();
  await expect(page.locator('.board-name')).toHaveText('First');
  accept = true;
  await open(page, imported);
  await expect(page).toHaveTitle('Replacement · Bordje');
  await page.reload();
  await expect(page.locator('.board-name')).toHaveText('Replacement');
  await rename(page, 'Third');
  await page.getByRole('button', { name: 'New board' }).click();
  await expect(page).toHaveTitle('Untitled · Bordje');
  await page.reload();
  await expect(page.locator('.board-name')).toHaveText('Untitled');
  expect(dialogs).toEqual(['confirm', 'confirm', 'confirm', 'confirm']);
});

test('hosted Help explains the draft and manual copies', async ({ page }) => {
  await visit(page);
  await page.getByRole('button', { name: 'Help' }).click();
  const help = page.getByRole('dialog');
  await expect(help).toContainText('this browser');
  await expect(help).toContainText('Clearing site data');
  await expect(help).toContainText('original file stays untouched');
});

async function expectDownloadAfterWarning(page: Page) {
  await expect(page.getByRole('alert')).toContainText('Save board');
  await rename(page, 'Still editable');
  expect((await download(page)).name).toBe('Still editable');
}

test('storage access denied keeps the editor and downloads available', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new DOMException('Denied', 'SecurityError');
      },
    });
  });
  await visit(page);
  await expectDownloadAfterWarning(page);
});

test('a write that aborts after put succeeds still warns the user', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      request.onsuccess = () => this.transaction.abort();
      return request;
    };
  });
  await visit(page);
  await rename(page, 'Unsaved');
  await expect(page).toHaveTitle('* Unsaved · Bordje');
  await expectDownloadAfterWarning(page);
});

test('a draft with an invalid Legend opens a usable blank board', async ({
  page,
}) => {
  await visit(page);
  await page.evaluate(
    (text) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('bordje');
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('drafts', 'readwrite');
          tx.objectStore('drafts').put(text, 'current');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
        request.onerror = () => reject(request.error);
      }),
    JSON.stringify({
      ...createBoard(randomUUID(), 'Broken'),
      legend: { ...emptyCatalog(), types: [{}] },
    }),
  );

  await page.reload();
  await expect(page.locator('.board-name')).toHaveText('Untitled');
  await expectDownloadAfterWarning(page);
  await expect(page).toHaveTitle('Still editable · Bordje');
  await page.reload();
  await expect(page.locator('.board-name')).toHaveText('Still editable');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
