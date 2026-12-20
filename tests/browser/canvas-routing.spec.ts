import { test, expect, type Locator } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { connectorGap } from '../../src/board/layout/routing';
import { createBoard, defaultVisual, allObjects } from '../../src/board/model';
import { parseClientMessage } from '../../src/board/protocol/messages';
import {
  fixture,
  connectorControls,
  card,
  connect,
  openSelectionProperties,
  dragObject,
} from './canvas.helpers';

test('nearby automatic elbow connections share a lane and follow object movement', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (let i = 0; i < ids.length; i++) {
    await host.apply({
      type: 'addObject',
      node: { id: ids[i], text: `Lane ${i}` },
      visual: {
        ...defaultVisual({ x: i % 2 ? 500 : 80, y: i < 2 ? 150 : 210 }),
        width: i % 2 ? 180 : i < 2 ? 180 : 192,
        height: 100,
      },
    });
    // Wait for node measurement before the simulated host sends another board.
    await expect(page.getByTestId(`rf__node-${ids[i]}`)).toBeVisible();
  }
  await page.getByTestId(`rf__node-${ids[1]}`).click();
  const edgeIds = [randomUUID(), randomUUID()];
  for (let i = 0; i < 2; i++) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id: edgeIds[i],
        source: ids[i * 2],
        target: ids[i * 2 + 1],
        label: '',
        direction: 'forward',
      },
      visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
    });
    await expect(page.getByTestId(`rf__edge-${edgeIds[i]}`)).toBeAttached();
  }
  // Different endpoint widths put the default vertical lanes six units apart.
  await host.apply({
    type: 'transform',
    items: [
      { id: ids[1], x: 500, y: 350, width: 180, height: 100 },
      { id: ids[3], x: 500, y: 410, width: 180, height: 100 },
    ],
  });
  const lanes = async () => {
    const paths = await Promise.all(
      edgeIds.map((id) =>
        page
          .getByTestId(`rf__edge-${id}`)
          .locator('.react-flow__edge-path')
          .getAttribute('data-display-path'),
      ),
    );
    return paths.map((path) => {
      const points = Array.from(
        (path ?? '').matchAll(/[ML]\s*(-?[\d.e+]+)[ ,]+(-?[\d.e+]+)/gi),
        (match) => ({ x: Number(match[1]), y: Number(match[2]) }),
      );
      return points
        .filter(
          (a, i) =>
            i > 0 &&
            a.x === points[i - 1].x &&
            Math.abs(a.y - points[i - 1].y) > 100,
        )
        .map((p) => p.x);
    });
  };
  await expect
    .poll(async () => (await lanes()).flat().sort())
    .toEqual([378, 380]);
  expect(
    host.getBoard().layout.connectors[edgeIds[1]].bendPoints,
  ).toBeUndefined();
  await host.apply({
    type: 'transform',
    items: [{ id: ids[2], x: 140, y: 210, width: 192, height: 100 }],
  });
  await expect.poll(lanes).toEqual([[380], [416]]);
});

for (const orientation of ['vertical', 'horizontal'] as const) {
  test(`custom ${orientation} segments snap to other connections with guides and undo`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const peer = randomUUID(),
      id = randomUUID();
    const bends = (lane: number) =>
      orientation === 'vertical'
        ? [
            { x: lane, y: 210 },
            { x: lane, y: 330 },
          ]
        : [
            { x: 330, y: 210 },
            { x: 330, y: lane },
            { x: 430, y: lane },
            { x: 430, y: 210 },
          ];
    const target = orientation === 'vertical' ? 360 : 330;
    for (const [edgeId, lane] of [
      [peer, target],
      [id, target + 60],
    ] as const) {
      await host.apply({
        type: 'addConnector',
        edge: {
          id: edgeId,
          source: host.data,
          target: host.system,
          label: '',
          direction: 'forward',
        },
        visual: {
          routing: 'elbow',
          sourceSide: 'right',
          targetSide: 'left',
          bendPoints: bends(lane),
        },
      });
      await expect(page.getByTestId(`rf__edge-${edgeId}`)).toBeAttached();
    }
    const edge = page.getByTestId(`rf__edge-${id}`);
    const path = edge.locator('.react-flow__edge-path');
    const screen = (x: number, y: number) =>
      path.evaluate(
        (element, point) => {
          const matrix = (element as SVGPathElement).getScreenCTM()!;
          return {
            x: matrix.a * point.x + matrix.e,
            y: matrix.d * point.y + matrix.f,
          };
        },
        { x, y },
      );
    const click = await screen(
      orientation === 'vertical' ? target + 60 : 380,
      orientation === 'horizontal' ? target + 60 : 270,
    );
    await page.mouse.click(click.x, click.y);
    for (const zoomOut of [false, true]) {
      if (zoomOut) await page.getByRole('button', { name: 'Zoom out' }).click();
      const originalBends = structuredClone(
        host.getBoard().layout.connectors[id].bendPoints,
      );
      const handle = connectorControls(page, id)
        .getByRole('button', { name: `Move ${orientation} connector segment` })
        .first();
      const bounds = (await handle.boundingBox())!;
      await page.mouse.move(
        bounds.x + bounds.width / 2,
        bounds.y + bounds.height / 2,
      );
      await page.mouse.down();
      const destination = await screen(
        orientation === 'vertical' ? target + 4 : 380,
        orientation === 'horizontal' ? target + 4 : 270,
      );
      await page.mouse.move(destination.x, destination.y, { steps: 5 });
      await expect(edge.locator('.connector-alignment-guide')).toBeAttached();
      expect(host.getBoard().layout.connectors[id].bendPoints).toEqual(
        originalBends,
      );
      const free = await screen(
        orientation === 'vertical' ? target + 20 : 380,
        orientation === 'horizontal' ? target + 20 : 270,
      );
      await page.mouse.move(free.x, free.y);
      await expect(edge.locator('.connector-alignment-guide')).toHaveCount(0);
      await page.mouse.move(destination.x, destination.y);
      await expect(edge.locator('.connector-alignment-guide')).toBeAttached();
      await page.mouse.up();
      await expect(edge.locator('.connector-alignment-guide')).toHaveCount(0);
      await expect
        .poll(() => host.getBoard().layout.connectors[id].bendPoints)
        .not.toEqual(originalBends);
      const axis = orientation === 'vertical' ? 'x' : 'y';
      expect(
        host
          .getBoard()
          .layout.connectors[id].bendPoints!.some((p) => p[axis] === target),
      ).toBe(true);
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect
        .poll(() => host.getBoard().layout.connectors[id].bendPoints)
        .toEqual(originalBends);
      await expect
        .poll(async () => {
          const route = await path.getAttribute('data-display-path');
          return Array.from(
            (route ?? '').matchAll(/[ML]\s*(-?[\d.e+]+)[ ,]+(-?[\d.e+]+)/gi),
            (match) => ({ x: Number(match[1]), y: Number(match[2]) }),
          ).some((point) => point[axis] === target + 60);
        })
        .toBe(true);
      // Escaping a second snapped gesture restores the route without an edit.
      const next = (await handle.boundingBox())!;
      await page.mouse.move(next.x + next.width / 2, next.y + next.height / 2);
      await page.mouse.down();
      const currentDestination = await screen(
        orientation === 'vertical' ? target + 4 : 380,
        orientation === 'horizontal' ? target + 4 : 270,
      );
      await page.mouse.move(currentDestination.x, currentDestination.y);
      await expect(edge.locator('.connector-alignment-guide')).toBeAttached();
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect
        .poll(() => host.getBoard().layout.connectors[id].bendPoints)
        .toEqual(originalBends);
      await expect(edge.locator('.connector-alignment-guide')).toHaveCount(0);
    }
  });
}

