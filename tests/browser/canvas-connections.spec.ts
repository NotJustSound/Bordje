import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  allObjects,
} from '../../src/board/model';
import {
  fixture,
  card,
  newLegendType,
  openSelectionProperties,
  saveGroupType,
  setCustomColour,
  commitField,
  field,
  connect,
} from './canvas.helpers';

for (const side of ['top', 'right', 'bottom', 'left'] as const) {
  test(`${side} plus makes space in an ungrouped hugging sequence and undoes atomically`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const horizontal = side === 'left' || side === 'right';
    const sign = side === 'left' || side === 'top' ? -1 : 1;
    const source = host.getBoard().layout.objects[host.system];
    const step = horizontal ? source.width : source.height;
    await host.apply({
      type: 'transform',
      items: [
        { id: host.system, x: 450, y: 300 },
        {
          id: host.data,
          x: 450 + (horizontal ? step * sign : 0),
          y: 300 + (horizontal ? 0 : step * sign),
        },
      ],
    });
    const tail = randomUUID();
    await host.apply({
      type: 'addObject',
      node: { id: tail, text: 'Tail' },
      visual: {
        ...source,
        x: 450 + (horizontal ? step * sign * 2 : 0),
        y: 300 + (horizontal ? 0 : step * sign * 2),
      },
    });
    await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
    await card(page, 'Movement system').click();
    const before = structuredClone(host.getBoard());
    await page
      .getByRole('button', {
        name: `${side} add object for Movement system`,
        exact: true,
      })
      .click();
    await expect.poll(() => host.getBoard().nodes.length).toBe(4);
    const board = host.getBoard();
    const axis = horizontal ? 'x' : 'y';
    for (const id of [host.data, tail])
      expect(board.layout.objects[id][axis]).toBe(
        before.layout.objects[id][axis] + step * sign,
      );
    expect(board.layout.objects[host.system]).toEqual(
      before.layout.objects[host.system],
    );
    expect(board.edges).toEqual(before.edges);
    await expect(
      page.getByRole('textbox', { name: 'Object text' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(before);
  });
}

test('connection display toggles preserve board routes and restore colour bands', async ({
  page,
}) => {
  const host = await fixture(page);
  const ids: string[] = [randomUUID(), randomUUID(), randomUUID()];
  for (let i = 0; i < ids.length; i++) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id: ids[i],
        source: host.data,
        target: host.system,
        label: '',
        direction: 'forward',
      },
      visual: {
        routing: 'straight',
        sourceSide: 'right',
        targetSide: 'left',
        color: ['#ff0000', '#00ff00', '#0000ff'][i],
      },
    });
  }
  const before = structuredClone(host.getBoard());
  const points = () =>
    Promise.all(
      ids.map((id) =>
        page
          .getByTestId(`rf__edge-${id}`)
          .locator('.react-flow__edge-path')
          .evaluate((element) => {
            const path = element as SVGPathElement;
            return path.getPointAtLength(path.getTotalLength() / 2).y;
          }),
      ),
    );
  await expect.poll(async () => new Set(await points()).size).toBe(3);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  await dialog.getByRole('tab', { name: 'UI', exact: true }).click();
  await dialog
    .getByLabel('Bundle overlapping connections', { exact: true })
    .click();
  await expect.poll(async () => new Set(await points()).size).toBe(1);
  for (const id of ids) {
    await expect(
      page.getByTestId(`rf__edge-${id}`).locator('.react-flow__edge-path'),
    ).toHaveAttribute('marker-end', /url/);
  }
  await dialog
    .getByLabel('Bundle overlapping connections', { exact: true })
    .click();
  await expect.poll(async () => new Set(await points()).size).toBe(3);
  expect(host.getBoard()).toEqual(before);
});

test('connections sharing a turn stay adjacent through the painted curve', async ({
  page,
}) => {
  let board = createBoard(randomUUID(), 'Movement system');
  const [left, top, right, bottomRight, bottomLeft] = Array.from(
    { length: 5 },
    () => randomUUID(),
  );
  for (const [id, text, x, y] of [
    [left, 'Left', 111, 260],
    [top, 'Top', 360, 11],
    [right, 'Right', 509, 60],
    [bottomRight, 'Bottom right', 360, 409],
    [bottomLeft, 'Bottom left', 160, 409],
  ] as const) {
    board = applyOperation(board, {
      type: 'addObject',
      node: { id, text },
      visual: { ...defaultVisual({ x, y }), width: 80, height: 80 },
    });
  }
  const ids = Array.from({ length: 3 }, () => randomUUID()).sort();
  for (const [i, source, target, sourceSide, targetSide, bends] of [
    [0, left, bottomRight, 'right', 'top', [{ x: 400, y: 300 }]],
    [
      1,
      left,
      right,
      'right',
      'left',
      [
        { x: 400, y: 300 },
        { x: 400, y: 100 },
      ],
    ],
    [
      2,
      top,
      bottomLeft,
      'bottom',
      'top',
      [
        { x: 400, y: 300 },
        { x: 200, y: 300 },
      ],
    ],
  ] as const) {
    board = applyOperation(board, {
      type: 'addConnector',
      edge: { id: ids[i], source, target, label: '', direction: 'none' },
      visual: {
        routing: 'elbow',
        sourceSide,
        targetSide,
        color: ['#80c3a5', '#265d59', '#265d59'][i],
        bendPoints: [...bends],
      },
    });
  }
  const host = await fixture(page, true, board);
  const original = structuredClone(host.getBoard());
  await expect
    .poll(async () => {
      const paths = await Promise.all(
        ids
          .slice(1)
          .map((id) =>
            page
              .getByTestId(`rf__edge-${id}`)
              .locator('.react-flow__edge-path')
              .getAttribute('d'),
          ),
      );
      const curves = paths.map((path) => {
        const match = path?.match(
          /L ([\d.e+-]+) ([\d.e+-]+) A ([\d.e+-]+) [\d.e+-]+ 0 0 ([01]) ([\d.e+-]+) ([\d.e+-]+)/,
        );
        if (!match) return;
        const [sx, sy, radius, sweep, ex, ey] = match.slice(1).map(Number);
        const sign = sweep ? 1 : -1;
        return {
          radius,
          x: (sx + ex - sign * (ey - sy)) / 2,
          y: (sy + ey + sign * (ex - sx)) / 2,
        };
      });
      const [a, b] = curves;
      return (
        !!a &&
        !!b &&
        Math.abs(a.radius - b.radius) === 2 &&
        Math.hypot(a.x - b.x, a.y - b.y) < 1e-6
      );
    })
    .toBe(true);
  expect(host.getBoard()).toEqual(original);
});

