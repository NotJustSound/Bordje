import { test, expect, type Locator } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  applyOperation,
  createBoard,
  defaultVisual,
} from '../../src/board/model';
import {
  fixture,
  card,
  openSelectionProperties,
  connect,
  connectorControls,
  newLegendType,
  commitField,
  dragObject,
  setCustomColour,
} from './canvas.helpers';

test('area selection fully encloses Groups while ordinary objects use overlap', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const frameId = randomUUID();
  const child = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: frameId, text: 'Module', kind: 'group' },
    visual: {
      ...defaultVisual({ x: 300, y: 250 }, 'group'),
      width: 360,
      height: 280,
    },
  });
  await host.apply({
    type: 'addObject',
    node: { id: child, text: 'Child' },
    visual: { ...defaultVisual({ x: 340, y: 330 }), width: 160, height: 100 },
  });
  await page.getByRole('button', { name: 'Zoom out' }).click();
  const frame = page.getByTestId(`rf__node-${frameId}`);
  const box = (await frame.boundingBox())!;
  const before = structuredClone(host.getBoard());
  const start = { x: box.x - 20, y: box.y - 20 };
  const partial = await page.getByTestId(`rf__node-${child}`).boundingBox();
  expect(partial).not.toBeNull();
  const end = { x: partial!.x + 10, y: partial!.y + 10 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await expect(frame).not.toHaveClass(/selected/);
  await expect(page.getByTestId(`rf__node-${child}`)).toHaveClass(/selected/);
  // Crossing the enclosure boundary must update selection during the gesture.
  await page.mouse.move(box.x + box.width + 20, box.y + box.height + 20, {
    steps: 10,
  });
  await expect(frame).toHaveClass(/selected/);
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await expect(frame).not.toHaveClass(/selected/);
  await page.mouse.up();
  // Reverse-direction selection also uses the entire visible frame.
  await page.mouse.move(box.x + box.width + 20, box.y + box.height + 20);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y, { steps: 10 });
  await page.mouse.up();
  await expect(frame).toHaveClass(/selected/);
  expect(host.getBoard()).toEqual(before);
  // Direct clicks continue to select Group frames.
  await page.mouse.click(start.x, start.y);
  await expect(frame).not.toHaveClass(/selected/);
  await frame.click({ position: { x: 15, y: 15 } });
  await expect(frame).toHaveClass(/selected/);
});

test('selecting a frame keeps its entries above the frame', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const frame = randomUUID();
  const entry = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: frame, text: 'Module', kind: 'group' },
    visual: {
      ...defaultVisual({ x: 40, y: 100 }, 'group'),
      width: 300,
      height: 240,
    },
  });
  await host.apply({
    type: 'addObject',
    node: { id: entry, text: 'Entry' },
    visual: defaultVisual({ x: 90, y: 180 }),
  });

  await expect(card(page, 'Entry')).toBeVisible();
  // Select the frame body, away from its top-right Group label.
  await card(page, 'Module').click({ position: { x: 280, y: 200 } });
  const zIndexes = await page.evaluate(
    ([frameId, entryId]) =>
      [frameId, entryId].map((id) =>
        Number(
          getComputedStyle(
            document.querySelector(`[data-testid="rf__node-${id}"]`)!,
          ).zIndex,
        ),
      ),
    [frame, entry],
  );
  expect(zIndexes[0]).toBeLessThan(zIndexes[1]);
  await card(page, 'Module').click({
    button: 'right',
    position: { x: 280, y: 200 },
  });
  await page
    .getByRole('menuitem', { name: 'Move to foreground', exact: true })
    .click();
  await expect.poll(() => host.getBoard().layout.objects[frame].zIndex).toBe(0);
  await expect(card(page, 'Entry')).toBeVisible();
  const frameNode = page.getByTestId(`rf__node-${frame}`);
  const entryNode = page.getByTestId(`rf__node-${entry}`);
  await expect
    .poll(async () => {
      const frameRank = Number(
        await frameNode.evaluate((element) => getComputedStyle(element).zIndex),
      );
      const entryRank = Number(
        await entryNode.evaluate((element) => getComputedStyle(element).zIndex),
      );
      return frameRank < entryRank;
    })
    .toBe(true);
});

test('Group tool creates an empty frame, captures objects, moves and duplicates contents', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await page.getByRole('button', { name: 'Group', exact: true }).click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 300, y: 240 } });
  await expect.poll(() => host.getBoard().nodes[0]?.kind).toBe('group');
  const frame = host.getBoard().nodes[0].id;
  const before = host.getBoard().layout.objects[frame];
  const entry = randomUUID();
  await expect(page.getByLabel('Object text', { exact: true })).toBeFocused();
  await page.keyboard.insertText('Module');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].text).toBe('Module');
  await host.apply({
    type: 'addObject',
    node: { id: entry, text: 'Entry' },
    visual: defaultVisual({ x: before.x + 50, y: before.y + 80 }),
  });
  const entryBefore = { ...host.getBoard().layout.objects[entry] };
  const header = card(page, 'Module').locator('.object-text');
  const box = (await header.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, box.y + 68, { steps: 12 });
  const preview = await page
    .getByTestId(`rf__node-${entry}`)
    .getAttribute('style');
  expect(preview).not.toContain(
    `translate(${entryBefore.x}px, ${entryBefore.y}px)`,
  );
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[frame].x)
    .not.toBe(before.x);
  const after = host.getBoard().layout.objects[frame];
  expect(host.getBoard().layout.objects[entry].x - entryBefore.x).toBe(
    after.x - before.x,
  );
  expect(host.getBoard().layout.objects[entry].y - entryBefore.y).toBe(
    after.y - before.y,
  );
  await header.click();
  await openSelectionProperties(page);
  await page.locator('.canvas').focus();
  await page.keyboard.press('Control+d');
  await expect.poll(() => host.getBoard().nodes.length).toBe(2);
  const copy = host.getBoard().nodes.find((node) => node.id !== frame)!;
  expect(copy.entries![0].text).toBe('Entry');
  expect(copy.entries![0].id).not.toBe(entry);
  expect(copy.kind).toBe('group');
  expect(copy.collapsed).toBeUndefined();
  await expect(page.getByTestId(`rf__node-${frame}`)).not.toHaveClass(
    /selected/,
  );
  await expect(page.getByTestId(`rf__node-${entry}`)).not.toHaveClass(
    /selected/,
  );
  await expect(page.getByTestId(`rf__node-${copy.id}`)).toHaveClass(/selected/);
  await expect(page.getByTestId(`rf__node-${copy.entries![0].id}`)).toHaveClass(
    /selected/,
  );
  await page
    .getByRole('button', { name: 'Object text alignment', exact: true })
    .click();
  await page.getByRole('button', { name: 'Align right', exact: true }).click();
  const copyHeader = page
    .getByTestId(`rf__node-${copy.id}`)
    .locator('.object-text');
  await expect(copyHeader).toHaveAttribute('data-text-align', 'right');
  await expect(copyHeader).toHaveCSS('text-align', 'right');
});

