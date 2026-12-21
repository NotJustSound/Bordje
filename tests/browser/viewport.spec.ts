import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  createBoard,
  defaultVisual,
  type ConnectorVisual,
} from '../../src/board/model';
import { fixture } from './canvas.helpers';

function scene() {
  const board = createBoard(randomUUID(), 'Movement system');
  function add(text: string, x: number, y: number) {
    const id = randomUUID();
    board.nodes.push({ id, text });
    board.layout.objects[id] = {
      ...defaultVisual({ x, y }),
      width: 140,
      height: 80,
      widthMode: 'fixed',
      heightMode: 'fixed',
    };
    return id;
  }
  function connect(
    source: string,
    target: string,
    label: string,
    visual: Partial<ConnectorVisual> = {},
  ) {
    const id = randomUUID();
    board.edges.push({ id, source, target, label, direction: 'forward' });
    board.layout.connectors[id] = {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      ...visual,
    };
    return id;
  }
  for (let i = 0; i < 200; i++)
    add('Far ' + i, 2100 + (i % 20) * 160, Math.floor(i / 20) * 100);
  const local = add('Selected', 600, 450);
  const far = add('Reveal', 1800, 450);
  board.nodes.find((node) => node.id === far)!.file = 'src/reveal.ts';
  board.layout.objects[far].fill = '#ff0000';
  const loop = connect(far, far, 'Loop', { targetSide: 'right' });
  const a = add('Left', -800, 1300),
    b = add('Right', 1800, 1300);
  const crossing = connect(a, b, '', {
    bendPoints: [
      { x: -400, y: 1340 },
      { x: -400, y: 260 },
      { x: 1600, y: 260 },
      { x: 1600, y: 1340 },
    ],
  });
  const peer = connect(a, b, '', {
    bendPoints: board.layout.connectors[crossing].bendPoints,
  });
  const label = connect(a, b, 'Detached', {
    routing: 'straight',
    labelOffset: { x: 0, y: -960 },
  });
  const overflow = add('Overflow\n'.repeat(100), 950, -390);
  const group = randomUUID();
  board.nodes.push({
    id: group,
    text: 'Frame',
    kind: 'group',
    entries: [{ id: randomUUID(), text: 'Child' }],
  });
  board.layout.objects[group] = {
    ...defaultVisual({ x: -500, y: 550 }, 'group'),
    width: 1000,
    height: 150,
  };
  board.layout.objects[board.nodes.at(-1)!.entries![0].id] = defaultVisual({
    x: 280,
    y: 590,
  });
  return { board, local, far, loop, crossing, peer, label, overflow, group };
}

test('culling preserves crossing bundles, detached labels, overflow, frames and selection during rapid pan', async ({
  page,
}) => {
  const { board, local, far, loop, crossing, peer, label, overflow, group } =
    scene();
  await fixture(page, true, board, { x: 0, y: 0, zoom: 1 });
  const object = (id: string) => page.locator(`[data-id="${id}"] .object`);
  const path = (id: string) =>
    page.locator(`[data-id="${id}"] .react-flow__edge-interaction`);
  await expect(object(far)).toHaveCount(0);
  await expect(path(loop)).toHaveCount(0);
  await expect(path(label)).toHaveCount(0);
  await expect(page.getByText('Detached', { exact: true })).toBeInViewport();
  await expect(object(overflow).locator('.object-text')).toBeInViewport();
  await expect(object(group)).toBeInViewport();
  await expect(page.getByText('Child', { exact: true })).toBeInViewport();
  await expect(path(crossing)).toBeInViewport();
  await expect(path(peer)).toBeInViewport();
  const original = await path(crossing).getAttribute('d');
  await object(local).click();
  async function pan(from: number, to: number) {
    await page.mouse.move(from, 400);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(to, 400, { steps: 2 });
    await page.mouse.up({ button: 'middle' });
  }
  await pan(1200, 100);
  await expect(object(far)).toBeInViewport();
  await expect(object(far).locator('.file-link')).toHaveAttribute(
    'title',
    'src/reveal.ts',
  );
  await expect(object(far)).toHaveCSS('width', '140px');
  await expect(path(loop)).toBeInViewport();
  await expect(object(local)).toHaveClass(/selected/);
  await expect(path(crossing)).toHaveAttribute('d', original!);
  await pan(1200, 100);
  await expect(path(crossing)).toHaveCount(0);
  await pan(100, 1200);
  await pan(100, 1200);
  await expect(path(crossing)).toHaveAttribute('d', original!);
  await expect(object(far)).toHaveCount(0);
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await expect(object(far)).toBeInViewport();
  await expect(path(loop)).toBeInViewport();
});

