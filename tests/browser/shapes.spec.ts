import { createLegendType } from '../../src/board/legend/instances';
import { defaultSyntaxColours } from '../../src/board/rendering/colours';
import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  applyOperation,
  createBoard,
  defaultVisual,
} from '../../src/board/model';
import { emptyCatalog, type LegendState } from '../../src/board/legend/types';
import {
  basicShapes,
  flowchartShapes,
  type ShapeLibrary,
  type CustomShape,
} from '../../src/board/rendering/shapes';
import {
  parseClientMessage,
  type HostMessage,
} from '../../src/board/protocol/messages';
import { sanitizeSvg } from '../../src/board/rendering/svg';

const custom: CustomShape = {
  id: `custom:${'a'.repeat(64)}`,
  name: 'Custom badge',
  svg: sanitizeSvg(
    '<svg viewBox="0 0 100 60"><path d="M0 0H100L80 60H20Z" fill="#ff0000" stroke="#000000"/></svg>',
  ),
  colorMode: 'original',
  preserveAspectRatio: true,
  textInset: 12,
};
async function openSelectionProperties(page: Page) {
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('toolbar', { name: 'Object toolbar' }),
  ).toBeVisible();
}
async function fixture(page: Page) {
  let gridWidth = 20;
  let uiPreferences = { showLegend: true, bundleConnections: true };
  let rejectNextSave = false;
  const messages: unknown[] = [];
  let board = createBoard(randomUUID(), 'Shape tests');
  let revision = 1;
  let library: ShapeLibrary = { shapes: [], toolbar: [...basicShapes] };
  let legend: LegendState = { catalog: emptyCatalog(), revision: 'missing' };
  const post = (data: HostMessage) =>
    page.evaluate(
      (data) => window.dispatchEvent(new MessageEvent('message', { data })),
      data,
    );
  const state = () =>
    post({
      type: 'state',
      revision,
      board,
      legend,
      missing: [],
      shapeLibrary: library,
      gridWidth,
      uiPreferences,
    });
  await page.exposeFunction('hostMessage', async (value: unknown) => {
    messages.push(value);
    const message = parseClientMessage(value);
    if (message.type === 'ready') {
      await state();
      return;
    }
    if (message.type !== 'intent') return;
    const intent = message.intent;
    if (rejectNextSave && intent.type === 'setGridWidth') {
      rejectNextSave = false;
      await post({
        type: 'result',
        operationId: message.operationId,
        error: 'Settings changed externally. Try again.',
      });
      return;
    }
    if (intent.type === 'setUiPreferences')
      uiPreferences = {
        showLegend: intent.showLegend,
        bundleConnections: intent.bundleConnections,
      };
    else if (intent.type === 'createLegendType') {
      board = createLegendType(
        board,
        legend.catalog,
        intent.sourceId,
        randomUUID,
      );
      legend = { catalog: board.legend!, revision: randomUUID() };
      revision++;
    } else if (intent.type === 'setGridWidth') gridWidth = intent.width;
    else if (intent.type === 'setToolbar')
      library = { ...library, toolbar: intent.shapes };
    else if (intent.type === 'importSvg')
      library = { ...library, shapes: [custom] };
    else if (intent.type === 'saveShape')
      library = { ...library, shapes: [intent.definition] };
    else if (intent.type === 'operation') {
      board = applyOperation(board, intent.operation);
      revision++;
    } else if (intent.type === 'saveType')
      legend = {
        catalog: { schemaVersion: 1, types: [intent.definition] },
        revision: randomUUID(),
      };
    await state();
    await post({
      type: 'result',
      operationId: message.operationId,
      ...(intent.type === 'importSvg' ? { importedShapeId: custom.id } : {}),
    });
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
    if (pathname === '/')
      await route.fulfill({
        contentType: 'text/html',
        body: '<html><head><link rel="stylesheet" href="/webview.css"></head><body><div id="root"></div><script src="/webview.js"></script></body></html>',
      });
    else
      await route.fulfill({
        contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript',
        body: await readFile(`dist${pathname}`),
      });
  });
  await page.goto('http://localhost:4173/');
  await expect(page.getByRole('toolbar')).toContainText('Shape tests');
  return {
    board: () => board,
    apply: async (operation: Parameters<typeof applyOperation>[1]) => {
      board = applyOperation(board, operation);
      revision++;
      await state();
    },
    library: () => library,
    gridWidth: () => gridWidth,
    rejectNextSave: () => {
      rejectNextSave = true;
    },
    messages,
    legend: () => legend,
    missing: async () => {
      board = applyOperation(board, {
        type: 'addObject',
        node: { id: randomUUID(), text: 'Missing asset' },
        visual: defaultVisual({ x: 100, y: 100 }, custom.id),
      });
      revision++;
      await state();
    },
  };
}
for (const shape of [
  'rectangle',
  'cylinder',
  'diamond',
  'document',
  'merge',
] as const)
  test(`${shape} keeps overflowing text centered and visible as its box shrinks`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const id = randomUUID();
    await host.apply({
      type: 'addObject',
      node: { id, text: 'One\nTwo\nThree\nFour', objectType: 'Kind' },
      visual: {
        ...defaultVisual({ x: 300, y: 250 }, shape),
        width: 180,
        height: 120,
      },
    });
    const node = page.getByTestId(`rf__node-${id}`);
    const measure = () =>
      node.evaluate((element) => {
        const content = element.querySelector('.object-content')!;
        const text = content.querySelector('.object-text, .inline-text')!;
        const box = content.getBoundingClientRect();
        const label = text.getBoundingClientRect();
        const first = content.firstElementChild!.getBoundingClientRect();
        const last = content.lastElementChild!.getBoundingClientRect();
        return {
          height: label.height,
          centerError: Math.abs(
            (first.top + last.bottom) / 2 - box.y - box.height / 2,
          ),
          overflow: getComputedStyle(content).overflow,
          textOverflow: getComputedStyle(text).overflow,
        };
      });
    await expect(node.locator('.object-text')).toBeVisible();
    const naturalHeight = (await measure()).height;
    for (const height of [60, 40]) {
      await host.apply({ type: 'updateVisual', id, changes: { height } });
      await expect
        .poll(async () => (await measure()).centerError)
        .toBeLessThan(1);
      expect((await measure()).height).toBeCloseTo(naturalHeight, 0);
      expect((await measure()).overflow).toBe('visible');
      expect((await measure()).textOverflow).toBe('visible');
    }
    // The text remains painted and interactive where it crosses the bottom edge.
    await expect
      .poll(() =>
        node.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return !!document
            .elementFromPoint(box.x + box.width / 2, box.bottom - 1)
            ?.closest('.object-text');
        }),
      )
      .toBe(true);
    await node.dblclick();
    await expect(node.locator('.inline-text')).toBeVisible();
    await expect
      .poll(async () => (await measure()).centerError)
      .toBeLessThan(1);
    expect((await measure()).height).toBeGreaterThanOrEqual(naturalHeight - 1);
  });