test('all four connection anchors survive selection, resize, host refresh and Undo', async ({
  page,
}) => {
  const board = createBoard(randomUUID(), 'Movement system');
  const source = randomUUID();
  board.nodes.push({ id: source, text: 'Centre' });
  board.layout.objects[source] = defaultVisual({ x: 400, y: 300 });
  for (const [sourceSide, targetSide, x, y] of [
    ['top', 'bottom', 400, 60],
    ['right', 'left', 760, 300],
    ['bottom', 'top', 400, 540],
    ['left', 'right', 40, 300],
  ] as const) {
    const id = randomUUID(),
      target = randomUUID();
    board.nodes.push({ id: target, text: sourceSide });
    board.layout.objects[target] = defaultVisual({ x, y });
    board.edges.push({ id, source, target, label: '', direction: 'forward' });
    board.layout.connectors[id] = {
      routing: 'straight',
      sourceSide,
      targetSide,
    };
  }
  const host = await fixture(page, true, board);
  const centre = page.getByTestId(`rf__node-${source}`);
  const anchors = (id: string) => {
    const { x, y, width, height } = host.getBoard().layout.objects[id];
    return {
      top: [x + width / 2, y - connectorGap],
      right: [x + width + connectorGap, y + height / 2],
      bottom: [x + width / 2, y + height + connectorGap],
      left: [x - connectorGap, y + height / 2],
    };
  };
  const checkAnchors = async () => {
    for (const { id, target } of board.edges) {
      const { sourceSide, targetSide } = board.layout.connectors[id];
      const path = page
        .getByTestId(`rf__edge-${id}`)
        .locator('.react-flow__edge-interaction');
      await expect
        .poll(() =>
          path.evaluate((element: SVGPathElement) =>
            [0, element.getTotalLength()].map((distance) => {
              const { x, y } = element.getPointAtLength(distance);
              return [Math.round(x), Math.round(y)];
            }),
          ),
        )
        .toEqual([anchors(source)[sourceSide], anchors(target)[targetSide]]);
    }
  };

  await checkAnchors();
  await expect(page.locator('.connector-controls-layer')).toHaveCount(0);
  await centre.click();
  await expect(centre.locator('.react-flow__handle.active')).toHaveCount(4);
  await checkAnchors();

  const original = host.getBoard().layout.objects[source];
  const corner = centre.locator(
    '.react-flow__resize-control.handle.bottom.right',
  );
  const box = (await corner.boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[source].width)
    .toBeGreaterThan(original.width);
  await checkAnchors();

  const edge = page.getByTestId(`rf__edge-${board.edges[0].id}`);
  await edge.dispatchEvent('click');
  await expect(page.locator('.connector-controls-layer')).toHaveCount(1);
  await expect(centre.locator('.react-flow__handle.active')).toHaveCount(0);
  await host.externalText(source, 'Refreshed');
  await expect(card(page, 'Refreshed')).toBeVisible();
  await checkAnchors();

  await edge.dispatchEvent('dblclick');
  const editor = page.getByLabel('Connection text', { exact: true });
  await expect(editor).toBeFocused();
  await expect(page.locator('.connector-controls-layer')).toHaveCount(0);
  await editor.press('Escape');
  await expect(page.locator('.connector-controls-layer')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[source])
    .toEqual(original);
  await checkAnchors();
});

test('consecutive host refreshes keep connected nodes initialized', async ({
  page,
}) => {
  const host = await fixture(page);
  const ids: string[] = [];
  for (let i = 0; i < 12; i++) {
    await host.apply({
      type: 'transform',
      items: [
        { id: host.data, x: 80 + (i % 2) * 20, y: 150 },
        { id: host.system, x: 500, y: 150 + (i % 3) * 20 },
      ],
    });
    const id = randomUUID();
    ids.push(id);
    await host.apply({
      type: 'addConnector',
      edge: {
        id,
        source: host.data,
        target: host.system,
        label: '',
        direction: 'forward',
      },
      visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
    });
    await expect(page.locator('.react-flow__edge')).toHaveCount(ids.length);
    for (const edge of ids)
      await expect(
        page.getByTestId(`rf__edge-${edge}`).locator('.react-flow__edge-path'),
      ).toHaveAttribute('d', /^M/);
  }
  expect(host.getBoard().edges.map((edge) => edge.id)).toEqual(ids);
});

test('manual segment snapping uses the rendered automatic connection lane', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await host.apply({
    type: 'transform',
    items: [{ id: host.system, x: 500, y: 350 }],
  });
  const peer = randomUUID(),
    id = randomUUID();
  for (const edgeId of [peer, id]) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id: edgeId,
        source: host.data,
        target: host.system,
        label: '',
        direction: 'forward',
      },
      visual: {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
        ...(edgeId === id
          ? {
              bendPoints: [
                { x: 450, y: 210 },
                { x: 450, y: 410 },
              ],
            }
          : {}),
      },
    });
    await expect(page.getByTestId(`rf__edge-${edgeId}`)).toBeAttached();
  }
  const edge = page.getByTestId(`rf__edge-${id}`);
  const path = edge.locator('.react-flow__edge-path');
  const screen = (x: number, y: number) =>
    path.evaluate(
      (element, point) => {
        const matrix = (element as SVGPathElement).getScreenCTM()!;
        return {
          x: matrix.a * point.x + matrix.e,
          y: matrix.d * point.y + matrix.f,
        };
      },
      { x, y },
    );
  const click = await screen(450, 310);
  await page.mouse.click(click.x, click.y);
  const handle = connectorControls(page, id)
    .getByRole('button', { name: 'Move vertical connector segment' })
    .first();
  const bounds = (await handle.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
  const destination = await screen(394, 310);
  await page.mouse.move(destination.x, destination.y, { steps: 5 });
  await expect(edge.locator('.connector-alignment-guide')).toBeAttached();
  await page.mouse.up();
  await expect
    .poll(() =>
      host
        .getBoard()
        .layout.connectors[id].bendPoints?.some(
          (p) => Math.abs(p.x - 390) < 0.01,
        ),
    )
    .toBe(true);
  expect(host.getBoard().layout.connectors[peer].bendPoints).toBeUndefined();
});

test('cleans a selection or the whole board and supports undo', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = structuredClone(host.getBoard());
  const first = before.nodes[0].id,
    outside = before.nodes[1].id;
  await page.getByTestId(`rf__node-${first}`).click();
  await page.getByLabel('Clean selection', { exact: true }).click();
  const control = page.getByRole('combobox', {
    name: 'Clean layout direction',
  });
  await expect(control).toContainText('Clean selection');
  await expect(
    page.getByRole('button', { name: 'Copy board edit prompt', exact: true }),
  ).toHaveCount(0);
  await expect(control).toBeEnabled();
  expect(host.getBoard()).toEqual(before);
  await control.selectOption('down');
  await expect
    .poll(() =>
      host.messages.some((value) => {
        const message = parseClientMessage(value);
        return (
          message.type === 'intent' && message.intent.type === 'cleanLayout'
        );
      }),
    )
    .toBe(true);
  await expect(control).toBeEnabled();
  expect(host.getBoard().layout.objects[outside]).toEqual(
    before.layout.objects[outside],
  );
  await page.getByLabel('Clean selection', { exact: true }).click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 800, y: 20 } });
  await page.getByLabel('Clean board', { exact: true }).click();
  await expect(control).toContainText('Clean board');
  const beforeFull = structuredClone(host.getBoard());
  await control.selectOption('right');
  await expect
    .poll(() => host.getBoard().layout)
    .not.toEqual(beforeFull.layout);
  const arranged = structuredClone(host.getBoard());
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(beforeFull);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(arranged);
});

for (const mode of ['hugging', 'nested group'] as const) {
  test(`Clean board moves a ${mode} together and supports undo/redo`, async ({
    page,
  }) => {
    const host = await fixture(page, true);
    const members: string[] = [];
    for (let i = 0; i < 4; i++) {
      const id = randomUUID();
      members.push(id);
      await host.apply({
        type: 'addObject',
        node: { id, text: `Cluster ${i}` },
        visual: {
          ...defaultVisual({ x: 300 + i * 160, y: 300 }),
          width: 160,
          height: 100,
        },
      });
    }
    if (mode === 'nested group') {
      const inner = randomUUID(),
        outer = randomUUID();
      await host.apply({
        type: 'createGroup',
        ids: members.slice(0, 2),
        groupId: inner,
      });
      await host.apply({
        type: 'createGroup',
        ids: [inner, ...members.slice(2)],
        groupId: outer,
      });
      members.push(inner, outer);
    }
    for (let i = 0; i < 3; i++) {
      const id = randomUUID(),
        edgeId = randomUUID();
      await host.apply({
        type: 'addObject',
        node: { id, text: `Predecessor ${i}` },
        visual: {
          ...defaultVisual({ x: 40, y: 30 + i * 120 }),
          width: 120,
          height: 80,
        },
      });
      await host.apply({
        type: 'addConnector',
        edge: {
          id: edgeId,
          source: id,
          target: members[i],
          label: '',
          direction: 'forward',
        },
        visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
      });
    }
    const before = structuredClone(host.getBoard());
    await page.getByLabel('Clean board', { exact: true }).click();
    await page
      .getByRole('combobox', { name: 'Clean layout direction' })
      .selectOption('down');
    await expect.poll(() => host.getBoard().layout).not.toEqual(before.layout);
    const after = structuredClone(host.getBoard());
    const first = members[0];
    const dx = after.layout.objects[first].x - before.layout.objects[first].x;
    const dy = after.layout.objects[first].y - before.layout.objects[first].y;
    expect(dx !== 0 || dy !== 0).toBe(true);
    for (const id of members) {
      expect(after.layout.objects[id]).toEqual({
        ...before.layout.objects[id],
        x: before.layout.objects[id].x + dx,
        y: before.layout.objects[id].y + dy,
      });
      await expect(page.getByTestId(`rf__node-${id}`)).toBeAttached();
    }
    expect(after.nodes).toEqual(before.nodes);
    expect(after.edges).toEqual(before.edges);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(before);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(after);
  });
}