test('multiple objects share one resizer and resize in one undoable transform', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  const first = page.getByTestId(`rf__node-${host.data}`);
  const second = page.getByTestId(`rf__node-${host.system}`);
  await first.click();
  await expect(first.locator('.react-flow__resize-control.handle')).toHaveCount(
    4,
  );
  await second.click({ modifiers: ['Shift'] });
  await expect(page.locator('.selection-resize-handle')).toHaveCount(8);
  await expect(page.locator('.react-flow__resize-control')).toHaveCount(0);
  const before = structuredClone(host.getBoard());
  const firstBox = (await first.boundingBox())!;
  const initial = before.layout.objects[host.data];
  const zoom = firstBox.width / initial.width;
  const handle = page.getByLabel('Resize selection bottom right', {
    exact: true,
  });
  const box = (await handle.boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 100 * zoom, start.y + 40 * zoom, {
    steps: 10,
  });
  // Geometry is previewed without writing a host operation until release.
  expect(host.getBoard()).toEqual(before);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].width)
    .toBeGreaterThan(initial.width);
  const a = host.getBoard().layout.objects[host.data];
  const b = host.getBoard().layout.objects[host.system];
  const originalB = before.layout.objects[host.system];
  const sx = a.width / initial.width;
  expect(a.x).toBe(initial.x);
  expect(a.y).toBe(initial.y);
  expect(a.height).toBeCloseTo(170, 5);
  expect(b.width / originalB.width).toBeCloseTo(sx, 5);
  expect(b.x - a.x).toBeCloseTo((originalB.x - initial.x) * sx, 5);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].width)
    .toBeCloseTo(a.width, 5);
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 250, y: 20 } });
  await second.click();
  await expect(page.locator('.selection-resizer')).toHaveCount(0);
  await expect(
    second.locator('.react-flow__resize-control.handle'),
  ).toHaveCount(4);
});

test('shared resizing from the top left keeps opposite edges fixed and respects minimum sizes', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByTestId(`rf__node-${host.data}`).click();
  await page
    .getByTestId(`rf__node-${host.system}`)
    .click({ modifiers: ['Shift'] });
  const before = structuredClone(host.getBoard());
  const a = before.layout.objects[host.data];
  const b = before.layout.objects[host.system];
  const bottom = b.y + b.height;
  const right = b.x + b.width;
  const handle = page.getByLabel('Resize selection top left', { exact: true });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 450, box.y + 200, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].x)
    .toBeGreaterThan(a.x);
  const nextA = host.getBoard().layout.objects[host.data];
  const nextB = host.getBoard().layout.objects[host.system];
  expect(nextB.x + nextB.width).toBeCloseTo(right, 5);
  expect(nextB.y + nextB.height).toBeCloseTo(bottom, 5);
  expect(nextA.width).toBeGreaterThanOrEqual(40);
  expect(nextA.height).toBeGreaterThanOrEqual(40);
  expect(nextB.width).toBeGreaterThanOrEqual(40);
  expect(nextB.height).toBeGreaterThanOrEqual(40);
});

test('object text edits in place without a surrounding input box', async ({
  page,
}) => {
  const host = await fixture(page);
  const object = card(page, 'Player data');
  const before = (await object.locator('.object-text').boundingBox())!;
  await object.dblclick();
  const editor = page.getByLabel('Object text', { exact: true });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveCSS('border-width', '0px');
  await expect(editor).toHaveCSS('outline-style', 'none');
  await expect(editor).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const editing = (await editor.boundingBox())!;
  expect(editing.x).toBeCloseTo(before.x, 0);
  expect(editing.y).toBeCloseTo(before.y, 0);
  expect(editing.height).toBeCloseTo(before.height, 0);
  await editor.fill('First line\nSecond line');
  await expect
    .poll(async () => (await editor.boundingBox())!.height)
    .toBeGreaterThan(editing.height);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect
    .poll(
      () => host.getBoard().nodes.find((node) => node.id === host.data)?.text,
    )
    .toBe('First line\nSecond line');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(object.locator('.object-text')).toHaveText('Player data');
  await object.dblclick();
  await editor.fill('Cancelled draft');
  await editor.press('Escape');
  await expect(object.locator('.object-text')).toHaveText('Player data');
});

test('connection text edits without a box at its label position and orientation', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  const id = host.getBoard().edges[0].id;
  await host.apply({
    type: 'updateConnector',
    id,
    changes: { label: 'Inline label' },
  });
  for (const labelOrientation of ['horizontal', 'vertical'] as const) {
    await host.apply({
      type: 'updateConnectorVisual',
      id,
      changes: { labelOffset: { x: 20, y: -60 }, labelOrientation },
    });
    const label = page.locator(
      `[data-connection-id="${id}"] .react-flow__edge-textwrapper`,
    );
    const before = (await label.boundingBox())!;
    await label.dblclick();
    const editor = page.getByLabel('Connection text', { exact: true });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveCSS('border-width', '0px');
    await expect(editor).toHaveCSS('outline-style', 'none');
    await expect(editor).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(editor).toHaveCSS('font-size', '12px');
    const editing = (await editor.boundingBox())!;
    expect(editing.x + editing.width / 2).toBeCloseTo(
      before.x + before.width / 2,
      0,
    );
    expect(editing.y + editing.height / 2).toBeCloseTo(
      before.y + before.height / 2,
      0,
    );
    expect(editing.height > editing.width).toBe(
      labelOrientation === 'vertical',
    );
    await editor.fill('Cancelled label');
    await editor.press('Escape');
    await expect(label).toHaveText('Inline label');
  }
  await page
    .locator(`[data-connection-id="${id}"] .react-flow__edge-textwrapper`)
    .dblclick();
  await page
    .getByLabel('Connection text', { exact: true })
    .fill('Updated label');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect.poll(() => host.getBoard().edges[0].label).toBe('Updated label');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().edges[0].label).toBe('Inline label');
});

test('connection text gaps fit every draft character before saving', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  const id = host.getBoard().edges[0].id;
  await host.apply({ type: 'updateConnector', id, changes: { label: 'Gap' } });
  const edgePath = page
    .getByTestId(`rf__edge-${id}`)
    .locator('.react-flow__edge-path');
  const label = page.locator(
    `[data-connection-id="${id}"] .react-flow__edge-textwrapper`,
  );
  const editor = page.getByLabel('Connection text', { exact: true });
  for (const labelOrientation of ['horizontal', 'vertical'] as const) {
    await host.apply({
      type: 'updateConnectorVisual',
      id,
      changes: { labelOrientation, routing: 'straight' },
    });
    const before = structuredClone(host.getBoard());
    await label.dblclick();
    await expect(editor).toBeFocused();
    const checkGap = async () => {
      const size = await editor.evaluate((element: HTMLTextAreaElement) => ({
        width: element.offsetWidth + 12,
        height: element.offsetHeight + 8,
      }));
      await expect
        .poll(async () => {
          const attr = await edgePath.getAttribute('data-label-gap');
          if (!attr) return undefined;
          const [, , width, height] = attr.split(' ').map(Number);
          return { width, height };
        })
        .toEqual({
          width: labelOrientation === 'vertical' ? size.height : size.width,
          height: labelOrientation === 'vertical' ? size.width : size.height,
        });
      expect(host.getBoard()).toEqual(before);
    };
    await checkGap();
    for (const key of ['End', 'W', 'i', 'Backspace', 'Enter', 'X']) {
      await editor.press(key);
      await checkGap();
    }
    await editor.fill('');
    await checkGap();
    await editor.press('Escape');
    await expect(label).toHaveText('Gap');
    await label.dblclick();
    await editor.fill('Saved gap');
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await expect.poll(() => host.getBoard().edges[0].label).toBe('Saved gap');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(before);
  }
});

