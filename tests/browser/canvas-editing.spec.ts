import {
  emptyCatalog,
  resolveVisual,
  typedLayout,
} from '../../src/board/legend/types';
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { defaultVisual, allObjects } from '../../src/board/model';
import { parseClientMessage } from '../../src/board/protocol/messages';
import {
  fixture,
  card,
  openSelectionProperties,
  field,
  connect,
  dragObject,
  newLegendType,
  commitField,
  setCustomColour,
} from './canvas.helpers';

test('all drawing tools create objects and inline multiline editing commits or cancels', async ({
  page,
}) => {
  const host = await fixture(page, true);
  for (const [i, label] of [
    'Rectangle',
    'Rounded rectangle',
    'Ellipse',
    'Diamond',
    'Cylinder',
    'Sticky note',
    'Text',
  ].entries()) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.locator('.react-flow__pane').click({
      position: { x: 80 + (i % 4) * 240, y: 220 + Math.floor(i / 4) * 220 },
    });
    await expect.poll(() => host.getBoard().nodes.length).toBe(i + 1);
    const input = page
      .getByTestId(`rf__node-${host.getBoard().nodes[i].id}`)
      .getByLabel('Object text');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('');
    expect(host.getBoard().nodes[i].text).toBe('');
    expect(
      host.getBoard().layout.objects[host.getBoard().nodes[i].id],
    ).toMatchObject({
      width: 160,
      height: 90,
      heightMode: 'auto',
      minHeight: 90,
    });
    await page.keyboard.insertText(`${label}\nnotes`);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await expect
      .poll(() => host.getBoard().nodes[i].text)
      .toBe(`${label}\nnotes`);
  }
  const first = page.getByTestId(`rf__node-${host.getBoard().nodes[0].id}`);
  await first.dblclick();
  await page.getByLabel('Object text', { exact: true }).fill('Player\ndata');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].text).toBe('Player\ndata');
  await first.click();
  await page.keyboard.press('F2');
  await page.getByLabel('Object text', { exact: true }).fill('cancelled');
  await page.keyboard.press('Escape');
  expect(host.getBoard().nodes[0].text).toBe('Player\ndata');
});

test('closing a canvas warning leaves the board untouched and allows the same warning again', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const alert = page.getByRole('alert');
  for (const key of ['click', 'Enter']) {
    host.rejectNext();
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page
      .locator('.react-flow__pane')
      .click({ position: { x: 300, y: 240 } });
    await expect(alert).toContainText('The board changed');
    const revision = host.revision();
    const close = alert.getByRole('button', { name: 'Close warning' });
    if (key === 'click') await close.click();
    else await close.press(key);
    await expect(alert).toHaveCount(0);
    expect(host.revision()).toBe(revision);
    expect(host.getBoard().nodes).toHaveLength(0);
  }
});

test('closing an invalid board warning keeps editing disabled', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.post({
    type: 'invalid',
    revision: host.revision(),
    error: 'Invalid board',
  });
  await page.getByRole('button', { name: 'Close warning' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Rectangle', exact: true }),
  ).toBeDisabled();
});

test('rejected creation does not open text editing and retry focuses the new object', async ({
  page,
}) => {
  const host = await fixture(page, true);
  host.rejectNext();
  const rectangle = page.getByRole('button', {
    name: 'Rectangle',
    exact: true,
  });
  const pane = page.locator('.react-flow__pane');
  await rectangle.click();
  await pane.click({ position: { x: 300, y: 240 } });
  await expect(page.getByRole('alert')).toContainText('The board changed');
  expect(host.getBoard().nodes).toHaveLength(0);
  await expect(page.locator('.inline-text')).toHaveCount(0);
  await rectangle.click();
  await pane.click({ position: { x: 300, y: 240 } });
  await expect(page.getByLabel('Object text', { exact: true })).toBeFocused();
  await page.keyboard.insertText('Retry');
  await page.keyboard.press('Escape');
  expect(host.getBoard().nodes[0].text).toBe('');
});

test('inspector changes type, appearance and dimensions; resize gesture is undoable', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  await card(page, 'Player data').dblclick();
  await page
    .getByLabel('Object text', { exact: true })
    .fill('Player\ndata model');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect
    .poll(() => host.getBoard().nodes[0].text)
    .toBe('Player\ndata model');
  await page.getByRole('button', { name: 'Add comment' }).click();
  await page
    .getByRole('textbox', { name: 'Object comment', exact: true })
    .fill('Shown only in the object properties.');
  await page.getByRole('combobox', { name: 'Object type' }).focus();
  await expect
    .poll(() => host.getBoard().nodes[0].text)
    .toBe('Player\ndata model');
  await expect
    .poll(() => host.getBoard().nodes[0].comment)
    .toBe('Shown only in the object properties.');
  await field(page, 'Type label', 'Component');
  await expect
    .poll(() => host.getBoard().nodes[0].objectType)
    .toBe('Component');
  await page.getByRole('button', { name: 'Object shape', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Select shape' })
    .getByRole('button', { name: 'Diamond', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await page.getByRole('button', { name: 'Function', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].fill)
    .toBe('function');
  await field(page, 'Colour', '#abcdef');
  await field(page, 'Width', '240');
  await field(page, 'Height', '160');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].height)
    .toBe(160);
  expect(host.getBoard().layout.objects[host.data]).toMatchObject({
    shape: 'diamond',
    fill: '#abcdef',
    width: 240,
  });
  const handle = page
    .getByTestId(`rf__node-${host.data}`)
    .locator('.react-flow__resize-control.handle.bottom.right');
  const rect = (await handle.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + 70, rect.y + 50, { steps: 10 });
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].width)
    .toBeGreaterThan(240);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].width)
    .toBe(240);
});