test('box-selected aligned connections move together, reset and undo', async ({
  page,
}) => {
  const host = await fixture(page);
  const ids = [randomUUID(), randomUUID()];
  for (const id of ids) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id,
        source: host.data,
        target: host.system,
        label: '',
        direction: 'forward',
      },
      visual: {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
        bendPoints: [
          { x: 370, y: 210 },
          { x: 370, y: 330 },
          { x: 430, y: 330 },
          { x: 430, y: 210 },
        ],
      },
    });
  }
  const edge = page.getByTestId(`rf__edge-${ids[0]}`);
  const screen = (x: number, y: number) =>
    edge.locator('.react-flow__edge-path').evaluate(
      (element, point) => {
        const p = new DOMPoint(point.x, point.y).matrixTransform(
          (element as SVGPathElement).getScreenCTM()!,
        );
        return { x: p.x, y: p.y };
      },
      { x, y },
    );
  const a = await screen(385, 310),
    b = await screen(415, 350);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  for (const id of ids)
    await expect(page.getByTestId(`rf__edge-${id}`)).toHaveClass(/selected/);
  const handles = connectorControls(page, ids[0]).getByRole('button', {
    name: 'Move horizontal connector segment',
  });
  const center = await screen(400, 330);
  const boxes = await Promise.all(
    (await handles.all()).map((handle) => handle.boundingBox()),
  );
  const handleIndex = boxes.findIndex(
    (box) => box && Math.abs(box.y + box.height / 2 - center.y) < 2,
  );
  const handle = handles.nth(handleIndex);
  await expect(handle).toBeVisible();
  const bounds = (await handle.boundingBox())!;
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 50, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.connectors[ids[0]].bendPoints)
    .not.toEqual([
      { x: 370, y: 210 },
      { x: 370, y: 330 },
      { x: 430, y: 330 },
      { x: 430, y: 210 },
    ]);
  expect(host.getBoard().layout.connectors[ids[0]].bendPoints).toEqual(
    host.getBoard().layout.connectors[ids[1]].bendPoints,
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[ids[0]].bendPoints?.[1].y)
    .toBe(330);
  const beforeCancel = structuredClone(host.getBoard());
  await expect(handle).toBeVisible();
  const cancelBounds = (await handle.boundingBox())!;
  const cancelX = cancelBounds.x + cancelBounds.width / 2;
  const cancelY = cancelBounds.y + cancelBounds.height / 2;
  await page.mouse.move(cancelX, cancelY);
  await page.mouse.down();
  await page.mouse.move(cancelX, cancelY + 35, { steps: 8 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(host.getBoard()).toEqual(beforeCancel);
  // Escape also clears selection; select both routes again before the menu.
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  for (const id of ids)
    await expect(page.getByTestId(`rf__edge-${id}`)).toHaveClass(/selected/);
  const point = await screen(400, 330);
  await edge.dispatchEvent('contextmenu', {
    clientX: point.x,
    clientY: point.y,
  });
  await page.getByRole('menuitem', { name: 'Reset Position' }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[ids[0]].bendPoints)
    .toBeUndefined();
  expect(host.getBoard().layout.connectors[ids[1]].bendPoints).toBeUndefined();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[ids[0]].bendPoints)
    .toBeDefined();
});

test('connector handles double-click to reset without editing text', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  const id = host.getBoard().edges[0].id;
  await host.apply({
    type: 'updateConnectorVisual',
    id,
    changes: {
      bendPoints: [
        { x: 370, y: 210 },
        { x: 370, y: 330 },
        { x: 430, y: 330 },
        { x: 430, y: 210 },
      ],
    },
  });
  const edge = page.getByTestId(`rf__edge-${id}`);
  await edge.dispatchEvent('click');
  const before = structuredClone(host.getBoard());
  await connectorControls(page, id)
    .getByRole('button', { name: 'Move horizontal connector segment' })
    .first()
    .dblclick();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].bendPoints)
    .toBeUndefined();
  await expect(page.getByLabel('Connection text', { exact: true })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
});

// Example of a test that seems unececairy to me.
test('object icon mixed state ignores missing icon representations', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.apply({
    type: 'updateVisual',
    id: host.data,
    changes: { icon: null },
  });
  await host.apply({
    type: 'updateVisual',
    id: host.system,
    changes: { icon: '' },
  });
  await card(page, 'Player data').click();
  await card(page, 'Movement system').click({ modifiers: ['Shift'] });
  await openSelectionProperties(page);

  const icon = page
    .getByRole('toolbar', { name: 'Object toolbar' })
    .getByRole('button', { name: 'Icon', exact: true });
  await expect(icon).not.toHaveAttribute('data-mixed', 'true');

  await host.apply({
    type: 'updateVisual',
    id: host.system,
    changes: { icon: '⚙' },
  });
  await expect(icon).toHaveAttribute('data-mixed', 'true');
});

test('connection names stay above resting content and below selected connectors', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  const id = host.getBoard().edges[0].id;
  await host.apply({
    type: 'updateConnector',
    id,
    changes: { label: 'Front label' },
  });
  await host.apply({
    type: 'updateConnectorVisual',
    id,
    changes: { routing: 'straight' },
  });
  const top = randomUUID(),
    bottom = randomUUID(),
    crossing = randomUUID();
  for (const [objectId, y] of [
    [top, -50],
    [bottom, 350],
  ] as const) {
    await host.apply({
      type: 'addObject',
      node: { id: objectId, text: '' },
      visual: { ...defaultVisual({ x: 290, y }), width: 200 },
    });
    await expect(page.getByTestId(`rf__node-${objectId}`)).toBeVisible();
  }
  await host.apply({
    type: 'addConnector',
    edge: {
      id: crossing,
      source: top,
      target: bottom,
      label: '',
      direction: 'forward',
    },
    visual: { routing: 'straight', sourceSide: 'bottom', targetSide: 'top' },
  });
  const label = page.locator(
    `[data-connection-id="${id}"] .react-flow__edge-textwrapper`,
  );
  const assertInFront = async () => {
    await expect
      .poll(() =>
        label.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return element.contains(
            document.elementFromPoint(
              bounds.x + bounds.width / 2,
              bounds.y + bounds.height / 2,
            ),
          );
        }),
      )
      .toBe(true);
  };
  await assertInFront();
  const path = page
    .getByTestId(`rf__edge-${crossing}`)
    .locator('.react-flow__edge-path');
  const point = await path.evaluate((element) => {
    const path = element as SVGPathElement;
    const point = path
      .getPointAtLength(path.getTotalLength() * 0.2)
      .matrixTransform(path.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(point.x, point.y);
  await expect(page.getByTestId(`rf__edge-${crossing}`)).toHaveClass(
    /selected/,
  );
  await expect
    .poll(() =>
      label.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return document
          .elementFromPoint(
            bounds.x + bounds.width / 2,
            bounds.y + bounds.height / 2,
          )
          ?.closest('.react-flow__edge')
          ?.getAttribute('data-id');
      }),
    )
    .toBe(crossing);
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 900, y: 600 } });
  await assertInFront();
  await host.apply({
    type: 'addObject',
    node: { id: randomUUID(), text: 'Foreground object' },
    visual: { ...defaultVisual({ x: 290, y: 150 }), width: 200, zIndex: 100 },
  });
  await expect(card(page, 'Foreground object')).toBeVisible();
  await assertInFront();
  await label.dblclick();
  await expect(page.getByLabel('Connection text', { exact: true })).toHaveValue(
    'Front label',
  );
});