for (const axis of ['width', 'height', 'both'] as const) {
  test(`auto ${axis} follows every inline character after clearing text`, async ({
    page,
  }) => {
    const id = randomUUID();
    const board = applyOperation(createBoard(randomUUID(), 'Movement system'), {
      type: 'addObject',
      node: { id, text: 'Original text' },
      visual: {
        ...defaultVisual({ x: 400, y: 300 }),
        width: 160,
        height: 100,
        widthMode: axis === 'height' ? 'fixed' : 'auto',
        heightMode: axis === 'width' ? 'fixed' : 'auto',
      },
    });
    const host = await fixture(page, true, board);
    const node = page.getByTestId(`rf__node-${id}`);
    const object = node.locator('.object');
    const original = structuredClone(host.getBoard());
    const expectSize = async (text: string) => {
      const expected = applyOperation(original, {
        type: 'updateObject',
        id,
        changes: { text },
      }).layout.objects[id];
      await expect(node).toHaveCSS('width', `${expected.width}px`);
      await expect(node).toHaveCSS('height', `${expected.height}px`);
    };
    await object.dblclick();
    const input = page.getByRole('textbox', {
      name: 'Object text',
      exact: true,
    });
    await input.fill('');
    await expectSize('');
    let draft = '';
    for (const character of ['W', 'W', '\n', 'W', '\n', 'W']) {
      await input.press(character === '\n' ? 'Enter' : character);
      draft += character;
      await expectSize(draft);
      await expect(input).toBeFocused();
      expect(host.getBoard()).toEqual(original);
    }
    for (let count = 0; count < 3; count++) {
      await input.press('Backspace');
      draft = draft.slice(0, -1);
      await expectSize(draft);
      await expect(input).toBeFocused();
      expect(host.getBoard()).toEqual(original);
    }
    draft = 'Pasted text that wraps when the object width stays fixed';
    await input.fill(draft);
    await expectSize(draft);
    expect(host.getBoard()).toEqual(original);
    await input.press('Escape');
    await expect(input).toHaveCount(0);
    await expectSize('Original text');
    expect(host.getBoard()).toEqual(original);

    await object.dblclick();
    await input.fill(draft);
    await expectSize(draft);
    await input.press('Tab');
    await expect.poll(() => host.getBoard().nodes[0].text).toBe(draft);
    await expectSize(draft);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(original);
    await expectSize('Original text');
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(() => host.getBoard().nodes[0].text).toBe(draft);
    await expectSize(draft);
  });
}

test('object text formatting persists, toggles, and follows undo and inline editing', async ({
  page,
}) => {
  const host = await fixture(page);
  const card = page.getByLabel('Object Player data', { exact: true });
  await card.click();
  await openSelectionProperties(page);
  const text = card.locator('.object-text');
  const size = page.getByRole('textbox', {
    name: 'Object text size',
    exact: true,
  });
  const sizes = page.getByRole('combobox', {
    name: 'Object text size presets',
    exact: true,
  });
  await expect(size).toHaveValue('16');
  for (const value of ['10', '16', '26', '42']) {
    await sizes.selectOption(value);
    await expect(size).toHaveValue(value);
    await expect(text).toHaveCSS('font-size', `${value}px`);
  }
  await size.fill('1');
  await size.press('Enter');
  await expect(text).toHaveCSS('font-size', '1px');
  await size.fill('57');
  await size.press('Tab');
  await expect(text).toHaveCSS('font-size', '57px');
  await size.fill('2.5');
  await size.press('Tab');
  await expect(size).toHaveValue('57');
  await expect(text).toHaveCSS('font-size', '57px');

  const alignment = page.getByRole('button', {
    name: 'Object text alignment',
    exact: true,
  });
  const icon = alignment.locator('path');
  await expect(text).toHaveCSS('text-align', 'center');
  for (const mode of ['left', 'center', 'right']) {
    await alignment.click();
    const options = page.getByRole('group', { name: 'Alignment options' });
    await expect(options.getByRole('button')).toHaveCount(3);
    const option = options.getByRole('button', { name: `Align ${mode}` });
    const path = await option.locator('path').getAttribute('d');
    await option.click();
    await expect(options).toBeHidden();
    await expect(icon).toHaveAttribute('d', path!);
    await expect(text).toHaveCSS('text-align', mode);
  }
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(text).toHaveCSS('text-align', 'center');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(text).toHaveCSS('text-align', 'right');

  for (const name of ['Object bold', 'Object italic', 'Object underline']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(
      page.getByRole('button', { name, exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(text).toHaveCSS('font-weight', '700');
  await expect(text).toHaveCSS('font-style', 'italic');
  await expect(text).toHaveCSS('text-decoration-line', 'underline');
  expect(host.getBoard().layout.objects[host.data]).toMatchObject({
    textSize: 57,
    textAlign: 'right',
    bold: true,
    italic: true,
    underline: true,
  });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(text).toHaveCSS('text-decoration-line', 'none');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(text).toHaveCSS('text-decoration-line', 'underline');
  await card.dblclick();
  const inline = page.getByRole('textbox', {
    name: 'Object text',
    exact: true,
  });
  await expect(inline).toHaveCSS('font-size', '57px');
  await expect(inline).toHaveCSS('text-align', 'right');
  await expect(inline).toHaveCSS('font-weight', '700');
  await expect(inline).toHaveCSS('font-style', 'italic');
  await inline.press('Escape');
  await openSelectionProperties(page);
  for (const name of ['Object bold', 'Object italic', 'Object underline']) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(
      page.getByRole('button', { name, exact: true }),
    ).toHaveAttribute('aria-pressed', 'false');
  }
  await expect(text).toHaveCSS('font-weight', '400');
  await expect(text).toHaveCSS('font-style', 'normal');
  await expect(text).toHaveCSS('text-decoration-line', 'none');
});

test('pen persists strokes as one edit, supports undo and copying, and cancels unfinished drawings', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  const area = page.getByLabel('Pen drawing area');
  const bounds = (await area.boundingBox())!;
  const start = { x: bounds.x + 300, y: bounds.y + 200 };
  await page.getByLabel('Pen width', { exact: true }).selectOption('6');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y + 50, { steps: 8 });
  expect(host.getBoard().nodes).toHaveLength(0);
  await page.mouse.move(start.x + 120, start.y + 10, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => host.getBoard().nodes.length).toBe(1);
  const node = host.getBoard().nodes[0];
  const visual = host.getBoard().layout.objects[node.id];
  expect(visual.drawing!.strokeWidth).toBe(6);
  expect(visual.drawing!.points.length).toBeGreaterThan(10);
  await expect(page.locator('.drawing-artwork polyline')).toHaveAttribute(
    'stroke',
    '#ffffff',
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(1);
  await page.mouse.move(start.x + 200, start.y + 100);
  await page.mouse.down();
  await page.mouse.move(start.x + 240, start.y + 140);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(host.getBoard().nodes).toHaveLength(1);
  await expect(area).toHaveCount(0);
  await page.locator('.drawing-artwork').locator('..').click();
  await openSelectionProperties(page);
  await expect(
    page.getByRole('toolbar', {
      name: /^(Object|Group|Relationship) toolbar$/,
    }),
  ).toBeVisible();
  await page.keyboard.press('Control+d');
  await expect.poll(() => host.getBoard().nodes.length).toBe(2);
  const copy = host.getBoard().nodes[1];
  expect(host.getBoard().layout.objects[copy.id].drawing).toEqual(
    visual.drawing,
  );
});

test('pen respects zoom, ignores clicks and cancelled pointers, and rejects stale strokes', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Pen', exact: true }).click();
  const area = page.getByLabel('Pen drawing area');
  const bounds = (await area.boundingBox())!;
  const start = { x: bounds.x + 300, y: bounds.y + 200 };
  await page.mouse.click(start.x, start.y);
  expect(host.getBoard().nodes).toHaveLength(0);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 100, start.y + 40, { steps: 5 });
  await area.dispatchEvent('pointercancel');
  await page.mouse.up();
  expect(host.getBoard().nodes).toHaveLength(0);
  host.rejectNext();
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 100, start.y + 40, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('alert')).toContainText('The board changed');
  expect(host.getBoard().nodes).toHaveLength(0);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 100, start.y + 40, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => host.getBoard().nodes.length).toBe(1);
  const visual = host.getBoard().layout.objects[host.getBoard().nodes[0].id];
  const viewport = await page
    .locator('.react-flow__viewport')
    .evaluate((element) => {
      const matrix = new DOMMatrix(getComputedStyle(element).transform);
      return { scale: matrix.a, x: matrix.e, y: matrix.f };
    });
  const first = visual.drawing!.points[0];
  expect(
    (visual.x + first.x * visual.width) * viewport.scale + viewport.x,
  ).toBeCloseTo(start.x - bounds.x, 0);
  expect(visual.width).toBeCloseTo(100 / viewport.scale + 3, 0);
});

