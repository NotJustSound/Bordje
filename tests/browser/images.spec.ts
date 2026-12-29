import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import {
  allObjects,
  applyOperation,
  createBoard,
  defaultVisual,
  type Board,
} from '../../src/board/model';
import {
  imageAssetsDirectory,
  initialImageFrame,
  type ImageAssetsState,
} from '../../src/board/images/assets';
import { emptyCatalog } from '../../src/board/legend/types';
import {
  parseClientMessage,
  type HostMessage,
} from '../../src/board/protocol/messages';
import {
  inspectImage,
  requireDecodedImage,
} from '../../src/host/images/image-codec';

async function fixture(
  page: Page,
  initialBoard?: Board,
  viewport?: { x: number; y: number; zoom: number },
) {
  let board = initialBoard ?? createBoard(randomUUID(), 'Image examples'),
    revision = 1;
  let source = 'sample.png';
  const assets: ImageAssetsState = {};
  const undo: Board[] = [],
    redo: Board[] = [],
    errors: string[] = [];
  const messages: unknown[] = [];
  const pending = new Map<
    string,
    {
      operationId: string;
      position: { x: number; y: number };
      bytes: Buffer;
      info: ReturnType<typeof inspectImage>;
    }
  >();
  page.on('pageerror', (error) => errors.push(error.message));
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
      missing: [],
      legend: { catalog: emptyCatalog(), revision: 'images' },
      imageAssets: assets,
      uiPreferences: { showLegend: false, bundleConnections: true },
    });
  await page.exposeFunction('hostMessage', async (value: unknown) => {
    messages.push(value);
    const message = parseClientMessage(value);
    if (message.type === 'ready') {
      await state();
      return;
    }
    if (message.type === 'undo' || message.type === 'redo') {
      const from = message.type === 'undo' ? undo : redo,
        to = message.type === 'undo' ? redo : undo;
      if (from.length) {
        to.push(structuredClone(board));
        board = from.pop()!;
        revision++;
        await state();
      }
      return;
    }
    if (message.type === 'imageDecoded') {
      const request = pending.get(message.token);
      if (!request) return;
      pending.delete(message.token);
      if (message.error) {
        await post({
          type: 'result',
          operationId: request.operationId,
          error: message.error,
        });
        return;
      }
      requireDecodedImage(request.info, message.width!, message.height!);
      const id = randomUUID(),
        relative = `${imageAssetsDirectory}/${randomUUID()}.${request.info.extension}`;
      assets[relative] = {
        src: `data:${request.info.mime};base64,${request.bytes.toString('base64')}`,
      };
      undo.push(structuredClone(board));
      redo.length = 0;
      board = applyOperation(board, {
        type: 'addObject',
        node: { id, text: '', image: relative },
        visual: {
          ...defaultVisual(request.position),
          ...initialImageFrame(
            message.width!,
            message.height!,
            request.position,
          ),
        },
      });
      revision++;
      await state();
      await post({
        type: 'result',
        operationId: request.operationId,
        focusId: id,
      });
      return;
    }
    if (message.type !== 'intent') return;
    if (message.intent.type === 'importImage') {
      const bytes = message.intent.clipboardBytes
          ? Buffer.from(message.intent.clipboardBytes)
          : await readFile(`src/test/fixtures/images/${source}`),
        info = inspectImage(bytes),
        token = randomUUID();
      pending.set(token, {
        operationId: message.operationId,
        position: message.intent.position,
        bytes,
        info,
      });
      await post({
        type: 'decodeImage',
        token,
        revision,
        src: `data:${info.mime};base64,${bytes.toString('base64')}`,
      });
      return;
    }
    if (message.intent.type === 'operation') {
      undo.push(structuredClone(board));
      redo.length = 0;
      board = applyOperation(board, message.intent.operation);
      revision++;
      await state();
      await post({ type: 'result', operationId: message.operationId });
    }
  });
  await page.addInitScript((initialViewport) => {
    let state: unknown = initialViewport
      ? { viewport: initialViewport }
      : undefined;
    Object.assign(window, {
      acquireVsCodeApi: () => ({
        getState: () => state,
        setState: (next: unknown) => {
          state = next;
        },
        postMessage: (value: unknown) => {
          void (
            window as unknown as { hostMessage(value: unknown): Promise<void> }
          ).hostMessage(value);
        },
      }),
    });
  }, viewport);
  await page.route('http://localhost:4173/**', async (route) => {
    const name = new URL(route.request().url()).pathname;
    await route.fulfill(
      name === '/'
        ? {
            contentType: 'text/html',
            body: '<!doctype html><html><head><link rel="stylesheet" href="/webview.css"></head><body><div id="root"></div><script src="/webview.js"></script></body></html>',
          }
        : {
            contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript',
            body: await readFile(`dist${name}`),
          },
    );
  });
  await page.goto('http://localhost:4173/');
  await expect(page.getByRole('toolbar')).toContainText(board.name);
  return {
    board: () => board,
    assets,
    errors,
    messages,
    post,
    revision: () => revision,
    import: async (name: string) => {
      source = name;
      await page
        .getByRole('button', { name: 'Import image', exact: true })
        .click();
    },
    refresh: state,
    apply: async (operation: Parameters<typeof applyOperation>[1]) => {
      board = applyOperation(board, operation);
      revision++;
      await state();
    },
  };
}