test('connection names drag along straight and elbow routes with undo and cancellation', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  const id = host.getBoard().edges[0].id;
  await host.apply({
    type: 'updateConnector',
    id,
    changes: { label: 'draggable name' },
  });
  const edge = page.getByTestId(`rf__edge-${id}`);
  for (const routing of ['straight', 'elbow'] as const) {
    await host.apply({
      type: 'updateConnectorVisual',
      id,
      changes: { routing, labelPosition: 0.25 },
    });
    const before = structuredClone(host.getBoard());
    const label = page.locator(
      `[data-connection-id="${id}"] .react-flow__edge-textwrapper`,
    );
    await expect
      .poll(async () => {
        const expected = await edge
          .locator('.connection-arrow-path')
          .evaluate((element) => {
            const path = element as SVGPathElement;
            const point = path
              .getPointAtLength(path.getTotalLength() * 0.25)
              .matrixTransform(path.getScreenCTM()!);
            return { x: point.x, y: point.y };
          });
        const bounds = await label.boundingBox();
        return bounds
          ? Math.hypot(
              bounds.x + bounds.width / 2 - expected.x,
              bounds.y + bounds.height / 2 - expected.y,
            )
          : Infinity;
      })
      .toBeLessThan(2);
    const box = (await label.boundingBox())!;
    const target = await edge
      .locator('.connection-arrow-path')
      .evaluate((element) => {
        const path = element as SVGPathElement;
        const point = path
          .getPointAtLength(path.getTotalLength() * 0.8)
          .matrixTransform(path.getScreenCTM()!);
        return { x: point.x, y: point.y };
      });
    const drag = async () => {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x, target.y, { steps: 8 });
    };
    await drag();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(host.getBoard()).toEqual(before);
    await drag();
    await page.mouse.up();
    await expect
      .poll(() => host.getBoard().layout.connectors[id].labelPosition)
      .toBeCloseTo(0.8, 1);
    const after = structuredClone(host.getBoard());
    expect(after.edges).toEqual(before.edges);
    expect(after.layout.objects).toEqual(before.layout.objects);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(before);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(after);
    await label.dblclick();
    const input = page.getByLabel('Connection text', { exact: true });
    await expect(input).toHaveValue('draggable name');
    await input.press('Escape');
  }
});

test('moving a box reroutes untouched connections while preserving manual bends', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.apply({
    type: 'transform',
    items: [{ id: host.system, x: 500, y: 330 }],
  });
  const automatic = randomUUID(),
    manual = randomUUID();
  await host.apply({
    type: 'addConnector',
    edge: {
      id: automatic,
      source: host.data,
      target: host.system,
      label: '',
      direction: 'forward',
    },
    visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
  });
  const path = page
    .getByTestId(`rf__edge-${automatic}`)
    .locator('.react-flow__edge-path');
  await expect(path).toBeAttached();
  const route = Array.from(
    (await path.getAttribute('data-display-path'))!.matchAll(
      /[ML]\s*(-?[\d.e+]+)[ ,]+(-?[\d.e+]+)/gi,
    ),
    (match) => ({ x: Number(match[1]), y: Number(match[2]) }),
  );
  await host.apply({
    type: 'addConnector',
    edge: {
      id: manual,
      source: host.data,
      target: host.system,
      label: '',
      direction: 'forward',
    },
    visual: {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      bendPoints: route.slice(2, -2),
    },
  });
  // Editing meaning, appearance, and label placement must not pin the route.
  await host.apply({
    type: 'updateConnector',
    id: automatic,
    changes: { label: 'Still automatic', direction: 'both' },
  });
  await host.apply({
    type: 'updateConnectorVisual',
    id: automatic,
    changes: {
      color: '#ff8800',
      lineStyle: 'dotted',
      strokeWidth: 4,
      labelPosition: 0.3,
      labelOffset: { x: 0, y: -45 },
    },
  });
  const before = structuredClone(host.getBoard());
  const originalRoute = await path.getAttribute('data-routing-path');
  await dragObject(page, 'Movement system', 120, 60);
  await expect(path).not.toHaveAttribute('data-routing-path', originalRoute!);
  const preview = await path.getAttribute('data-routing-path');
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.system].x)
    .not.toBe(500);
  expect(host.getBoard().layout.connectors[automatic]).toEqual(
    before.layout.connectors[automatic],
  );
  await expect(path).toHaveAttribute('data-routing-path', preview!);
  const bends = host.getBoard().layout.connectors[manual].bendPoints!;
  expect(bends).toHaveLength(2);
  expect(bends[0].x).toBe(bends[1].x);
  expect(bends[0].x).toBe(route[2].x);
  expect(bends[1].y).toBe(host.getBoard().layout.objects[host.system].y + 60);
  const moved = structuredClone(host.getBoard());
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(moved);
  await card(page, 'Movement system').click();
  await page.locator('.canvas').focus();
  await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(() => host.getBoard().layout.objects[host.system].x)
    .toBe(moved.layout.objects[host.system].x + 20);
  expect(host.getBoard().layout.connectors[automatic]).toEqual(
    before.layout.connectors[automatic],
  );
  await expect(path).not.toHaveAttribute('data-routing-path', preview!);
});

test('moving selected automatic fan-out lanes keeps every preview and saved section orthogonal', async ({
  page,
}) => {
  const host = await fixture(page);
  const lower = randomUUID();
  await host.apply({
    type: 'transform',
    items: [{ id: host.system, x: 500, y: 30 }],
  });
  await host.apply({
    type: 'addObject',
    node: { id: lower, text: 'Lower control' },
    visual: defaultVisual({ x: 500, y: 330 }),
  });
  // Let the new endpoint finish measuring before sending its connections.
  await card(page, 'Lower control').click();
  const ids = [randomUUID(), randomUUID()];
  for (const [index, target] of [host.system, lower].entries()) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id: ids[index],
        source: host.data,
        target,
        label: '',
        direction: 'forward',
      },
      visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
    });
    await expect(page.getByTestId(`rf__edge-${ids[index]}`)).toBeAttached();
  }
  const edge = page.getByTestId(`rf__edge-${ids[0]}`);
  const screen = (x: number, y: number) =>
    edge.locator('.react-flow__edge-path').evaluate(
      (element, p) => {
        const point = new DOMPoint(p.x, p.y).matrixTransform(
          (element as SVGPathElement).getScreenCTM()!,
        );
        return { x: point.x, y: point.y };
      },
      { x, y },
    );
  const first = await screen(310, 50),
    last = await screen(480, 470);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(last.x, last.y, { steps: 8 });
  await page.mouse.up();
  for (const id of ids)
    await expect(page.getByTestId(`rf__edge-${id}`)).toHaveClass(/selected/);
  const handle = connectorControls(page, ids[0])
    .getByRole('button', { name: 'Move horizontal connector segment' })
    .first();
  await expect(handle).toBeVisible();
  const bounds = (await handle.boundingBox())!;
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2;
  const orthogonal = async () =>
    Promise.all(
      ids.map(async (id) => {
        const d = (await page
          .getByTestId(`rf__edge-${id}`)
          .locator('.react-flow__edge-path')
          .getAttribute('data-display-path'))!;
        const points = Array.from(
          d.matchAll(/[ML]\s*(-?[\d.e+]+)[ ,]+(-?[\d.e+]+)/gi),
          (m) => ({ x: Number(m[1]), y: Number(m[2]) }),
        );
        return points.every(
          (p, i) => !i || p.x === points[i - 1].x || p.y === points[i - 1].y,
        );
      }),
    );
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const delta of [50, 120, -40, 180]) {
    await page.mouse.move(x, y + delta, { steps: 8 });
    await expect.poll(orthogonal).toEqual([true, true]);
  }
  await page.mouse.up();
  for (const id of ids)
    await expect
      .poll(() => host.getBoard().layout.connectors[id].bendPoints)
      .toBeDefined();
  await expect.poll(orthogonal).toEqual([true, true]);
  await host.apply({
    type: 'transform',
    items: [{ id: lower, x: 520, y: 360 }],
  });
  await expect.poll(orthogonal).toEqual([true, true]);
});

test('moving a fan-out source keeps its manual straight and bent branches on one shared lane', async ({
  page,
}) => {
  const host = await fixture(page);
  const lower = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: lower, text: 'Lower branch' },
    visual: defaultVisual({ x: 500, y: 330 }),
  });
  const ids = [randomUUID(), randomUUID()];
  for (const [index, target] of [host.system, lower].entries()) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id: ids[index],
        source: host.data,
        target,
        label: '',
        direction: 'forward',
      },
      visual: {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
        ...(index
          ? {
              bendPoints: [
                { x: 390, y: 210 },
                { x: 390, y: 390 },
              ],
            }
          : { bendPoints: [] }),
      },
    });
  }
  const readRoutes = () =>
    Promise.all(
      ids.map(async (id) => {
        const path = page
          .getByTestId(`rf__edge-${id}`)
          .locator('.react-flow__edge-path');
        return Array.from(
          (await path.getAttribute('data-routing-path'))!.matchAll(
            /[ML]\s*(-?[\d.e+]+)[ ,]+(-?[\d.e+]+)/gi,
          ),
          (m) => ({ x: Number(m[1]), y: Number(m[2]) }),
        );
      }),
    );
  const sharedLane = async () =>
    (await readRoutes()).every((points) =>
      points.some(
        (p, i) =>
          i > 0 &&
          p.y === 210 &&
          points[i - 1].y === 210 &&
          Math.min(p.x, points[i - 1].x) < 350 &&
          Math.max(p.x, points[i - 1].x) >= 390,
      ),
    );
  // Wait for measured routes before beginning a drag that must preserve them.
  await expect.poll(sharedLane).toBe(true);
  await dragObject(page, 'Player data', 0, -80);
  await expect.poll(sharedLane).toBe(true);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].y)
    .not.toBe(150);
  await expect.poll(sharedLane).toBe(true);
  const before = (await readRoutes())[1].length;
  for (const dy of [60, -40, 80]) {
    const oldY = host.getBoard().layout.objects[lower].y;
    await dragObject(page, 'Lower branch', 20, dy);
    await expect.poll(sharedLane).toBe(true);
    await page.mouse.up();
    await expect
      .poll(() => host.getBoard().layout.objects[lower].y)
      .not.toBe(oldY);
    await expect.poll(async () => (await readRoutes())[1].length).toBe(before);
    for (const points of await readRoutes())
      expect(
        points.every(
          (p, i) => !i || p.x === points[i - 1].x || p.y === points[i - 1].y,
        ),
      ).toBe(true);
  }
});