test('multi-object properties show shared and varied values and edit the selection atomically', async ({
  page,
}) => {
  const host = await fixture(page);
  const untouched = structuredClone(host.getBoard());
  await host.apply({
    type: 'updateVisual',
    id: host.system,
    changes: { fill: '#abcdef', width: 240, bold: true },
  });
  await card(page, 'Player data').click();
  await card(page, 'Movement system').click({ modifiers: ['Shift'] });
  await openSelectionProperties(page);
  const properties = page.getByRole('toolbar', { name: 'Object toolbar' });
  await expect(properties.getByRole('tablist')).toHaveCount(0);
  await expect(properties.getByLabel('Object colour')).toHaveCSS(
    'border-top-style',
    'solid',
  );
  await expect(
    properties.getByLabel('Object colour').locator('.mixed-colour'),
  ).toHaveCount(1);
  await expect(properties.getByLabel('Width settings')).toHaveAttribute(
    'data-mixed',
    'true',
  );
  await expect(properties.getByLabel('Height settings')).not.toHaveAttribute(
    'data-mixed',
    'true',
  );
  await expect(properties.getByLabel('Object bold')).toHaveAttribute(
    'aria-pressed',
    'mixed',
  );
  await expect(properties.getByLabel('Object shape')).toHaveAttribute(
    'data-mixed',
    'true',
  );
  const before = structuredClone(host.getBoard());
  await properties.getByLabel('Object colour').click();
  await properties.getByRole('button', { name: 'String', exact: true }).click();
  await expect
    .poll(() =>
      Object.values(host.getBoard().layout.objects).map(
        (visual) => visual.fill,
      ),
    )
    .toEqual(['string', 'string']);
  await expect(properties.locator('.mixed-colour')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(properties.locator('.mixed-colour')).toHaveCount(0);
  await field(page, 'Width', '260');
  await expect
    .poll(() =>
      Object.values(host.getBoard().layout.objects).map(
        (visual) => visual.width,
      ),
    )
    .toEqual([260, 260]);
  await properties.getByLabel('Object bold', { exact: true }).click();
  await expect(
    properties.getByLabel('Object bold', { exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await host.setLegend({
    revision: 'types',
    catalog: {
      schemaVersion: 1,
      types: [
        {
          id: 'shared',
          name: 'Shared',
          description: '',
          style: { shape: 'ellipse', fill: '#aabbcc', width: 200, height: 120 },
        },
      ],
    },
  });
  await host.apply({
    type: 'setType',
    id: host.data,
    typeId: 'shared',
    visual: typedLayout(host.getBoard().layout.objects[host.data]),
  });
  await expect(
    properties
      .getByRole('combobox', { name: 'Object type', exact: true })
      .locator('option:checked'),
  ).toHaveText('Mixed');
  await properties
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('shared');
  await expect
    .poll(() => host.getBoard().nodes.map((node) => node.typeId))
    .toEqual(['shared', 'shared']);
  await properties
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('');
  await expect
    .poll(() => host.getBoard().nodes.map((node) => node.typeId))
    .toEqual([undefined, undefined]);
  expect(host.getBoard().nodes.map((node) => node.text)).toEqual(
    untouched.nodes.map((node) => node.text),
  );
});

test('multi-connector properties apply only to selected connectors with mixed states and undo', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const ids: string[] = [randomUUID(), randomUUID(), randomUUID()];
  for (const [i, id] of ids.entries()) {
    await host.apply({
      type: 'addConnector',
      edge: {
        id,
        source: host.data,
        target: host.system,
        label: `Connection ${i}`,
        direction: i === 1 ? 'both' : 'forward',
      },
      visual: {
        routing: i === 1 ? 'straight' : 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
        lineStyle: i === 1 ? 'dotted' : 'solid',
        color: i === 1 ? '#abcdef' : '#123456',
        labelPosition: 0.1,
        ...(i !== 1
          ? {
              bendPoints: [
                { x: 360, y: 210 },
                { x: 360, y: 330 + i * 100 },
                { x: 440, y: 330 + i * 100 },
                { x: 440, y: 210 },
              ],
            }
          : {}),
      },
    });
  }
  const screen = (x: number, y: number) =>
    page
      .getByTestId(`rf__edge-${ids[0]}`)
      .locator('.react-flow__edge-path')
      .evaluate(
        (element, point) => {
          const transformed = new DOMPoint(point.x, point.y).matrixTransform(
            (element as SVGPathElement).getScreenCTM()!,
          );
          return { x: transformed.x, y: transformed.y };
        },
        { x, y },
      );
  const first = await screen(400, 330);
  await page.mouse.click(first.x, first.y);
  await expect(page.getByTestId(`rf__edge-${ids[0]}`)).toHaveClass(/selected/);
  const second = await page
    .getByTestId(`rf__edge-${ids[1]}`)
    .locator('.react-flow__edge-interaction')
    .evaluate((element) => {
      const path = element as SVGPathElement;
      const point = path
        .getPointAtLength(path.getTotalLength() * 0.6)
        .matrixTransform(path.getScreenCTM()!);
      return { x: point.x, y: point.y };
    });
  expect(
    await page.evaluate(
      ({ x, y }) =>
        document
          .elementFromPoint(x, y)
          ?.closest('.react-flow__edge')
          ?.getAttribute('data-id'),
      second,
    ),
  ).toBe(ids[1]);
  await page.keyboard.down('Shift');
  await page.mouse.click(second.x, second.y);
  await page.keyboard.up('Shift');
  await openSelectionProperties(page);
  const properties = page.getByRole('toolbar', {
    name: 'Relationship toolbar',
  });
  await expect(properties.getByRole('tablist')).toHaveCount(0);
  await expect(properties.locator('.mixed-colour')).toHaveCount(1);
  await expect(properties.getByLabel('Routing style')).toHaveAttribute(
    'data-mixed',
    'true',
  );
  await expect(properties.getByLabel('Line appearance')).toHaveAttribute(
    'data-mixed',
    'true',
  );
  const before = structuredClone(host.getBoard());
  await properties.getByLabel('Line appearance').click();
  await properties.getByLabel('Striped', { exact: true }).click();
  await expect
    .poll(() =>
      ids.map((id) => host.getBoard().layout.connectors[id].lineStyle),
    )
    .toEqual(['striped', 'striped', 'solid']);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(before);
  await properties.getByLabel('Line colour', { exact: true }).click();
  await properties.getByRole('button', { name: 'String', exact: true }).click();
  await expect
    .poll(() => ids.map((id) => host.getBoard().layout.connectors[id].color))
    .toEqual(['string', 'string', '#123456']);
  await properties.getByLabel('Label orientation', { exact: true }).click();
  await properties
    .getByRole('button', { name: 'Vertical', exact: true })
    .click();
  await expect
    .poll(() =>
      ids.map(
        (id) =>
          host.getBoard().layout.connectors[id].labelOrientation ??
          'horizontal',
      ),
    )
    .toEqual(['vertical', 'vertical', 'horizontal']);
  await properties.getByLabel('Routing style').click();
  await properties.getByRole('button', { name: 'Elbow', exact: true }).click();
  await expect
    .poll(() => ids.map((id) => host.getBoard().layout.connectors[id].routing))
    .toEqual(['elbow', 'elbow', 'elbow']);
  await properties
    .getByRole('button', { name: 'Swap line ends', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().edges.map((edge) => edge.source))
    .toEqual([host.system, host.system, host.data]);
});

test('rounded corners keep a constant radius when resized unevenly', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await page
    .getByRole('button', { name: 'Rounded rectangle', exact: true })
    .click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 300, y: 240 } });
  const editor = page.getByLabel('Object text', { exact: true });
  await expect(editor).toBeFocused();
  await editor.press('Escape');
  const id = host.getBoard().nodes[0].id;

  const object = page.getByTestId(`rf__node-${id}`);
  await object.click();
  await field(page, 'Width', '400');
  await field(page, 'Minimum height', '80');
  await expect
    .poll(() => host.getBoard().layout.objects[id])
    .toMatchObject({
      width: 400,
      height: 80,
      heightMode: 'auto',
      minHeight: 80,
    });

  const radius = await object
    .locator('.object-shape rect')
    .evaluate((element) => {
      const rect = element as SVGRectElement;
      const svg = rect.ownerSVGElement!;
      const box = svg.getBoundingClientRect();
      const view = svg.viewBox.baseVal;
      return {
        x: Number(rect.getAttribute('rx')) * (box.width / view.width),
        y: Number(rect.getAttribute('ry')) * (box.height / view.height),
      };
    });
  expect(radius.x).toBeCloseTo(18, 5);
  expect(radius.y).toBeCloseTo(18, 5);
});

test('relationship endpoints leave a nine-unit gap on every attachment side', async ({
  page,
}) => {
  const host = await fixture(page);
  const sides = ['top', 'right', 'bottom', 'left'];
  for (const [index, side] of sides.entries()) {
    const targetSide = sides[(index + 2) % 4];
    await connect(page, 'Movement system', 'Player data', side, targetSide);
    await expect.poll(() => host.getBoard().edges.length).toBe(index + 1);
    const edge = host.getBoard().edges[index];
    for (const routing of ['elbow', 'straight'] as const) {
      await host.apply({
        type: 'updateConnectorVisual',
        id: edge.id,
        changes: { routing },
      });
      const path = page.locator(
        `[data-testid="rf__edge-${edge.id}"] .react-flow__edge-path`,
      );
      await expect
        .poll(async () =>
          path.evaluate((element) => {
            const path = element.cloneNode() as SVGPathElement;
            path.setAttribute('d', element.getAttribute('data-routing-path')!);
            const start = path.getPointAtLength(0);
            const end = path.getPointAtLength(path.getTotalLength());
            return {
              start: { x: Math.round(start.x), y: Math.round(start.y) },
              end: { x: Math.round(end.x), y: Math.round(end.y) },
            };
          }),
        )
        .toEqual({
          start: attachment(host.getBoard().layout.objects[host.system], side),
          end: attachment(
            host.getBoard().layout.objects[host.data],
            targetSide,
          ),
        });
    }
  }
  function attachment(
    visual: { x: number; y: number; width: number; height: number },
    side: string,
  ) {
    return {
      x:
        visual.x +
        (side === 'left'
          ? -9
          : side === 'right'
            ? visual.width + 9
            : visual.width / 2),
      y:
        visual.y +
        (side === 'top'
          ? -9
          : side === 'bottom'
            ? visual.height + 9
            : visual.height / 2),
    };
  }
});