test('saved rendering order restores after temporary selection elevation and supports undo and redo', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.apply({
    type: 'transform',
    items: [
      { id: host.data, x: 160, y: 160 },
      { id: host.system, x: 220, y: 160 },
    ],
  });
  const data = page.getByTestId(`rf__node-${host.data}`);
  const system = page.getByTestId(`rf__node-${host.system}`);
  const rank = async (node: typeof data) =>
    Number(await node.evaluate((element) => getComputedStyle(element).zIndex));
  const onTop = async () => {
    const bounds = await system.boundingBox();
    return page.evaluate(
      ({ x, y }) =>
        document
          .elementFromPoint(x, y)
          ?.closest('.react-flow__node')
          ?.getAttribute('data-id'),
      {
        x: bounds!.x + 10,
        y: bounds!.y + bounds!.height / 2,
      },
    );
  };
  await expect.poll(onTop).toBe(host.system);
  await data.click({ position: { x: 20, y: 30 } });
  await expect.poll(onTop).toBe(host.data);
  await data.click({ button: 'right', position: { x: 20, y: 30 } });
  await page
    .getByRole('menuitem', { name: 'Move to foreground', exact: true })
    .click();
  await expect.poll(onTop).toBe(host.data);
  // Selection already puts Data on top; wait for the saved order to render too.
  await expect
    .poll(async () => (await rank(data)) - (await rank(system)))
    .toBeGreaterThan(0);
  expect(host.getBoard().layout.objects[host.data].zIndex).toBeGreaterThan(
    host.getBoard().layout.objects[host.system].zIndex!,
  );
  // Select the exposed object body, clear of the foreground object's edge controls.
  await system.click({ position: { x: 180, y: 60 } });
  await expect.poll(onTop).toBe(host.system);
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 900, y: 600 } });
  await expect.poll(onTop).toBe(host.data);
  await data.click({ position: { x: 20, y: 30 } });
  await data.click({ button: 'right', position: { x: 20, y: 30 } });
  await page
    .getByRole('menuitem', { name: 'Move to background', exact: true })
    .click();
  await expect.poll(onTop).toBe(host.data);
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 900, y: 600 } });
  await expect.poll(onTop).toBe(host.system);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(onTop).toBe(host.data);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(onTop).toBe(host.system);
});

test('selected connector paths and drag handles stay above objects and labels', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.apply({
    type: 'transform',
    items: [{ id: host.system, x: 500, y: 330 }],
  });
  const id = randomUUID();
  await host.apply({
    type: 'addConnector',
    edge: {
      id,
      source: host.data,
      target: host.system,
      label: 'Overlapping connector label',
      direction: 'forward',
    },
    visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
  });
  const edge = page.getByTestId(`rf__edge-${id}`);
  await edge.dispatchEvent('click');
  const handle = connectorControls(page, id)
    .getByRole('button', { name: 'Move vertical connector segment' })
    .first();
  await expect(handle).toBeVisible();
  const cover = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: cover, text: 'Object text behind selected connector' },
    visual: {
      ...defaultVisual({ x: 280, y: 120 }),
      width: 190,
      height: 400,
      zIndex: 100,
    },
  });
  const before = structuredClone(host.getBoard());
  const isTop = (locator: Locator) =>
    locator.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return element.contains(
        document.elementFromPoint(
          bounds.x + bounds.width / 2,
          bounds.y + bounds.height / 2,
        ),
      );
    });
  await expect.poll(() => isTop(handle)).toBe(true);
  const sourceHandle = connectorControls(page, id).getByRole('button', {
    name: 'Move connector source endpoint',
  });
  await expect.poll(() => isTop(sourceHandle)).toBe(true);
  // A point beside the vertical handle still hits the selected connector shaft.
  const point = await handle.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y - 20 };
  });
  await expect
    .poll(() =>
      page.evaluate(
        ({ x, y }) =>
          document
            .elementFromPoint(x, y)
            ?.closest('.react-flow__edge')
            ?.getAttribute('data-id'),
        point,
      ),
    )
    .toBe(id);
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 900, y: 600 } });
  await expect(handle).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        ({ x, y }) =>
          document
            .elementFromPoint(x, y)
            ?.closest('.react-flow__node')
            ?.getAttribute('data-id'),
        point,
      ),
    )
    .toBe(cover);
  expect(host.getBoard()).toEqual(before);
});