test('document refreshes retain visible objects and connections without a new size observation', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const NativeObserver = window.ResizeObserver;
    window.ResizeObserver = class extends NativeObserver {
      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          if (
            !(window as unknown as { pauseMeasurements?: boolean })
              .pauseMeasurements
          )
            callback(entries, observer);
        });
      }
    };
  });
  const host = await fixture(page);
  const id = randomUUID();
  await host.apply({
    type: 'addConnector',
    edge: {
      id,
      source: host.data,
      target: host.system,
      label: '',
      direction: 'forward',
    },
    visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
  });
  const edge = page.getByTestId(`rf__edge-${id}`);
  const source = page.getByTestId(`rf__node-${host.data}`);
  const target = page.getByTestId(`rf__node-${host.system}`);
  await expect(edge).toBeAttached();
  await page.evaluate(() => {
    (window as unknown as { pauseMeasurements?: boolean }).pauseMeasurements =
      true;
  });
  for (let i = 0; i < 5; i++) {
    await host.apply({
      type: 'updateObject',
      id: host.data,
      changes: { comment: `Refresh ${i}` },
    });
    await expect(source).toBeVisible();
    await expect(target).toBeVisible();
    await expect(edge).toBeAttached();
    await host.apply({
      type: 'transform',
      items: [{ id: host.system, x: 500, y: 180 + 20 * i }],
    });
    await expect(source).toBeVisible();
    await expect(target).toBeVisible();
    await expect(edge).toBeAttached();
  }
  await page.evaluate(() => {
    (window as unknown as { pauseMeasurements?: boolean }).pauseMeasurements =
      false;
  });
  await host.apply({
    type: 'transform',
    items: [{ id: host.data, x: 80, y: 150, width: 240, height: 160 }],
  });
  await expect(source).toBeVisible();
  await expect(edge).toBeAttached();
  await expect
    .poll(
      async () =>
        (await source.boundingBox())!.width /
        (await target.boundingBox())!.width,
    )
    .toBeCloseTo(1.2);
});

test('near-zero connector coordinates survive a canvas drag', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.apply({
    type: 'transform',
    items: [{ id: host.data, x: 80, y: -59.99999999999994 }],
  });
  const id = randomUUID();
  await host.apply({
    type: 'addConnector',
    edge: {
      id,
      source: host.data,
      target: host.system,
      label: '',
      direction: 'forward',
    },
    visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
  });
  const path = page
    .getByTestId(`rf__edge-${id}`)
    .locator('.react-flow__edge-path');
  await expect(path).toHaveAttribute('data-routing-path', /e-14/);
  await expect(path).not.toHaveAttribute('data-display-path', /NaN/);
  const node = page.getByTestId(`rf__node-${host.data}`);
  const box = (await node.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 40,
    box.y + box.height / 2 + 40,
    { steps: 6 },
  );
  await expect(path).not.toHaveAttribute('data-routing-path', /NaN/);
  await expect(path).not.toHaveAttribute('data-display-path', /NaN/);
  await page.mouse.up();
});

test('straightened manual bundles remain orthogonal when either object moves', async ({
  page,
}) => {
  const host = await fixture(page);
  const ids = [randomUUID(), randomUUID()];
  for (const id of ids) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id,
        source: host.data,
        target: host.system,
        label: '',
        direction: 'forward',
      },
      visual: {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
        bendPoints: [],
      },
    });
    await expect(page.getByTestId(`rf__edge-${id}`)).toBeAttached();
  }
  for (const id of [host.system, host.data]) {
    await host.apply({
      type: 'transform',
      items: [{ id, x: id === host.data ? 80 : 500, y: 330 }],
    });
    for (const edgeId of ids) {
      const path = page
        .getByTestId(`rf__edge-${edgeId}`)
        .locator('.react-flow__edge-path');
      await expect(path).toBeAttached();
      await expect
        .poll(async () => {
          const d = (await path.getAttribute('data-display-path'))!;
          const points = Array.from(
            d.matchAll(/[ML]\s*(-?[\d.e+]+)[ ,]+(-?[\d.e+]+)/gi),
            (m) => ({ x: Number(m[1]), y: Number(m[2]) }),
          );
          return points.every(
            (p, i) => !i || p.x === points[i - 1].x || p.y === points[i - 1].y,
          );
        })
        .toBe(true);
    }
  }
});

test('G wraps a single object in a group and supports undo, redo, and ungrouping', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = structuredClone(host.getBoard());
  await card(page, 'Player data').click();
  await page.keyboard.press('Control+l');
  await page.keyboard.press('Control+Shift+l');
  await page.keyboard.press('Meta+l');
  await page.keyboard.press('Meta+Shift+l');
  expect(host.getBoard()).toEqual(before);
  expect(
    host.messages.filter(
      (message) => (message as { type: string }).type === 'intent',
    ),
  ).toHaveLength(0);
  await page.keyboard.press('g');
  await expect
    .poll(() => host.getBoard().nodes.filter((n) => n.kind === 'group').length)
    .toBe(1);
  const grouped = structuredClone(host.getBoard());
  const group = grouped.nodes.find((n) => n.kind === 'group')!;
  expect(group.entries).toEqual([before.nodes.find((n) => n.id === host.data)]);
  expect(grouped.nodes.find((n) => n.id === host.system)).toEqual(
    before.nodes.find((n) => n.id === host.system),
  );
  expect(grouped.layout.objects[host.data]).toEqual(
    before.layout.objects[host.data],
  );
  expect(grouped.edges).toEqual(before.edges);
  const frame = grouped.layout.objects[group.id];
  const member = before.layout.objects[host.data];
  expect(frame).toMatchObject({
    shape: 'group',
    x: member.x - 20,
    y: member.y - 20,
    width: member.width + 40,
    height: member.height + 40,
  });
  await expect(page.getByTestId(`rf__node-${group.id}`)).toHaveClass(
    /selected/,
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(grouped);
  await page
    .getByTestId(`rf__node-${group.id}`)
    .click({ position: { x: 8, y: 8 } });
  await page.locator('.canvas').focus();
  await page.keyboard.press('g');
  await expect
    .poll(() => host.getBoard().nodes)
    .toHaveLength(before.nodes.length);
  expect(host.getBoard()).toEqual({
    ...before,
    nodes: expect.arrayContaining(before.nodes),
  });
});

test('G groups and ungroups selections, and plus inserts an editable sibling with a hover preview', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await card(page, 'Movement system').click({ modifiers: ['Shift'] });
  await page.keyboard.press('g');
  await expect
    .poll(() => host.getBoard().nodes.filter((n) => n.kind === 'group').length)
    .toBe(1);
  const group = host.getBoard().nodes.find((n) => n.kind === 'group')!;
  await expect(page.getByTestId(`rf__node-${group.id}`)).toHaveClass(
    /selected/,
  );
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.locator('.canvas').focus();
  await page.keyboard.press('g');
  await expect
    .poll(() => host.getBoard().nodes.some((n) => n.id === group.id))
    .toBe(false);
  await host.apply({
    type: 'createGroup',
    ids: [host.data, host.system],
    groupId: randomUUID(),
  });
  await card(page, 'Player data').click();
  await card(page, 'Player data').click();
  const plus = page.getByRole('button', {
    name: 'bottom add object for Player data',
    exact: true,
  });
  await plus.hover();
  await expect(page.locator('.create-preview.visible')).toHaveCount(1);
  await plus.click();
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(4);
  const board = host.getBoard();
  const added = allObjects(board).find(
    (n) => n.id !== host.data && n.id !== host.system && !n.kind,
  )!;
  expect(
    board.nodes
      .find((n) => n.kind === 'group')
      ?.entries?.some((n) => n.id === added.id),
  ).toBe(true);
  expect(board.layout.objects[added.id].y).toBe(
    board.layout.objects[host.data].y + board.layout.objects[host.data].height,
  );
  expect(board.edges).toHaveLength(0);
  await expect(page.locator('textarea.inline-text')).toBeFocused();
  await expect(page.locator('textarea.inline-text')).toHaveValue('');
  expect(added.text).toBe('');
});