test('double-clicking connections and their labels edits text inline', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  const edge = page.getByTestId(`rf__edge-${host.getBoard().edges[0].id}`);
  const midpoint = await edge
    .locator('.react-flow__edge-path')
    .evaluate((element) => {
      const path = element as SVGPathElement;
      const point = path
        .getPointAtLength(path.getTotalLength() * 0.23)
        .matrixTransform(path.getScreenCTM()!);
      return { x: point.x, y: point.y };
    });
  await page.mouse.dblclick(midpoint.x, midpoint.y);
  const input = page.getByLabel('Connection text', { exact: true });
  await expect(input).toBeFocused();
  await input.fill('updates');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect.poll(() => host.getBoard().edges[0].label).toBe('updates');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().edges[0].label).toBe('');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard().edges[0].label).toBe('updates');

  await page
    .locator(
      `[data-connection-id="${host.getBoard().edges[0].id}"] .react-flow__edge-textwrapper`,
    )
    .dblclick({ position: { x: 3, y: 3 } });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('updates');
  await input.fill('cancelled');
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  expect(host.getBoard().edges[0].label).toBe('updates');

  await page
    .locator(
      `[data-connection-id="${host.getBoard().edges[0].id}"] .react-flow__edge-textwrapper`,
    )
    .dblclick({ position: { x: 3, y: 3 } });
  await input.fill('reads');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect.poll(() => host.getBoard().edges[0].label).toBe('reads');
});

test('relationships support labels, routing, arrows, self-connections and parallel edges', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  const edge = page.getByTestId(`rf__edge-${host.getBoard().edges[0].id}`);
  const point = await edge.locator('.react-flow__edge-path').evaluate((el) => {
    const path = el as SVGPathElement;
    const p = path
      .getPointAtLength(path.getTotalLength() * 0.23)
      .matrixTransform(path.getScreenCTM()!);
    return { x: p.x, y: p.y };
  });
  await page.mouse.dblclick(point.x, point.y);
  await page.getByLabel('Connection text', { exact: true }).fill('updates');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect.poll(() => host.getBoard().edges[0].label).toBe('updates');
  await openSelectionProperties(page);
  await page.getByLabel('Line start', { exact: true }).click();
  await page.getByLabel('Arrow', { exact: true }).click();
  await page.getByLabel('Routing style').click();
  await page.getByRole('button', { name: 'Straight', exact: true }).click();
  const original = structuredClone(host.getBoard().edges[0]);
  const attachments = structuredClone(
    host.getBoard().layout.connectors[original.id],
  );
  await expect(page.getByLabel('Source side', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Target side', { exact: true })).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Swap line ends', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().edges[0])
    .toMatchObject({
      source: original.target,
      target: original.source,
      label: 'updates',
    });
  expect(host.getBoard().layout.connectors[original.id]).toMatchObject({
    sourceSide: attachments.targetSide,
    targetSide: attachments.sourceSide,
  });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().edges[0]).toEqual(original);
  await page.getByLabel('Line start', { exact: true }).click();
  await page.getByLabel('None', { exact: true }).click();
  await expect(page.locator('.connection-arrow-path').first()).toHaveAttribute(
    'marker-end',
    /.+/,
  );
  await expect(
    page.locator('.connection-arrow-path').first(),
  ).not.toHaveAttribute('marker-start', /.+/);

  await connect(page, 'Movement system', 'Player data', 'bottom', 'bottom');
  await expect.poll(() => host.getBoard().edges.length).toBe(2);
  await connect(page, 'Player data', 'Player data', 'right', 'top');
  await expect.poll(() => host.getBoard().edges.length).toBe(3);
  await expect(page.locator('.react-flow__edge-path')).toHaveCount(3);
  await card(page, 'Player data').click();
  await page.keyboard.press('Delete');
  await expect.poll(() => host.getBoard().edges.length).toBe(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().edges.length).toBe(3);
});

test('connection line styles render, persist, and support undo and redo', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  const path = page.locator('.react-flow__edge-path').first();
  const midpoint = await path.evaluate((el) => {
    const path = el as SVGPathElement;
    const p = path
      .getPointAtLength(path.getTotalLength() / 2)
      .matrixTransform(path.getScreenCTM()!);
    return { x: p.x, y: p.y };
  });
  await page.mouse.click(midpoint.x, midpoint.y);
  await openSelectionProperties(page);
  const style = page.getByLabel('Line appearance', { exact: true });
  await expect(style).toBeVisible();
  await expect(path).toHaveCSS('stroke-dasharray', 'none');
  const id = host.getBoard().edges[0].id;
  for (const routing of ['elbow', 'straight']) {
    await page.getByLabel('Routing style').click();
    await page
      .getByRole('button', {
        name: routing[0].toUpperCase() + routing.slice(1),
        exact: true,
      })
      .click();
    for (const [lineStyle, dasharray] of [
      ['striped', '8px, 4px'],
      ['dotted', '1px, 5px'],
      ['solid', 'none'],
    ]) {
      await style.click();
      await page
        .getByRole('button', {
          name: lineStyle[0].toUpperCase() + lineStyle.slice(1),
          exact: true,
        })
        .click();
      await expect
        .poll(() => host.getBoard().layout.connectors[id].lineStyle)
        .toBe(lineStyle);
      await expect(path).toHaveCSS('stroke-dasharray', dasharray);
      if (lineStyle === 'dotted') {
        await expect(path).toHaveCSS('stroke-linecap', 'round');
      }
    }
  }
  await page.getByRole('button', { name: 'Undo', exact: true }).click();

  await expect(path).toHaveCSS('stroke-dasharray', '1px, 5px');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(style).toBeVisible();
  await expect(path).toHaveCSS('stroke-dasharray', 'none');
});

