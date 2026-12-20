import { createLegendType } from '../../src/board/legend/instances';
import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  applyOperation,
  createBoard,
  newObjectVisual,
} from '../../src/board/model';
import { emptyCatalog } from '../../src/board/legend/types';
import { parseClientMessage } from '../../src/board/protocol/messages';

async function fixture(page: Page) {
  const id = randomUUID();
  let board = applyOperation(createBoard(randomUUID(), 'Auto sizing'), {
    type: 'addObject',
    node: { id, text: 'Hello' },
    visual: newObjectVisual({ x: 400, y: 260 }),
  });
  let revision = 1;
  const state = () =>
    page.evaluate(
      (data) => window.dispatchEvent(new MessageEvent('message', { data })),
      {
        type: 'state',
        revision,
        board,
        missing: [],
        legend: {
          catalog: board.legend ?? emptyCatalog(),
          revision: String(revision),
        },
      },
    );
  await page.exposeFunction('hostMessage', async (value: unknown) => {
    const message = parseClientMessage(value);
    if (message.type === 'ready') await state();
    else if (message.type === 'intent') {
      if (message.intent.type === 'operation')
        board = applyOperation(board, message.intent.operation);
      else if (message.intent.type === 'createLegendType')
        board = createLegendType(
          board,
          board.legend ?? emptyCatalog(),
          message.intent.sourceId,
          randomUUID,
        );
      else if (message.intent.type === 'saveType')
        board.legend = { schemaVersion: 1, types: [message.intent.definition] };
      else return;
      revision++;
      await state();
      await page.evaluate(
        (operationId) =>
          window.dispatchEvent(
            new MessageEvent('message', {
              data: { type: 'result', operationId },
            }),
          ),
        message.operationId,
      );
    }
  });
  await page.addInitScript(() => {
    Object.assign(window, {
      acquireVsCodeApi: () => ({
        getState: () => undefined,
        setState: () => {},
        postMessage: (message: unknown) => {
          void (
            window as unknown as {
              hostMessage(message: unknown): Promise<void>;
            }
          ).hostMessage(message);
        },
      }),
    });
  });
  await page.route('http://localhost:4173/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    await route.fulfill(
      pathname === '/'
        ? {
            contentType: 'text/html',
            body: '<html><head><link rel="stylesheet" href="/webview.css"></head><body><div id="root"></div><script src="/webview.js"></script></body></html>',
          }
        : {
            contentType: pathname.endsWith('.css')
              ? 'text/css'
              : 'text/javascript',
            body: await readFile(`dist${pathname}`),
          },
    );
  });
  await page.goto('http://localhost:4173/');
  await page.getByLabel('Object Hello', { exact: true }).click();
  return {
    id,
    visual: () => board.layout.objects[id],
    catalog: () => board.legend,
  };
}

async function dimension(page: Page, axis: 'width' | 'height') {
  const button = page.getByRole('button', {
    name: axis === 'width' ? 'Width settings' : 'Height settings',
    exact: true,
  });
  if ((await button.getAttribute('aria-expanded')) !== 'true')
    await button.click();
  return page.getByLabel('Auto ' + axis, { exact: true });
}
async function setMode(page: Page, axis: 'width' | 'height', auto: boolean) {
  const toggle = await dimension(page, axis);
  if ((await toggle.getAttribute('aria-pressed')) !== String(auto))
    await toggle.click();
}
async function writeText(page: Page, value: string) {
  await page.locator('.react-flow__node').dblclick();
  const input = page.getByLabel('Object text', { exact: true });
  await input.fill(value);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
}
test('new objects default to Auto height and retain their default minimum', async ({
  page,
}) => {
  const host = await fixture(page);
  const initial = host.visual().height;
  await expect(await dimension(page, 'height')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    page.getByRole('spinbutton', { name: 'Object height', exact: true }),
  ).toHaveValue(String(initial));
  await writeText(page, 'A new line\n'.repeat(20));
  await expect.poll(() => host.visual().height).toBeGreaterThan(initial);
  await writeText(page, 'Hello');
  await expect.poll(() => host.visual().height).toBe(initial);
  await setMode(page, 'height', false);
  await writeText(page, 'A new line\n'.repeat(20));
  await expect.poll(() => host.visual().heightMode).toBe('fixed');
  expect(host.visual().height).toBe(initial);
});