test('G detaches a single member and drag-out and drag-in update membership without expanding the frame', async ({
  page,
}) => {
  const host = await fixture(page);
  const groupId = randomUUID();
  await host.apply({
    type: 'createGroup',
    ids: [host.data, host.system],
    groupId,
  });
  await card(page, 'Player data').click();
  await card(page, 'Player data').click();
  const before = structuredClone(host.getBoard());
  await page.locator('.canvas').focus();
  await page.keyboard.press('g');
  await expect
    .poll(() => host.getBoard().nodes.some((n) => n.id === host.data))
    .toBe(true);
  expect(host.getBoard().layout).toEqual(before.layout);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeEnabled();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 800, y: 600 } });
  await card(page, 'Player data').click();
  await card(page, 'Player data').click();
  await dragObject(page, 'Player data', 0, 260);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().nodes.some((n) => n.id === host.data))
    .toBe(true);
  expect(host.getBoard().layout.objects[groupId]).toEqual(
    before.layout.objects[groupId],
  );
  // Wait for the detach result before starting the return gesture.
  await expect(undo).toBeEnabled();
  await dragObject(page, 'Player data', 0, -260);
  await page.mouse.up();
  await expect
    .poll(
      () =>
        host.getBoard().nodes.find((n) => n.id === groupId)?.entries?.length,
    )
    .toBe(2);
});

test('box selection explicitly includes group children in shared resizing', async ({
  page,
}) => {
  const host = await fixture(page);
  const groupId = randomUUID();
  await host.apply({
    type: 'createGroup',
    ids: [host.data, host.system],
    groupId,
  });
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  const frame = page.getByTestId(`rf__node-${groupId}`);
  await expect(frame).toBeVisible();
  await expect
    .poll(async () => (await frame.boundingBox())!.width)
    .toBeLessThan(host.getBoard().layout.objects[groupId].width);
  const box = (await frame.boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x - 10, box.y - 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 10, box.y + box.height + 10, {
    steps: 10,
  });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(frame).toHaveClass(/selected/);
  const before = structuredClone(host.getBoard());
  const handle = page.getByLabel('Resize selection bottom right', {
    exact: true,
  });
  const bounds = (await handle.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(bounds.x + 80, bounds.y + 50, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].width)
    .toBeGreaterThan(before.layout.objects[host.data].width);
  expect(host.getBoard().layout.objects[host.system].width).toBeGreaterThan(
    before.layout.objects[host.system].width,
  );
});

for (const side of ['top', 'right', 'bottom', 'left'] as const) {
  test(`${side} plus previews and inserts a hugging sibling on that side`, async ({
    page,
  }) => {
    const host = await fixture(page);
    await host.apply({
      type: 'createGroup',
      ids: [host.data, host.system],
      groupId: randomUUID(),
    });
    await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
    await card(page, 'Movement system').click();
    await card(page, 'Movement system').click();
    const plus = page.getByRole('button', {
      name: `${side} add object for Movement system`,
      exact: true,
    });
    await plus.hover();
    const preview = page.locator('.create-preview.visible');
    await expect(preview).toBeVisible();
    const sourceBox = (await card(page, 'Movement system').boundingBox())!;
    const previewBox = (await preview.boundingBox())!;
    expect(previewBox.x).toBeCloseTo(
      side === 'left'
        ? sourceBox.x - sourceBox.width
        : side === 'right'
          ? sourceBox.x + sourceBox.width
          : sourceBox.x,
      0,
    );
    expect(previewBox.y).toBeCloseTo(
      side === 'top'
        ? sourceBox.y - sourceBox.height
        : side === 'bottom'
          ? sourceBox.y + sourceBox.height
          : sourceBox.y,
      0,
    );
    const before = structuredClone(host.getBoard());
    await plus.click();
    await expect.poll(() => allObjects(host.getBoard()).length).toBe(4);
    const board = host.getBoard();
    const added = allObjects(board).find(
      (n) => n.id !== host.data && n.id !== host.system && !n.kind,
    )!;
    const source = before.layout.objects[host.system],
      geometry = board.layout.objects[added.id];
    expect(geometry.x).toBe(
      side === 'left'
        ? source.x - geometry.width
        : side === 'right'
          ? source.x + source.width
          : source.x,
    );
    expect(geometry.y).toBe(
      side === 'top'
        ? source.y - geometry.height
        : side === 'bottom'
          ? source.y + source.height
          : source.y,
    );
    expect(board.nodes[0].entries?.some((n) => n.id === added.id)).toBe(true);
    expect(board.edges).toEqual(before.edges);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(before);
  });
}

test('Copy selection only stays hidden with and without a selection', async ({
  page,
}) => {
  await fixture(page);
  const copySelection = page.getByRole('button', {
    name: 'Copy selection only',
    exact: true,
  });
  await expect(copySelection).toBeHidden();
  await card(page, 'Movement system').click();
  await expect(copySelection).toBeHidden();
});

for (const routing of ['elbow', 'straight'] as const) {
  test(`${routing} endpoints preview reconnection, change sides, cancel and undo`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const third = randomUUID();
    await host.apply({
      type: 'addObject',
      node: { id: third, text: 'Third object' },
      visual: defaultVisual({ x: 500, y: 400 }),
    });
    const id = randomUUID();
    await host.apply({
      type: 'addConnector',
      edge: {
        id,
        source: host.data,
        target: host.system,
        label: 'Reconnect me',
        direction: 'both',
      },
      visual: {
        routing,
        sourceSide: 'right',
        targetSide: 'left',
        ...(routing === 'elbow'
          ? {
              bendPoints: [
                { x: 350, y: 190 },
                { x: 350, y: 350 },
                { x: 400, y: 350 },
                { x: 400, y: 190 },
              ],
            }
          : {}),
      },
    });
    const original = structuredClone(host.getBoard());
    await page.getByText('Reconnect me', { exact: true }).click();
    const edge = page.getByTestId(`rf__edge-${id}`);
    const path = edge.locator('.react-flow__edge-path');
    const startDrag = async (
      end: 'source' | 'target',
      objectId: string,
      side: 'left' | 'top',
    ) => {
      const handle = connectorControls(page, id).getByRole('button', {
        name: `Move connector ${end} endpoint`,
      });
      const bounds = (await handle.boundingBox())!;
      await page.mouse.move(
        bounds.x + bounds.width / 2,
        bounds.y + bounds.height / 2,
      );
      await page.mouse.down();
      const object = (await page
        .locator(`.react-flow__node[data-id="${objectId}"]`)
        .boundingBox())!;
      await page.mouse.move(
        object.x + (side === 'left' ? 2 : object.width / 2),
        object.y + (side === 'top' ? 2 : object.height / 2),
        { steps: 10 },
      );
    };
    const before = await path.getAttribute('d');
    await startDrag('target', third, 'top');
    await expect(path).not.toHaveAttribute('d', before!);
    expect(host.getBoard()).toEqual(original);
    await page.mouse.up();
    await expect.poll(() => host.getBoard().edges[0].target).toBe(third);
    expect(host.getBoard().layout.connectors[id].targetSide).toBe('top');
    expect(host.getBoard().layout.connectors[id].bendPoints).toBeUndefined();
    expect(host.getBoard().edges[0].direction).toBe('both');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(original);
    await expect(path).toHaveAttribute('d', before!);
    await startDrag('target', host.system, 'top');
    await page.mouse.up();
    await expect
      .poll(() => host.getBoard().layout.connectors[id].targetSide)
      .toBe('top');
    expect(host.getBoard().edges[0].target).toBe(host.system);
    const changed = structuredClone(host.getBoard());
    await startDrag('source', third, 'left');
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(host.getBoard()).toEqual(changed);
    await startDrag('source', third, 'left');
    await page.mouse.move(5, 5, { steps: 8 });
    await page.mouse.up();
    expect(host.getBoard()).toEqual(changed);
    await startDrag('source', third, 'left');
    await page.mouse.up();
    await expect.poll(() => host.getBoard().edges[0].source).toBe(third);
    expect(host.getBoard().layout.connectors[id].sourceSide).toBe('left');
  });
}

