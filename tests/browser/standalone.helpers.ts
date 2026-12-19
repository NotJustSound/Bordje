import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { parseBoard } from '../../src/board/model';

export async function open(page: Page, text: string) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Open board' }).click();
  const picker = await chooser;
  await picker.setFiles({
    name: 'example.bordje.json',
    mimeType: 'application/json',
    buffer: Buffer.from(text),
  });
}

export async function download(page: Page) {
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save board' }).click();
  const file = await event;
  const text = await readFile(await file.path(), 'utf8');
  const board = parseBoard(text);
  expect(file.suggestedFilename()).toBe(board.name + '.bordje.json');
  return board;
}