test('independent Auto controls fit text, wrap at fixed width and keep empty objects visible', async ({
  page,
}) => {
  const host = await fixture(page);
  await setMode(page, 'width', true);
  await expect.poll(() => host.visual().widthMode).toBe('auto');
  await setMode(page, 'height', true);
  await expect.poll(() => host.visual().heightMode).toBe('auto');
  const initial = { ...host.visual() };
  await writeText(page, 'A much longer title that grows with the content');
  await expect.poll(() => host.visual().width).toBeGreaterThan(initial.width);
  await dimension(page, 'width');
  const width = page.getByRole('spinbutton', {
    name: 'Object width',
    exact: true,
  });
  await width.fill('120');
  await width.press('Tab');
  await expect(await dimension(page, 'width')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect.poll(() => host.visual().minWidth).toBe(120);
  await setMode(page, 'width', false);
  await expect.poll(() => host.visual().widthMode).toBe('fixed');
  const fixedWidth = page.getByRole('spinbutton', {
    name: 'Object width',
    exact: true,
  });
  await expect(fixedWidth).toHaveValue(String(host.visual().width));
  await expect(fixedWidth).toBeEnabled();
  await fixedWidth.fill('120');
  await fixedWidth.press('Tab');
  await expect.poll(() => host.visual().height).toBeGreaterThan(initial.height);
  const rendered = page.locator('.object-text');
  expect(
    await rendered.evaluate(
      (element) => element.scrollHeight <= element.clientHeight + 1,
    ),
  ).toBe(true);
  await writeText(page, '');
  await expect.poll(() => host.visual().height).toBe(initial.height);
  expect(host.visual().height).toBeGreaterThanOrEqual(40);
  await setMode(page, 'width', true);
  await expect.poll(() => host.visual().width).toBe(120);
});

test('inline text commits recalculate Auto geometry', async ({ page }) => {
  const host = await fixture(page);
  await setMode(page, 'width', true);
  await expect.poll(() => host.visual().widthMode).toBe('auto');
  const before = host.visual().width;
  await page.getByLabel('Object Hello', { exact: true }).dblclick();
  await page
    .getByRole('textbox', { name: 'Object text', exact: true })
    .fill('A longer inline title');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect.poll(() => host.visual().width).toBeGreaterThan(before);
});

test('new Legend types save independent Auto defaults', async ({ page }) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'New type', exact: true }).click();
  await page
    .getByRole('button', { name: 'Add New Type', exact: true })
    .dblclick();
  const editor = page.getByRole('dialog', { name: 'Type editor' });
  await expect(
    editor.getByRole('button', { name: 'Auto height', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    editor.getByRole('button', { name: 'Auto width', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
  await expect(editor.getByLabel('Type width', { exact: true })).toHaveValue(
    '160',
  );
  await expect(editor.getByLabel('Type height', { exact: true })).toHaveValue(
    '90',
  );
  await editor.getByRole('button', { name: 'Auto width', exact: true }).click();
  await editor.getByLabel('Type width', { exact: true }).fill('240');
  await editor.getByLabel('Type width', { exact: true }).press('Enter');
  await editor.getByLabel('Type height', { exact: true }).fill('160');
  await editor.getByLabel('Type height', { exact: true }).press('Enter');
  await expect
    .poll(() => host.catalog()?.types[0].style)
    .toMatchObject({
      widthMode: 'auto',
      heightMode: 'auto',
      width: 240,
      height: 160,
    });
});