test('flowchart preset exposes all 23 symbols, supports ordering, and draws their geometry', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog.getByRole('button', { name: 'Flowchart preset' }).click();
  await dialog
    .getByRole('button', { name: 'Move Document up', exact: true })
    .click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => host.library().toolbar.length).toBe(23);
  expect(host.library().toolbar.slice(0, 3)).toEqual([
    'start-end',
    'document',
    'process',
  ]);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(
    page
      .getByRole('toolbar')
      .getByRole('button', { name: 'Rectangle', exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole('toolbar')
    .getByRole('button', { name: 'Document', exact: true })
    .click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 250, y: 250 } });
  await expect.poll(() => host.board().nodes.length).toBe(1);
  const id = host.board().nodes[0].id;
  expect(host.board().layout.objects[id].shape).toBe('document');
  await page.getByTestId(`rf__node-${id}`).click();
  await expect(
    page.getByTestId(`rf__node-${id}`).locator('.object-shape path'),
  ).toHaveAttribute('d', /C150/);
  await openSelectionProperties(page);
  await page.getByRole('button', { name: 'Object shape', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Select shape' })
    .getByRole('button', { name: 'Off Page', exact: true })
    .click();
  await expect
    .poll(() => host.board().layout.objects[id].shape)
    .toBe('off-page');
  await expect(
    page.getByTestId(`rf__node-${id}`).locator('.object-shape path'),
  ).toHaveAttribute('d', /L100 118/);
  expect(flowchartShapes).toContain('summing-junction');
});
for (const shape of ['connector', 'or', 'summing-junction'] as const)
  test(`${shape} starts compact and fills its bounds when resized`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const id = randomUUID();
    await host.apply({
      type: 'addObject',
      node: { id, text: '' },
      visual: defaultVisual({ x: 200, y: 200 }, shape),
    });
    expect(host.board().layout.objects[id]).toMatchObject({
      width: 60,
      height: 60,
    });
    const node = page.getByTestId(`rf__node-${id}`);
    const coverage = () =>
      node
        .locator('.object-shape path')
        .first()
        .evaluate((path) => {
          const artwork = path.getBoundingClientRect();
          const box = path.closest('svg')!.getBoundingClientRect();
          return {
            width: artwork.width / box.width,
            height: artwork.height / box.height,
          };
        });
    await expect
      .poll(async () => (await coverage()).width)
      .toBeGreaterThan(0.95);
    await expect
      .poll(async () => (await coverage()).height)
      .toBeGreaterThan(0.95);
    await node.click();
    const handle = node.locator(
      '.react-flow__resize-control.handle.bottom.right',
    );
    const bounds = (await handle.boundingBox())!;
    await page.mouse.move(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      bounds.x + bounds.width / 2 - 20,
      bounds.y + bounds.height / 2 + 40,
      { steps: 10 },
    );
    await page.mouse.up();
    await expect
      .poll(() => host.board().layout.objects[id].width)
      .toBeLessThan(60);
    await expect
      .poll(() => host.board().layout.objects[id].height)
      .toBeGreaterThan(60);
    expect((await coverage()).width).toBeGreaterThan(0.95);
    expect((await coverage()).height).toBeGreaterThan(0.95);
  });