for (const mode of [
  'single connection',
  'mixed bundle',
  'nested group',
] as const) {
  test(`moving a ${mode} translates internal bends during preview, save, and undo`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const id = randomUUID();
    const bends = [
      { x: 350, y: 210 },
      { x: 350, y: 330 },
      { x: 430, y: 330 },
      { x: 430, y: 210 },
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
        bendPoints: bends,
      },
    });
    const ids = [id];
    const outside = randomUUID(),
      boundary = randomUUID();
    if (mode === 'mixed bundle') {
      const automatic = randomUUID();
      ids.push(automatic);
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
      await host.apply({
        type: 'addObject',
        node: { id: outside, text: 'Outside' },
        visual: defaultVisual({ x: 800, y: 150 }),
      });
      await host.apply({
        type: 'addConnector',
        edge: {
          id: boundary,
          source: host.data,
          target: outside,
          label: '',
          direction: 'forward',
        },
        visual: {
          routing: 'elbow',
          sourceSide: 'right',
          targetSide: 'left',
          bendPoints: bends,
        },
      });
    }
    let frame: string | undefined;
    if (mode === 'nested group') {
      const inner = randomUUID();
      frame = randomUUID();
      await host.apply({
        type: 'createGroup',
        ids: [host.data, host.system],
        groupId: inner,
      });
      await host.apply({
        type: 'createGroup',
        ids: [inner],
        groupId: frame,
      });
    }
    const samples = () =>
      Promise.all(
        ids.map((edgeId) =>
          page
            .getByTestId(`rf__edge-${edgeId}`)
            .locator('.react-flow__edge-path')
            .evaluate((element) => {
              const path = element.cloneNode() as SVGPathElement;
              path.setAttribute(
                'd',
                element.getAttribute('data-routing-path')!,
              );
              return Array.from({ length: 21 }, (_, i) => {
                const p = path.getPointAtLength(
                  (path.getTotalLength() * i) / 20,
                );
                return { x: p.x, y: p.y };
              });
            }),
        ),
      );
    const position = () =>
      page.getByTestId(`rf__node-${host.data}`).evaluate((element) => {
        const matrix = new DOMMatrix(getComputedStyle(element).transform);
        return { x: matrix.e, y: matrix.f };
      });
    await expect(page.getByTestId(`rf__edge-${id}`)).toBeAttached();
    const before = structuredClone(host.getBoard());
    const initial = await samples();
    const boundaryEnd = () =>
      page
        .getByTestId(`rf__edge-${boundary}`)
        .locator('.react-flow__edge-path')
        .evaluate((element) => {
          const path = element.cloneNode() as SVGPathElement;
          path.setAttribute('d', element.getAttribute('data-routing-path')!);
          const end = path.getPointAtLength(path.getTotalLength());
          return { x: end.x, y: end.y };
        });
    const outsideEndpoint =
      mode === 'mixed bundle' ? await boundaryEnd() : undefined;
    const origin = await position();
    const followsObjects = async () => {
      const current = await samples(),
        p = await position();
      return current.every((route, edgeIndex) =>
        route.every(
          (point, index) =>
            Math.abs(point.x - initial[edgeIndex][index].x - (p.x - origin.x)) <
              0.05 &&
            Math.abs(point.y - initial[edgeIndex][index].y - (p.y - origin.y)) <
              0.05,
        ),
      );
    };
    const target = frame
      ? page.getByTestId(`rf__node-${frame}`)
      : card(page, 'Player data');
    if (frame) await target.click({ position: { x: 8, y: 8 } });
    else {
      await target.click();
      await card(page, 'Movement system').click({ modifiers: ['Shift'] });
    }
    await dragObject(page, target, 60, 80);
    await expect.poll(followsObjects).toBe(true);
    if (outsideEndpoint)
      await expect.poll(boundaryEnd).toEqual(outsideEndpoint);
    await page.mouse.up();
    await expect
      .poll(() => host.getBoard().layout.objects[host.data].x)
      .not.toBe(80);
    await expect.poll(followsObjects).toBe(true);
    const moved = structuredClone(host.getBoard());
    if (outsideEndpoint) {
      await expect.poll(boundaryEnd).toEqual(outsideEndpoint);
      expect(moved.layout.objects[outside]).toEqual(
        before.layout.objects[outside],
      );
    }
    const delta = {
      x: moved.layout.objects[host.data].x - 80,
      y: moved.layout.objects[host.data].y - 150,
    };
    expect(moved.layout.connectors[id].bendPoints).toEqual(
      bends.map((p) => ({ x: p.x + delta.x, y: p.y + delta.y })),
    );
    if (mode === 'mixed bundle')
      expect(moved.layout.connectors[ids[1]].bendPoints).toBeUndefined();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(before);
    await expect.poll(followsObjects).toBe(true);
    await page.getByRole('button', { name: 'Redo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(moved);
    await expect.poll(followsObjects).toBe(true);
    await page.locator('.canvas').focus();
    await page.keyboard.press('Shift+ArrowDown');
    await expect
      .poll(() => host.getBoard().layout.objects[host.data].y)
      .toBe(moved.layout.objects[host.data].y + 20);
    await expect.poll(followsObjects).toBe(true);
    if (mode === 'mixed bundle')
      expect(
        host.getBoard().layout.connectors[ids[1]].bendPoints,
      ).toBeUndefined();
  });
}

test('Ctrl+D selects each new copy and subsequent movement leaves originals in place', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await page.locator('.canvas').focus();
  const original = { ...host.getBoard().layout.objects[host.data] };
  host.rejectNext();
  await page.keyboard.press('Control+d');
  await expect(page.getByRole('alert')).toContainText('board changed');
  expect(allObjects(host.getBoard())).toHaveLength(2);
  await expect(page.getByTestId(`rf__node-${host.data}`)).toHaveClass(
    /selected/,
  );
  for (let count = 3; count <= 4; count++) {
    const previousIds = new Set(
      allObjects(host.getBoard()).map((node) => node.id),
    );
    await page.keyboard.press('Control+d');
    await expect.poll(() => allObjects(host.getBoard()).length).toBe(count);
    const copy = allObjects(host.getBoard()).find(
      (node) => !previousIds.has(node.id),
    )!;
    await expect(page.getByTestId(`rf__node-${copy.id}`)).toHaveClass(
      /selected/,
    );
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
    await expect(page.locator('textarea.inline-text')).toHaveCount(0);
    const beforeMove = structuredClone(host.getBoard().layout.objects);
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(() => host.getBoard().layout.objects[copy.id].x)
      .toBe(beforeMove[copy.id].x + 5);
    for (const id of previousIds)
      expect(host.getBoard().layout.objects[id]).toEqual(beforeMove[id]);
    await expect(
      page.getByRole('button', { name: 'Undo', exact: true }),
    ).toBeEnabled();
  }
  expect(host.getBoard().layout.objects[host.data]).toEqual(original);
});

test('multi-selection drag, keyboard movement and duplication are atomic', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  await card(page, 'Player data').click();
  await card(page, 'Movement system').click({ modifiers: ['Shift'] });
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
  const box = (await card(page, 'Player data').boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 50);
  await page.mouse.down();
  await page.mouse.move(box.x + 150, box.y + 90, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].x)
    .toBeGreaterThan(80);
  expect(host.getBoard().layout.objects[host.system].x - 500).toBeCloseTo(
    host.getBoard().layout.objects[host.data].x - 80,
  );
  const transforms = () =>
    host.messages.filter((m) => JSON.stringify(m).includes('"transform"'))
      .length;
  expect(transforms()).toBe(1);
  await openSelectionProperties(page);
  await expect(
    page.getByRole('toolbar', {
      name: /^(Object|Group|Relationship) toolbar$/,
    }),
  ).toBeVisible();
  await page.locator('.canvas').focus();
  await expect(page.locator('.canvas')).toBeFocused();
  const beforeKeyMove = host.getBoard().layout.objects[host.data].y;
  await page.keyboard.down('Shift');
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('ArrowDown');
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('Shift');
  await expect.poll(transforms).toBe(2);
  expect(host.getBoard().layout.objects[host.data].y).toBe(beforeKeyMove + 60);
  await page.locator('.canvas').focus();
  await page.keyboard.press('Control+d');
  await expect.poll(() => host.getBoard().nodes.length).toBe(4);
  expect(host.getBoard().edges.length).toBe(2);
  await expect(page.getByTestId(`rf__node-${host.data}`)).not.toHaveClass(
    /selected/,
  );
  await expect(page.getByTestId(`rf__node-${host.system}`)).not.toHaveClass(
    /selected/,
  );
  for (const copy of host
    .getBoard()
    .nodes.filter((node) => node.id !== host.data && node.id !== host.system))
    await expect(page.getByTestId(`rf__node-${copy.id}`)).toHaveClass(
      /selected/,
    );
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(2);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(4);
});