test('AI edits apply immediately, highlight changes, show removals, and undo atomically', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = structuredClone(host.getBoard());
  await host.propose([
    {
      type: 'updateObject',
      id: host.system,
      changes: { text: 'Scheduling', comment: 'Runs tasks' },
    },
    { type: 'delete', ids: [host.data] },
    {
      type: 'addObject',
      id: 'new',
      text: 'Task',
      placement: { anchor: host.system, mode: 'column' },
    },
    {
      type: 'addRelationship',
      id: 'link',
      source: host.system,
      target: 'new',
      label: 'Schedules',
      direction: 'forward',
    },
  ]);
  expect(host.getBoard()).not.toEqual(before);
  await expect(
    page.getByRole('button', { name: 'Accept', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.react-flow__node.ai-added')).toHaveCount(1);
  await expect(page.locator('.react-flow__node.ai-updated')).toHaveCount(1);
  await expect(page.getByTestId(`rf__node-${host.data}`)).toHaveCount(0);
  const changes = page.getByRole('region', { name: 'AI changes' });
  await page.getByRole('button', { name: 'Undo AI changes' }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  await expect(changes).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().nodes.some((n) => n.text === 'Task'))
    .toBe(true);
});

test('AI highlights clear on interaction and dismissal without changing board contents', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.propose([{ type: 'addObject', id: 'new', text: 'Task' }]);
  const after = structuredClone(host.getBoard());
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await page.locator('.react-flow__node.ai-added .object-text').click();
  await expect(page.locator('.react-flow__node.ai-added')).toHaveCount(0);
  expect(host.getBoard()).toEqual(after);
  await page.getByRole('button', { name: 'Accept AI changes' }).click();
  await expect(page.getByRole('region', { name: 'AI changes' })).toHaveCount(0);
  expect(host.getBoard()).toEqual(after);
});

test('dismissed AI summaries stay hidden on refresh and new edits still appear', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.propose([{ type: 'addObject', id: 'first', text: 'First task' }]);
  const after = structuredClone(host.getBoard());
  const changes = page.getByRole('region', { name: 'AI changes' });
  await expect(changes).toBeVisible();
  await page.getByRole('button', { name: 'Accept AI changes' }).click();
  await expect(changes).toHaveCount(0);

  // Republishing at the same revision models a host refresh on tab activation.
  await host.setLegend(host.getLegend());
  await expect(changes).toHaveCount(0);
  await expect(page.locator('.ai-added, .ai-updated')).toHaveCount(0);
  expect(host.getBoard()).toEqual(after);

  // VS Code can destroy an inactive webview and recreate it on tab return.
  // Reload clears all React refs, while the simulated host session survives.
  await page.reload();
  await expect(page.getByRole('toolbar')).toContainText('Movement system');
  await expect(changes).toHaveCount(0);
  await expect(page.locator('.ai-added, .ai-updated')).toHaveCount(0);
  expect(host.getBoard()).toEqual(after);

  await host.externalText(host.system, 'User renamed this');
  await expect(changes).toHaveCount(0);
  await host.propose([
    { type: 'addObject', id: 'second', text: 'Second task' },
  ]);
  await expect(changes).toBeVisible();
  await expect(page.locator('.react-flow__node.ai-added')).toHaveCount(1);

  await host.setLegend(host.getLegend());
  await expect(
    changes.getByRole('button', { name: 'Accept AI changes', exact: true }),
  ).toBeVisible();
});

test('Undo AI changes cannot undo a subsequent user change', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.propose([{ type: 'addObject', id: 'new', text: 'Task' }]);
  await host.externalText(host.system, 'User renamed this');
  await expect(
    page.getByRole('button', { name: 'Undo AI changes' }),
  ).toBeDisabled();
  expect(host.getBoard().nodes.find((n) => n.id === host.system)?.text).toBe(
    'User renamed this',
  );
});

test('board goal comments are editable without a selection and support undo', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await page
    .getByRole('button', { name: 'Board comment', exact: true })
    .click();
  const field = page.getByRole('textbox', {
    name: 'Board comment',
    exact: true,
  });
  await field.fill('Develop a collaborative planning workflow');
  await field.press('Tab');
  await expect
    .poll(() => host.getBoard().comment)
    .toBe('Develop a collaborative planning workflow');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().comment).toBeUndefined();
});

for (const routing of ['straight', 'elbow'] as const) {
  test(`three overlapping ${routing} connections retain colours and each band is selectable`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
    const colours = ['#ff0000', '#00ff00', '#0000ff'];
    for (let i = 0; i < ids.length; i++) {
      await host.apply({
        type: 'addConnector',
        edge: {
          id: ids[i],
          source: host.data,
          target: host.system,
          label: '',
          direction: 'none',
        },
        visual: {
          routing,
          sourceSide: 'right',
          targetSide: 'left',
          color: colours[i],
        },
      });
    }
    const original = structuredClone(host.getBoard());
    for (let i = 0; i < ids.length; i++) {
      const edge = page.getByTestId(`rf__edge-${ids[i]}`);
      const path = edge.locator('.react-flow__edge-path');
      await expect(path).toHaveCSS(
        'stroke',
        ['rgb(255, 0, 0)', 'rgb(0, 255, 0)', 'rgb(0, 0, 255)'][i],
      );
      await expect(path).toHaveCSS('stroke-width', '2px');
      // The centre of the shared span must be exactly one stroke width apart.
      const point = await path.evaluate((element) => {
        const path = element as SVGPathElement;
        const point = path.getPointAtLength(path.getTotalLength() * 0.3);
        const screen = new DOMPoint(point.x, point.y).matrixTransform(
          path.getScreenCTM()!,
        );
        return { x: screen.x, y: screen.y, canvasY: point.y };
      });
      expect(point.canvasY).toBe(208 + i * 2);
      await page.mouse.click(point.x, point.y);
      await expect(edge).toHaveClass(/selected/);
      await expect(path).toHaveCSS('stroke-width', '2px');
      expect(host.getBoard()).toEqual(original);
    }
    await page.keyboard.press('Delete');
    await expect(page.locator('.react-flow__edge-path')).toHaveCount(2);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator('.react-flow__edge-path')).toHaveCount(3);
    await host.apply({ type: 'delete', ids: [ids[0], ids[2]] });
    const remaining = page
      .getByTestId(`rf__edge-${ids[1]}`)
      .locator('.react-flow__edge-path');
    await expect
      .poll(() =>
        remaining.evaluate((element) => {
          const path = element as SVGPathElement;
          return path.getPointAtLength(path.getTotalLength() / 2).y;
        }),
      )
      .toBe(210);
  });
}

test('a blue branch arriving from above merges above the red through line', async ({
  page,
}) => {
  const host = await fixture(page);
  const blueSource = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: blueSource, text: 'Blue source' },
    visual: defaultVisual({ x: 210, y: -50 }),
  });
  await expect(page.getByTestId(`rf__node-${blueSource}`)).toBeVisible();
  const red = randomUUID(),
    blue = randomUUID();
  for (const [id, source, colour, bends] of [
    [red, host.data, '#ff0000', [{ x: 380, y: 210 }]],
    [
      blue,
      blueSource,
      '#0000ff',
      [
        { x: 380, y: 10 },
        { x: 380, y: 210 },
      ],
    ],
  ] as const) {
    await host.apply({
      type: 'addConnector',
      edge: { id, source, target: host.system, label: '', direction: 'none' },
      visual: {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
        color: colour,
        bendPoints: [...bends],
      },
    });
    await expect(page.getByTestId(`rf__edge-${id}`)).toBeAttached();
  }
  const laneAt = async (id: string) =>
    page
      .getByTestId(`rf__edge-${id}`)
      .locator('.react-flow__edge-path')
      .evaluate((element) => {
        const path = element as SVGPathElement;
        // Sample the right end, safely inside the shared horizontal span.
        return path.getPointAtLength(path.getTotalLength() - 20).y;
      });
  await expect.poll(() => laneAt(red)).toBe(210);
  await expect.poll(() => laneAt(blue)).toBe(208);
});