test('toolbar groups select or clear their items and show partial selections', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  const basic = dialog.getByRole('checkbox', {
    name: 'Select all Basic shapes',
    exact: true,
  });
  const flowchart = dialog.getByRole('checkbox', {
    name: 'Select all Flowchart shapes',
    exact: true,
  });
  await expect(basic).toBeChecked();
  await expect(flowchart).not.toBeChecked();
  const basicGroup = dialog.getByRole('group', { name: 'Basic', exact: true });
  await basicGroup
    .getByRole('checkbox', { name: 'Rectangle', exact: true })
    .uncheck();
  await expect
    .poll(() =>
      basic.evaluate((input) => (input as HTMLInputElement).indeterminate),
    )
    .toBe(true);
  await basic.check();
  await expect(
    basicGroup.getByRole('checkbox', { name: 'Rectangle', exact: true }),
  ).toBeChecked();
  await flowchart.check();
  await expect(
    dialog
      .getByRole('group', { name: 'Flowchart', exact: true })
      .getByRole('checkbox', { name: 'Document', exact: true }),
  ).toBeChecked();
  await basic.uncheck();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => host.library().toolbar).toEqual([...flowchartShapes]);
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog
    .getByRole('button', { name: 'Import SVG…', exact: true })
    .click();
  const customGroup = dialog.getByRole('checkbox', {
    name: 'Select all Custom shapes',
    exact: true,
  });
  await customGroup.check();
  await flowchart.uncheck();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => host.library().toolbar).toEqual([custom.id]);
});
test('legend import selects the returned shape, previews it, and saves a reusable type', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'New type', exact: true }).click();
  await page
    .getByRole('button', { name: 'Add New Type', exact: true })
    .dblclick();
  await page.getByLabel('Type name', { exact: true }).fill('Badge');
  await page.getByLabel('Type name', { exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Type shape', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Select shape' })
    .getByRole('button', { name: 'Import custom SVG…' })
    .click();
  await expect(
    page
      .getByRole('button', { name: 'Type shape', exact: true })
      .locator('img'),
  ).toHaveAttribute('src', /^data:image\/svg\+xml,/);
  await expect
    .poll(() => host.legend().catalog.types[0]?.style.shape)
    .toBe(custom.id);
  await expect(
    page.getByRole('button', { name: 'Add Badge', exact: true }).locator('img'),
  ).toHaveAttribute('src', /^data:image\/svg\+xml,/);
});
test('custom imports work on objects, preserve proportions and recolour after settings changes', async ({
  page,
}) => {
  const host = await fixture(page);
  await page
    .getByRole('toolbar')
    .getByRole('button', { name: 'Rectangle', exact: true })
    .click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 250, y: 250 } });
  const id = host.board().nodes[0].id;
  await page.getByTestId(`rf__node-${id}`).click();
  await openSelectionProperties(page);
  await page.getByRole('button', { name: 'Object shape', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Select shape' })
    .getByRole('button', { name: 'Import custom SVG…' })
    .click();
  await expect
    .poll(() => host.board().layout.objects[id].shape)
    .toBe(custom.id);
  const image = page.getByTestId(`rf__node-${id}`).locator('.object-shape');
  await expect(image).toHaveCSS('object-fit', 'contain');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog.getByRole('button', { name: 'Edit shape Custom badge' }).click();
  const form = page.getByRole('form', { name: 'Custom shape settings' });
  await form.getByLabel('Colours').selectOption('single');
  await form.getByLabel('Preserve proportions').uncheck();
  await form.getByLabel('Text inset (%)', { exact: true }).fill('20');
  await form
    .getByRole('button', { name: 'Save shape settings', exact: true })
    .click();
  await expect.poll(() => host.library().shapes[0].textInset).toBe(20);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(image).toHaveCSS('object-fit', 'fill');
  const source = decodeURIComponent(
    (await image.getAttribute('src'))!.split(',')[1],
  );
  expect(source).toContain('fill="#dcdcaa"');
  expect(source).not.toContain('#ff0000');
  await expect(
    page.getByTestId(`rf__node-${id}`).locator('.object-content'),
  ).toHaveAttribute('style', /inset: 20%/);
});
test('missing custom assets retain visible objects with a recovery label', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.missing();
  await expect(
    page.getByText('Missing custom shape', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Missing asset', { exact: true })).toBeVisible();
});

test('shape trigger shows an outline and the picker shows colour and visual selection supports keyboard dismissal', async ({
  page,
}) => {
  const host = await fixture(page);
  await page
    .getByRole('toolbar')
    .getByRole('button', { name: 'Rectangle', exact: true })
    .click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 250, y: 250 } });
  const id = host.board().nodes[0].id;
  await page.getByTestId(`rf__node-${id}`).click();
  await openSelectionProperties(page);
  await page
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  const preview = page.getByRole('button', {
    name: 'Object shape',
    exact: true,
  });
  await page.getByRole('button', { name: 'Function', exact: true }).click();
  await expect(preview.locator('rect')).toHaveAttribute('fill', 'none');
  await preview.click();
  const dialog = page.getByRole('dialog', { name: 'Select shape' });
  await expect(
    dialog.getByRole('button', { name: 'Rectangle', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    dialog
      .getByRole('button', { name: 'Diamond', exact: true })
      .locator('polygon'),
  ).toHaveAttribute('fill', '#dcdcaa');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(preview).toBeFocused();
  expect(host.board().layout.objects[id].shape).toBe('rectangle');
  await preview.press('Enter');
  await dialog.getByRole('button', { name: 'Diamond', exact: true }).click();
  await expect(preview.locator('polygon')).toHaveAttribute('fill', 'none');
  await expect
    .poll(() => host.board().layout.objects[id].shape)
    .toBe('diamond');
  await page.getByRole('button', { name: 'New type', exact: true }).click();
  await page
    .getByRole('button', { name: 'Add New Type', exact: true })
    .dblclick();
  const typePreview = page.getByRole('button', {
    name: 'Type shape',
    exact: true,
  });
  const editor = page.getByRole('dialog', { name: 'Type editor' });
  await expect(typePreview.locator('polygon')).toHaveAttribute('fill', 'none');
  await typePreview.click();
  await dialog.getByRole('button', { name: 'Ellipse', exact: true }).click();
  await expect(typePreview.locator('ellipse')).toHaveAttribute('fill', 'none');
  await expect(editor).toBeVisible();
});