test('bundled S-bends paint concentric arcs without changing saved routes', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.apply({
    type: 'transform',
    items: [{ id: host.system, x: 500, y: 330 }],
  });
  const ids: string[] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [i, id] of ids.entries()) {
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
        color: ['#ff6600', '#9933ff', '#33cc66'][i],
        bendPoints: [
          { x: 350, y: 210 },
          { x: 350, y: 390 },
        ],
      },
    });
  }
  const original = structuredClone(host.getBoard());
  await expect
    .poll(async () => {
      const paths = await Promise.all(
        ids.map((id) =>
          page
            .getByTestId(`rf__edge-${id}`)
            .locator('.react-flow__edge-path')
            .getAttribute('d'),
        ),
      );
      const curves = paths.map((path) =>
        [
          ...(path ?? '').matchAll(
            /L ([\d.e+-]+) ([\d.e+-]+) A ([\d.e+-]+) [\d.e+-]+ 0 0 ([01]) ([\d.e+-]+) ([\d.e+-]+)/g,
          ),
        ].map((match) => {
          const [sx, sy, radius, sweep, ex, ey] = match.slice(1).map(Number);
          const sign = sweep ? 1 : -1;
          return {
            radius,
            x: (sx + ex - sign * (ey - sy)) / 2,
            y: (sy + ey + sign * (ex - sx)) / 2,
          };
        }),
      );
      if (!curves.every((curve) => curve.length === 2)) return false;
      return [0, 1].every((i) => {
        const radii = curves
          .map((curve) => curve[i].radius)
          .sort((a, b) => a - b);
        return (
          JSON.stringify(radii) === '[6,8,10]' &&
          curves.every(
            (curve) =>
              Math.hypot(
                curve[i].x - curves[0][i].x,
                curve[i].y - curves[0][i].y,
              ) < 1e-6,
          )
        );
      });
    })
    .toBe(true);
  expect(host.getBoard()).toEqual(original);
});

test('a branch joins and exits beside a straight connection without denting it', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const [left, right, entry, exit] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ];
  for (const [id, text, x, y] of [
    [left, 'Left', 80, 240],
    [right, 'Right', 640, 240],
    [entry, 'Entry', 360, 60],
    [exit, 'Exit', 520, 60],
  ] as const) {
    await host.apply({
      type: 'addObject',
      node: { id, text },
      visual: { ...defaultVisual({ x, y }), width: 160, height: 100 },
    });
    await expect(page.getByTestId(`rf__node-${id}`)).toBeVisible();
  }
  const through = randomUUID(),
    branch = randomUUID();
  await host.apply({
    type: 'addConnector',
    edge: {
      id: through,
      source: left,
      target: right,
      label: '',
      direction: 'none',
    },
    visual: {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      color: '#ee9d28',
    },
  });
  const path = page
    .getByTestId(`rf__edge-${through}`)
    .locator('.react-flow__edge-path');
  await expect(path).toBeAttached();
  const trajectory = () =>
    path.evaluate((element) => {
      const path = element as SVGPathElement;
      return Array.from({ length: 21 }, (_, i) => {
        const point = path.getPointAtLength((path.getTotalLength() * i) / 20);
        return { x: point.x, y: point.y };
      });
    });
  const originalTrajectory = await trajectory();
  await host.apply({
    type: 'addConnector',
    edge: {
      id: branch,
      source: entry,
      target: exit,
      label: '',
      direction: 'none',
    },
    visual: {
      routing: 'elbow',
      sourceSide: 'bottom',
      targetSide: 'bottom',
      color: '#8d33d2',
      bendPoints: [
        { x: 440, y: 290 },
        { x: 600, y: 290 },
      ],
    },
  });
  const saved = structuredClone(host.getBoard());
  const branchPath = page
    .getByTestId(`rf__edge-${branch}`)
    .locator('.react-flow__edge-path');
  await expect(branchPath).toHaveAttribute('d', / A /);
  await expect
    .poll(() =>
      branchPath.evaluate((element) => {
        const path = element as SVGPathElement;
        return path.getPointAtLength(path.getTotalLength() / 2).y;
      }),
    )
    .toBe(288);
  await expect.poll(trajectory).toEqual(originalTrajectory);
  await expect(path).not.toHaveAttribute('d', / A /);
  expect(host.getBoard()).toEqual(saved);
  await host.apply({ type: 'delete', ids: [branch] });
  await expect(branchPath).not.toBeAttached();
  await expect.poll(trajectory).toEqual(originalTrajectory);
});