test('optional file links attach, open from modifier click and menu, replace and remove', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  await page
    .getByRole('toolbar', { name: /^(Object|Group|Relationship) toolbar$/ })
    .getByRole('button', { name: 'Attach file', exact: true })
    .click();
  await expect.poll(() => host.getBoard().nodes[0].file).toBe('src/player.ts');
  await card(page, 'Player data').click({ modifiers: ['Control'] });
  await expect
    .poll(
      () =>
        host.messages.filter((m) => JSON.stringify(m).includes('openFile'))
          .length,
    )
    .toBe(1);
  await card(page, 'Player data').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open file', exact: true }).click();
  await expect
    .poll(
      () =>
        host.messages.filter((m) => JSON.stringify(m).includes('openFile'))
          .length,
    )
    .toBe(2);
  await card(page, 'Player data').click();
  await page
    .getByRole('button', { name: 'File attachment', exact: true })
    .click();
  const line = page.getByRole('spinbutton', { name: 'Line', exact: true });
  await line.fill('0');
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(line).toBeFocused();
  await line.fill('42');
  await page.getByLabel('Find text', { exact: true }).fill('function play(');
  await page.getByRole('button', { name: 'Save location' }).click();
  await expect(page.locator('.file-link')).toContainText(
    'src/player.ts:42 · function play(',
  );
  await page
    .getByRole('button', { name: 'Replace file link', exact: true })
    .click();
  await expect(line).toHaveValue('');
  await expect.poll(() => host.getBoard().nodes[0].fileTarget).toBeUndefined();
  await expect(
    page.getByRole('button', { name: 'Remove file link', exact: true }),
  ).toBeEnabled();
  await page
    .getByRole('button', { name: 'Remove file link', exact: true })
    .click();
  await expect.poll(() => host.getBoard().nodes[0].file).toBeUndefined();
});

test('Explorer drops use transformed coordinates and one undoable operation', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  await page.mouse.move(700, 500);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(600, 450, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const expected = await page
    .locator('.react-flow__viewport')
    .evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      const r = document.querySelector('.react-flow')!.getBoundingClientRect();
      return { x: (400 - r.left - m.e) / m.a, y: (400 - r.top - m.f) / m.d };
    });
  const transfer = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.setData(
      'text/uri-list',
      'file:///workspace/src/player.ts\nfile:///workspace/src/other.ts',
    );
    return d;
  });
  await page.locator('.canvas').dispatchEvent('drop', {
    dataTransfer: transfer,
    clientX: 400,
    clientY: 400,
  });
  await expect.poll(() => host.getBoard().nodes.length).toBe(4);
  const v = host.getBoard().layout.objects[host.getBoard().nodes[2].id];
  expect(v.x).toBeCloseTo(expected.x);
  expect(v.y).toBeCloseTo(expected.y);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(2);
  await transfer.dispose();
});

test('stale inline edits do not overwrite external JSON and next edit succeeds', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').dblclick();
  await page.getByLabel('Object text', { exact: true }).fill('local text');
  await host.externalText(host.data, 'External data');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('board changed');
  expect(host.getBoard().nodes[0].text).toBe('External data');
  await card(page, 'External data').dblclick();
  await page.getByLabel('Object text', { exact: true }).fill('New data');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].text).toBe('New data');
});

test('support button works with keyboard activation without editing the board', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = structuredClone(host.getBoard());
  const revision = host.revision();
  const support = page.getByRole('button', { name: 'Support Bordje' });
  await expect(support).toHaveAttribute('title', /GitHub Sponsors/);
  await support.focus();
  await page.keyboard.press('Enter');
  await expect
    .poll(
      () =>
        host.messages.filter(
          (m) => parseClientMessage(m).type === 'openSupport',
        ).length,
    )
    .toBe(1);
  expect(host.getBoard()).toEqual(before);
  expect(host.revision()).toBe(revision);
});

test('invalid documents offer JSON recovery and block canvas mutations', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.post({
    type: 'invalid',
    revision: host.revision() + 1,
    error: 'This is a version 1 file/function board. Open as JSON.',
  });
  await expect(page.getByRole('alert')).toContainText('version 1');
  await expect(
    page.getByRole('button', { name: 'Rectangle', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Open as JSON', exact: true }).click();
  await expect
    .poll(() =>
      host.messages.some((m) => JSON.stringify(m).includes('openJson')),
    )
    .toBe(true);
});

test('keyboard creation and box selection work without drawing-specific dialogs', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await page.getByRole('button', { name: 'Rectangle', exact: true }).focus();
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => host.getBoard().nodes.length).toBe(1);
  await expect(page.getByLabel('Object text', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  const box = (await page.locator('.react-flow__node').boundingBox())!;
  await page.mouse.move(box.x - 20, box.y - 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 20, box.y + box.height + 20, {
    steps: 10,
  });
  await page.mouse.up();
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
  const before = host.getBoard().layout.objects[host.getBoard().nodes[0].id].x;
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => host.getBoard().layout.objects[host.getBoard().nodes[0].id].x)
    .toBe(before + 5);
});

test('parallel connectors have adjacent bands and self loops follow object movement', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  await expect(
    page.getByRole('button', { name: 'Rectangle', exact: true }),
  ).toBeEnabled();
  await connect(page);
  await expect.poll(() => host.getBoard().edges.length).toBe(2);
  await expect(page.locator('.react-flow__edge-path')).toHaveCount(2);
  const paths = await page
    .locator('.react-flow__edge-path')
    .evaluateAll((es) => es.map((e) => e.getAttribute('d')));
  expect(new Set(paths).size).toBe(2);
  await expect(
    page.getByRole('button', { name: 'Rectangle', exact: true }),
  ).toBeEnabled();
  await connect(page, 'Player data', 'Player data', 'bottom', 'right');
  await expect.poll(() => host.getBoard().edges.length).toBe(3);
  const self = page
    .getByTestId(`rf__edge-${host.getBoard().edges[2].id}`)
    .locator('.react-flow__edge-path');
  const before = await self.getAttribute('d');
  await card(page, 'Player data').hover();
  const box = (await card(page, 'Player data').boundingBox())!;
  await page.mouse.move(box.x + 80, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 100, { steps: 10 });
  await expect(self).not.toHaveAttribute('d', before!);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].x)
    .toBeGreaterThan(80);
});

test('a stale drag refreshes geometry without overwriting the document', async ({
  page,
}) => {
  const host = await fixture(page);
  host.rejectNext();
  await card(page, 'Player data').hover();
  const box = (await card(page, 'Player data').boundingBox())!;
  await page.mouse.move(box.x + 80, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 100, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByRole('alert')).toContainText('board changed');
  expect(host.getBoard().layout.objects[host.data].x).toBe(80);
  await expect(page.getByTestId(`rf__node-${host.data}`)).toHaveCSS(
    'transform',
    'matrix(1, 0, 0, 1, 80, 150)',
  );
});

test('Legend + copies the last object appearance without assigning a type', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const original = host.getBoard().layout.objects[host.data];
  await newLegendType(page, 'Data');
  expect(host.getLegend().catalog.types[0].style).toMatchObject({
    shape: original.shape,
    fill: original.fill,
    width: original.width,
    height: original.height,
  });
  expect(host.getBoard().nodes[0].typeId).toBeUndefined();
  await page.getByRole('button', { name: 'New type', exact: true }).click();
  await page
    .getByRole('button', { name: 'Add New Type', exact: true })
    .dblclick();
  const name = page.getByLabel('Type name', { exact: true });
  await name.fill('DATA');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await name.press('Enter');
  expect(host.getLegend().catalog.types.map((type) => type.name)).toEqual([
    'Data',
    'New Type',
  ]);
});