test('selected elbow segment handles move perpendicular, preserve stubs and undo atomically', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await host.apply({
    type: 'addConnector',
    edge: {
      id: randomUUID(),
      source: host.data,
      target: host.system,
      label: '',
      direction: 'forward',
    },
    visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
  });
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  const id = host.getBoard().edges[0].id;
  const edge = page.getByTestId(`rf__edge-${id}`);
  const path = edge.locator('.react-flow__edge-path');
  await expect(path).toBeAttached();
  const midpoint = await path.evaluate((element) => {
    const path = element as SVGPathElement;
    const point = path
      .getPointAtLength(path.getTotalLength() / 2)
      .matrixTransform(path.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(midpoint.x, midpoint.y);
  const original = await path.getAttribute('d');
  const originalRoute = await path.getAttribute('data-routing-path');
  const drag = async (name: string, dx: number, dy: number) => {
    const handle = connectorControls(page, id)
      .getByRole('button', { name })
      .first();
    const bounds = (await handle.boundingBox())!;
    const x = bounds.x + bounds.width / 2,
      y = bounds.y + bounds.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
  };
  await drag('Move horizontal connector segment', 45, 65);
  await expect
    .poll(() => host.getBoard().layout.connectors[id].bendPoints)
    .toBeDefined();
  await expect(path).not.toHaveAttribute('d', original!);
  await expect(path).toHaveAttribute('d', /A/);
  await expect(path).not.toHaveAttribute('data-routing-path', /[AQ]/);
  const first = await path.getAttribute('d');
  const firstBends = structuredClone(
    host.getBoard().layout.connectors[id].bendPoints,
  );
  await drag('Move vertical connector segment', 50, 30);
  await expect
    .poll(() => host.getBoard().layout.connectors[id].bendPoints)
    .not.toEqual(firstBends);
  await expect(path).not.toHaveAttribute('d', first!);
  // The first and last sections stay attached and straight at their original coordinates.
  const points = (value: string) =>
    Array.from(value.matchAll(/[ML]\s*(-?[\d.]+) (-?[\d.]+)/g), (match) => ({
      x: Number(match[1]),
      y: Number(match[2]),
    }));
  const secondRoute = await path.getAttribute('data-routing-path');
  expect(points(secondRoute!).slice(0, 2)).toEqual(
    points(originalRoute!).slice(0, 2),
  );
  expect(points(secondRoute!).slice(-2)).toEqual(
    points(originalRoute!).slice(-2),
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(path).toHaveAttribute('d', first!);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(path).toHaveAttribute('d', original!);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(path).toHaveAttribute('d', first!);
  const handle = connectorControls(page, id)
    .getByRole('button', { name: 'Move vertical connector segment' })
    .first();
  const bounds = (await handle.boundingBox())!;
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(bounds.x + 80, bounds.y);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(path).toHaveAttribute('d', first!);
  await host.apply({
    type: 'updateConnectorVisual',
    id,
    changes: { routing: 'straight' },
  });
  await expect(
    connectorControls(page, id).getByRole('button', {
      name: /Move .* connector segment/,
    }),
  ).toHaveCount(0);
});

test('dragging nearby connector corners merges them into one line at different zoom levels', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const id = randomUUID();
  const bendPoints = [
    { x: 360, y: 210 },
    { x: 360, y: 270 },
    { x: 420, y: 270 },
    { x: 420, y: 210 },
  ];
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
      bendPoints,
    },
  });
  const edge = page.getByTestId(`rf__edge-${id}`);
  const path = edge.locator('.react-flow__edge-path');
  await expect(path).toBeAttached();
  const screen = (x: number, y: number) =>
    path.evaluate(
      (element, point) => {
        const matrix = (element as SVGPathElement).getScreenCTM()!;
        const p = new DOMPoint(point.x, point.y).matrixTransform(matrix);
        return { x: p.x, y: p.y };
      },
      { x, y },
    );
  const middle = await screen(390, 270);
  await page.mouse.click(middle.x, middle.y);
  for (const zoomOut of [false, true]) {
    if (zoomOut) {
      await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
      await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
    }
    const handle = connectorControls(page, id)
      .getByRole('button', { name: 'Move horizontal connector segment' })
      .nth(1);
    const bounds = (await handle.boundingBox())!;
    const lane = await screen(390, 210);
    await page.mouse.move(
      bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(lane.x, lane.y + 4, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(() => host.getBoard().layout.connectors[id].bendPoints)
      .toEqual([]);
    await expect(
      connectorControls(page, id).getByRole('button', {
        name: 'Move horizontal connector segment',
      }),
    ).toHaveCount(1);
    await expect(
      connectorControls(page, id).getByRole('button', {
        name: 'Move vertical connector segment',
      }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect
      .poll(() => host.getBoard().layout.connectors[id].bendPoints)
      .toEqual(bendPoints);
    await expect(
      connectorControls(page, id).getByRole('button', {
        name: 'Move horizontal connector segment',
      }),
    ).toHaveCount(3);
  }
});

test('Legend groups organize types and collapse independently while retaining placement', async ({
  page,
}) => {
  const host = await fixture(page);
  const type = (id: string, name: string, group?: string) => ({
    id,
    name,
    description: '',
    ...(group ? { group } : {}),
    style: {
      shape: 'rounded' as const,
      fill: '#283749',
      width: 160,
      height: 80,
    },
  });
  await host.setLegend({
    revision: 'groups',
    catalog: {
      schemaVersion: 1,
      types: [
        type('function', 'Function', 'Operations'),
        type('data', 'Data'),
        type('method', 'Method', 'Operations'),
        type('entity', 'Entity', 'Objects'),
      ],
    },
  });
  const legend = page.getByRole('region', { name: 'Legend', exact: true });
  const operations = legend.getByRole('button', {
    name: 'Operations',
    exact: true,
  });
  await expect(legend.locator('.legend-group-toggle')).toHaveText([
    'Operations▾',
    'Objects▾',
  ]);
  await expect(
    legend
      .locator('.legend-group')
      .first()
      .getByRole('button', { name: /^Add / }),
  ).toHaveText(['Function', 'Method']);
  await operations.click();
  await expect(operations).toHaveAttribute('aria-expanded', 'false');
  await expect(
    legend.getByRole('button', { name: 'Add Function' }),
  ).toHaveCount(0);
  await expect(
    legend.getByRole('button', { name: 'Add Entity' }),
  ).toBeVisible();
  await host.setLegend({ ...host.getLegend(), revision: 'refresh' });
  await expect(operations).toHaveAttribute('aria-expanded', 'false');
  await operations.focus();
  await page.keyboard.press('Enter');
  await expect(operations).toHaveAttribute('aria-expanded', 'true');
  await legend
    .getByRole('button', { name: 'Add Function', exact: true })
    .focus();
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => host.getBoard().nodes.length).toBe(3);
  expect(host.getBoard().nodes[2].typeId).toBe('function');
});

test('Legend groups a multi-selection and renames the section with Undo', async ({
  page,
}) => {
  const host = await fixture(page);
  await newLegendType(page, 'Function');
  await newLegendType(page, 'Method');
  const legend = page.getByRole('region', { name: 'Legend', exact: true });
  const first = legend.getByRole('button', {
    name: 'Add Function',
    exact: true,
  });
  const second = legend.getByRole('button', {
    name: 'Add Method',
    exact: true,
  });
  const group = legend.getByRole('button', {
    name: 'Unnamed group',
    exact: true,
  });
  const editor = page.getByRole('dialog', { name: 'Type editor' });
  const footerGroup = editor.getByRole('button', {
    name: 'Add to group',
    exact: true,
  });
  const remove = editor.getByRole('button', { name: 'Delete type' });
  expect((await footerGroup.boundingBox())!.x).toBeLessThan(
    (await remove.boundingBox())!.x,
  );
  await footerGroup.click();
  await expect(group).toBeVisible();
  expect(host.getBoard().legendOrder).toMatchObject([
    'type:Function',
    { name: '', entries: ['type:Method'] },
  ]);
  await expect(editor).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(group).toHaveCount(0);

  await first.click();
  await second.click({ modifiers: ['Shift'] });
  await second.click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveText([
    'Edit',
    'Add to group',
    'Remove',
  ]);
  await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeDisabled();
  await page.getByRole('menuitem', { name: 'Add to group' }).click();
  await expect(group).toBeVisible();
  await group.dblclick();
  await commitField(legend.getByLabel('Legend group name'), 'Code concepts');
  const named = legend.getByRole('button', {
    name: 'Code concepts',
    exact: true,
  });
  await expect(named).toBeVisible();
  expect(host.getBoard().legendOrder).toMatchObject([
    { name: 'Code concepts', entries: ['type:Function', 'type:Method'] },
  ]);
  await page
    .getByRole('button', { name: 'Legend options', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Collapse all Groups' }).click();
  await expect(first).toBeHidden();
  await page
    .getByRole('button', { name: 'Legend options', exact: true })
    .click();
  await page.getByRole('menuitem', { name: 'Unfold all Groups' }).click();
  await expect(first).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(group).toBeVisible();
});

test('Legend edits individual types and removes mixed selections in one step', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await newLegendType(page, 'Task');
  await newLegendType(page, 'Keep');
  await newLegendType(page, 'Frame');
  await page.getByRole('button', { name: 'Type shape', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Select shape' })
    .getByRole('button', { name: 'Group', exact: true })
    .click();
  const groupEditor = page.getByRole('dialog', { name: 'Group type editor' });
  await groupEditor.press('Escape');
  const task = page.getByRole('button', { name: 'Add Task', exact: true });
  const keep = page.getByRole('button', { name: 'Add Keep', exact: true });
  const frame = page.getByRole('button', { name: 'Add Frame', exact: true });
  const edit = page.getByRole('menuitem', { name: 'Edit' });
  const remove = page.getByRole('menuitem', { name: 'Remove' });
  await task.click();
  await keep.click({ modifiers: ['Control'] });
  await frame.click({ button: 'right' });
  await expect(page.getByRole('menuitem')).toHaveText([
    'Edit',
    'Add to group',
    'Remove',
  ]);
  await edit.click();
  await expect(groupEditor).toBeVisible();
  await groupEditor.press('Escape');
  await task.click({ button: 'right' });
  await edit.click();
  await expect(page.getByLabel('Type name', { exact: true })).toHaveValue(
    'Task',
  );
  await task.click();
  await frame.click({ modifiers: ['Control'] });
  await frame.click({ button: 'right' });
  await expect(edit).toBeDisabled();
  await page.getByRole('menuitem', { name: 'Add to group' }).click();
  await expect(page.locator('.legend-group .type-item')).toHaveText([
    'Task',
    'Frame',
  ]);
  const before = structuredClone(host.getBoard());
  await task.click({ button: 'right' });
  await remove.click();
  await expect(task).toHaveCount(0);
  await expect(frame).toHaveCount(0);
  await expect(keep).toBeVisible();
  await expect(page.locator('.legend-group')).toHaveCount(0);
  await expect(page.locator('.canvas')).not.toHaveClass(/drawing/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(frame).toBeVisible();
  expect(host.getBoard()).toEqual(before);
  await task.click({ button: 'right' });
  await remove.click();
  await expect(task).toHaveCount(0);
  await expect(frame).toBeVisible();
  await frame.click({ button: 'right' });
  await remove.click();
  await expect(frame).toHaveCount(0);
  await expect(keep).toBeVisible();
});

test('Legend section actions rename, regroup and ungroup without deleting types', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await newLegendType(page, 'Task');
  const task = page.getByRole('button', { name: 'Add Task', exact: true });
  await task.click({ button: 'right' });
  const action = (name: string) =>
    page.getByRole('menuitem', { name, exact: true });
  await action('Add to group').click();
  const section = page.locator('.legend-group-toggle');
  await section.click({ button: 'right' });
  await action('Edit').click();
  await commitField(page.getByLabel('Legend group name'), 'Tasks');
  await expect(section).toContainText('Tasks');
  await section.click();
  await expect(task).toBeHidden();
  await section.click({ button: 'right' });
  await action('Add to group').click();
  await expect(section).toContainText('Unnamed group');
  await expect(task).toBeVisible();
  await section.click({ button: 'right' });
  await action('Remove').click();
  await expect(section).toHaveCount(0);
  await expect(task).toBeVisible();
  expect(host.getBoard().legendOrder).toEqual(['type:Task']);
});

test('context shortcuts and buttons copy selection modes without changing the board or intercepting text editing', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = JSON.stringify(host.getBoard());
  const requests = () =>
    host.messages.filter(
      (value) =>
        (value as { intent?: { type: string } }).intent?.type === 'copyContext',
    );
  await page.getByTestId(`rf__node-${host.data}`).click();
  await page.keyboard.press('Control+c');
  await expect.poll(() => requests().length).toBe(1);
  expect(requests()[0]).toMatchObject({
    intent: { ids: [host.data], mode: 'connections' },
  });
  await expect(
    page.getByRole('button', { name: 'Copy context', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('Control+Shift+C');
  await expect.poll(() => requests().length).toBe(2);
  expect(requests()[1]).toMatchObject({
    intent: { ids: [host.data], mode: 'selection' },
  });
  await expect(
    page.getByRole('button', { name: 'Copy context', exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Copy selection only', exact: true }),
  ).toBeHidden();
  await page.getByTestId(`rf__node-${host.data}`).dblclick();
  await page.locator('.inline-text').press('Control+c');
  expect(requests().length).toBe(2);
  await page.keyboard.press('Escape');
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 800, y: 500 } });
  await expect(
    page.getByRole('button', { name: 'Copy selection only', exact: true }),
  ).toBeHidden();
  await page.getByRole('button', { name: 'Copy context', exact: true }).click();
  await expect.poll(() => requests().length).toBe(3);
  expect(requests()[2]).toMatchObject({
    intent: { ids: [], mode: 'connections' },
  });
  expect(JSON.stringify(host.getBoard())).toBe(before);
});

test('canvas copy/paste creates fresh selected objects, repeats with offsets, undoes, and leaves text paste native', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await page.keyboard.press('Control+c');
  await expect(
    page.getByRole('button', { name: 'Copy context', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('Control+v');
  await expect.poll(() => host.getBoard().nodes.length).toBe(3);
  const copy = host
    .getBoard()
    .nodes.find(
      (node) => node.id !== host.data && node.text === 'Player data',
    )!;
  await expect(page.getByTestId(`rf__node-${copy.id}`)).toHaveClass(/selected/);
  expect(host.getBoard().layout.objects[copy.id].x).toBe(
    host.getBoard().layout.objects[host.data].x + 32,
  );
  await page.keyboard.press('Control+v');
  await expect.poll(() => host.getBoard().nodes.length).toBe(4);
  const copies = host
    .getBoard()
    .nodes.filter(
      (node) => node.text === 'Player data' && node.id !== host.data,
    );
  expect(
    new Set(copies.map((node) => host.getBoard().layout.objects[node.id].x))
      .size,
  ).toBe(2);
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect.poll(() => host.getBoard().nodes.length).toBe(3);
  await page.keyboard.press('Control+Shift+Z');
  await expect.poll(() => host.getBoard().nodes.length).toBe(4);
  await page.getByTestId(`rf__node-${host.system}`).dblclick();
  const before = host.messages.filter(
    (m) => (m as { intent?: { type: string } }).intent?.type === 'pasteContext',
  ).length;
  await page.locator('.inline-text').press('Control+v');
  expect(
    host.messages.filter(
      (m) =>
        (m as { intent?: { type: string } }).intent?.type === 'pasteContext',
    ).length,
  ).toBe(before);
  await page.keyboard.press('Escape');
});

test('groups target members directly and preserve frame operations and nested groups', async ({
  page,
}) => {
  const host = await fixture(page);
  await expect(
    page.getByRole('button', { name: 'Container', exact: true }),
  ).toHaveCount(0);
  await card(page, 'Player data').click();
  await card(page, 'Movement system').click({ modifiers: ['Shift'] });
  await page.keyboard.press('g');
  await expect.poll(() => host.getBoard().nodes[0]?.kind).toBe('group');
  const group = host.getBoard().nodes[0].id;
  await expect(page.getByTestId(`rf__node-${group}`)).toHaveClass(/selected/);
  await openSelectionProperties(page);
  await expect(
    page.getByLabel('Group fill colour', { exact: true }),
  ).toBeVisible();
  expect(host.getBoard().nodes[0].entries).toHaveLength(2);
  const clear = () =>
    page.locator('.react-flow__pane').click({ position: { x: 100, y: 650 } });
  await clear();
  await card(page, 'Player data').click();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  await expect(page.getByTestId(`rf__node-${host.data}`)).toHaveClass(
    /selected/,
  );
  await card(page, 'Movement system').click();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  await expect(page.getByTestId(`rf__node-${host.system}`)).toHaveClass(
    /selected/,
  );
  await card(page, 'Player data').click();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  await expect(page.getByTestId(`rf__node-${host.data}`)).toHaveClass(
    /selected/,
  );
  await clear();
  await card(page, 'Movement system').click();
  await expect(page.getByTestId(`rf__node-${host.system}`)).toHaveClass(
    /selected/,
  );
  await card(page, 'Player data').click();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  await expect(page.getByTestId(`rf__node-${host.data}`)).toHaveClass(
    /selected/,
  );
  const before = structuredClone(host.getBoard());
  await page.locator('.canvas').focus();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].x)
    .toBeGreaterThan(before.layout.objects[host.data].x);
  expect(host.getBoard().layout.objects[host.system]).toEqual(
    before.layout.objects[host.system],
  );
  const frame = page.getByTestId(`rf__node-${group}`);
  await frame.click({ position: { x: 8, y: 8 } });
  await expect(frame).toHaveClass(/selected/);
  await dragObject(page, 'Player data', 40, 0);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].x)
    .toBeGreaterThan(before.layout.objects[host.data].x);
  expect(host.getBoard().layout.objects[host.system]).toEqual(
    before.layout.objects[host.system],
  );
  await frame.click({ position: { x: 8, y: 8 } });
  await expect(frame).toHaveClass(/selected/);
  await dragObject(page, frame, 60, 40);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.system].x)
    .toBeGreaterThan(before.layout.objects[host.system].x);
  await openSelectionProperties(page);
  await expect(
    page.getByRole('toolbar', {
      name: /^(Object|Group|Relationship) toolbar$/,
    }),
  ).toBeVisible();
  await page.keyboard.press('Control+d');
  await expect.poll(() => host.getBoard().nodes.length).toBe(2);
  const copy = host.getBoard().nodes.find((n) => n.id !== group)!;
  expect(copy.kind).toBe('group');
  expect(copy.entries).toHaveLength(2);
  expect(copy.entries![0].id).not.toBe(host.data);
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect.poll(() => host.getBoard().nodes.length).toBe(1);
  await host.apply({
    type: 'addObject',
    node: { id: randomUUID(), text: 'Outside' },
    visual: defaultVisual({ x: 800, y: 400 }),
  });
  await clear();
  await frame.click({ position: { x: 8, y: 8 } });
  await card(page, 'Outside').click({ modifiers: ['Shift'] });
  await page.keyboard.press('g');
  await expect.poll(() => host.getBoard().nodes.length).toBe(1);
  const outer = host.getBoard().nodes[0];
  expect(
    outer.entries?.some((n) => n.id === group && n.entries?.length === 2),
  ).toBe(true);
  await clear();
  await card(page, 'Player data').click();
  await expect(page.getByTestId(`rf__node-${host.data}`)).toHaveClass(
    /selected/,
  );
  await frame.click({ position: { x: 8, y: 8 } });
  await expect(frame).toHaveClass(/selected/);
  await expect(page.getByTestId(`rf__node-${outer.id}`)).not.toHaveClass(
    /selected/,
  );
  await clear();
  await page
    .getByTestId(`rf__node-${outer.id}`)
    .click({ position: { x: 8, y: 8 } });
  await page
    .getByRole('toolbar', { name: 'Group toolbar', exact: true })
    .getByRole('button', { name: 'Unlink group', exact: true })
    .click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(2);
  expect(host.getBoard().nodes.some((n) => n.id === group)).toBe(true);
});

for (const appearance of ['outlined', 'filled', 'invisible'] as const) {
  test(`${appearance} groups select members immediately and frames through empty space or outlines`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const group = randomUUID();
    await host.apply({
      type: 'createGroup',
      ids: [host.data, host.system],
      groupId: group,
    });
    await host.apply({
      type: 'updateVisual',
      id: group,
      changes: {
        groupFill: appearance === 'filled',
        groupOutline: appearance !== 'invisible',
      },
    });
    const frame = page.getByTestId(`rf__node-${group}`);
    const data = page.getByTestId(`rf__node-${host.data}`);
    const system = page.getByTestId(`rf__node-${host.system}`);
    const clear = () =>
      page.locator('.react-flow__pane').click({ position: { x: 100, y: 650 } });
    await clear();
    await data.click();
    await expect(data).toHaveClass(/selected/);
    await expect(frame).not.toHaveClass(/selected/);
    await expect(system).not.toHaveClass(/selected/);
    await frame.click({ position: { x: 8, y: 8 } });
    await expect(frame).toHaveClass(/selected/);
    // Members stay directly selectable even while the frame owns the selection.
    await system.click();
    await expect(system).toHaveClass(/selected/);
    await expect(frame).not.toHaveClass(/selected/);
    await expect(data).not.toHaveClass(/selected/);
    await data.click({ modifiers: ['Shift'] });
    await expect(data).toHaveClass(/selected/);
    await expect(system).toHaveClass(/selected/);
    await expect(frame).not.toHaveClass(/selected/);
    await clear();
    const bounds = (await frame.boundingBox())!;
    await frame.click({ position: { x: bounds.width / 2, y: 1 } });
    await expect(frame).toHaveClass(/selected/);
    // Selection alone never creates a board edit.
    expect(host.getBoard().nodes[0].entries).toHaveLength(2);
    expect(
      host.messages.filter((m) => (m as { type: string }).type === 'intent'),
    ).toHaveLength(0);
  });
}

test('group frames have equal padding and keep names outside their geometry', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await card(page, 'Movement system').click({ modifiers: ['Shift'] });
  await page.keyboard.press('g');
  await expect.poll(() => host.getBoard().nodes[0]?.kind).toBe('group');
  await expect(
    page.getByTestId(`rf__node-${host.getBoard().nodes[0].id}`),
  ).toHaveClass(/selected/);
  await openSelectionProperties(page);
  await expect(
    page.getByLabel('Group fill colour', { exact: true }),
  ).toBeVisible();
  const groupId = host.getBoard().nodes[0].id;
  const frame = page
    .getByTestId(`rf__node-${groupId}`)
    .locator('.object-shape');
  const checkPadding = async () => {
    const bounds = (await frame.boundingBox())!;
    const first = (await card(page, 'Player data').boundingBox())!;
    const second = (await card(page, 'Movement system').boundingBox())!;
    const visual = host.getBoard().layout.objects[groupId];
    const zoom = bounds.width / visual.width;
    expect(Math.min(first.y, second.y) - bounds.y).toBeCloseTo(20 * zoom, 0);
    expect(
      bounds.y +
        bounds.height -
        Math.max(first.y + first.height, second.y + second.height),
    ).toBeCloseTo(20 * zoom, 0);
    expect(Math.min(first.x, second.x) - bounds.x).toBeCloseTo(20 * zoom, 0);
    expect(
      bounds.x +
        bounds.width -
        Math.max(first.x + first.width, second.x + second.width),
    ).toBeCloseTo(20 * zoom, 0);
  };
  await checkPadding();
  await card(page, 'Untitled').dblclick({ position: { x: 8, y: 8 } });
  const name = page.getByLabel('Object text', { exact: true });
  await name.fill('Group name\nOutside the frame');
  await name.press('Tab');
  await expect
    .poll(() => host.getBoard().nodes[0].text)
    .toBe('Group name\nOutside the frame');
  await checkPadding();
  const label = (await page
    .getByTestId(`rf__node-${groupId}`)
    .locator('.object-text')
    .boundingBox())!;
  const bounds = (await frame.boundingBox())!;
  expect(label.y + label.height).toBeLessThanOrEqual(bounds.y);
  await expect(
    page.getByTestId(`rf__node-${groupId}`).locator('article'),
  ).toHaveCSS('margin-top', '0px');
  await expect(
    page.getByTestId(`rf__node-${groupId}`).locator('article'),
  ).toHaveCSS('padding-top', '0px');
});