async function openImageProperties(page: Page) {
  await expect(
    page.getByRole('toolbar', { name: 'Object toolbar' }),
  ).toBeVisible();
}

for (const [name, width, height, transparent] of [
  ['sample.png', 8, 4, true],
  ['sample.jpg', 8, 4, false],
  ['sample.webp', 8, 4, true],
  ['oriented.jpg', 4, 8, false],
] as const) {
  test(`imports ${name} with decoded aspect and transparency`, async ({
    page,
  }) => {
    const host = await fixture(page);
    await host.import(name);
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    const node = host.board().nodes[0],
      image = page.locator('.object-image');
    await expect(image).toHaveCSS('object-fit', 'contain');
    const decoded = await image.evaluate(async (element) => {
      const image = element as HTMLImageElement;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return {
        width: image.naturalWidth,
        height: image.naturalHeight,
        alpha: context.getImageData(6, 2, 1, 1).data[3],
      };
    });
    expect([decoded.width, decoded.height]).toEqual([width, height]);
    if (transparent) {
      expect(decoded.alpha).toBeGreaterThan(0);
      expect(decoded.alpha).toBeLessThan(255);
    }
    const frame = host.board().layout.objects[node.id];
    expect(frame.width / frame.height).toBe(width / height);
    expect(node.file).toBeUndefined();
    expect(node.image).toMatch(/^bordje\.assets\/images\//);
    await openImageProperties(page);
    await expect(
      page.getByRole('toolbar', { name: 'Object toolbar', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('combobox', { name: 'Type', exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Save as new type', exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('combobox', { name: 'Width mode', exact: true }),
    ).toHaveCount(0);
    expect(host.errors).toEqual([]);
  });
}

test('centers imports at narrow and zoomed viewports and caps extreme panoramas', async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const host = await fixture(page);
  await host.import('sample.png');
  await expect(page.locator('.object-image')).toHaveCount(1);
  await page.mouse.move(120, 300);
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(300);
  const canvas = (await page.locator('.canvas').boundingBox())!;
  await host.import('panorama.png');
  await expect(page.locator('.object-image')).toHaveCount(2);
  const node = host.board().nodes[1],
    frame = host.board().layout.objects[node.id],
    box = (await page.getByTestId(`rf__node-${node.id}`).boundingBox())!;
  expect(frame.width).toBe(480);
  expect(frame.height).toBe(40);
  expect(box.x + box.width / 2).toBeCloseTo(canvas.x + canvas.width / 2, 0);
  expect(box.y + box.height / 2).toBeCloseTo(canvas.y + canvas.height / 2, 0);
  expect(host.errors).toEqual([]);
});

test('caption, move, resize, connect, duplicate, nested grouping, delete and Undo retain image assets', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.import('sample.png');
  await expect(page.locator('.object-image')).toHaveCount(1);
  const first = host.board().nodes[0].id,
    reference = host.board().nodes[0].image;
  await openImageProperties(page);
  await page.getByTestId('rf__node-' + first).dblclick();
  const caption = page.getByLabel('Object text', { exact: true });
  await caption.fill('Visual example');
  await caption.press('Tab');
  await expect
    .poll(() => allObjects(host.board()).find((n) => n.id === first)!.text)
    .toBe('Visual example');
  await page.getByLabel('Width settings', { exact: true }).click();
  const input = page.getByLabel('Object width', { exact: true });
  await input.fill('180');
  await input.press('Tab');
  await expect.poll(() => host.board().layout.objects[first].width).toBe(180);
  await page
    .getByRole('button', { name: 'Width settings', exact: true })
    .click();
  const original = structuredClone(host.board().layout.objects[first]);
  const box = (await page.getByTestId(`rf__node-${first}`).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 160,
    box.y + box.height / 2 + 100,
    { steps: 10 },
  );
  await page.mouse.up();
  await expect
    .poll(() => host.board().layout.objects[first].x)
    .toBeGreaterThan(original.x);
  expect(allObjects(host.board()).find((n) => n.id === first)!.image).toBe(
    reference,
  );
  await host.import('sample.webp');
  await expect(page.locator('.object-image')).toHaveCount(2);
  const second = host.board().nodes[1].id;
  await page.getByTestId(`rf__node-${first}`).click();
  const handle = page
    .getByTestId(`rf__node-${first}`)
    .locator('.relationship-handle[data-handleid="left"]');
  const h = (await handle.boundingBox())!,
    target = (await page.getByTestId(`rf__node-${second}`).boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 10 },
  );
  await page.mouse.up();
  await expect.poll(() => host.board().edges.length).toBe(1);
  await page.getByTestId(`rf__node-${first}`).click();
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+d' : 'Control+d',
  );
  await expect(page.locator('.object-image')).toHaveCount(3);
  const beforeAssets = Object.keys(host.assets).sort();
  await page.locator('.canvas').focus();
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+a' : 'Control+a',
  );
  await expect(
    page.getByRole('combobox', { name: 'Type', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('g');
  await expect.poll(() => host.board().nodes[0]?.kind).toBe('group');
  expect(
    allObjects(host.board()).filter((node) => node.image === reference),
  ).toHaveLength(2);
  const innerFrame = host.board().layout.objects[host.board().nodes[0].id];
  await host.apply({
    type: 'addObject',
    node: { id: randomUUID(), text: 'Outer member' },
    visual: defaultVisual({
      x: innerFrame.x + innerFrame.width + 100,
      y: innerFrame.y,
    }),
  });
  expect(host.board().nodes).toHaveLength(2);
  await page.locator('.canvas').focus();
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+a' : 'Control+a',
  );
  await page.keyboard.press('g');
  await expect
    .poll(() =>
      allObjects(host.board()).some(
        (node) =>
          node.kind === 'group' &&
          node.entries?.some((child) => child.kind === 'group'),
      ),
    )
    .toBe(true);
  await page.locator('.canvas').focus();
  await page.keyboard.press(
    process.platform === 'darwin' ? 'Meta+a' : 'Control+a',
  );
  await page.keyboard.press('Delete');
  await expect(page.locator('.object-image')).toHaveCount(0);
  expect(Object.keys(host.assets).sort()).toEqual(beforeAssets);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.object-image')).toHaveCount(3);
  expect(
    allObjects(host.board()).some(
      (node) => node.image === reference && node.text === 'Visual example',
    ),
  ).toBe(true);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.locator('.object-image')).toHaveCount(0);
  expect(Object.keys(host.assets).sort()).toEqual(beforeAssets);
  expect(host.errors).toEqual([]);
});

test('decode rejection is atomic and retry works; missing/corrupt/remote previews recover safely', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.import('decode-invalid.png');
  await expect(page.getByRole('alert')).toBeVisible();
  expect(host.board().nodes).toHaveLength(0);
  expect(Object.keys(host.assets)).toHaveLength(0);
  await host.import('sample.png');
  await expect(page.locator('.object-image')).toHaveCount(1);
  const ref = host.board().nodes[0].image!,
    original = host.assets[ref];
  delete host.assets[ref];
  await host.refresh();
  await expect(
    page.getByRole('img', { name: 'Image unavailable', exact: true }),
  ).toBeVisible();
  host.assets[ref] = { src: 'data:image/png;base64,AAAA' };
  await host.refresh();
  await expect(
    page.getByRole('img', { name: 'Image unavailable', exact: true }),
  ).toBeVisible();
  const remote: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith('https://')) remote.push(request.url());
  });
  host.assets[ref] = { src: 'https://example.com/forbidden.png' };
  await host.refresh();
  await expect(page.locator('.object-image')).toHaveCount(0);
  expect(remote).toEqual([]);
  host.assets[ref] = original;
  await host.refresh();
  await expect(page.locator('.object-image')).toHaveCount(1);
  expect(host.errors).toEqual([]);
});