test('existing type fields save immediately and follow undo and redo', async ({
  page,
}) => {
  const host = await fixture(page);
  const definition = {
    id: 'data',
    name: 'Data',
    description: 'Stored information',
    style: {
      shape: 'rounded' as const,
      fill: '#abcdef',
      width: 180,
      height: 90,
    },
  };
  await host.setLegend({
    revision: 'types',
    catalog: { schemaVersion: 1, types: [definition] },
  });
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  await page
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('data');
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('data');
  await page.getByRole('button', { name: 'Add Data', exact: true }).dblclick();
  await commitField(
    page.getByLabel('Type name', { exact: true }),
    'Draft name',
  );
  await expect
    .poll(() => host.getLegend().catalog.types[0].name)
    .toBe('Draft name');
  await expect(
    page
      .getByRole('toolbar', { name: /^(Object|Group|Relationship) toolbar$/ })
      .getByRole('button', { name: 'Save type', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Cancel', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.type-form details')).toHaveCount(0);
  await expect(
    page
      .getByRole('button', { name: 'Delete type', exact: true })
      .locator('svg'),
  ).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByLabel('Type name', { exact: true })).toHaveValue(
    'Data',
  );
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.getByLabel('Type name', { exact: true })).toHaveValue(
    'Draft name',
  );
  await commitField(page.getByLabel('Type width', { exact: true }), '0');
  expect(host.getLegend().catalog.types[0].style.width).toBe(180);
  await commitField(page.getByLabel('Type width', { exact: true }), '240');
  await expect
    .poll(() => host.getLegend().catalog.types[0].style.width)
    .toBe(240);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByLabel('Type width', { exact: true })).toHaveValue(
    '180',
  );
  await setCustomColour(page, '#ff0000');
  await expect
    .poll(() => host.getLegend().catalog.types[0].style.fill)
    .toBe('#ff0000');
  expect(host.getLegend().catalog.types[0].name).toBe('Draft name');
  await expect(card(page, 'Player data').locator('rect')).toHaveAttribute(
    'fill',
    '#ff0000',
  );
  await expect(page.getByRole('dialog', { name: 'Type editor' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getLegend().catalog.types[0].style.fill)
    .toBe('#abcdef');
  await expect(page.getByLabel('Type name', { exact: true })).toHaveValue(
    'Draft name',
  );
  await expect(page.getByLabel('Custom colour picker')).toHaveValue('#abcdef');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.getByLabel('Custom colour picker')).toHaveValue('#ff0000');
  await setCustomColour(page, '#00ff00');
  await expect
    .poll(() => host.getLegend().catalog.types[0].style.fill)
    .toBe('#00ff00');
  await expect
    .poll(() => host.getLegend().catalog.types[0].name)
    .toBe('Draft name');
});

test('type names are unique identifiers and renaming updates nested instances with undo and placement', async ({
  page,
}) => {
  const host = await fixture(page);
  const definition = {
    id: 'legacy-data',
    name: 'Data',
    description: 'Stored information',
    style: {
      shape: 'rounded' as const,
      fill: '#abcdef',
      width: 180,
      height: 90,
    },
  };
  await host.setLegend({
    revision: 'names',
    catalog: {
      schemaVersion: 1,
      types: [definition, { ...definition, id: 'other', name: 'Other' }],
    },
  });
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  await page
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('legacy-data');
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('legacy-data');
  await host.apply({
    type: 'createGroup',
    ids: [host.data],
    groupId: randomUUID(),
  });
  await page.getByRole('button', { name: 'Add Data', exact: true }).dblclick();
  await expect(page.getByLabel('Type key', { exact: true })).toHaveCount(0);
  const name = page.getByLabel('Type name', { exact: true });
  await commitField(name, 'Player data ⚙');
  await expect
    .poll(
      () =>
        allObjects(host.getBoard()).find((node) => node.id === host.data)
          ?.typeId,
    )
    .toBe('Player data ⚙');
  expect(host.getLegend().catalog.types[0].id).toBe('Player data ⚙');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(name).toHaveValue('Data');
  await expect
    .poll(
      () =>
        allObjects(host.getBoard()).find((node) => node.id === host.data)
          ?.typeId,
    )
    .toBe('legacy-data');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(name).toHaveValue('Player data ⚙');
  await name.fill(' other ');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  expect(host.getLegend().catalog.types).toHaveLength(2);
  expect(
    allObjects(host.getBoard()).find((node) => node.id === host.data)?.typeId,
  ).toBe('Player data ⚙');
  await name.fill('Player data ⚙');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Add Player data ⚙', exact: true })
    .click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 800, y: 600 } });
  await expect
    .poll(
      () =>
        allObjects(host.getBoard()).filter(
          (node) => node.typeId === 'Player data ⚙',
        ).length,
    )
    .toBe(2);
});

test('saving default size preserves type metadata and existing geometry, and sizes future placements', async ({
  page,
}) => {
  const host = await fixture(page);
  const definition = {
    id: 'Data',
    name: 'Data',
    description: 'Stored information',
    icon: '⚙',
    group: 'Model',
    displayName: false,
    style: {
      shape: 'cylinder' as const,
      fill: '#abcdef',
      width: 180,
      height: 90,
    },
  };
  await host.setLegend({
    revision: 'types',
    catalog: { schemaVersion: 1, types: [definition] },
  });
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  await page
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('Data');
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('Data');
  await host.apply({
    type: 'updateVisual',
    id: host.data,
    changes: { width: 320, height: 160 },
  });
  const before = host.getBoard();
  await page
    .getByRole('toolbar', { name: /^(Object|Group|Relationship) toolbar$/ })
    .getByRole('button', { name: 'Save type', exact: true })
    .click();
  await expect
    .poll(() => host.getLegend().catalog.types[0].style.width)
    .toBe(320);
  expect(host.getLegend().catalog.types[0]).toEqual({
    ...definition,
    style: { ...definition.style, width: 320, height: 160 },
  });
  expect(host.getBoard().nodes).toEqual(before.nodes);
  expect(host.getBoard().layout.objects[host.data]).toMatchObject({
    width: 320,
    height: 160,
    widthOverride: false,
    heightOverride: false,
  });
  const addData = page.getByRole('button', { name: 'Add Data', exact: true });
  // The host model updates before the save result re-enables keyboard actions.
  await expect(addData).toBeEnabled();
  await addData.press('Shift+Enter');
  await expect.poll(() => host.getBoard().nodes.length).toBe(3);
  expect(
    host.getBoard().layout.objects[host.getBoard().nodes[2].id],
  ).toMatchObject({ width: 320, height: 160 });
});

test('project legend creates reusable types, applies shared appearance, and detaches with undo', async ({
  page,
}) => {
  const host = await fixture(page);
  await newLegendType(page, 'Function');
  await page
    .getByRole('button', { name: 'Type description', exact: true })
    .click();
  await page
    .getByLabel('Description', { exact: true })
    .fill('A callable unit of behavior.');
  await page.getByLabel('Description', { exact: true }).press('Tab');
  await expect
    .poll(() => host.getLegend().catalog.types[0].description)
    .toBe('A callable unit of behavior.');
  await setCustomColour(page, '#abcdef');
  await commitField(page.getByLabel('Type width'), '180');
  await commitField(page.getByLabel('Type height'), '90');
  expect(host.getLegend().catalog.types[0]).toMatchObject({
    id: 'Function',
    description: 'A callable unit of behavior.',
  });
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  await page
    .getByRole('combobox', { name: 'Object type' })
    .selectOption('Function');
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('Function');
  await expect(card(page, 'Player data').locator('rect')).toHaveAttribute(
    'fill',
    '#abcdef',
  );
  expect(host.getBoard().layout.objects[host.data].fill).toBeUndefined();
  await page.getByRole('button', { name: 'Add Function', exact: true }).click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 800, y: 600 } });
  await expect.poll(() => host.getBoard().nodes.length).toBe(3);
  expect(
    host.getBoard().layout.objects[host.getBoard().nodes[2].id].width,
  ).toBe(180);
  await page
    .getByRole('button', { name: 'Add Function', exact: true })
    .dblclick();
  await commitField(page.getByLabel('Type name', { exact: true }), 'Callable');
  await setCustomColour(page, '#ff0000');
  await commitField(page.getByLabel('Type width'), '400');
  await expect(card(page, 'Player data').locator('rect')).toHaveAttribute(
    'fill',
    '#ff0000',
  );
  await expect(
    page.getByTestId(`rf__node-${host.getBoard().nodes[2].id}`).locator('rect'),
  ).toHaveAttribute('fill', '#ff0000');
  expect(host.getBoard().layout.objects[host.data].width).toBe(200);
  expect(
    host.getBoard().layout.objects[host.getBoard().nodes[2].id].width,
  ).toBe(400);
  await expect(card(page, 'Player data').locator('.object-type')).toHaveText(
    'Callable',
  );
  const display = page.getByRole('button', {
    name: 'Display type name',
    exact: true,
  });
  await expect(display).toHaveAttribute('aria-pressed', 'true');
  await display.click();
  await expect(card(page, 'Player data').locator('.object-type')).toHaveCount(
    0,
  );
  await expect(
    page
      .getByTestId(`rf__node-${host.getBoard().nodes[2].id}`)
      .locator('.object-type'),
  ).toHaveCount(0);
  expect(host.getLegend().catalog.types[0].displayName).toBe(false);
  await expect(
    page.getByRole('button', { name: 'Add Callable', exact: true }),
  ).toBeVisible();
  await expect(display).toHaveAttribute('aria-pressed', 'false');
  await display.click();
  await expect(card(page, 'Player data').locator('.object-type')).toHaveText(
    'Callable',
  );
  await expect(
    page
      .getByTestId(`rf__node-${host.getBoard().nodes[2].id}`)
      .locator('.object-type'),
  ).toHaveText('Callable');
  expect(host.getLegend().catalog.types[0].displayName).toBe(true);
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  await page.getByRole('combobox', { name: 'Object type' }).selectOption('');
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBeUndefined();
  expect(host.getBoard().layout.objects[host.data].fill).toBe('#ff0000');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('Callable');
});

