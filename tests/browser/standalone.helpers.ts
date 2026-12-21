import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { parseBoard } from '../../src/board/model';

export async function open(page: Page, text: string) {
  const chooser = page.waitForEvent('filechooser');
  await fileAction(page, 'Open board', 'Open local board');
  const picker = await chooser;
  await picker.setFiles({
    name: 'example.bordje.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
}

export async function download(page: Page) {
  const event = page.waitForEvent('download');
  await fileAction(page, 'Save board', 'Save local copy');
  const file = await event;
  const text = await readFile(await file.path(), 'utf8');
  const board = parseBoard(text);
  expect(file.suggestedFilename()).toBe(board.name + '.bordje.json');
  return board;
}

async function fileAction(page: Page, offline: string, hosted: string) {
  const boards = page.locator('#boards');
  const online = await boards.isVisible();
  if (online) await boards.click();
  await page
    .getByRole('button', { name: online ? hosted : offline, exact: true })
    .click();
}