test('bounded visual inspection includes inline photos without changing the board', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.import('sample.png');
  await expect(page.locator('.object-image')).toHaveCount(1);
  const before = structuredClone(host.board());
  const viewport = await page
    .locator('.react-flow__viewport')
    .getAttribute('style');
  const frame = host.board().layout.objects[host.board().nodes[0].id];
  const requestId = randomUUID();
  await host.post({
    type: 'viewBoard',
    requestId,
    revision: host.revision(),
    plan: {
      bounds: {
        x: frame.x - 10,
        y: frame.y - 10,
        width: frame.width + 20,
        height: frame.height + 20,
      },
      width: 400,
      height: 240,
      scale: 4,
    },
  });
  await expect
    .poll(() =>
      host.messages.find(
        (message) =>
          (message as { type: string; requestId?: string }).type ===
            'boardImage' &&
          (message as { requestId?: string }).requestId === requestId,
      ),
    )
    .toBeTruthy();
  const response = host.messages.find(
    (message) =>
      (message as { type: string; requestId?: string }).type === 'boardImage' &&
      (message as { requestId?: string }).requestId === requestId,
  ) as { data?: string; error?: string };
  expect(response.error).toBeUndefined();
  expect(response.data).toBeTruthy();
  expect(host.board()).toEqual(before);
  expect(
    await page.locator('.react-flow__viewport').getAttribute('style'),
  ).toBe(viewport);
});