test('optional type icons appear at the top left, update together and clear', async ({
  page,
}) => {
  const host = await fixture(page);
  await expect(page.locator('.object-type-icon')).toHaveCount(0);
  await newLegendType(page, 'Service');
  await page.getByRole('button', { name: 'Type icon', exact: true }).click();
  const icon = page
    .getByRole('dialog', { name: 'Type editor' })
    .getByLabel('Icon', { exact: true });
  await commitField(icon, '⚙');
  await page
    .getByRole('button', { name: 'Display type name', exact: true })
    .click();
  const entry = page.getByRole('button', { name: 'Add Service', exact: true });
  await expect(entry.locator('.legend-type-symbol')).toHaveText('⚙');
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  await page
    .getByRole('combobox', { name: 'Object type' })
    .selectOption('Service');
  const object = card(page, 'Player data');
  await expect(object.locator('.object-type-icon')).toHaveText('⚙');
  await expect(object.locator('.object-type')).toHaveCount(0);
  const bounds = (await object.boundingBox())!;
  const iconBounds = (await object.locator('.object-type-icon').boundingBox())!;
  expect(iconBounds.x - bounds.x).toBeLessThan(16);
  expect(iconBounds.y - bounds.y).toBeLessThan(16);

  await entry.click();
  await page
    .locator('.react-flow__pane')
    .hover({ position: { x: 800, y: 600 } });
  await expect(page.locator('.drop-preview .object-type-icon')).toHaveText('⚙');
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 800, y: 600 } });
  await expect(
    page
      .getByTestId(`rf__node-${host.getBoard().nodes[2].id}`)
      .locator('.object-type-icon'),
  ).toHaveText('⚙');
  await page.keyboard.press('Escape');
  await entry.dblclick();
  await page.getByRole('button', { name: 'Type icon', exact: true }).click();
  await expect(icon).toHaveValue('⚙');
  await commitField(icon, '★');
  await expect(object.locator('.object-type-icon')).toHaveText('★');
  await expect(
    page
      .getByTestId(`rf__node-${host.getBoard().nodes[2].id}`)
      .locator('.object-type-icon'),
  ).toHaveText('★');

  await commitField(icon, '');
  await expect(page.locator('.object-type-icon')).toHaveCount(0);
  await expect(entry.locator('.legend-type-symbol')).toHaveCount(0);
  expect(host.getLegend().catalog.types[0].icon).toBe('');
});

test('single-click places a type and double-click edits beside the row', async ({
  page,
}) => {
  const host = await fixture(page);
  await newLegendType(page, 'Data');
  const row = page.getByRole('button', { name: 'Add Data', exact: true });
  const editor = page.getByRole('dialog', { name: 'Type editor' });
  const pane = page.locator('.react-flow__pane');
  await row.click();
  await expect(editor).toHaveCount(0);
  await pane.hover({ position: { x: 800, y: 600 } });
  await expect(page.locator('.drop-preview')).toContainText('Data');
  await pane.click({ position: { x: 800, y: 600 } });
  await expect.poll(() => host.getBoard().nodes.length).toBe(3);
  expect(host.getBoard().nodes[2].typeId).toBe('Data');
  await page.keyboard.press('Escape');
  await row.dblclick();
  await expect(editor).toBeVisible();
  const [description, underline, heightMode, remove] = await Promise.all(
    ['Type description', 'Type underline', 'Auto height', 'Delete type'].map(
      (name) => editor.getByRole('button', { name, exact: true }).boundingBox(),
    ),
  );
  const rightEdge = description!.x + description!.width;
  for (const action of [underline!, heightMode!, remove!])
    expect(action.x + action.width).toBeCloseTo(rightEdge);
  const [shape, colour, alignment, displayName] = await Promise.all(
    [
      'Type shape',
      'Type colour',
      'Type text alignment',
      'Display type name',
    ].map((name) =>
      editor.getByRole('button', { name, exact: true }).boundingBox(),
    ),
  );
  const divider = (await editor
    .locator('.object-toolbar-divider')
    .boundingBox())!;
  expect(shape!.x).toBeCloseTo(displayName!.x);
  expect(colour!.x).toBeGreaterThan(shape!.x + shape!.width);
  expect(divider.x).toBeGreaterThan(colour!.x + colour!.width);
  expect(alignment!.x).toBeGreaterThan(divider.x + divider.width);
  expect(colour!.y).toBeCloseTo(underline!.y);
  expect(remove!.y).toBeGreaterThan(heightMode!.y + heightMode!.height);
  await expect(
    editor.getByRole('button', { name: 'Close type editor' }),
  ).toHaveCount(0);
  await pane.hover({ position: { x: 800, y: 600 } });
  await expect(page.locator('.drop-preview')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Type description' }).click();
  await editor
    .getByRole('textbox', { name: 'Description', exact: true })
    .fill('Reusable data');
  await pane.click({ position: { x: 800, y: 600 } });
  await expect(editor).toHaveCount(0);
  await expect
    .poll(() => host.getLegend().catalog.types[0].description)
    .toBe('Reusable data');
  expect(host.getBoard().nodes.length).toBe(3);
});

test('type palette drags under pan and zoom, creates one compact object and supports undo', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.setLegend({
    revision: 'one',
    catalog: {
      schemaVersion: 1,
      types: [
        {
          id: 'input',
          name: 'Input',
          description: 'An external value.',
          style: {
            shape: 'ellipse',
            fill: '#00aa00',
            width: 100,
            height: 100,
          },
        },
      ],
    },
  });
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  await page.mouse.move(700, 500);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(600, 450, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const expected = await page
    .locator('.react-flow__viewport')
    .evaluate((element) => {
      const matrix = new DOMMatrix(getComputedStyle(element).transform);
      const rect = document
        .querySelector('.react-flow')!
        .getBoundingClientRect();
      return {
        x: (400 - rect.left - matrix.e) / matrix.a,
        y: (400 - rect.top - matrix.f) / matrix.d,
      };
    });
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await page
    .getByRole('button', { name: 'Add Input', exact: true })
    .dispatchEvent('dragstart', { dataTransfer: transfer });
  expect(
    await transfer.evaluate((data) =>
      data.getData('application/x-bordje-type'),
    ),
  ).toBe('input');
  await page.locator('.canvas').dispatchEvent('drop', {
    dataTransfer: transfer,
    clientX: 400,
    clientY: 400,
  });
  await expect.poll(() => host.getBoard().nodes.length).toBe(3);
  const node = host.getBoard().nodes[2];
  expect(node.typeId).toBe('input');
  expect(node.text).toBe('');
  const visual = host.getBoard().layout.objects[node.id];
  expect(visual.x).toBeCloseTo(expected.x);
  expect(visual.y).toBeCloseTo(expected.y);
  expect(Object.keys(visual).sort()).toEqual([
    'height',
    'heightOverride',
    'width',
    'widthOverride',
    'x',
    'y',
  ]);
  await expect(
    page
      .getByTestId(`rf__node-${host.getBoard().nodes[2].id}`)
      .locator('ellipse'),
  ).toHaveAttribute('fill', '#00aa00');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(2);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(3);
  await transfer.dispose();
});

test('legend edits from another board refresh styles; missing and invalid legends remain recoverable', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const definition = {
    id: 'Data',
    name: 'Data',
    description: 'Stored information.',
    style: {
      shape: 'rectangle' as const,
      fill: '#ff00ff',
      border: '#ffffff',
      color: '#ffffff',
      width: 160,
      height: 100,
    },
  };
  await host.setLegend({
    revision: 'one',
    catalog: { schemaVersion: 1, types: [definition] },
  });
  await page.getByRole('button', { name: 'Add Data', exact: true }).click();
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 400, y: 300 } });
  await expect.poll(() => host.getBoard().nodes.length).toBe(1);
  await page.getByRole('button', { name: 'Add Data', exact: true }).dblclick();
  await page.getByRole('button', { name: 'Type colour', exact: true }).click();
  await host.setLegend({
    revision: 'two',
    catalog: {
      schemaVersion: 1,
      types: [
        { ...definition, style: { ...definition.style, fill: '#00ffff' } },
      ],
    },
  });
  await expect(
    page.getByTestId(`rf__node-${host.getBoard().nodes[0].id}`).locator('rect'),
  ).toHaveAttribute('fill', '#00ffff');
  await expect(page.getByLabel('Custom colour picker')).toHaveValue('#00ffff');

  await host.setLegend({
    revision: 'metadata-change',
    catalog: {
      schemaVersion: 1,
      types: [
        {
          ...definition,
          icon: '⚙',
          style: { ...definition.style, fill: '#00ffff' },
        },
      ],
    },
  });
  await page.getByRole('button', { name: 'Type icon', exact: true }).click();
  await expect(
    page
      .getByRole('dialog', { name: 'Type editor' })
      .getByLabel('Icon', { exact: true }),
  ).toHaveValue('⚙');
  await page
    .getByRole('button', { name: 'Type description', exact: true })
    .click();
  await page.getByLabel('Description', { exact: true }).fill('Updated meaning');
  await page.getByLabel('Description', { exact: true }).press('Tab');
  await expect
    .poll(() => host.getLegend().catalog.types[0].description)
    .toBe('Updated meaning');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await host.setLegend({ revision: 'missing', catalog: emptyCatalog() });
  await expect(
    page.getByTestId(`rf__node-${host.getBoard().nodes[0].id}`),
  ).toContainText('Missing type: Data');
  await host.setLegend({
    revision: 'invalid',
    catalog: emptyCatalog(),
    error: 'Project legend: invalid JSON',
  });
  await expect(page.getByRole('alert')).toContainText('invalid JSON');
  await expect(
    page.getByRole('button', { name: 'New type', exact: true }),
  ).toBeDisabled();
  await page
    .getByRole('button', { name: 'Legend options', exact: true })
    .click();
  await page
    .getByRole('menuitem', { name: 'View Legend .json', exact: true })
    .click();
  await expect
    .poll(() =>
      host.messages.some((message) =>
        JSON.stringify(message).includes('openLegend'),
      ),
    )
    .toBe(true);
  await host.setLegend({
    revision: 'three',
    catalog: { schemaVersion: 1, types: [definition] },
  });
  await expect(
    page.getByTestId(`rf__node-${host.getBoard().nodes[0].id}`).locator('rect'),
  ).toHaveAttribute('fill', '#ff00ff');
  await expect(
    page.getByRole('button', { name: 'New type', exact: true }),
  ).toBeEnabled();
});