test('a delayed close event cannot dismiss a reopened shape picker', async ({
  page,
}) => {
  const host = await fixture(page);
  const preview = page.getByRole('button', {
    name: 'Object shape',
    exact: true,
  });
  await page
    .getByRole('toolbar')
    .getByRole('button', { name: 'Rectangle', exact: true })
    .click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 250, y: 250 } });
  await page.getByTestId(`rf__node-${host.board().nodes[0].id}`).click();
  await openSelectionProperties(page);
  await preview.click();
  const dialog = page.getByRole('dialog', {
    name: 'Select shape',
    includeHidden: true,
  });
  await expect(dialog).toBeVisible();
  // Hold the native close notification until after reopening, making the
  // browser's asynchronous close-event ordering deterministic.
  await dialog.evaluate((element) => {
    element.addEventListener(
      'close',
      (event) => {
        event.stopImmediatePropagation();
        element.setAttribute('data-close-deferred', 'true');
      },
      { capture: true, once: true },
    );
  });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveAttribute('data-close-deferred', 'true');
  await expect(preview).toBeFocused();
  await preview.press('Enter');
  await expect(dialog).toBeVisible();
  await dialog.dispatchEvent('close', { bubbles: false });
  await expect(dialog).toBeVisible();
  await expect(preview).toHaveAttribute('aria-expanded', 'true');
  await dialog.getByRole('button', { name: 'Diamond', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(preview).toHaveAttribute('aria-expanded', 'false');
  await preview.press('Enter');
  await expect(dialog).toBeVisible();
  // A genuine native close must still synchronize the React state.
  await dialog.evaluate((element: HTMLDialogElement) => element.close());
  await expect(preview).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog).not.toBeVisible();
});