function findExport(messages: unknown[]) {
  return messages.find(
    (
      message,
    ): message is {
      intent: { type: 'exportImage'; data: string; format: 'png' | 'jpg' };
    } =>
      typeof message === 'object' &&
      message !== null &&
      'type' in message &&
      message.type === 'intent' &&
      'intent' in message &&
      typeof message.intent === 'object' &&
      message.intent !== null &&
      'type' in message.intent &&
      message.intent.type === 'exportImage',
  );
}

async function openImageExport(page: Page) {
  await page
    .locator('.react-flow__node')
    .first()
    .dispatchEvent('contextmenu', { clientX: 650, clientY: 180 });
  await page
    .getByRole('menuitem', { name: 'Export selection…', exact: true })
    .click();
  return page.getByRole('dialog', { name: 'Export', exact: true });
}

async function exportedPixels(page: Page, data: string, format = 'png') {
  return page.evaluate(
    async ({ data, format }) => {
      const image = new Image();
      image.src = `data:image/${format === 'jpg' ? 'jpeg' : 'png'};base64,${data}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const values = context.getImageData(0, 0, image.width, image.height).data;
      const pixels = {
        corner: [...values.slice(0, 4)],
        red: 0,
        blue: 0,
        height: image.height,
      };
      for (let i = 0; i < values.length; i += 4) {
        if (values[i] > 180 && values[i + 1] < 80 && values[i + 2] < 100)
          pixels.red++;
        if (values[i + 2] > 180 && values[i] < 100 && values[i + 1] < 120)
          pixels.blue++;
      }
      return pixels;
    },
    { data, format },
  );
}

test('exports a transparent PNG selection without overlapping unrelated objects or changing the board', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.import('sample.png');
  await expect(page.locator('.object-image')).toHaveCount(1);
  const original = host.board().nodes[0];
  await host.apply({
    type: 'addObject',
    node: { id: randomUUID(), text: 'Unrelated' },
    visual: {
      ...defaultVisual({ x: 0, y: 0 }),
      ...host.board().layout.objects[original.id],
      color: '#0000ff',
      fill: '#0000ff',
    },
  });
  const before = structuredClone(host.board());
  const viewport = await page
    .locator('.react-flow__viewport')
    .getAttribute('style');
  const dialog = await openImageExport(page);
  await expect(
    dialog.getByRole('combobox', { name: 'Background', exact: true }),
  ).toHaveValue('transparent');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect.poll(() => findExport(host.messages)).toBeTruthy();
  const image = findExport(host.messages)!.intent;
  expect(image.format).toBe('png');
  const pixels = await exportedPixels(page, image.data);
  expect(pixels.corner[3]).toBe(0);
  expect(pixels.red).toBeGreaterThan(100);
  expect(pixels.blue).toBe(0);
  expect(host.board()).toEqual(before);
  expect(
    await page.locator('.react-flow__viewport').getAttribute('style'),
  ).toBe(viewport);
  expect(host.errors).toEqual([]);
});

test('JPG export provides solid background, resolution, quality and board area controls', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.import('sample.png');
  await expect(page.locator('.object-image')).toHaveCount(1);
  await host.apply({
    type: 'addObject',
    node: { id: randomUUID(), text: 'Other' },
    visual: {
      ...defaultVisual({ x: 600, y: 0 }),
      color: '#0000ff',
      fill: '#0000ff',
    },
  });
  const dialog = await openImageExport(page);
  const selectionDimensions = await dialog
    .locator('.image-export-dimensions')
    .innerText();
  await dialog.getByLabel('Export area').selectOption('board');
  expect(await dialog.locator('.image-export-dimensions').innerText()).not.toBe(
    selectionDimensions,
  );
  await dialog.getByLabel('File type').selectOption('jpg');
  await expect(
    dialog.getByRole('combobox', { name: 'Background', exact: true }),
  ).toHaveValue('solid');
  await expect(
    dialog
      .getByRole('combobox', { name: 'Background', exact: true })
      .locator('option[value="transparent"]'),
  ).toHaveAttribute('disabled', '');
  await dialog.getByLabel('Resolution').selectOption('1');
  await dialog.getByLabel('JPG quality').selectOption('0.75');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect.poll(() => findExport(host.messages)).toBeTruthy();
  const image = findExport(host.messages)!.intent;
  const info = inspectImage(Buffer.from(image.data, 'base64'));
  expect(info.extension).toBe('jpg');
  const pixels = await exportedPixels(page, image.data, image.format);
  expect(pixels.corner).toEqual([255, 255, 255, 255]);
  expect(pixels.red).toBeGreaterThan(100);
  expect(pixels.blue).toBeGreaterThan(100);
  expect(host.errors).toEqual([]);
});

test('Copy as PNG writes an actual transparent PNG to the image clipboard', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async (items: ClipboardItem[]) => {
          const blob = await items[0].getType('image/png');
          const reader = new FileReader();
          reader.onload = () => {
            (window as unknown as { copiedPng: string }).copiedPng = String(
              reader.result,
            ).split(',')[1];
          };
          reader.readAsDataURL(blob);
        },
      },
    });
  });
  const host = await fixture(page);
  await host.import('sample.png');
  await expect(page.locator('.object-image')).toHaveCount(1);
  await page
    .locator('.react-flow__node')
    .first()
    .dispatchEvent('contextmenu', { clientX: 650, clientY: 180 });
  await page
    .getByRole('menuitem', { name: 'Copy as PNG', exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { copiedPng?: string }).copiedPng,
      ),
    )
    .toBeTruthy();
  const data = await page.evaluate(
    () => (window as unknown as { copiedPng: string }).copiedPng,
  );
  const pixels = await exportedPixels(page, data);
  expect(pixels.corner[3]).toBe(0);
  expect(pixels.red).toBeGreaterThan(100);
  await expect(page.getByRole('status')).toContainText('PNG copied');
  expect(host.errors).toEqual([]);
});

test('export dialog traps focus and Escape closes without editing or exporting', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.import('sample.png');
  await expect(page.locator('.object-image')).toHaveCount(1);
  const before = structuredClone(host.board());
  const dialog = await openImageExport(page);
  await dialog.getByLabel('File type').focus();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(findExport(host.messages)).toBeUndefined();
  expect(host.board()).toEqual(before);
});

test('Group export includes descendants, routed connectors and detached labels without selection controls', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.import('sample.png');
  await expect(page.locator('.object-image')).toHaveCount(1);
  const first = host.board().nodes[0].id;
  const second = randomUUID();
  const frame = host.board().layout.objects[first];
  await host.apply({
    type: 'addObject',
    node: { id: second, text: 'Child in group' },
    visual: {
      ...defaultVisual({ x: frame.x + 250, y: frame.y }),
      fill: '#0000ff',
    },
  });
  const edge = randomUUID();
  await host.apply({
    type: 'addConnector',
    edge: {
      id: edge,
      source: first,
      target: second,
      label: 'Detached review label',
      direction: 'forward',
    },
    visual: {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      color: '#00ff00',
      labelOffset: { x: 0, y: 350 },
    },
  });
  const group = randomUUID();
  await host.apply({
    type: 'createGroup',
    ids: [first, second],
    groupId: group,
  });
  await expect(page.locator('.connection-label')).toContainText(
    'Detached review label',
  );
  await page.evaluate(() => {
    const serialize = XMLSerializer.prototype.serializeToString;
    XMLSerializer.prototype.serializeToString = function (node) {
      const svg = serialize.call(this, node);
      (window as unknown as { exportMarkup: string }).exportMarkup = svg;
      return svg;
    };
  });
  await page
    .getByTestId(`rf__node-${group}`)
    .dispatchEvent('contextmenu', { clientX: 650, clientY: 180 });
  await page.getByRole('menuitem', { name: 'Export selection…' }).click();
  await page
    .getByRole('dialog', { name: 'Export', exact: true })
    .getByRole('button', { name: 'Export', exact: true })
    .click();
  await expect.poll(() => findExport(host.messages)).toBeTruthy();
  const pixels = await exportedPixels(
    page,
    findExport(host.messages)!.intent.data,
  );
  expect(pixels.red).toBeGreaterThan(100);
  expect(pixels.blue).toBeGreaterThan(100);
  expect(pixels.height).toBeGreaterThan(700);
  const markup = await page.evaluate(() => {
    const xml = new DOMParser().parseFromString(
      (window as unknown as { exportMarkup: string }).exportMarkup,
      'application/xml',
    );
    return {
      nodes: xml.querySelectorAll('.react-flow__node').length,
      edges: xml.querySelectorAll('.react-flow__edge').length,
      label: xml.querySelector('.connection-label')?.textContent,
      controls: xml.querySelectorAll(
        '.selection-resizer, .connector-controls-layer, .react-flow__handle, .selected',
      ).length,
    };
  });
  expect(markup).toEqual({
    nodes: 3,
    edges: 1,
    label: 'Detached review label',
    controls: 0,
  });
  expect(host.errors).toEqual([]);
});

test('paste a screenshot without HTML as a managed image and undo it', async ({
  page,
}) => {
  const host = await fixture(page);
  const png = await page.screenshot({
    clip: { x: 0, y: 0, width: 240, height: 120 },
  });
  await page.locator('.canvas').evaluate((canvas, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    canvas.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, new Uint8Array(png));
  const image = page.locator('.object-image');
  await expect(image).toHaveJSProperty('naturalWidth', 240);
  const node = host.board().nodes[0];
  expect(node.image).toMatch(/^bordje\.assets\/images\/.*\.png$/);
  expect(host.assets[node.image!].src).toBe(
    'data:image/png;base64,' + png.toString('base64'),
  );
  await page.locator('.canvas').focus();
  await page.keyboard.press('Control+z');
  await expect(image).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(image).toHaveJSProperty('naturalHeight', 120);
  expect(host.board().nodes[0].image).toBe(node.image);
  expect(host.errors).toEqual([]);
});

test('paste web images as links, keep native Undo and skip managed import', async ({
  page,
}) => {
  const host = await fixture(page);
  const url = 'https://example.org/photo?id=1&size=2';
  await page.route('https://example.org/**', async (route) => {
    expect(route.request().headers().referer).toBeUndefined();
    await route.fulfill({
      contentType: 'image/png',
      body: await readFile('src/test/fixtures/images/sample.png'),
    });
  });
  await page.locator('.canvas').focus();
  await page.locator('.canvas').evaluate((canvas) => {
    const data = new DataTransfer();
    data.items.add(new File(['pixels'], 'image.png', { type: 'image/png' }));
    data.setData(
      'text/html',
      '<a href="https://example.org/"><img src="https://example.org/photo?id=1&amp;size=2"></a>',
    );
    data.setData('text/plain', 'https://example.org/');
    canvas.dispatchEvent(
      new ClipboardEvent('paste', {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  const image = page.locator('.object-image');
  await expect(image).toHaveJSProperty('naturalWidth', 8);
  const firstNode = host.board().nodes[0];
  expect(firstNode.image).toBe(url);
  const firstFrame = host.board().layout.objects[firstNode.id];
  expect(firstFrame.width).toBe(80);
  expect(firstFrame.height).toBe(40);
  expect(host.assets).toEqual({});
  await page.keyboard.press('Control+z');
  await expect(image).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(image).toHaveAttribute('src', url);
  await page.context().grantPermissions(['clipboard-write', 'clipboard-read']);
  await page.evaluate(() =>
    navigator.clipboard.writeText('https://example.org/direct.png'),
  );
  await page.locator('.canvas').focus();
  await page.keyboard.press('Control+v');
  await expect(image).toHaveCount(2);
  const secondNode = host.board().nodes[1];
  expect(secondNode.image).toBe('https://example.org/direct.png');
  const secondFrame = host.board().layout.objects[secondNode.id];
  expect(secondFrame.width).toBe(80);
  expect(secondFrame.height).toBe(40);
  expect(host.errors).toEqual([]);
});

test('pasted web images start at decoded or HTML fallback aspect ratio and can be resized freely', async ({
  page,
}) => {
  const host = await fixture(page);
  const portraitUrl = 'https://example.org/portrait.jpg';
  const brokenHtmlUrl = 'https://example.org/broken-html.png';
  const brokenPlainUrl = 'https://example.org/broken-plain.png';
  await page.route('https://example.org/**', async (route) => {
    expect(route.request().headers().referer).toBeUndefined();
    const url = route.request().url();
    if (url === portraitUrl) {
      await route.fulfill({
        contentType: 'image/jpeg',
        body: await readFile('src/test/fixtures/images/oriented.jpg'),
      });
      return;
    }
    await route.abort();
  });
  const pasteHtml = async (html: string) => {
    await page.locator('.canvas').focus();
    await page.locator('.canvas').evaluate((canvas, markup) => {
      const data = new DataTransfer();
      data.setData('text/html', markup);
      canvas.dispatchEvent(
        new ClipboardEvent('paste', {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, html);
  };
  await pasteHtml(`<img src="${portraitUrl}" width="900" height="300">`);
  await expect.poll(() => host.board().nodes.length).toBe(1);
  const portraitNode = host.board().nodes[0];
  const portraitFrame = host.board().layout.objects[portraitNode.id];
  expect(portraitFrame.width).toBe(40);
  expect(portraitFrame.height).toBe(80);
  await expect(
    page.locator(`[data-id="${portraitNode.id}"] .object-image`),
  ).toHaveJSProperty('naturalHeight', 8);

  // User remains free to change aspect ratio after insertion.
  await host.apply({
    type: 'updateVisual',
    id: portraitNode.id,
    changes: { width: 160, height: 60 },
  });
  expect(host.board().layout.objects[portraitNode.id]).toMatchObject({
    width: 160,
    height: 60,
  });

  // Broken HTML <img> falls back to HTML width/height aspect ratio.
  const undoButton = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undoButton).toBeEnabled();
  await pasteHtml(`<img src="${brokenHtmlUrl}" width="600" height="900">`);
  await expect.poll(() => host.board().nodes.length).toBe(2);
  const brokenHtmlNode = host.board().nodes[1];
  const brokenHtmlFrame = host.board().layout.objects[brokenHtmlNode.id];
  expect(brokenHtmlFrame.width / brokenHtmlFrame.height).toBeCloseTo(2 / 3, 5);
  expect(brokenHtmlFrame.height).toBe(320);
  await expect(page.locator(`[data-id="${brokenHtmlNode.id}"]`)).toBeVisible();
  await expect(undoButton).toBeEnabled();
  await expect(page.locator(`[data-id="${brokenHtmlNode.id}"]`)).toBeVisible();
  await expect(undoButton).toBeEnabled();

  // Broken plain URL with no dimensions falls back to 320x200 and remains undoable.
  await page.locator('.canvas').focus();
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
  }, brokenPlainUrl);
  await expect.poll(() => host.board().nodes.length).toBe(3);
  const brokenPlainNode = host.board().nodes[2];
  expect(host.board().layout.objects[brokenPlainNode.id]).toMatchObject({
    width: 320,
    height: 200,
  });
  await expect(page.locator(`[data-id="${brokenPlainNode.id}"]`)).toBeVisible();
  await expect(undoButton).toBeEnabled();
  await page.locator('.canvas').focus();
  await expect(page.locator(`[data-id="${brokenPlainNode.id}"]`)).toBeVisible();
  await expect(undoButton).toBeEnabled();
  await page.locator('.canvas').focus();
  await page.keyboard.press('Control+z');
  await expect.poll(() => host.board().nodes.length).toBe(2);
  expect(host.errors).toEqual([]);
});

test('saved web images load automatically on entering the viewport and broken links remain editable', async ({
  page,
}) => {
  const visibleUrl = 'https://example.org/visible.png';
  const offscreenUrl = 'https://example.org/offscreen.png';
  const missingUrl = 'https://example.org/missing.png';
  const requested: string[] = [];
  await page.route('https://example.org/**', async (route) => {
    const url = route.request().url();
    requested.push(url);
    expect(route.request().headers().referer).toBeUndefined();
    if (url === missingUrl) {
      await route.abort();
      return;
    }
    await route.fulfill({
      contentType: 'image/png',
      body: await readFile('src/test/fixtures/images/sample.png'),
    });
  });
  let initialBoard = createBoard(randomUUID(), 'Saved web images');
  const visibleId = randomUUID();
  const offscreenId = randomUUID();
  const missingId = randomUUID();
  initialBoard = applyOperation(initialBoard, {
    type: 'addObject',
    node: { id: visibleId, text: '', image: visibleUrl },
    visual: {
      ...defaultVisual({ x: 80, y: 80 }),
      widthMode: 'fixed',
      heightMode: 'fixed',
    },
  });
  initialBoard = applyOperation(initialBoard, {
    type: 'addObject',
    node: { id: offscreenId, text: '', image: offscreenUrl },
    visual: {
      ...defaultVisual({ x: 3600, y: 80 }),
      widthMode: 'fixed',
      heightMode: 'fixed',
    },
  });
  initialBoard = applyOperation(initialBoard, {
    type: 'addObject',
    node: { id: missingId, text: '', image: missingUrl },
    visual: {
      ...defaultVisual({ x: 80, y: 320 }),
      widthMode: 'fixed',
      heightMode: 'fixed',
    },
  });
  const host = await fixture(page, initialBoard, { x: 0, y: 0, zoom: 1 });
  await expect(
    page.getByRole('button', { name: /Load image from/i }),
  ).toHaveCount(0);
  await expect(
    page.locator(`[data-id="${visibleId}"] .object-image`),
  ).toHaveJSProperty('naturalWidth', 8);
  await expect(
    page.locator(`[data-id="${missingId}"]`).getByText('Image unavailable'),
  ).toBeVisible();
  expect(requested).toContain(visibleUrl);
  expect(requested).toContain(missingUrl);
  expect(requested).not.toContain(offscreenUrl);
  await expect(
    page.locator(`[data-id="${offscreenId}"] .object-image`),
  ).toHaveCount(0);

  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await expect(
    page.locator(`[data-id="${offscreenId}"] .object-image`),
  ).toHaveJSProperty('naturalWidth', 8);
  expect(requested).toContain(offscreenUrl);

  await host.apply({
    type: 'updateObject',
    id: missingId,
    changes: { text: 'Caption on broken link' },
  });
  await expect(
    page.locator(`[data-id="${missingId}"] .object-text`),
  ).toContainText('Caption on broken link');
  expect(host.errors).toEqual([]);
});

test('Copy as PNG and PNG/JPG exports render web images including offscreen items', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        write: async (items: ClipboardItem[]) => {
          const blob = await items[0].getType('image/png');
          const reader = new FileReader();
          reader.onload = () => {
            (window as unknown as { copiedPng: string }).copiedPng = String(
              reader.result,
            ).split(',')[1];
          };
          reader.readAsDataURL(blob);
        },
      },
    });
  });
  const corsUrl = 'https://example.org/red-cors.png';
  const offscreenCorsUrl = 'https://example.org/offscreen-cors.png';
  const nonCorsUrl = 'https://restricted.example/no-cors.png';
  const requested: string[] = [];
  await page.route('https://example.org/**', async (route) => {
    requested.push(route.request().url());
    await route.fulfill({
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: await readFile('src/test/fixtures/images/sample.png'),
    });
  });
  await page.route(nonCorsUrl, async (route) => {
    requested.push(route.request().url());
    await route.fulfill({
      contentType: 'image/png',
      body: await readFile('src/test/fixtures/images/sample.png'),
    });
  });
  let initialBoard = createBoard(randomUUID(), 'Export web images');
  const visibleId = randomUUID();
  const offscreenId = randomUUID();
  const nonCorsId = randomUUID();
  initialBoard = applyOperation(initialBoard, {
    type: 'addObject',
    node: { id: visibleId, text: '', image: corsUrl },
    visual: {
      ...defaultVisual({ x: 80, y: 80 }),
      width: 160,
      height: 100,
      widthMode: 'fixed',
      heightMode: 'fixed',
    },
  });
  initialBoard = applyOperation(initialBoard, {
    type: 'addObject',
    node: { id: nonCorsId, text: '', image: nonCorsUrl },
    visual: {
      ...defaultVisual({ x: 280, y: 80 }),
      width: 160,
      height: 100,
      widthMode: 'fixed',
      heightMode: 'fixed',
    },
  });
  initialBoard = applyOperation(initialBoard, {
    type: 'addObject',
    node: { id: offscreenId, text: '', image: offscreenCorsUrl },
    visual: {
      ...defaultVisual({ x: 2600, y: 80 }),
      width: 160,
      height: 100,
      widthMode: 'fixed',
      heightMode: 'fixed',
    },
  });
  const host = await fixture(page, initialBoard, { x: 0, y: 0, zoom: 1 });
  await expect(
    page.locator(`[data-id="${visibleId}"] .object-image`),
  ).toHaveJSProperty('naturalWidth', 8);
  await expect(
    page.locator(`[data-id="${nonCorsId}"] .object-image`),
  ).toHaveJSProperty('naturalWidth', 8);
  expect(requested).not.toContain(offscreenCorsUrl);

  await page
    .locator(`[data-id="${visibleId}"]`)
    .dispatchEvent('contextmenu', { clientX: 140, clientY: 120 });
  await page
    .getByRole('menuitem', { name: 'Copy as PNG', exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { copiedPng?: string }).copiedPng,
      ),
    )
    .toBeTruthy();
  const copiedData = await page.evaluate(
    () => (window as unknown as { copiedPng: string }).copiedPng,
  );
  const copiedPixels = await exportedPixels(page, copiedData);
  expect(copiedPixels.corner[3]).toBe(0);
  expect(copiedPixels.red).toBeGreaterThan(100);
  expect(requested).not.toContain(offscreenCorsUrl);

  await page
    .locator(`[data-id="${visibleId}"]`)
    .dispatchEvent('contextmenu', { clientX: 140, clientY: 120 });
  await page
    .getByRole('menuitem', { name: 'Export selection…', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await dialog.getByLabel('Export area').selectOption('board');
  await dialog.getByLabel('File type').selectOption('jpg');
  await dialog.getByLabel('Resolution').selectOption('1');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect.poll(() => findExport(host.messages)).toBeTruthy();
  expect(requested).toContain(offscreenCorsUrl);
  const exported = findExport(host.messages)!.intent;
  expect(exported.format).toBe('jpg');
  const jpgPixels = await exportedPixels(page, exported.data, 'jpg');
  expect(jpgPixels.red).toBeGreaterThan(200);
  expect(host.errors).toEqual([]);
});