test('zooming away keeps an inline draft mounted', async ({ page }) => {
  const { board, local } = scene();
  await fixture(page, true, board, { x: 0, y: 0, zoom: 1 });
  const article = page.locator(`[data-id="${local}"] .object`);
  await article.dblclick();
  const input = article.locator('textarea');
  await input.fill('Draft in progress');
  await page.mouse.move(300, 140);
  await page.mouse.wheel(0, -1200);
  await expect(article).not.toBeInViewport();
  await expect(input).toHaveValue('Draft in progress');
  await input.press('Escape');
});

test('scoped inspection includes culled artwork and restores the viewport', async ({
  page,
}) => {
  const { board, far } = scene();
  const host = await fixture(page, true, board, { x: 0, y: 0, zoom: 1 });
  const article = page.locator(`[data-id="${far}"] .object`);
  await expect(article).toHaveCount(0);
  const requestId = randomUUID();
  await host.post({
    type: 'viewBoard',
    requestId,
    revision: 1,
    plan: {
      width: 140,
      height: 80,
      scale: 1,
      bounds: { x: 1800, y: 450, width: 140, height: 80 },
    },
  });
  const response = () =>
    host.messages.find(
      (m) => (m as { requestId?: string }).requestId === requestId,
    ) as { data?: string; error?: string } | undefined;
  await expect.poll(response).toBeTruthy();
  expect(response()?.error).toBeUndefined();
  expect(
    await page.evaluate(async (data) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(20, 20, 1, 1).data];
    }, response()!.data),
  ).toEqual([255, 0, 0, 255]);
  await expect(article).toHaveCount(0);
});

for (const area of ['selection', 'board']) {
  test(`${area} export includes offscreen group entries and restores culling`, async ({
    page,
  }) => {
    const board = createBoard(randomUUID(), 'Movement system');
    const group = randomUUID(),
      child = randomUUID();
    board.nodes.push({
      id: group,
      text: '',
      kind: 'group',
      entries: [{ id: child, text: '' }],
    });
    board.layout.objects[group] = {
      ...defaultVisual({ x: 300, y: 300 }, 'group'),
      width: 1800,
      height: 200,
    };
    board.layout.objects[child] = {
      ...defaultVisual({ x: 1800, y: 350 }),
      width: 140,
      height: 80,
      fill: '#ff0000',
    };
    for (let i = 0; i < 200; i++) {
      const id = randomUUID();
      board.nodes.push({ id, text: '' });
      board.layout.objects[id] = {
        ...defaultVisual({
          x: 2200 + (i % 20) * 45,
          y: 200 + Math.floor(i / 20) * 45,
        }),
        width: 40,
        height: 40,
      };
    }
    const host = await fixture(page, true, board, { x: 0, y: 0, zoom: 1 });
    const article = page.locator(`[data-id="${child}"] .object`);
    await expect(article).toHaveCount(0);
    await page
      .locator(`[data-id="${group}"]`)
      .dispatchEvent('contextmenu', { clientX: 550, clientY: 360 });
    await page.getByRole('menuitem', { name: 'Export selection…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    await dialog.getByLabel('Export area').selectOption(area);
    await dialog.getByLabel('Resolution').selectOption('1');
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    const exported = () =>
      host.messages.find(
        (m) =>
          (m as { intent?: { type: string } }).intent?.type === 'exportImage',
      ) as { intent: { data: string } } | undefined;
    await expect.poll(() => !!exported()).toBe(true);
    const image = await page.evaluate(async (data) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
      return {
        width: img.width,
        red: pixels.some(
          (v, i) =>
            i % 4 === 0 &&
            v === 255 &&
            pixels[i + 1] === 0 &&
            pixels[i + 2] === 0,
        ),
      };
    }, exported()!.intent.data);
    expect(image.red).toBe(true);
    expect(image.width > 2000).toBe(area === 'board');
    await expect(article).toHaveCount(0);
  });
}