test('the first shape and its preview use the current Function palette colour', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.evaluate(
    (colours) => {
      document.body.style.setProperty(
        '--vscode-symbolIcon-functionForeground',
        '#ff0000',
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { type: 'syntaxColours', colours },
        }),
      );
    },
    { ...defaultSyntaxColours(), function: '#c08020' },
  );
  await page
    .getByRole('toolbar')
    .getByRole('button', { name: 'Rectangle', exact: true })
    .click();
  const pane = page.locator('.react-flow__pane');
  await pane.hover({ position: { x: 400, y: 350 } });
  await expect(page.locator('.drop-preview .object-shape rect')).toHaveCSS(
    'fill',
    'rgb(192, 128, 32)',
  );
  await pane.click({ position: { x: 400, y: 350 } });
  await expect.poll(() => host.board().nodes.length).toBe(1);
  const id = host.board().nodes[0].id;
  expect(host.board().layout.objects[id].fill).toBe('function');
  await expect(
    page.getByTestId(`rf__node-${id}`).locator('.object-shape rect'),
  ).toHaveCSS('fill', 'rgb(192, 128, 32)');
});

test('new shapes remember the latest selected colour after deselection and colour edits', async ({
  page,
}) => {
  const host = await fixture(page);
  const draw = async (name: string, x: number, y: number) => {
    const count = host.board().nodes.length;
    await page
      .getByRole('toolbar')
      .getByRole('button', { name, exact: true })
      .click();
    await page.locator('.react-flow__pane').click({ position: { x, y } });
    await expect.poll(() => host.board().nodes.length).toBe(count + 1);
    return host.board().nodes.at(-1)!.id;
  };
  const first = await draw('Rectangle', 100, 250);
  expect(host.board().layout.objects[first].fill).toBe('function');
  await page.getByTestId(`rf__node-${first}`).click();
  await openSelectionProperties(page);
  await page
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await page.getByRole('button', { name: 'Function', exact: true }).click();
  await expect
    .poll(() => host.board().layout.objects[first].fill)
    .toBe('function');
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 700, y: 550 } });
  const second = await draw('Sticky note', 400, 150);
  expect(host.board().layout.objects[second].fill).toBe('function');
  await page.getByTestId(`rf__node-${second}`).click();
  await openSelectionProperties(page);
  await page
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await page.getByRole('button', { name: 'Type / Class', exact: true }).click();
  await expect
    .poll(() => host.board().layout.objects[second].fill)
    .toBe('type');
  // Shift-select the earlier object: selection order must win over board order.
  await page.getByTestId(`rf__node-${first}`).click({ modifiers: ['Shift'] });
  const third = await draw('Ellipse', 700, 150);
  expect(host.board().layout.objects[third].fill).toBe('function');
  await page.getByTestId(`rf__node-${second}`).click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 700, y: 550 } });
  await page
    .getByRole('toolbar')
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  await page
    .locator('.react-flow__pane')
    .hover({ position: { x: 400, y: 400 } });
  await expect(page.locator('.drop-preview')).toBeVisible();
  const fourth = await draw('Text', 400, 400);
  expect(host.board().layout.objects[fourth]).toMatchObject({
    fill: '#e4e4e7',
    color: '#e4e4e7',
  });
});