test('group names, colours, comments, resizing and drag-in membership persist atomically', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await card(page, 'Movement system').click({ modifiers: ['Shift'] });
  await page.keyboard.press('g');
  await expect.poll(() => host.getBoard().nodes[0]?.kind).toBe('group');
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 800, y: 500 } });
  await page
    .getByTestId(`rf__node-${host.getBoard().nodes[0].id}`)
    .click({ position: { x: 8, y: 8 } });
  await openSelectionProperties(page);
  await card(page, 'Untitled').dblclick({ position: { x: 8, y: 8 } });
  const name = page.getByLabel('Object text', { exact: true });
  await name.fill('Systems');
  await name.press('Tab');
  await expect.poll(() => host.getBoard().nodes[0].text).toBe('Systems');
  await page
    .getByRole('toolbar', { name: /^(Object|Group|Relationship) toolbar$/ })
    .getByRole('button', { name: 'Group outline colour', exact: true })
    .click();
  await setCustomColour(page, '#e64d66');
  await expect
    .poll(
      () =>
        host.getBoard().layout.objects[host.getBoard().nodes[0].id]
          .groupOutlineColour,
    )
    .toBe('#e64d66');
  await page.getByRole('button', { name: 'Add comment' }).click();
  const comment = page.getByRole('textbox', {
    name: 'Object comment',
    exact: true,
  });
  await comment.fill('Related systems');
  await comment.press('Tab');
  await expect
    .poll(() => host.getBoard().nodes[0].comment)
    .toBe('Related systems');
  await expect(card(page, 'Systems').locator('rect')).toHaveAttribute(
    'fill',
    'transparent',
  );
  await expect(card(page, 'Systems').locator('rect')).toHaveAttribute(
    'stroke',
    '#e64d66',
  );

  const before = structuredClone(host.getBoard());
  const handle = page.getByLabel('Resize selection bottom right', {
    exact: true,
  });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 70,
    box.y + box.height / 2 + 40,
    { steps: 10 },
  );
  expect(host.getBoard()).toEqual(before);
  await page.mouse.up();
  await expect
    .poll(
      () => host.getBoard().layout.objects[host.getBoard().nodes[0].id].width,
    )
    .toBeGreaterThan(before.layout.objects[before.nodes[0].id].width);
  expect(host.getBoard().layout.objects[host.data]).toEqual(
    before.layout.objects[host.data],
  );
  expect(host.getBoard().layout.objects[host.system]).toEqual(
    before.layout.objects[host.system],
  );
  const third = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: third, text: 'New member' },
    visual: { ...defaultVisual({ x: 800, y: 420 }), width: 80, height: 60 },
  });
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 800, y: 650 } });
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  await dragObject(page, 'New member', -450, -240);
  await page.mouse.up();
  await expect.poll(() => host.getBoard().nodes[0].entries?.length).toBe(3);
});