test('opposing branches retain their approach side and the orange through line stays visible across stub boundaries', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const [game, data, mono, fn] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  for (const [id, text, x, y] of [
    [game, 'GameObject', 80, 240],
    [data, 'ScriptableObject', 640, 240],
    [mono, 'MonoBehaviour', 360, 60],
    [fn, 'Function', 360, 440],
  ] as const) {
    await host.apply({
      type: 'addObject',
      node: { id, text },
      visual: { ...defaultVisual({ x, y }), width: 160, height: 100 },
    });
    await expect(page.getByTestId(`rf__node-${id}`)).toBeVisible();
  }
  const [orange, purple, greenRight, greenUp] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  for (const [
    id,
    source,
    target,
    colour,
    sourceSide,
    targetSide,
    bendPoints,
  ] of [
    [
      orange,
      game,
      data,
      '#ee9d28',
      'right',
      'left',
      [{ x: 440, y: 290.00004 }],
    ],
    [
      purple,
      mono,
      game,
      '#8d33d2',
      'bottom',
      'right',
      [
        { x: 440, y: 290.00003 },
        { x: 279, y: 290.00003 },
      ],
    ],
    [
      greenRight,
      fn,
      data,
      '#00bb00',
      'top',
      'left',
      [
        { x: 440, y: 290.00002 },
        { x: 601, y: 290.00002 },
      ],
    ],
    [greenUp, fn, mono, '#00bb00', 'top', 'bottom', [{ x: 440, y: 300 }]],
  ] as const) {
    await host.apply({
      type: 'addConnector',
      edge: { id, source, target, label: '', direction: 'forward' },
      visual: {
        routing: 'elbow',
        sourceSide,
        targetSide,
        color: colour,
        bendPoints: [...bendPoints],
      },
    });
    await expect(page.getByTestId(`rf__edge-${id}`)).toBeAttached();
  }
  const original = structuredClone(host.getBoard());
  const yAt = (id: string, xs: number[]) =>
    page
      .getByTestId(`rf__edge-${id}`)
      .locator('.react-flow__edge-path')
      .evaluate((element, xs) => {
        const points = Array.from(
          element
            .getAttribute('data-display-path')!
            .matchAll(/[ML]\s*(-?[\d.e+]+)[ ,]+(-?[\d.e+]+)/gi),
          (match) => ({ x: Number(match[1]), y: Number(match[2]) }),
        );
        return xs.map((x) => {
          for (let i = 1; i < points.length; i++) {
            const a = points[i - 1],
              b = points[i];
            if (a.x !== b.x && x > Math.min(a.x, b.x) && x < Math.max(a.x, b.x))
              return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
          }
          return null;
        });
      }, xs);
  const left = [280, 310, 350, 390, 420],
    right = [470, 490, 530, 580, 610];
  await expect.poll(() => yAt(orange, left)).toEqual(left.map(() => 290));
  await expect.poll(() => yAt(purple, left)).toEqual(left.map(() => 288));
  await expect.poll(() => yAt(orange, right)).toEqual(right.map(() => 290));
  await expect.poll(() => yAt(greenRight, right)).toEqual(right.map(() => 292));
  // The shared target arrow follows the orange/green order of the shafts.
  const combined = page
    .locator('marker.connection-arrow-marker')
    .filter({ has: page.locator('stop[stop-color="#ee9d28"]') })
    .first();
  await expect(combined).toHaveAttribute('markerHeight', '12');
  expect(
    await combined
      .locator('stop')
      .evaluateAll((stops) =>
        stops.map((stop) => stop.getAttribute('stop-color')),
      ),
  ).toEqual(['#ee9d28', '#ee9d28', '#00bb00', '#00bb00']);
  await page
    .locator('.canvas')
    .screenshot({ path: 'test-results/connection-merge-junction.png' });
  expect(host.getBoard()).toEqual(original);
});

test('arrowheads match line colours and shared bidirectional endpoints use one larger multicolour arrow', async ({
  page,
}) => {
  const host = await fixture(page);
  const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
  const colours = ['#ff0000', '#00ff00', '#0000ff'];
  const markers = page.locator('marker.connection-arrow-marker');
  for (let i = 0; i < ids.length; i++) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id: ids[i],
        source: host.data,
        target: host.system,
        label: '',
        direction: 'both',
      },
      visual: {
        routing: 'straight',
        sourceSide: 'right',
        targetSide: 'left',
        color: colours[i],
      },
    });
    await expect(markers).toHaveCount(2);
    for (const marker of await markers.all())
      await expect(marker).toHaveAttribute('markerHeight', String(8 + i * 4));
    const ends = page.locator('.connection-arrow-path[marker-end]'),
      starts = page.locator('.connection-arrow-path[marker-start]');
    await expect(ends).toHaveCount(1);
    await expect(starts).toHaveCount(1);
    const arrowColours = async (paths: Locator) =>
      paths.evaluate((element) => {
        const ref = element.getAttribute(
          element.hasAttribute('marker-end') ? 'marker-end' : 'marker-start',
        )!;
        const marker = document.getElementById(ref.slice(5, -1))!;
        return [...marker.querySelectorAll('stop')]
          .filter((_, i) => i % 2 === 0)
          .map((stop) => stop.getAttribute('stop-color'));
      });
    await expect
      .poll(() => arrowColours(ends))
      .toEqual(colours.slice(0, i + 1));
    // Source arrows face left, so their local cross-axis order is reversed.
    await expect
      .poll(() =>
        starts.evaluate((element) => {
          const marker = document.getElementById(
            element.getAttribute('marker-start')!.slice(5, -1),
          )!;
          return [...marker.querySelectorAll('stop')]
            .filter((_, i) => i % 2 === 0)
            .map((stop) => stop.getAttribute('stop-color'));
        }),
      )
      .toEqual(colours.slice(0, i + 1).reverse());
  }
  await host.apply({
    type: 'updateConnectorVisual',
    id: ids[2],
    changes: { color: '#ffff00' },
  });
  await expect(markers.locator('stop[stop-color="#ffff00"]')).toHaveCount(4);
  await host.apply({ type: 'delete', ids: [ids[0]] });
  await expect(markers).toHaveCount(2);
  for (const marker of await markers.all())
    await expect(marker).toHaveAttribute('markerHeight', '12');
  // Removing the previous marker owner must leave valid references on the survivor.
  expect(
    await page
      .locator('.connection-arrow-path[marker-end]')
      .evaluate(
        (element) =>
          !!document.getElementById(
            element.getAttribute('marker-end')!.slice(5, -1),
          ),
      ),
  ).toBe(true);
});

for (const count of [1, 3]) {
  test(`${count} connection shafts stop at shared arrow bases while arrow tips and hit targets stay fixed`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const ids = Array.from({ length: count }, () => randomUUID()).sort();
    for (const [i, id] of ids.entries()) {
      await host.apply({
        type: 'addConnector',
        edge: {
          id,
          source: host.data,
          target: host.system,
          label: '',
          direction: 'both',
        },
        visual: {
          routing: 'straight',
          sourceSide: 'right',
          targetSide: 'left',
          color: ['#ff0000', '#00ff00', '#0000ff'][i],
        },
      });
      await expect(page.getByTestId(`rf__edge-${id}`)).toBeAttached();
    }
    const original = structuredClone(host.getBoard());
    const length = 8 + (count - 1) * 2;
    for (const id of ids) {
      const edge = page.getByTestId(`rf__edge-${id}`);
      const measurements = () =>
        edge.evaluate((element) => {
          const shaft = element.querySelector(
            '.react-flow__edge-path',
          ) as SVGPathElement;
          const arrow = element.querySelector(
            '.connection-arrow-path',
          ) as SVGPathElement;
          const hit = element.querySelector(
            '.react-flow__edge-interaction',
          ) as SVGPathElement;
          const start = arrow.getPointAtLength(0),
            end = arrow.getPointAtLength(arrow.getTotalLength());
          const shaftStart = shaft.getPointAtLength(0),
            shaftEnd = shaft.getPointAtLength(shaft.getTotalLength());
          return {
            start: Math.hypot(shaftStart.x - start.x, shaftStart.y - start.y),
            end: Math.hypot(shaftEnd.x - end.x, shaftEnd.y - end.y),
            hit: hit.getAttribute('d') === arrow.getAttribute('d'),
          };
        });
      await expect
        .poll(measurements)
        .toEqual({ start: length, end: length, hit: true });
      // Even members that don't own the shared marker must end before its triangle.
      expect(
        await edge.locator('.react-flow__edge-path').getAttribute('marker-end'),
      ).toBeNull();
      const point = await edge
        .locator('.react-flow__edge-interaction')
        .evaluate((element) => {
          const path = element as SVGPathElement;
          const p = path
            .getPointAtLength(path.getTotalLength() / 2)
            .matrixTransform(path.getScreenCTM()!);
          return { x: p.x, y: p.y };
        });
      await page.mouse.click(point.x, point.y);
      await expect(edge).toHaveClass(/selected/);
    }
    expect(host.getBoard()).toEqual(original);
    await page
      .locator('.canvas')
      .screenshot({ path: `test-results/arrow-shafts-${count}.png` });
    for (const id of ids)
      await host.apply({
        type: 'updateConnector',
        id,
        changes: { direction: 'none' },
      });
    await expect(page.locator('marker.connection-arrow-marker')).toHaveCount(0);
    for (const id of ids) {
      const edge = page.getByTestId(`rf__edge-${id}`);
      await expect
        .poll(() =>
          edge.evaluate(
            (element) =>
              element
                .querySelector('.react-flow__edge-path')!
                .getAttribute('d') ===
              element
                .querySelector('.connection-arrow-path')!
                .getAttribute('d'),
          ),
        )
        .toBe(true);
    }
  });
}