test('native palette drag adds exactly one object; keyboard addition and type removal work', async ({
  page,
}) => {
  const host = await fixture(page, true);
  await host.setLegend({
    revision: 'one',
    catalog: {
      schemaVersion: 1,
      types: [
        {
          id: 'data',
          name: 'Data',
          description: 'Stored information.',
          style: {
            shape: 'rectangle',
            fill: '#ff00ff',
            width: 160,
            height: 100,
          },
        },
      ],
    },
  });
  const entry = page.getByRole('button', { name: 'Add Data', exact: true });
  await entry.dragTo(page.locator('.canvas'), {
    targetPosition: { x: 350, y: 240 },
  });
  await expect.poll(() => host.getBoard().nodes.length).toBe(1);
  await expect(page.getByLabel('Object text', { exact: true })).toBeFocused();
  await expect(page.getByLabel('Object text', { exact: true })).toHaveValue('');
  await entry.focus();
  await page.keyboard.press('Shift+Enter');
  await expect.poll(() => host.getBoard().nodes.length).toBe(2);
  await expect(page.getByLabel('Object text', { exact: true })).toBeFocused();
  const resizedId = host.getBoard().nodes[0].id;
  await host.apply({
    type: 'updateVisual',
    id: resizedId,
    changes: { width: 240, height: 140, bold: true },
  });
  const visuals = host.getBoard().nodes.map((node) => ({
    id: node.id,
    visual: resolveVisual(
      node,
      host.getBoard().layout.objects[node.id],
      host.getLegend().catalog,
    ),
  }));
  await page.getByRole('button', { name: 'Add Data', exact: true }).dblclick();
  await page.getByRole('button', { name: 'Delete type', exact: true }).click();
  await expect.poll(() => host.getLegend().catalog.types.length).toBe(0);
  expect(host.getBoard().nodes.length).toBe(2);
  expect(host.getBoard().nodes.every((node) => node.typeId === undefined)).toBe(
    true,
  );
  for (const { id, visual } of visuals) {
    expect(host.getBoard().layout.objects[id]).toEqual(visual);
    const object = page.getByTestId(`rf__node-${id}`);
    await expect(object.locator('.object-shape rect')).toHaveAttribute(
      'fill',
      '#ff00ff',
    );
    await expect(object).toHaveCSS('width', `${visual.width}px`);
    await expect(object).toHaveCSS('height', `${visual.height}px`);
  }
  await expect(page.locator('.object-type')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(entry).toBeVisible();
  expect(host.getBoard().nodes.every((node) => node.typeId === 'data')).toBe(
    true,
  );
});

test('two views keep independent selections through a rename and external edit', async ({
  page,
  context,
}) => {
  const first = await fixture(page);
  const other = await context.newPage();
  const second = await fixture(other, true, first.getBoard());
  await card(page, 'Player data').click();
  await card(other, 'Movement system').click();
  const board = structuredClone(first.getBoard());
  const refresh = async (revision: number) =>
    Promise.all(
      [first, second].map((view) =>
        view.post({
          type: 'state',
          revision,
          board,
          missing: [],
          legend: first.getLegend(),
        }),
      ),
    );
  board.name = 'Shared board';
  await refresh(2);
  for (const view of [page, other])
    await expect(view.locator('.board-name')).toHaveText(board.name);
  board.nodes[0].text = 'Updated player';
  board.layout.objects[first.system].x = 540;
  await refresh(3);
  for (const [view, id] of [
    [page, first.data],
    [other, first.system],
  ] as const) {
    await expect(card(view, 'Updated player')).toBeVisible();
    await expect(view.locator('.react-flow__node.selected')).toHaveAttribute(
      'data-id',
      id,
    );
    await expect(view.getByTestId('rf__node-' + first.system)).toHaveCSS(
      'transform',
      'matrix(1, 0, 0, 1, 540, 150)',
    );
  }
  await other.close();
});
