import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createBoard, defaultVisual, parseBoard } from '../../src/board/model';
import { emptyCatalog } from '../../src/board/legend/types';
import { download, open } from './standalone.helpers';

test.beforeEach(async ({ page, context }) => {
  await context.setOffline(true);
  page.on('pageerror', (error) => {
    throw error;
  });
  await page.goto(pathToFileURL('builds/bordje.html').href);
  await expect(page.locator('.board-name')).toHaveText('Untitled');
  await expect(
    page.getByRole('navigation', { name: 'Board files' }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save board' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open board' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'New board' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Help' })).toBeVisible();
  await expect(page.locator('#status')).toHaveCount(0);
});

test('standalone file buttons precede the name and Help follows the comment', async ({
  page,
}) => {
  for (const width of [1280, 720]) {
    await page.setViewportSize({ width, height: 800 });
    for (const group of [
      ['Save board', 'Open board', 'New board', 'Untitled'],
      ['Board comment', 'Help'],
    ]) {
      let previous: { right: number; top: number } | undefined;
      for (const name of group) {
        const box = await page
          .getByRole('button', { name, exact: true })
          .evaluate((button) => {
            const { left, right, top } = button.getBoundingClientRect();
            return { left, right, top };
          });
        if (previous) {
          expect(box.left).toBeGreaterThanOrEqual(previous.right);
          expect(box.top).toBe(previous.top);
        }
        previous = box;
      }
    }
  }
});

test('standalone edits, undoes and reopens a downloaded board offline', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.mouse.click(520, 360);
  const input = page.getByLabel('Object text', { exact: true });
  await input.fill('My first idea');
  await page.mouse.click(800, 550);
  await expect(page.locator('.react-flow__node')).toContainText(
    'My first idea',
  );
  await page.locator('.board-name').dblclick();
  await page.getByLabel('Board name').fill('Plans');
  await page.getByLabel('Board name').press('Enter');
  await expect(page.locator('.board-name')).toHaveText('Plans');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.board-name')).toHaveText('Untitled');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.locator('.board-name')).toHaveText('Plans');
  await expect(page).toHaveTitle('* Plans · Bordje');
  const board = await download(page);
  expect(board.schemaVersion).toBe(3);
  expect(board.nodes[0].text).toBe('My first idea');
  await page.getByRole('button', { name: 'New board' }).click();
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
  await open(page, JSON.stringify(board));
  await expect(page.locator('.react-flow__node')).toContainText(
    'My first idea',
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect(await download(page)).toEqual(board);
});

test('standalone toolbar help opens the offline instructions', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Help' }).click();
  await expect(page.getByRole('dialog')).toContainText('Using Bordje offline');
});

test('standalone keeps the current board after invalid input or cancelled replacement', async ({
  page,
}) => {
  const board = createBoard(randomUUID(), 'Original');
  board.schemaVersion = 2;
  const id = randomUUID();
  board.nodes.push({ id, text: 'Linked', file: 'src/example.ts' });
  board.layout.objects[id] = defaultVisual({ x: 0, y: 0 }, 'rectangle');
  await open(page, JSON.stringify(board));
  await expect(page.locator('.board-name')).toHaveText('Original');
  for (const text of [
    '{',
    JSON.stringify({ ...board, legend: { ...emptyCatalog(), types: [{}] } }),
  ]) {
    const dialog = page.waitForEvent('dialog');
    await open(page, text);
    const alert = await dialog;
    expect(alert.message()).toContain('Could not open');
    await alert.accept();
    expect(await download(page)).toEqual(board);
  }
  await page.locator('.board-name').dblclick();
  await page.getByLabel('Board name').fill('Changed');
  await page.getByLabel('Board name').press('Enter');
  await expect(page.locator('.board-name')).toHaveText('Changed');
  page.once('dialog', (dialog) => dialog.dismiss());
  await page.getByRole('button', { name: 'New board' }).click();
  expect(await download(page)).toEqual({ ...board, name: 'Changed' });
});

test('standalone supports local Legend types, settings and layout without workspace tools', async ({
  page,
}) => {
  await expect(
    page.getByRole('button', { name: 'Import image' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'New type', exact: true }).click();
  await page.getByRole('button', { name: 'Add New Type', exact: true }).click();
  await page.mouse.click(550, 350);
  await page.getByLabel('Object text', { exact: true }).fill('First');
  await page.locator('.canvas').focus();
  await expect(page.locator('textarea.inline-text')).toHaveCount(0);
  // The host refresh for the first edit clears any pending keyboard sequence.
  await expect(
    page.getByLabel('right connector for First', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('c');
  await page.keyboard.press('ArrowRight');
  await page.getByLabel('Object text', { exact: true }).fill('Second');
  await page.mouse.click(400, 610);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await page.getByRole('button', { name: 'Hide Legend' }).click();
  await expect(page.getByRole('button', { name: 'Show Legend' })).toBeVisible();
  await page.locator('.board-actions summary').click();
  await page.getByLabel('Clean layout direction').selectOption('down');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const board = await download(page);
  expect(board.nodes[0]).toMatchObject({ typeId: 'New Type', text: 'First' });
  expect(board.legend?.types[0].name).toBe('New Type');
  expect(board.nodes[1].text).toBe('Second');
  expect(board.layout.connectors[board.edges[0].id].sourceSide).toBe('bottom');
});

test('standalone removes selected Legend types together and restores them with Undo', async ({
  page,
}) => {
  const add = page.getByRole('button', { name: 'New type', exact: true });
  await add.click();
  const first = page.getByRole('button', { name: 'Add New Type', exact: true });
  await expect(first).toBeVisible();
  await add.click();
  const second = page.getByRole('button', {
    name: 'Add New Type 2',
    exact: true,
  });
  await first.click();
  await second.click({ modifiers: ['Shift'] });
  await first.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove' }).click();
  await expect(page.locator('.legend .type-item')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
});

test('standalone downloads the focused edit and treats workspace references as data', async ({
  page,
}) => {
  const board = createBoard(randomUUID(), 'Assets');
  const id = randomUUID();
  board.nodes.push({
    id,
    text: 'Photo',
    image: 'bordje.assets/images/' + randomUUID() + '.png',
  });
  board.layout.objects[id] = defaultVisual({ x: 0, y: 0 }, 'rectangle');
  await open(page, JSON.stringify(board));
  await expect(
    page.getByRole('img', { name: 'Image unavailable' }),
  ).toBeVisible();
  await page.evaluate(() =>
    window.postMessage(
      { type: 'invalid', revision: 999, error: 'external' },
      '*',
    ),
  );
  await page.locator('.board-name').dblclick();
  await page.getByLabel('Board name').fill('Revised');
  const result = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const file = await result;
  expect(parseBoard(await readFile(await file.path(), 'utf8'))).toEqual({
    ...board,
    name: 'Revised',
  });
});

test('standalone paste embeds an image file without a web address', async ({
  page,
}) => {
  const jpeg = await readFile('src/test/fixtures/images/sample.jpg');
  await page.locator('.canvas').evaluate((canvas, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'photo.jpg', { type: 'image/jpeg' }));
    canvas.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, new Uint8Array(jpeg));
  await expect(page.locator('.object-image')).toHaveJSProperty(
    'naturalWidth',
    8,
  );
  const saved = await download(page);
  expect(saved.nodes[0].image).toMatch(/^data:image\/png;base64,/);
  expect(saved.layout.objects[saved.nodes[0].id]).toMatchObject({
    width: 80,
    height: 40,
  });
  saved.name = 'Reopened';
  await open(page, JSON.stringify(saved));
  await expect(page.locator('.board-name')).toHaveText('Reopened');
  await expect(page.locator('.object-image')).toHaveJSProperty(
    'naturalHeight',
    4,
  );
  const portrait = await readFile('src/test/fixtures/images/oriented.jpg');
  await page.locator('.canvas').evaluate((canvas, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'portrait.jpg', { type: 'image/jpeg' }));
    canvas.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, new Uint8Array(portrait));
  await expect(page.locator('.object-image')).toHaveCount(2);
  const savedPortrait = await download(page);
  expect(savedPortrait.layout.objects[savedPortrait.nodes[1].id]).toMatchObject(
    { width: 40, height: 80 },
  );
});

test('standalone paste renders HTTPS images and saves only the URL', async ({
  page,
}) => {
  const url = 'https://example.org/a.png';
  await page.route(url, async (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: await readFile('src/test/fixtures/images/sample.png'),
    }),
  );
  await page.locator('.canvas').evaluate((canvas, src) => {
    const data = new DataTransfer();
    data.setData('text/uri-list', src);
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
  const saved = await download(page);
  expect(saved.nodes).toEqual([
    { id: expect.any(String), text: '', image: url },
  ]);
  expect(saved.layout.objects[saved.nodes[0].id]).toMatchObject({
    width: 80,
    height: 40,
  });
  expect(JSON.stringify(saved)).not.toContain('base64');
  await open(page, JSON.stringify(saved));
  await expect(
    page.getByRole('button', { name: /Load image from/i }),
  ).toHaveCount(0);
  await expect(page.locator('.object-image')).toHaveJSProperty(
    'naturalWidth',
    8,
  );
});

test('standalone tracks dirty state across edits, download and clean document switches', async ({
  page,
}) => {
  await expect(page).toHaveTitle('Untitled · Bordje');
  await page.locator('.board-name').dblclick();
  await page.getByLabel('Board name').fill('FirstBoard');
  await page.getByLabel('Board name').press('Enter');
  await expect(page).toHaveTitle('* FirstBoard · Bordje');

  const saved = await download(page);
  expect(saved.name).toBe('FirstBoard');
  await expect(page).toHaveTitle('FirstBoard · Bordje');

  // Make an unsaved edit, then reject an invalid board file -> state remains intact.
  await page.locator('.board-name').dblclick();
  await page.getByLabel('Board name').fill('UnsavedEdit');
  await page.getByLabel('Board name').press('Enter');
  await expect(page).toHaveTitle('* UnsavedEdit · Bordje');

  const alertDialog = page.waitForEvent('dialog');
  await open(page, '{invalid');
  const dialog = await alertDialog;
  expect(dialog.message()).toMatch(/Could not open this board/i);
  await dialog.dismiss();
  await expect(page.locator('.board-name')).toHaveText('UnsavedEdit');
  await expect(page).toHaveTitle('* UnsavedEdit · Bordje');

  // Open a valid different board -> clears dirty state and undo history (no stale name on Undo).
  const other = createBoard(randomUUID(), 'SecondBoard');
  const confirmDialog = page.waitForEvent('dialog');
  await open(page, JSON.stringify(other));
  await (await confirmDialog).accept();
  await expect(page.locator('.board-name')).toHaveText('SecondBoard');
  await expect(page).toHaveTitle('SecondBoard · Bordje');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.board-name')).toHaveText('SecondBoard');
  await expect(page).toHaveTitle('SecondBoard · Bordje');
});

test('standalone bounds undo history across repeated edits', async ({
  page,
}) => {
  for (let i = 1; i <= 55; i++) {
    await page.locator('.board-name').dblclick();
    await page.getByLabel('Board name').fill(`Step${i}`);
    await page.getByLabel('Board name').press('Enter');
    await expect(page.locator('.board-name')).toHaveText(`Step${i}`);
  }

  // Undo 55 times via the Undo button; only the most recent 50 steps should be retained (stopping at Step5).
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  for (let i = 0; i < 55; i++) await undo.click();
  await expect(page.locator('.board-name')).toHaveText('Step5');
});