test('empty templates convert in both directions and detach existing frames', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await newLegendType(page, 'Frame');
  const chooseShape = async (label: string) => {
    await page.getByRole('button', { name: 'Type shape', exact: true }).click();
    await page
      .getByRole('dialog', { name: 'Select shape' })
      .getByRole('button', { name: label, exact: true })
      .click();
  };
  await chooseShape('Group');
  const groupEditor = page.getByRole('dialog', { name: 'Group type editor' });
  await expect(groupEditor).toBeVisible();
  const fill = groupEditor.getByRole('button', { name: 'Group fill colour' });
  const outline = groupEditor.getByRole('button', {
    name: 'Group outline colour',
  });
  const rootStyle = () => {
    const template = host.getBoard().templates![0];
    return template.layout.objects[template.root.id];
  };
  await expect(
    groupEditor.getByRole('button', { name: 'Type colour' }),
  ).toHaveCount(0);
  await outline.click();
  const autoOutline = groupEditor.getByRole('button', { name: 'Auto outline' });
  await expect(autoOutline).toBeDisabled();
  await expect(autoOutline).toHaveAttribute('title', /fill/);
  await expect(
    groupEditor.getByRole('slider', { name: 'Opacity' }),
  ).toHaveValue('100');
  await fill.click();
  await expect(
    groupEditor.getByRole('button', { name: 'No fill' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await groupEditor.getByRole('button', { name: 'Auto fill' }).click();
  await expect.poll(() => rootStyle().groupAutoColour).toBe('fill');
  const icon = page
    .getByRole('button', { name: 'Add Frame', exact: true })
    .locator('.type-icon rect');
  await expect(icon).toHaveAttribute('fill', /^#[\da-f]{6}$/i);
  const derivedFill = await icon.getAttribute('fill');
  await outline.click();
  await autoOutline.click();
  await expect
    .poll(() => rootStyle())
    .toMatchObject({
      groupFillColour: derivedFill,
      groupAutoColour: 'outline',
    });
  const opacity = groupEditor.getByRole('slider', { name: 'Opacity' });
  await expect(opacity).toBeEnabled();
  await opacity.press('Home');
  await expect(opacity).toHaveValue('0');
  await expect(opacity).toBeEnabled();
  await opacity.press('ArrowRight');
  await expect(icon).toHaveAttribute('stroke-opacity', '0.01');
  const exactOpacity = groupEditor.getByRole('spinbutton', {
    name: 'Opacity value',
  });
  await exactOpacity.fill('36');
  await exactOpacity.press('Tab');
  await expect(icon).toHaveAttribute('stroke-opacity', '0.36');
  await groupEditor.getByRole('button', { name: 'Increase opacity' }).click();
  await expect(icon).toHaveAttribute('stroke-opacity', '0.37');
  await expect(opacity).toHaveValue('37');
  const derivedOutline = await icon.getAttribute('stroke');
  await fill.click();
  await groupEditor.getByRole('button', { name: 'No fill' }).click();
  await expect
    .poll(() => rootStyle())
    .toMatchObject({
      groupOutlineColour: derivedOutline,
      groupAutoColour: 'none',
      groupFill: false,
    });
  await groupEditor
    .getByRole('button', { name: 'String', exact: true })
    .click();
  await expect.poll(() => rootStyle().groupFill).toBe(true);
  await expect(fill).toBeEnabled();
  const row = page.getByRole('button', { name: 'Add Frame', exact: true });
  await row.press('Shift+Enter');
  await expect
    .poll(() => host.getBoard().nodes.find((node) => node.templateId)?.kind)
    .toBe('group');
  const group = host.getBoard().nodes.find((node) => node.templateId)!;
  await row.dblclick();
  await chooseShape('Rectangle');
  await expect(page.getByRole('dialog', { name: 'Type editor' })).toBeVisible();
  const detached = host.getBoard().nodes.find((node) => node.id === group.id)!;
  expect(detached).toMatchObject({
    kind: 'group',
    entries: [],
    objectType: 'Frame',
  });
  expect(detached.templateId).toBeUndefined();
  expect(host.getBoard().layout.objects[group.id].groupFill).toBe(true);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(
      () =>
        host.getBoard().nodes.find((node) => node.id === group.id)?.templateId,
    )
    .toBe(group.templateId);
});

test('group templates place independent copies and retain invisible frame settings', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const ids: string[] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [index, id] of ids.entries())
    await host.apply({
      type: 'addObject',
      node: { id, text: ['Header', 'Attributes', 'Methods'][index] },
      visual: {
        ...defaultVisual({ x: 320, y: 200 + index * 60 }, 'rectangle'),
        width: 180,
        height: 60,
      },
    });
  const root = randomUUID();
  await host.apply({ type: 'createGroup', ids, groupId: root });
  await host.apply({
    type: 'updateObject',
    id: root,
    changes: { text: 'Class structure' },
  });
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await page
    .getByTestId(`rf__node-${root}`)
    .click({ position: { x: 8, y: 8 } });
  await openSelectionProperties(page);
  await page
    .getByRole('button', { name: 'Group outline colour', exact: true })
    .click();
  await page.getByRole('button', { name: 'No outline', exact: true }).click();
  await page
    .getByRole('button', { name: 'Group fill colour', exact: true })
    .click();
  await page.getByRole('button', { name: 'Function', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[root].groupFill)
    .toBe(true);
  expect(host.getBoard().layout.objects[root].groupOutline).toBe(false);
  expect(host.getBoard().layout.objects[root].groupFill).toBe(true);
  await saveGroupType(page, 'UML Class');
  const entry = page.getByRole('button', {
    name: 'Add UML Class',
    exact: true,
  });
  await expect(entry).toBeVisible();
  expect(host.getBoard().templates).toHaveLength(1);
  await entry.click();
  const canvas = page.locator('.canvas');
  const bounds = (await canvas.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width * 0.6,
    bounds.y + bounds.height * 0.7,
  );
  await expect(page.locator('.drop-preview')).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(page.locator('.drop-preview')).toHaveCount(0);
  await entry.click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 300, y: 650 } });
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(8);
  const copy = host.getBoard().nodes.find((node) => node.id !== root)!;
  expect(copy.entries?.map((node) => node.text)).toEqual([
    'Header',
    'Attributes',
    'Methods',
  ]);
  expect(copy.entries?.some((node) => ids.includes(node.id))).toBe(false);
  expect(host.getBoard().layout.objects[copy.id].groupOutline).toBe(false);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(4);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(8);
  await page
    .getByRole('button', { name: 'Add UML Class', exact: true })
    .dblclick();
  await expect(
    page.getByRole('button', { name: 'Type shape', exact: true }),
  ).toHaveAttribute('aria-description', 'Only a Group can have children.');
  await page
    .getByRole('button', { name: 'Group fill colour', exact: true })
    .click();
  const originalFill = await page
    .getByLabel('Custom colour picker', { exact: true })
    .inputValue();
  await setCustomColour(page, '#ff0000');
  await expect
    .poll(
      () =>
        host.getBoard().templates![0].layout.objects[
          host.getBoard().templates![0].root.id
        ].fill!,
    )
    .toBe('#ff0000');
  await expect(
    page.getByRole('dialog', { name: 'Group type editor' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(
    page.getByLabel('Custom colour picker', { exact: true }),
  ).toHaveValue(originalFill);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(
    page.getByLabel('Custom colour picker', { exact: true }),
  ).toHaveValue('#ff0000');
  await commitField(
    page.getByLabel('Type name', { exact: true }),
    'Class card',
  );
  await page
    .getByRole('button', { name: 'Type description', exact: true })
    .click();
  await page
    .getByLabel('Description', { exact: true })
    .fill('Shared class meaning');
  await page.getByLabel('Description', { exact: true }).press('Tab');
  await expect
    .poll(() => host.getBoard().templates![0].description)
    .toBe('Shared class meaning');
  await page
    .getByRole('button', { name: 'Group fill colour', exact: true })
    .click();
  await setCustomColour(page, '#336699');
  await page
    .getByRole('button', { name: 'Group outline colour', exact: true })
    .click();
  await page.getByRole('button', { name: 'Auto outline', exact: true }).click();

  await expect
    .poll(() => host.getBoard().templates![0].name)
    .toBe('Class card');
  await expect(
    page.getByRole('button', { name: 'Add Class card', exact: true }),
  ).toBeVisible();

  await expect(
    page.getByRole('dialog', { name: 'Group type editor' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page
    .getByRole('button', { name: 'Add Class card', exact: true })
    .dblclick();
  await page
    .getByRole('button', { name: 'Type description', exact: true })
    .click();
  await page
    .getByLabel('Description', { exact: true })
    .fill('Updated group meaning');
  await page.getByLabel('Description', { exact: true }).press('Tab');
  await expect
    .poll(() => host.getBoard().templates![0].description)
    .toBe('Updated group meaning');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByLabel('Description', { exact: true })).toHaveValue(
    'Shared class meaning',
  );
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  const typeId = host.getBoard().templates![0].id;
  for (const id of [root, copy.id]) {
    expect(
      allObjects(host.getBoard()).find((node) => node.id === id)?.text,
    ).toBe('Class structure');
    expect(
      allObjects(host.getBoard()).find((node) => node.id === id)?.templateId,
    ).toBe(typeId);
    expect(host.getBoard().layout.objects[id].fill).toBe('#336699');
  }
  expect(host.getBoard().templates![0].description).toBe(
    'Shared class meaning',
  );
  await host.apply({
    type: 'updateObject',
    id: copy.entries![0].id,
    changes: { text: 'Changed header' },
  });
  // Select the placed frame, then replace only future starting contents.
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await page
    .getByTestId(`rf__node-${copy.id}`)
    .click({ position: { x: 8, y: 8 } });
  await openSelectionProperties(page);
  await saveGroupType(page);
  await expect
    .poll(() => host.getBoard().templates![0].root.entries![0].text)
    .toBe('Changed header');
  expect(
    allObjects(host.getBoard()).find((node) => node.id === root)!.entries![0]
      .text,
  ).toBe('Header');
  await page
    .getByRole('toolbar', { name: 'Group toolbar', exact: true })
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('');
  await saveGroupType(page, 'Separate class');
  await expect.poll(() => host.getBoard().templates!.length).toBe(2);
  const newTypeId = allObjects(host.getBoard()).find(
    (node) => node.id === copy.id,
  )!.templateId;
  expect(newTypeId).not.toBe(typeId);
  await expect(
    page.getByRole('dialog', { name: 'Group type editor' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Group toolbar', exact: true })
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('');
  await expect
    .poll(
      () =>
        allObjects(host.getBoard()).find((node) => node.id === copy.id)!
          .templateId,
    )
    .toBeUndefined();
  expect(host.getBoard().layout.objects[copy.id].fill).toBe('#336699');
  await page
    .getByRole('button', { name: 'Add Class card', exact: true })
    .dblclick();
  await page
    .getByRole('button', { name: 'Delete group type', exact: true })
    .click();
  await expect(entry).toHaveCount(0);
  expect(host.getBoard().templates?.map((item) => item.name)).toEqual([
    'Separate class',
  ]);
  expect(allObjects(host.getBoard())).toHaveLength(8);
});

for (const bundling of [true, false])
  test(`flexible connector markers, thickness and inherited colours (bundling ${bundling})`, async ({
    page,
  }) => {
    const host = await fixture(page);
    await host.post({
      type: 'state',
      revision: host.revision(),
      board: host.getBoard(),
      missing: [],
      legend: host.getLegend(),
      uiPreferences: { showLegend: true, bundleConnections: bundling },
    });
    const id = randomUUID();
    await host.apply({
      type: 'addConnector',
      edge: {
        id,
        source: host.data,
        target: host.system,
        label: 'UML relationship',
        direction: 'forward',
      },
      visual: {
        routing: 'straight',
        sourceSide: 'right',
        targetSide: 'left',
        color: '#abcdef',
      },
    });
    await host.apply({
      type: 'updateVisual',
      id: host.data,
      changes: { fill: 'keyword' },
    });
    await host.apply({
      type: 'updateVisual',
      id: host.system,
      changes: { fill: 'string' },
    });
    await page.getByText('UML relationship', { exact: true }).click();
    await openSelectionProperties(page);
    await page.getByLabel('Line start', { exact: true }).click();
    await page.getByLabel('Hollow diamond', { exact: true }).click();
    await page.getByLabel('Line end', { exact: true }).click();
    await page.getByLabel('Hollow triangle', { exact: true }).click();
    const edge = page.getByTestId(`rf__edge-${id}`);
    await expect(edge.locator('[data-marker-kind="diamond-open"]')).toHaveCount(
      1,
    );
    await expect(edge.locator('[data-marker-kind="triangle"]')).toHaveCount(1);
    await page.getByLabel('Line thickness', { exact: true }).click();
    await page.getByLabel('Line thickness value').fill('5');
    await page.getByLabel('Line thickness value').press('Tab');
    await expect(edge.locator('.react-flow__edge-path')).toHaveCSS(
      'stroke-width',
      '5px',
    );
    await page.getByLabel('Line appearance', { exact: true }).click();
    await page.getByLabel('Dotted', { exact: true }).click();
    await expect(edge.locator('.react-flow__edge-path')).toHaveCSS(
      'stroke-linecap',
      'round',
    );
    await page.getByLabel('Line colour', { exact: true }).click();
    await page
      .getByRole('combobox', { name: 'Line colour rule', exact: true })
      .selectOption('target');
    await expect
      .poll(() => host.getBoard().layout.connectors[id].colourMode)
      .toBe('target');
    const before = await edge
      .locator('.react-flow__edge-path')
      .evaluate((element) => getComputedStyle(element).stroke);
    await page
      .getByRole('button', { name: 'Swap line ends', exact: true })
      .click();
    await expect.poll(() => host.getBoard().edges[0].target).toBe(host.data);
    await expect
      .poll(() =>
        edge
          .locator('.react-flow__edge-path')
          .evaluate((element) => getComputedStyle(element).stroke),
      )
      .not.toBe(before);
    await expect(edge.locator('[data-marker-kind="diamond-open"]')).toHaveCount(
      1,
    );
    await page.getByLabel('Line start', { exact: true }).click();
    await page.getByLabel('Filled diamond', { exact: true }).click();
    await expect(
      edge.locator('[data-marker-kind="diamond-filled"]'),
    ).toHaveCount(1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(edge.locator('[data-marker-kind="diamond-open"]')).toHaveCount(
      1,
    );
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

for (const axis of ['x', 'y'] as const) {
  test(`deleting a sandwiched ${axis} hugging item closes the gap and undo restores its fitted group`, async ({
    page,
  }) => {
    const host = await fixture(page);
    await host.apply({ type: 'delete', ids: [host.data] });
    const ids = [host.system, randomUUID(), randomUUID()];
    await host.apply({
      type: 'transform',
      items: [{ id: host.system, x: 360, y: 200, width: 100, height: 100 }],
    });
    for (const [i, id] of ids.slice(1).entries())
      await host.apply({
        type: 'addObject',
        node: { id, text: i === 0 ? 'Remove middle' : 'Following' },
        visual: {
          ...defaultVisual({ x: 360, y: 200 }),
          [axis]: (axis === 'x' ? 360 : 200) + (i + 1) * 100,
          width: 100,
          height: 100,
        },
      });
    const groupId = randomUUID();
    await host.apply({ type: 'createGroup', ids, groupId });
    const before = structuredClone(host.getBoard());
    await card(page, 'Remove middle').click();
    await card(page, 'Remove middle').click();
    await page.keyboard.press('Delete');
    await expect
      .poll(() => host.getBoard().layout.objects[ids[1]])
      .toBeUndefined();
    expect(host.getBoard().layout.objects[ids[2]][axis]).toBe(
      before.layout.objects[ids[2]][axis] - 100,
    );
    const size = axis === 'x' ? 'width' : 'height';
    expect(host.getBoard().layout.objects[groupId][size]).toBe(
      before.layout.objects[groupId][size] - 100,
    );
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(before);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect
      .poll(() => host.getBoard().layout.objects[ids[2]][axis])
      .toBe(before.layout.objects[ids[2]][axis] - 100);
  });
}

for (const axis of ['x', 'y'] as const) {
  test(`resizing a hugging ${axis} sequence grows and shrinks spacing with atomic Undo`, async ({
    page,
  }) => {
    const board = createBoard(randomUUID(), 'Movement system');
    const ids = Array.from({ length: 3 }, () => randomUUID());
    for (const [i, id] of ids.entries()) {
      board.nodes.push({ id, text: `Resize item ${i}` });
      board.layout.objects[id] = {
        ...defaultVisual({ x: 350, y: 180 }),
        [axis]: (axis === 'x' ? 350 : 180) + i * 100,
        width: 100,
        height: 100,
      };
    }
    const host = await fixture(page, true, board);
    await card(page, 'Resize item 1').click();
    const size = axis === 'x' ? 'Width' : 'Height';
    for (const value of [160, 60]) {
      const before = structuredClone(host.getBoard());
      await field(page, size, String(value));
      const expected = board.layout.objects[ids[2]][axis] + value - 100;
      await expect
        .poll(() => host.getBoard().layout.objects[ids[2]][axis])
        .toBe(expected);
      expect(host.getBoard().layout.objects[ids[0]]).toEqual(
        board.layout.objects[ids[0]],
      );
      const following = page.getByTestId(`rf__node-${ids[2]}`);
      await expect
        .poll(() =>
          following.evaluate((element, position) => {
            const transform = new DOMMatrix(
              getComputedStyle(element).transform,
            );
            return position === 'x' ? transform.m41 : transform.m42;
          }, axis),
        )
        .toBe(expected);
      const after = structuredClone(host.getBoard());
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect.poll(() => host.getBoard()).toEqual(before);
      await page.getByRole('button', { name: 'Redo', exact: true }).click();
      await expect.poll(() => host.getBoard()).toEqual(after);
    }
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
}

test('resize lines accept drags just outside the object', async ({ page }) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const width = host.getBoard().layout.objects[host.data].width;
  const line = page
    .getByTestId(`rf__node-${host.data}`)
    .locator('.react-flow__resize-control.line.right');
  const rect = (await line.boundingBox())!;
  await page.mouse.move(rect.x + 4, rect.y + rect.height / 3);
  await page.mouse.down();
  await page.mouse.move(rect.x + 44, rect.y + rect.height / 3, { steps: 5 });
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].width)
    .toBeGreaterThan(width);
});

test('bounded board inspection captures the rendered canvas without changing the viewport', async ({
  page,
}) => {
  const host = await fixture(page);
  const viewport = await page
    .locator('.react-flow__viewport')
    .getAttribute('style');
  const requestId = randomUUID();
  await host.post({
    type: 'viewBoard',
    requestId,
    revision: host.revision(),
    plan: {
      bounds: { x: 40, y: 100, width: 720, height: 240 },
      width: 600,
      height: 200,
      scale: 5 / 6,
    },
  });
  await expect
    .poll(() =>
      host.messages.find(
        (message) =>
          (message as { requestId?: string; type: string }).type ===
            'boardImage' &&
          (message as { requestId?: string }).requestId === requestId,
      ),
    )
    .toBeTruthy();
  const response = host.messages.find(
    (message) => (message as { type: string }).type === 'boardImage',
  ) as { data?: string; error?: string };
  expect(response.error).toBeUndefined();
  expect(response.data).toBeTruthy();
  expect(
    Buffer.from(response.data!, 'base64').subarray(0, 8).toString('hex'),
  ).toBe('89504e470d0a1a0a');
  expect(
    await page.locator('.react-flow__viewport').getAttribute('style'),
  ).toBe(viewport);
});

test('directional keyboard sequences create and navigate without intercepting text editing', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await page.locator('.canvas').focus();
  await page.keyboard.press('h');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(3);
  expect(host.getBoard().edges).toHaveLength(0);
  await expect(page.locator('textarea.inline-text')).toBeFocused();
  await page.keyboard.insertText('Hugged');
  await page.locator('.canvas').focus();
  await expect
    .poll(() =>
      allObjects(host.getBoard()).some((node) => node.text === 'Hugged'),
    )
    .toBe(true);
  await expect(card(page, 'Hugged')).toHaveClass(/selected/);
  await expect(
    page.getByRole('button', { name: 'right add object for Hugged' }),
  ).toBeEnabled();
  // Let inline editing unmount and its native edit finish before a new sequence.
  await expect(page.locator('textarea.inline-text')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.locator('.canvas').focus();
  await page.keyboard.press('c');
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(4);
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  await expect(page.locator('textarea.inline-text')).toBeFocused();
  await page.keyboard.insertText('Connected');
  await page.locator('.canvas').focus();
  await expect
    .poll(() =>
      allObjects(host.getBoard()).some((node) => node.text === 'Connected'),
    )
    .toBe(true);
  await expect(card(page, 'Connected')).toHaveClass(/selected/);
  await expect(
    page.getByRole('button', { name: 'right add object for Connected' }),
  ).toBeEnabled();
  await expect(page.locator('textarea.inline-text')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.locator('.canvas').focus();
  await page.keyboard.press('n');
  await page.keyboard.press('ArrowLeft');
  await expect(card(page, 'Hugged')).toHaveClass(/selected/);
});

test('connector labels cut only owner bands and share equal names', async ({
  page,
}) => {
  const host = await fixture(page);
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (const [i, id] of ids.entries()) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id,
        source: host.data,
        target: host.system,
        label: ['Reads', 'Reads', 'Writes', ''][i],
        direction: 'none',
      },
      visual: { routing: 'straight', sourceSide: 'right', targetSide: 'left' },
    });
  }
  const visibleLabels = page.locator('.connection-label:visible');
  await expect(visibleLabels).toHaveCount(2);
  await expect(visibleLabels.filter({ hasText: 'Reads' })).toHaveAttribute(
    'data-label-members',
    new RegExp(ids[0]),
  );
  await expect(visibleLabels.filter({ hasText: 'Reads' })).toHaveAttribute(
    'data-label-members',
    new RegExp(ids[1]),
  );
  await expect(page.locator('mask')).toHaveCount(0);
  for (const id of ids.slice(0, 3)) {
    const edge = page.getByTestId(`rf__edge-${id}`);
    await expect(edge.locator('.react-flow__edge-path')).toHaveAttribute(
      'data-label-gap',
      /^-?\d+(\.\d+)? -?\d+(\.\d+)? \d+(\.\d+)? \d+(\.\d+)?$/,
    );
    await expect(edge.locator('.react-flow__edge-path')).not.toHaveAttribute(
      'mask',
    );
  }
  await expect(
    page.getByTestId(`rf__edge-${ids[3]}`).locator('.react-flow__edge-path'),
  ).not.toHaveAttribute('data-label-gap');
  await expect(
    page.getByTestId(`rf__edge-${ids[3]}`).locator('.react-flow__edge-path'),
  ).not.toHaveAttribute('mask');
  await expect(
    visibleLabels.locator('.react-flow__edge-textbg').first(),
  ).toHaveCSS('fill', 'rgba(0, 0, 0, 0)');
  const reads = (await visibleLabels
    .filter({ hasText: 'Reads' })
    .boundingBox())!;
  const writes = (await visibleLabels
    .filter({ hasText: 'Writes' })
    .boundingBox())!;
  expect(
    reads.x + reads.width <= writes.x || writes.x + writes.width <= reads.x,
  ).toBe(true);
  // Sample the actual painted canvas inside the label's transparent padding.
  // The labelled band's shaft disappears; its unlabelled neighbour stays visible.
  const samplePoints = await page.evaluate((ids) => {
    const owner = document.querySelector<SVGPathElement>(
      `[data-testid="rf__edge-${ids[0]}"] .react-flow__edge-path`,
    )!;
    const neighbour = document.querySelector<SVGPathElement>(
      `[data-testid="rf__edge-${ids[3]}"] .react-flow__edge-path`,
    )!;
    const [gapX] = owner.getAttribute('data-label-gap')!.split(' ').map(Number);
    const matrix = owner.getScreenCTM()!;
    return [owner, neighbour].map((path) => {
      const middle = path.getPointAtLength(path.getTotalLength() / 2);
      const point = new DOMPoint(gapX + 2, middle.y).matrixTransform(matrix);
      return { x: point.x, y: point.y };
    });
  }, ids);
  const screenshot = (await page.screenshot()).toString('base64');
  const pixels = await page.evaluate(
    async ({ screenshot, samplePoints }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${screenshot}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return samplePoints.map((p) => [
        ...context.getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data,
      ]);
    },
    { screenshot, samplePoints },
  );
  expect(pixels[1][0] - pixels[0][0]).toBeGreaterThan(40);
  const before = structuredClone(host.getBoard());
  await visibleLabels.filter({ hasText: 'Reads' }).dblclick();
  const input = page.getByLabel('Connection text', { exact: true });
  await input.fill('Changed');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(visibleLabels).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  await expect(visibleLabels).toHaveCount(2);
});

test('unequal bundles split into two curved branches around a centered trunk', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const [top, left, right] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [id, text, x, y] of [
    [top, 'Trunk', 360, 40],
    [left, 'Left branch', 80, 310],
    [right, 'Right branch', 640, 310],
  ] as const) {
    await host.apply({
      type: 'addObject',
      node: { id, text },
      visual: { ...defaultVisual({ x, y }), width: 160, height: 100 },
    });
    await expect(page.getByTestId(`rf__node-${id}`)).toBeVisible();
  }
  const ids: string[] = [];
  for (const [target, count, targetSide] of [
    [left, 10, 'right'],
    [right, 5, 'left'],
  ] as const) {
    for (let i = 0; i < count; i++) {
      const id = randomUUID();
      ids.push(id);
      await host.apply({
        type: 'addConnector',
        edge: { id, source: top, target, label: '', direction: 'none' },
        visual: {
          routing: 'elbow',
          sourceSide: 'bottom',
          targetSide,
          color: '#ff0000',
          bendPoints: [{ x: 440, y: 360 }],
        },
      });
    }
  }
  const original = structuredClone(host.getBoard());
  const paths = ids.map((id) =>
    page.getByTestId(`rf__edge-${id}`).locator('.react-flow__edge-path'),
  );
  for (const path of paths) await expect(path).toHaveAttribute('d', / A /);
  const starts = await Promise.all(
    paths.map((path) =>
      path.evaluate(
        (element) => (element as SVGPathElement).getPointAtLength(0).x,
      ),
    ),
  );
  expect((Math.min(...starts) + Math.max(...starts)) / 2).toBeCloseTo(440);
  const departures = await Promise.all(
    paths.map(async (path) => {
      const d = (await path.getAttribute('d'))!;
      return Number(d.match(/ L [\d.e+-]+ ([\d.e+-]+) A /)![1]);
    }),
  );
  expect(Math.max(...departures) - Math.min(...departures)).toBeLessThan(0.001);
  expect(host.getBoard()).toEqual(original);
  await page
    .locator('.react-flow__viewport')
    .screenshot({ path: 'test-results/unequal-bundle-split.png' });

  const bottom = randomUUID(),
    through = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: bottom, text: 'Slightly offset continuation' },
    visual: { ...defaultVisual({ x: 362, y: 640 }), width: 160, height: 100 },
  });
  await host.apply({
    type: 'addConnector',
    edge: {
      id: through,
      source: top,
      target: bottom,
      label: '',
      direction: 'none',
    },
    visual: {
      routing: 'elbow',
      sourceSide: 'bottom',
      targetSide: 'top',
      color: '#ff0000',
      bendPoints: [
        { x: 440, y: 360 },
        { x: 442, y: 360 },
      ],
    },
  });
  const withContinuation = structuredClone(host.getBoard());
  const centerPath = page
    .getByTestId(`rf__edge-${through}`)
    .locator('.react-flow__edge-path');
  await expect(centerPath).toHaveAttribute('d', / A /);
  const center = (await centerPath.getAttribute('d'))!;
  const firstBend = center.match(/ L ([\d.e+-]+) ([\d.e+-]+) A /)!;
  expect(Number(firstBend[1])).toBeCloseTo(440);
  expect(Number(firstBend[2])).toBeGreaterThan(380);
  for (const path of paths) {
    const d = (await path.getAttribute('d'))!;
    expect(d.match(/ A /g)).toHaveLength(1);
  }
  expect(host.getBoard()).toEqual(withContinuation);
  await page
    .locator('.react-flow__viewport')
    .screenshot({ path: 'test-results/bundle-center-correction.png' });
});

test('detached connection labels show their origin, rotate and reset with undo', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  const id = host.getBoard().edges[0].id;
  await host.apply({
    type: 'updateConnector',
    id,
    changes: { label: 'Offset label' },
  });
  const layer = page.locator(`[data-connection-id="${id}"]`);
  const label = layer.locator('.react-flow__edge-textwrapper');
  const before = structuredClone(host.getBoard());
  const bounds = (await label.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2 - 65,
    { steps: 8 },
  );
  await expect(layer.locator('.connection-label-origin')).toBeVisible();
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].labelOffset?.y ?? 0)
    .toBeLessThan(-10);
  const detached = structuredClone(host.getBoard());
  await expect
    .poll(async () => {
      const labelBox = (await label.boundingBox())!;
      const toolbarBox = (await page
        .getByRole('toolbar', { name: 'Relationship toolbar', exact: true })
        .boundingBox())!;
      return (
        toolbarBox.x + toolbarBox.width <= labelBox.x ||
        labelBox.x + labelBox.width <= toolbarBox.x ||
        toolbarBox.y + toolbarBox.height <= labelBox.y ||
        labelBox.y + labelBox.height <= toolbarBox.y
      );
    })
    .toBe(true);
  await label.click();
  await openSelectionProperties(page);
  await expect(
    page.getByRole('toolbar', { name: 'Relationship toolbar', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  await expect(layer.locator('.connection-label-origin')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(detached);
  // The host updates before the canvas renders Redo. Wait for the restored
  // offset before taking pointer coordinates, otherwise the drag starts on
  // the line's segment handle instead of its detached label.
  const originMarker = layer.locator('.connection-label-origin');
  await expect(originMarker).toBeVisible();
  const zoom = await page
    .locator('.react-flow__viewport')
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  await expect
    .poll(async () => {
      const labelBox = (await label.boundingBox())!;
      const originBox = (await originMarker.boundingBox())!;
      return (
        (labelBox.y +
          labelBox.height / 2 -
          originBox.y -
          originBox.height / 2) /
        zoom
      );
    })
    .toBeCloseTo(detached.layout.connectors[id].labelOffset!.y, 1);
  const detachedBounds = (await label.boundingBox())!;
  const origin = (await layer
    .locator('.connection-label-origin')
    .boundingBox())!;
  const returnToLine = async () => {
    await page.mouse.move(
      detachedBounds.x + detachedBounds.width / 2,
      detachedBounds.y + detachedBounds.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      origin.x + origin.width / 2,
      origin.y + origin.height / 2,
      { steps: 8 },
    );
  };
  await returnToLine();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(host.getBoard()).toEqual(detached);
  await returnToLine();
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].labelOffset)
    .toEqual({ x: 0, y: 0 });
  await expect(layer.locator('.connection-label-origin')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(detached);
  await page
    .getByRole('button', { name: 'Label orientation', exact: true })
    .click();
  await page.getByRole('button', { name: 'Vertical', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].labelOrientation)
    .toBe('vertical');
  await expect(layer.locator('.connection-label')).toHaveAttribute(
    'transform',
    /rotate\(-90/,
  );
  await expect
    .poll(async () => {
      const box = (await label.boundingBox())!;
      return box.height > box.width;
    })
    .toBe(true);
  await label.dblclick();
  const editor = page.getByLabel('Connection text', { exact: true });
  await expect(editor).toHaveValue('Offset label');
  await editor.press('Escape');
  await label.click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Label', exact: true })
    .getByRole('menuitem', { name: 'Reset position', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].labelOffset)
    .toEqual({ x: 0, y: 0 });
  await expect(layer.locator('.connection-label-origin')).toHaveCount(0);
  await expect
    .poll(() => host.getBoard().layout.connectors[id].labelPosition)
    .toBe(0.5);
  expect(host.getBoard().layout.connectors[id].labelOrientation).toBe(
    'vertical',
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].labelOffset)
    .toEqual(detached.layout.connectors[id].labelOffset);
});

test('label context reset preserves manual routes and other selected labels', async ({
  page,
}) => {
  const host = await fixture(page);
  const ids = [randomUUID(), randomUUID()];
  for (const [index, id] of ids.entries()) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id,
        source: host.data,
        target: host.system,
        label: `Manual label ${index}`,
        direction: 'forward',
      },
      visual: {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
        bendPoints: [
          { x: 400, y: 200 },
          { x: 400, y: 400 },
        ],
        labelPosition: 0.3,
        labelOffset: { x: 20, y: index === 0 ? -80 : 80 },
        labelOrientation: 'vertical',
      },
    });
  }
  for (const [index, id] of ids.entries()) {
    if (index > 0) await page.keyboard.down('Shift');
    await page
      .getByTestId(`rf__edge-${id}`)
      .locator('.react-flow__edge-interaction')
      .dispatchEvent('click', { shiftKey: index > 0 });
    await page.keyboard.up('Shift');
  }
  for (const id of ids)
    await expect(page.getByTestId(`rf__edge-${id}`)).toHaveClass(/selected/);
  const before = structuredClone(host.getBoard());
  await page
    .locator(`[data-connection-id="${ids[1]}"] .connection-label`)
    .dispatchEvent('contextmenu', { clientX: 600, clientY: 400 });
  const menu = page.getByRole('menu', { name: 'Label', exact: true });
  await menu
    .getByRole('menuitem', { name: 'Reset position', exact: true })
    .click();
  const expected = structuredClone(before);
  expected.layout.connectors[ids[1]].labelPosition = 0.5;
  expected.layout.connectors[ids[1]].labelOffset = { x: 0, y: 0 };
  await expect.poll(() => host.getBoard()).toEqual(expected);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(expected);
});

test('selecting a short connector whose label clips its entire shaft opens the toolbar without errors', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const host = await fixture(page);
  const id = randomUUID();
  await host.apply({
    type: 'transform',
    items: [
      { id: host.data, x: 80, y: 120 },
      { id: host.system, x: 300, y: 120 },
    ],
  });
  await host.apply({
    type: 'addConnector',
    edge: {
      id,
      source: host.data,
      target: host.system,
      label: 'Very long label covering shaft',
      direction: 'forward',
    },
    visual: { routing: 'straight', sourceSide: 'right', targetSide: 'left' },
  });
  const edge = page.getByTestId(`rf__edge-${id}`);
  await expect(edge.locator('.react-flow__edge-path')).toHaveAttribute(
    'data-label-gap',
    /^-?\d+(\.\d+)? -?\d+(\.\d+)? \d+(\.\d+)? \d+(\.\d+)?$/,
  );
  await expect(edge.locator('.react-flow__edge-path')).toHaveAttribute('d', '');
  await edge.locator('.react-flow__edge-interaction').click({ force: true });
  await expect(edge).toHaveClass(/selected/);
  await expect(
    page.getByRole('toolbar', { name: 'Relationship toolbar' }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