test('Settings keeps Close and Save visible and discards drafts with No on the left', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await close.click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await dialog.getByLabel('Grid width', { exact: true }).fill('35');
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog.getByRole('button', { name: 'Flowchart preset' }).click();
  await expect(close).toBeInViewport();
  await expect(save).toBeInViewport();
  await dialog.locator('.settings-content').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(close).toBeInViewport();
  await expect(save).toBeInViewport();
  await close.click();
  const prompt = dialog.getByRole('alertdialog', { name: 'Save changes?' });
  await expect(prompt.getByRole('button')).toHaveText(['No', 'Yes']);
  const no = await prompt
    .getByRole('button', { name: 'No', exact: true })
    .boundingBox();
  const yes = await prompt
    .getByRole('button', { name: 'Yes', exact: true })
    .boundingBox();
  expect(no!.x).toBeLessThan(yes!.x);
  await prompt.getByRole('button', { name: 'No', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(host.library().toolbar).toEqual(basicShapes);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(dialog.getByLabel('Grid width', { exact: true })).toHaveValue(
    '20',
  );
});

test('Settings Yes saves all edited sections before closing, and Save leaves settings open', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  await dialog.getByLabel('Grid width', { exact: true }).fill('30');
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog.getByRole('button', { name: 'Flowchart preset' }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(host.gridWidth()).toBe(30);
  expect(host.library().toolbar).toEqual(flowchartShapes);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await dialog.getByLabel('Grid width', { exact: true }).fill('40');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => host.gridWidth()).toBe(40);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('Settings validates every draft before saving or closing', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog.getByRole('button', { name: 'Flowchart preset' }).click();
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await dialog.getByLabel('Grid width', { exact: true }).fill('0');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText(
    'whole number from 1 to 200',
  );
  expect(host.library().toolbar).toEqual(basicShapes);
  await expect(dialog).toBeVisible();
});

test('Settings preserves drafts after a host save error and allows retry', async ({
  page,
}) => {
  const host = await fixture(page);
  host.rejectNextSave();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog.getByRole('button', { name: 'Flowchart preset' }).click();
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await dialog.getByLabel('Grid width', { exact: true }).fill('40');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(
    dialog.locator('.settings-footer').getByRole('alert'),
  ).toContainText('Try again');
  await expect(dialog.getByLabel('Grid width', { exact: true })).toHaveValue(
    '40',
  );
  expect(host.library().toolbar).toEqual(basicShapes);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(host.library().toolbar).toEqual(flowchartShapes);
  expect(host.gridWidth()).toBe(40);
});

test('Settings saves pending custom-shape edits before closing', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog
    .getByRole('button', { name: 'Import SVG…', exact: true })
    .click();
  await page.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog.getByRole('button', { name: 'Edit shape Custom badge' }).click();
  const form = dialog.getByRole('form', { name: 'Custom shape settings' });
  await form.getByLabel('Name', { exact: true }).fill('Updated badge');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(host.library().shapes[0].name).toBe('Updated badge');
});

test('Settings detects grid-only drafts and discards them on No', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  await dialog.getByLabel('Grid width', { exact: true }).fill('40');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.getByRole('button', { name: 'No', exact: true }).click();
  expect(host.gridWidth()).toBe(20);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(dialog.getByLabel('Grid width', { exact: true })).toHaveValue(
    '20',
  );
  await dialog.getByLabel('Grid width', { exact: true }).fill('0');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('whole number');
  expect(host.gridWidth()).toBe(20);
});

test('Settings tabs support keyboard navigation and keep display drafts until Save', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = structuredClone(host.board());
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  const general = dialog.getByRole('tab', { name: 'General', exact: true });
  const ui = dialog.getByRole('tab', { name: 'UI', exact: true });
  const hotkeys = dialog.getByRole('tab', { name: 'Hotkeys', exact: true });
  await expect(general).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.getByRole('tabpanel')).toHaveCount(1);
  await general.focus();
  await page.keyboard.press('ArrowRight');
  await expect(ui).toBeFocused();
  await dialog.getByLabel('Show Legend', { exact: true }).uncheck();
  await dialog
    .getByLabel('Bundle overlapping connections', { exact: true })
    .uncheck();
  await expect(
    page.getByRole('region', { name: 'Legend', exact: true }),
  ).toHaveCount(1);
  await page.keyboard.press('Tab');
  await hotkeys.click();
  await expect(dialog.getByLabel('Show Legend', { exact: true })).toBeHidden();
  await hotkeys.press('Home');
  await expect(general).toBeFocused();
  await general.press('End');
  await expect(hotkeys).toBeFocused();
  await hotkeys.press('ArrowLeft');
  await expect(ui).toBeFocused();
  await ui.click();
  await expect(
    dialog.getByLabel('Show Legend', { exact: true }),
  ).not.toBeChecked();
  await general.click();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Legend', exact: true }),
  ).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await ui.click();
  await expect(
    dialog.getByLabel('Show Legend', { exact: true }),
  ).not.toBeChecked();
  await expect(
    dialog.getByLabel('Bundle overlapping connections', { exact: true }),
  ).not.toBeChecked();
  await dialog.getByLabel('Show Legend', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Legend', exact: true }),
  ).toHaveCount(1);
  expect(host.board()).toEqual(before);
});
