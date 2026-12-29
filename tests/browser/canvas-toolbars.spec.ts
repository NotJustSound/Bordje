import { typedLayout } from '../../src/board/legend/types';
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { createBoard, defaultVisual, allObjects } from '../../src/board/model';
import { parseClientMessage } from '../../src/board/protocol/messages';
import {
  fixture,
  connect,
  card,
  openSelectionProperties,
  newLegendType,
} from './canvas.helpers';

test('board name commits on blur or Enter and reverts on Escape or rejection', async ({
  page,
}) => {
  const host = await fixture(page);
  const title = page.locator('button.board-name');
  const field = page.getByRole('textbox', { name: 'Board name' });
  await title.click();
  await expect(field).toHaveCount(0);
  await title.dblclick();
  await expect(field).toBeFocused();
  await field.fill('  New design  ');
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 400, y: 450 } });
  await expect(title).toHaveText('New design');
  await title.press('Enter');
  await field.fill('Cancelled');
  await field.press('Escape');
  await expect(title).toHaveText('New design');
  expect(host.revision()).toBe(2);
  await title.dblclick();
  await field.fill('Stale');
  await host.externalText(host.data, 'Another change');
  await field.press('Enter');
  await expect(page.getByRole('alert')).toContainText('board changed');
  await expect(title).toHaveText('New design');
  await title.dblclick();
  await field.fill('Final');
  await field.press('Enter');
  await expect(title).toHaveText('Final');
});

test('Selection uses regular object and relationship bars', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  const id = host.getBoard().edges[0].id;
  const object = card(page, 'Player data');
  await object.click();
  await openSelectionProperties(page);
  await expect(
    page.getByRole('toolbar', { name: 'Object toolbar' }),
  ).toBeVisible();
  await object.dispatchEvent('contextmenu', {
    clientX: 800,
    clientY: 120,
  });
  const menu = page.getByRole('menu');
  await expect(
    menu.getByRole('menuitem', { name: 'Edit properties', exact: true }),
  ).toHaveCount(0);
  await expect(
    menu.getByRole('menuitem', { name: 'Close menu', exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await page
    .getByTestId('rf__edge-' + id)
    .locator('.react-flow__edge-interaction')
    .dispatchEvent('click');
  await openSelectionProperties(page);
  await expect(
    page.getByRole('toolbar', { name: 'Relationship toolbar' }),
  ).toBeVisible();
  await expect(
    page.getByRole('dialog', { name: 'Selection editor' }),
  ).toHaveCount(0);
});

test('right-click text and file actions apply to the selected objects', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  await card(page, 'Player data').click();
  await card(page, 'Movement system').click({ modifiers: ['Shift'] });
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);

  const rightClick = async () => {
    await page
      .getByTestId(`rf__node-${host.system}`)
      .dispatchEvent('contextmenu', {
        clientX: 600,
        clientY: 400,
      });
    return page.getByRole('menu');
  };
  const textMenu = await rightClick();
  await textMenu.getByRole('menuitem', { name: 'Edit text' }).click();
  const textEditor = page.getByRole('dialog', {
    name: 'Edit text for selected objects',
  });
  await textEditor
    .getByRole('textbox', { name: 'Text for selected objects' })
    .fill('Shared text');
  await textEditor.getByRole('button', { name: 'Apply' }).click();
  await expect
    .poll(() => host.getBoard().nodes.map((node) => node.text))
    .toEqual(['Shared text', 'Shared text']);

  const fileMenu = await rightClick();
  await fileMenu
    .getByRole('menuitem', { name: 'Attach / replace file' })
    .click();
  await expect
    .poll(() => host.getBoard().nodes.map((node) => node.file))
    .toEqual(['src/player.ts', 'src/player.ts']);
  const fileMessage = host.messages
    .filter((message) => JSON.stringify(message).includes('"linkFile"'))
    .at(-1);
  expect(JSON.stringify(fileMessage)).toContain(
    JSON.stringify({ type: 'linkFile', ids: [host.data, host.system] }),
  );
});

test('floating object toolbar edits shape, colour, text and auto sizing with native history', async ({
  page,
}) => {
  const host = await fixture(page);
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  await expect(toolbar).toHaveCount(0);
  await card(page, 'Player data').click();
  await expect(toolbar).toBeVisible();
  await expect(
    toolbar.getByRole('button', { name: 'Save type', exact: true }),
  ).toBeEnabled();
  await toolbar
    .getByRole('button', { name: 'Object shape', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Select shape' })
    .getByRole('button', { name: 'Diamond', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].shape)
    .toBe('diamond');
  await toolbar
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Object colours' })
    .getByRole('button', { name: 'String', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].fill)
    .toBe('string');
  await toolbar
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await toolbar
    .getByRole('combobox', { name: 'Object text size presets' })
    .selectOption('26');
  await toolbar
    .getByRole('button', { name: 'Object bold', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Object italic', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Width settings', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Auto width', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Height settings', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Auto height', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({
      textSize: 26,
      bold: true,
      italic: true,
      widthMode: 'auto',
      heightMode: 'auto',
    });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await toolbar
    .getByRole('button', { name: 'Height settings', exact: true })
    .click();
  await expect(
    toolbar.getByRole('button', { name: 'Auto height', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await toolbar
    .getByRole('button', { name: 'Height settings', exact: true })
    .click();
  await expect(
    toolbar.getByRole('button', { name: 'Auto height', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('dialog', { name: 'Selection editor' }),
  ).toHaveCount(0);
});

test('floating toolbar assigns, overwrites and creates project types', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.setLegend({
    revision: 'typed',
    catalog: {
      schemaVersion: 1,
      types: [
        {
          id: 'Data',
          name: 'Data',
          description: '',
          style: {
            shape: 'rectangle',
            fill: 'function',
            width: 120,
            height: 80,
          },
        },
      ],
    },
  });
  await card(page, 'Player data').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  await toolbar
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('Data');
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('Data');
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  await expect
    .poll(() => host.getLegend().catalog.types[0].style.width)
    .toBe(host.getBoard().layout.objects[host.data].width);
  await toolbar
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Object colours' })
    .getByRole('button', { name: 'String', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].fill)
    .toBe('string');
  expect(host.getLegend().catalog.types[0].style.fill).toBe('function');
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  await expect
    .poll(() => host.getLegend().catalog.types[0].style.fill)
    .toBe('string');
  expect(host.getBoard().layout.objects[host.data].fill).toBeUndefined();
  await toolbar
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await expect(
    toolbar.getByRole('button', {
      name: 'Save object as new type',
      exact: true,
    }),
  ).toHaveCount(0);
  await toolbar
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('');
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'New type', exact: true });
  await popup
    .getByRole('textbox', { name: 'Type name', exact: true })
    .fill('New Data');
  await popup.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('New Data');
  expect(
    host.getLegend().catalog.types.find((type) => type.id === 'New Data')?.style
      .fill,
  ).toBe('string');
  await expect(popup).toHaveCount(0);
  await expect(
    page.getByRole('dialog', { name: 'Type editor', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('textbox', { name: 'Type name', exact: true }),
  ).toHaveValue('New Data');
  await expect(
    page.getByRole('button', { name: 'Create type', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBeUndefined();
  expect(
    host.getLegend().catalog.types.some((type) => type.id === 'New Data'),
  ).toBe(false);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('New Data');
});

test('floating toolbar attaches files directly and manages attachments without web links', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  const attachment = page.getByRole('dialog', { name: 'File attachment' });
  await toolbar
    .getByRole('button', { name: 'Attach file', exact: true })
    .click();
  await expect.poll(() => host.getBoard().nodes[0].file).toBe('src/player.ts');
  await expect(attachment).toHaveCount(0);
  await toolbar
    .getByRole('button', { name: 'File attachment', exact: true })
    .click();
  await expect(attachment).toContainText('src/player.ts');
  await expect(
    attachment.getByRole('textbox', { name: 'Web link', exact: true }),
  ).toHaveCount(0);
  const replaceFileButton = attachment.getByRole('button', {
    name: 'Replace file link',
    exact: true,
  });
  const openFileButton = attachment.getByRole('button', {
    name: 'Open file',
    exact: true,
  });
  const removeFileButton = attachment.getByRole('button', {
    name: 'Remove file link',
    exact: true,
  });
  const replaceFileBox = await replaceFileButton.boundingBox();
  const openFileBox = await openFileButton.boundingBox();
  const removeFileBox = await removeFileButton.boundingBox();
  expect(replaceFileBox).not.toBeNull();
  expect(openFileBox).not.toBeNull();
  expect(removeFileBox).not.toBeNull();
  expect(openFileBox?.y).toBe(replaceFileBox?.y);
  expect(removeFileBox?.y).toBe(replaceFileBox?.y);
  await openFileButton.click();
  await expect
    .poll(
      () =>
        host.messages.filter((m) => JSON.stringify(m).includes('openFile'))
          .length,
    )
    .toBe(1);
  await attachment
    .getByRole('button', { name: 'Replace file link', exact: true })
    .click();
  await expect
    .poll(
      () =>
        host.messages.filter((m) => JSON.stringify(m).includes('linkFile'))
          .length,
    )
    .toBe(2);
  await attachment
    .getByRole('button', { name: 'Remove file link', exact: true })
    .click();
  await expect.poll(() => host.getBoard().nodes[0].file).toBeUndefined();
  await expect(attachment).toHaveCount(0);
  await toolbar
    .getByRole('button', { name: 'Attach file', exact: true })
    .click();
  await expect.poll(() => host.getBoard().nodes[0].file).toBe('src/player.ts');
  const button = toolbar.getByRole('button', {
    name: 'File attachment',
    exact: true,
  });
  await button.click();
  await button.press('Escape');
  await expect(attachment).toHaveCount(0);
  await button.click();
  // The larger attachment popover covers the object's centre; its right edge remains reachable.
  await card(page, 'Movement system').click({ position: { x: 180, y: 100 } });
  await expect(attachment).toHaveCount(0);
  await expect(
    toolbar.getByRole('button', { name: 'Attach file', exact: true }),
  ).toBeVisible();
});

test('object toolbar follows movement and zoom and fits a narrow window', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Movement system').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  const first = (await toolbar.boundingBox())!;
  await host.apply({
    type: 'updateVisual',
    id: host.system,
    changes: { y: 350 },
  });
  await expect
    .poll(async () => (await toolbar.boundingBox())!.y)
    .toBeGreaterThan(first.y);
  const size = (await toolbar.boundingBox())!;
  await card(page, 'Movement system').hover();
  await page.mouse.wheel(0, -500);
  await expect(page.locator('.react-flow__viewport')).not.toHaveCSS(
    'transform',
    /matrix\(1, 0, 0, 1,/,
  );
  await expect
    .poll(async () => (await toolbar.boundingBox())!.width)
    .toBe(size.width);
  await page.setViewportSize({ width: 420, height: 700 });
  await expect
    .poll(async () => {
      const bounds = (await toolbar.boundingBox())!;
      return (
        bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= 420 &&
        bounds.y + bounds.height <= 700
      );
    })
    .toBe(true);
  await toolbar
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await expect
    .poll(async () => {
      const bounds = (await page
        .getByRole('dialog', { name: 'Object colours' })
        .boundingBox())!;
      return (
        bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= 420 &&
        bounds.y + bounds.height <= 700
      );
    })
    .toBe(true);
});

test('group toolbar creates and overwrites group types while preserving group restrictions', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const id = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id, text: 'Frame', kind: 'group', entries: [] },
    visual: defaultVisual({ x: 360, y: 220 }, 'group'),
  });
  await card(page, 'Frame').click({ position: { x: 15, y: 15 } });
  const toolbar = page.getByRole('toolbar', { name: 'Group toolbar' });
  await expect(
    toolbar.getByRole('button', { name: 'Auto width', exact: true }),
  ).toHaveCount(0);
  await expect(
    toolbar.getByRole('button', { name: 'Object shape', exact: true }),
  ).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'New type' });
  await popup
    .getByRole('textbox', { name: 'Type name', exact: true })
    .fill('Reusable Frame');
  await popup.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].templateId).toBeTruthy();
  await expect(
    page.getByRole('dialog', { name: 'Group type editor', exact: true }),
  ).toBeVisible();
  await expect(popup).toHaveCount(0);
  await page
    .getByRole('dialog', { name: 'Group type editor', exact: true })
    .press('Escape');
  await host.apply({ type: 'updateVisual', id, changes: { width: 420 } });
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  await expect
    .poll(() => {
      const template = host.getBoard().templates![0];
      return template.layout.objects[template.root.id].width;
    })
    .toBe(420);
  await toolbar
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('');
  await expect.poll(() => host.getBoard().nodes[0].templateId).toBeUndefined();
});

test('floating relationship toolbar edits appearance, routing and orientation with history', async ({
  page,
}) => {
  const host = await fixture(page);
  const id = randomUUID();
  await host.apply({
    type: 'addConnector',
    edge: {
      id,
      source: host.data,
      target: host.system,
      label: 'Editable relationship',
      direction: 'forward',
    },
    visual: {
      routing: 'straight',
      sourceSide: 'right',
      targetSide: 'left',
      color: '#abcdef',
    },
  });
  await page.getByText('Editable relationship', { exact: true }).click();
  const toolbar = page.getByRole('toolbar', { name: 'Relationship toolbar' });
  await expect(toolbar).toBeVisible();
  await expect(
    toolbar.getByRole('button', { name: 'Line start', exact: true }),
  ).toHaveText('None');
  await toolbar
    .getByRole('button', { name: 'Line start', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Hollow diamond', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].startMarker)
    .toBe('diamond-open');
  await toolbar.getByRole('button', { name: 'Line end', exact: true }).click();
  await toolbar
    .getByRole('button', { name: 'Hollow triangle', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].endMarker)
    .toBe('triangle');
  await toolbar
    .getByRole('button', { name: 'Swap line ends', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().edges.find((edge) => edge.id === id)?.source)
    .toBe(host.system);
  await expect
    .poll(() => host.getBoard().layout.connectors[id].startMarker)
    .toBe('diamond-open');
  await toolbar
    .getByRole('button', { name: 'Line colour', exact: true })
    .click();
  await toolbar.getByRole('button', { name: 'Function', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].color)
    .toBe('function');
  await toolbar
    .getByRole('button', { name: 'Line thickness', exact: true })
    .click();
  await toolbar
    .getByRole('slider', { name: 'Line thickness slider' })
    .fill('7');
  await expect
    .poll(() => host.getBoard().layout.connectors[id].strokeWidth)
    .toBe(7);
  const number = toolbar.getByRole('spinbutton', {
    name: 'Line thickness value',
  });
  await number.fill('4');
  await number.press('Enter');
  await expect
    .poll(() => host.getBoard().layout.connectors[id].strokeWidth)
    .toBe(4);
  await toolbar
    .getByRole('button', { name: 'Line appearance', exact: true })
    .click();
  await toolbar.getByRole('button', { name: 'Dotted', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].lineStyle)
    .toBe('dotted');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].lineStyle ?? 'solid')
    .toBe('solid');
  await toolbar
    .getByRole('button', { name: 'Routing style', exact: true })
    .click();
  await expect(
    toolbar.getByRole('button', { name: 'Straight', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await toolbar.getByRole('button', { name: 'Elbow', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].routing)
    .toBe('elbow');
  await toolbar
    .getByRole('button', { name: 'Label orientation', exact: true })
    .click();
  await expect(
    toolbar.getByRole('button', { name: 'Horizontal', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await toolbar.getByRole('button', { name: 'Vertical', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].labelOrientation)
    .toBe('vertical');
  await expect(
    page.locator(`[data-connection-id="${id}"] .connection-label`),
  ).toHaveAttribute('transform', /rotate\(-90/);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(
      () =>
        host.getBoard().layout.connectors[id].labelOrientation ?? 'horizontal',
    )
    .toBe('horizontal');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].routing)
    .toBe('straight');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].routing)
    .toBe('elbow');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].labelOrientation)
    .toBe('vertical');
  await toolbar.getByRole('button', { name: 'Line end', exact: true }).click();
  await toolbar
    .getByRole('button', { name: 'Line end', exact: true })
    .press('Escape');
  await expect(toolbar.getByRole('dialog')).toHaveCount(0);
  const before = (await toolbar.boundingBox())!;
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect
    .poll(async () => Math.round((await toolbar.boundingBox())!.width))
    .toBe(Math.round(before.width));
  await page.setViewportSize({ width: 480, height: 600 });
  await expect
    .poll(async () => {
      const box = (await toolbar.boundingBox())!;
      return (
        box.x >= 0 &&
        box.x + box.width <= 480 &&
        box.y >= 0 &&
        box.y + box.height <= 600
      );
    })
    .toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await card(page, 'Player data').click();
  await expect(toolbar).toHaveCount(0);
});

test('object toolbar keeps overrides local until Save type and then resumes inheritance', async ({
  page,
}) => {
  const host = await fixture(page);
  const definition = {
    id: 'Data',
    name: 'Data',
    description: 'Shared meaning',
    icon: '⚙',
    group: 'Model',
    style: {
      shape: 'rectangle' as const,
      fill: 'function',
      width: 200,
      height: 120,
      textSize: 'small' as const,
    },
  };
  await host.setLegend({
    revision: 'types',
    catalog: { schemaVersion: 1, types: [definition] },
  });
  for (const id of [host.data, host.system])
    await host.apply({
      type: 'setType',
      id,
      typeId: 'Data',
      visual: {
        ...typedLayout(host.getBoard().layout.objects[id]),
        widthOverride: false,
        heightOverride: false,
      },
    });
  await card(page, 'Player data').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  await toolbar
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Object colours' })
    .getByRole('button', { name: 'String', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await toolbar
    .getByRole('combobox', { name: 'Object text size presets' })
    .selectOption('26');
  await toolbar
    .getByRole('button', { name: 'Object bold', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Object italic', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Object display type name', exact: true })
    .click();
  await expect(card(page, 'Player data').locator('.object-type')).toHaveCount(
    0,
  );
  await expect(
    card(page, 'Movement system').locator('.object-type'),
  ).toHaveText('Data');
  await expect(card(page, 'Movement system').locator('.object-text')).toHaveCSS(
    'font-size',
    '10px',
  );
  await toolbar.getByRole('button', { name: 'Object text alignment' }).click();
  await toolbar.getByRole('button', { name: 'Align left' }).click();
  expect(host.getLegend().catalog.types[0]).toEqual(definition);
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  await expect(
    card(page, 'Movement system').locator('.object-type'),
  ).toHaveCount(0);
  await expect(card(page, 'Movement system').locator('.object-text')).toHaveCSS(
    'font-size',
    '26px',
  );
  await expect(card(page, 'Movement system').locator('.object-text')).toHaveCSS(
    'font-style',
    'italic',
  );
  expect(host.getLegend().catalog.types[0]).toMatchObject({
    icon: '⚙',
    group: 'Model',
    description: 'Shared meaning',
    displayName: false,
    style: {
      fill: 'string',
      textSize: 26,
      textAlign: 'left',
      bold: true,
      italic: true,
    },
  });
  for (const key of [
    'fill',
    'textSize',
    'textAlign',
    'bold',
    'italic',
    'displayName',
  ])
    expect(host.getBoard().layout.objects[host.data][key]).toBeUndefined();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(card(page, 'Movement system').locator('.object-text')).toHaveCSS(
    'font-size',
    '10px',
  );
  expect(host.getBoard().layout.objects[host.data].textSize).toBe(26);
  expect(host.getLegend().catalog.types[0]).toEqual(definition);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(card(page, 'Movement system').locator('.object-text')).toHaveCSS(
    'font-size',
    '26px',
  );
  await page.getByRole('button', { name: 'Add Data', exact: true }).dblclick();
  await page
    .getByLabel('Type text size presets', { exact: true })
    .selectOption('16');
  await page.getByRole('button', { name: 'Type bold', exact: true }).click();
  await expect(card(page, 'Player data').locator('.object-text')).toHaveCSS(
    'font-size',
    '16px',
  );
  await expect(card(page, 'Movement system').locator('.object-text')).toHaveCSS(
    'font-size',
    '16px',
  );
});

test('untyped Save prompts for a name and preserves drafts on duplicate or stale confirmation', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.setLegend({
    revision: 'types',
    catalog: {
      schemaVersion: 1,
      types: [
        {
          id: 'Data',
          name: 'Data',
          description: '',
          style: {
            shape: 'rectangle',
            fill: '#123456',
            width: 200,
            height: 120,
          },
        },
      ],
    },
  });
  await card(page, 'Player data').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  await toolbar
    .getByRole('textbox', { name: 'Type label', exact: true })
    .fill('');
  await toolbar
    .getByRole('textbox', { name: 'Type label', exact: true })
    .press('Enter');
  await expect.poll(() => host.getBoard().nodes[0].objectType).toBe('');
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  const popup = page.getByRole('dialog', { name: 'New type', exact: true });
  const name = popup.getByRole('textbox', { name: 'Type name', exact: true });
  await expect(name).toBeFocused();
  await expect(
    popup.getByRole('button', { name: 'Confirm', exact: true }),
  ).toBeDisabled();
  const before = structuredClone(host.getBoard());
  await name.fill(' data ');
  await popup.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(popup.getByRole('alert')).toContainText('already exists');
  expect(host.getBoard()).toEqual(before);
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(popup).toHaveCount(0);
  expect(host.getBoard()).toEqual(before);
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  await name.fill('New Data');
  host.rejectNext();
  await name.press('Enter');
  await expect(popup.getByRole('alert')).toContainText('changed');
  await expect(name).toHaveValue('New Data');
  expect(host.getBoard()).toEqual(before);
  await name.press('Escape');
  await expect(popup).toHaveCount(0);
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  await name.press('Enter');
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('New Data');
  await expect(
    page.getByRole('dialog', { name: 'Type editor', exact: true }),
  ).toBeVisible();
});

test('floating dimensions edit exact sizes, toggle Auto and underline with Undo', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  await toolbar
    .getByRole('button', { name: 'Object underline', exact: true })
    .click();
  await expect(card(page, 'Player data').locator('.object-text')).toHaveCSS(
    'text-decoration-line',
    'underline',
  );
  await toolbar
    .getByRole('button', { name: 'Width settings', exact: true })
    .click();
  const width = toolbar.getByRole('spinbutton', {
    name: 'Object width',
    exact: true,
  });
  await width.fill('340');
  await width.press('Enter');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].width)
    .toBe(340);
  await toolbar
    .getByRole('button', { name: 'Auto width', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].widthMode)
    .toBe('auto');
  // Auto sizing changes both the toolbar state and its displayed dimension.
  await expect(
    toolbar.getByRole('button', { name: 'Auto width', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(width).toBeEnabled();
  await expect(width).toHaveValue(
    String(host.getBoard().layout.objects[host.data].width),
  );
  await width.fill('280');
  await width.press('Enter');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].widthMode)
    .toBe('auto');
  expect(host.getBoard().layout.objects[host.data].minWidth).toBe(280);
  await toolbar
    .getByRole('button', { name: 'Height settings', exact: true })
    .click();
  const height = toolbar.getByRole('spinbutton', {
    name: 'Object height',
    exact: true,
  });
  await height.fill('180');
  await height.press('Enter');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].height)
    .toBe(180);
  await height.fill('10');
  await height.press('Enter');
  await expect(height).toHaveValue('180');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].height)
    .toBe(120);
});

test('typing immediately after switching from width to height replaces the selected value', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  await toolbar.getByRole('button', { name: 'Width settings' }).click();
  await expect(toolbar.getByLabel('Object width')).toBeVisible();

  // Select as soon as the height input appears, before a later render can
  // reset its value and move the caret to the end of the number.
  await toolbar.evaluate((root) => {
    const observer = new MutationObserver(() => {
      const input = root.querySelector<HTMLInputElement>(
        'input[aria-label="Object height"]',
      );
      if (!input) return;
      observer.disconnect();
      input.select();
    });
    observer.observe(root, {
      attributes: true,
      childList: true,
      subtree: true,
    });
  });
  await toolbar.getByRole('button', { name: 'Height settings' }).click();
  const height = toolbar.getByLabel('Object height');
  await expect(height).toBeFocused();
  await expect(height).toHaveValue('120');
  await page.keyboard.insertText('160');
  await page.keyboard.press('Tab');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].height)
    .toBe(160);
});

test('floating dimension drafts survive unrelated canvas updates', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  await toolbar
    .getByRole('button', { name: 'Width settings', exact: true })
    .click();
  const width = toolbar.getByRole('spinbutton', {
    name: 'Object width',
    exact: true,
  });
  await width.fill('280');
  await host.apply({
    type: 'updateVisual',
    id: host.data,
    changes: { underline: true },
  });
  await expect(
    toolbar.getByRole('button', { name: 'Object underline', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(width).toHaveValue('280');
  await width.press('Enter');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].width)
    .toBe(280);
  await host.apply({
    type: 'updateVisual',
    id: host.data,
    changes: { width: 360 },
  });
  await expect(width).toHaveValue('360');
});

test('editable type label saves without a naming popup and creates a new type after renaming', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  const label = toolbar.getByRole('textbox', {
    name: 'Type label',
    exact: true,
  });
  await expect(label).toHaveValue('Data');
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('Data');
  await expect(
    page.getByRole('dialog', { name: 'New type', exact: true }),
  ).toHaveCount(0);
  await card(page, 'Player data').click();
  await label.fill('New Data');
  // Saving while the label still has focus must make one complete native edit.
  const count = host.messages.length;
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('New Data');
  expect(host.getLegend().catalog.types.map((type) => type.name)).toEqual([
    'Data',
    'New Data',
  ]);
  expect(
    host.messages
      .slice(count)
      .map(parseClientMessage)
      .filter((message) => message.type === 'intent'),
  ).toHaveLength(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('Data');
  await card(page, 'Player data').click();
  await label.fill('Local label');
  await label.press('Enter');
  await expect
    .poll(() => host.getBoard().nodes[0].objectType)
    .toBe('Local label');
  await label.fill(' data ');
  await label.press('Enter');
  await expect.poll(() => host.getBoard().nodes[0].typeId).toBe('Data');
  await label.fill('Cancelled');
  await label.press('Escape');
  await expect(label).toHaveValue('Data');
  expect(host.getBoard().nodes[0].typeId).toBe('Data');
});

test('dedicated group toolbar edits independent fill and outline, saves a type and unlinks its contents', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const frame = randomUUID(),
    child = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: child, text: 'Child' },
    visual: defaultVisual({ x: 400, y: 280 }),
  });
  await host.apply({ type: 'createGroup', ids: [child], groupId: frame });
  await page
    .getByTestId(`rf__node-${frame}`)
    .click({ position: { x: 8, y: 8 } });
  const toolbar = page.getByRole('toolbar', { name: 'Group toolbar' });
  await expect(toolbar).toBeVisible();
  await expect(
    toolbar.getByRole('button', { name: 'Object shape', exact: true }),
  ).toHaveCount(0);
  await expect(
    toolbar.getByRole('button', { name: 'Group appearance' }),
  ).toHaveCount(0);
  await expect(
    toolbar.getByRole('textbox', { name: 'Group name' }),
  ).toHaveCount(0);
  expect(
    await toolbar
      .getByRole('button')
      .evaluateAll((buttons) =>
        buttons.slice(0, 6).map((button) => button.getAttribute('aria-label')),
      ),
  ).toEqual([
    'Link group',
    'Unlink group',
    'Group fill colour',
    'Group outline colour',
    'Group outline type',
    'Object display type name',
  ]);
  await toolbar
    .getByRole('button', { name: 'Group fill colour', exact: true })
    .click();
  await toolbar.getByRole('button', { name: 'String', exact: true }).click();
  await toolbar
    .getByRole('button', { name: 'Group outline colour', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Control keyword', exact: true })
    .click();
  await toolbar
    .getByRole('button', { name: 'Group outline type', exact: true })
    .click();
  await toolbar.getByRole('button', { name: 'Solid', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[frame])
    .toMatchObject({
      groupFillColour: 'string',
      groupOutlineColour: 'keyword',
      groupOutlineStyle: 'solid',
      groupFill: true,
    });
  await toolbar
    .getByRole('textbox', { name: 'Type label', exact: true })
    .fill('Reusable Frame');
  await toolbar.getByRole('button', { name: 'Save type', exact: true }).click();
  await expect
    .poll(
      () =>
        allObjects(host.getBoard()).find((node) => node.id === frame)!
          .templateId,
    )
    .toBeTruthy();
  await page
    .getByTestId(`rf__node-${frame}`)
    .click({ position: { x: 8, y: 8 } });
  await toolbar
    .getByRole('button', { name: 'Unlink group', exact: true })
    .click();
  await expect
    .poll(() => allObjects(host.getBoard()).some((node) => node.id === frame))
    .toBe(false);
  expect(allObjects(host.getBoard()).some((node) => node.id === child)).toBe(
    true,
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(
      () =>
        allObjects(host.getBoard()).find((node) => node.id === frame)
          ?.entries?.[0].id,
    )
    .toBe(child);
  await page
    .getByTestId(`rf__node-${frame}`)
    .click({ position: { x: 8, y: 8 } });
  await toolbar
    .getByRole('button', { name: 'Link group', exact: true })
    .click();
  await expect.poll(() => host.getBoard().nodes[0].entries?.[0].id).toBe(frame);
});

test('right-click exposes Compact to new board for objects and retires Create linked board', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await expect(
    page.getByRole('button', { name: 'Create linked board', exact: true }),
  ).toHaveCount(0);
  await card(page, 'Player data').click({ button: 'right' });
  await page
    .getByRole('menuitem', { name: 'Compact to new board', exact: true })
    .click();
  await expect
    .poll(() =>
      host.messages
        .map(parseClientMessage)
        .some(
          (message) =>
            message.type === 'intent' &&
            message.intent.type === 'compactToBoard' &&
            message.intent.ids.includes(host.data),
        ),
    )
    .toBe(true);
});

test('hotkeys remap actions, movement and sequences and preserve text editing', async ({
  page,
}) => {
  const host = await fixture(page);
  const open = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
    await dialog.getByRole('tab', { name: 'Hotkeys', exact: true }).click();
    return dialog;
  };
  let dialog = await open();
  await expect(dialog.getByLabel('Toggle group', { exact: true })).toHaveValue(
    'g',
  );
  await expect(dialog.getByLabel('Link group', { exact: true })).toHaveCount(0);
  await expect(dialog.getByLabel('Unlink group', { exact: true })).toHaveCount(
    0,
  );
  await dialog.getByLabel('Duplicate selection', { exact: true }).fill('Mod+k');
  await dialog.getByLabel('Move 5 units right', { exact: true }).fill('q');
  await dialog
    .getByLabel('Add touching object down', { exact: true })
    .fill('j ArrowDown');
  await dialog.getByLabel('Delete selection', { exact: true }).fill('');
  const lastBindings = () =>
    host.messages
      .flatMap((value) => {
        const message = value as {
          intent?: { type: string; hotkeys?: Record<string, string> };
        };
        return message.intent?.type === 'setHotkeys'
          ? [message.intent.hotkeys]
          : [];
      })
      .at(-1);
  await expect.poll(lastBindings).toMatchObject({
    duplicate: 'Mod+k',
    'move.right': 'q',
    'sibling.down': 'j ArrowDown',
    delete: '',
  });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await card(page, 'Player data').click();
  await page.locator('.canvas').focus();
  await page.keyboard.press('Control+d');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  expect(allObjects(host.getBoard())).toHaveLength(2);
  const x = host.getBoard().layout.objects[host.data].x;
  await page.keyboard.press('q');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].x)
    .toBe(x + 5);
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('Control+k');
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(3);
  await card(page, 'Movement system').click();
  await page.locator('.canvas').focus();
  await page.keyboard.press('j');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(4);
  await expect(page.locator('textarea.inline-text')).toBeFocused();
  await page.keyboard.insertText('qj');
  await expect(page.locator('textarea.inline-text')).toHaveValue('qj');
  await page.keyboard.press('Control+k');
  expect(allObjects(host.getBoard())).toHaveLength(4);
  await page.locator('.canvas').focus();
  dialog = await open();
  await expect(
    dialog.getByLabel('Duplicate selection', { exact: true }),
  ).toHaveValue('Mod+k');
  await expect(
    dialog.getByLabel('Delete selection', { exact: true }),
  ).toHaveValue('');
  await dialog
    .getByRole('button', { name: 'Reset hotkeys to defaults' })
    .click();
  await expect
    .poll(lastBindings)
    .toMatchObject({ duplicate: 'Mod+d', delete: 'Delete, Backspace' });
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await card(page, 'Movement system').click();
  await page.locator('.canvas').focus();
  await page.keyboard.press('Control+d');
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(5);
});

test('hotkey drafts validate conflicts before saving and can be discarded', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = structuredClone(host.getBoard());
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  await dialog.getByRole('tab', { name: 'Hotkeys', exact: true }).click();
  const input = dialog.getByLabel('Duplicate selection', { exact: true });
  await input.fill('Mod+c');
  await expect(dialog.getByRole('alert').first()).toContainText('conflicts');
  expect(
    host.messages.filter(
      (value) =>
        (value as { intent?: { type: string } }).intent?.type === 'setHotkeys',
    ),
  ).toHaveLength(0);
  // The normal editing shortcuts in a binding field must not affect the canvas.
  await input.press('Control+a');
  await input.press('Delete');
  await input.fill('Mod+c');
  expect(host.getBoard()).toEqual(before);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();

  await expect(dialog).toBeHidden();
  await card(page, 'Player data').click();
  await page.locator('.canvas').focus();
  await page.keyboard.press('Control+d');
  await expect.poll(() => allObjects(host.getBoard()).length).toBe(3);
});

test('Auto dimension fields edit minimums and text shrinks back to them', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
  for (const axis of ['width', 'height']) {
    await toolbar
      .getByRole('button', {
        name: `${axis === 'width' ? 'Width' : 'Height'} settings`,
        exact: true,
      })
      .click();
    await toolbar
      .getByRole('button', { name: `Auto ${axis}`, exact: true })
      .click();
    const input = toolbar.getByRole('spinbutton', {
      name: `Object ${axis}`,
      exact: true,
    });
    await input.fill(axis === 'width' ? '200' : '160');
    await input.press('Enter');
    await expect(
      toolbar.getByRole('button', { name: `Auto ${axis}`, exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
  }
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ width: 200, height: 160, minWidth: 200, minHeight: 160 });
  const object = page.getByTestId(`rf__node-${host.data}`);
  await object.dblclick();
  const editor = page.getByLabel('Object text', { exact: true });
  await editor.fill(
    'A very long line of text that grows past the configured minimum\n'.repeat(
      10,
    ),
  );
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].height)
    .toBeGreaterThan(160);
  await object.dblclick();
  await editor.fill('Short');
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({
      width: 200,
      height: 160,
      widthMode: 'auto',
      heightMode: 'auto',
    });
  await toolbar
    .getByRole('button', { name: 'Height settings', exact: true })
    .click();
  await expect(
    toolbar.getByRole('spinbutton', { name: 'Object height', exact: true }),
  ).toHaveValue('160');
});

for (const typed of [false, true]) {
  for (const overflowing of [false, true]) {
    test(`floating minimum height decreases with ${typed ? 'typed' : 'plain'} ${overflowing ? 'overflowing' : 'empty'} text`, async ({
      page,
    }) => {
      const board = createBoard(randomUUID(), 'Movement system');
      if (typed) {
        board.legend = {
          schemaVersion: 1,
          types: [
            {
              id: 'Auto',
              name: 'Auto',
              icon: 'A',
              description: '',
              style: {
                shape: 'cylinder',
                fill: 'function',
                width: 200,
                height: 110,
                heightMode: 'auto',
              },
            },
          ],
        };
      }
      const host = await fixture(page, false, board);
      if (typed) {
        await host.apply({
          type: 'updateVisual',
          id: host.data,
          changes: { height: 110 },
        });
        await card(page, 'Player data').click();
        await page
          .getByRole('toolbar', { name: 'Object toolbar' })
          .getByRole('combobox', { name: 'Object type', exact: true })
          .selectOption('Auto');
      } else {
        await host.apply({
          type: 'updateVisual',
          id: host.data,
          changes: { heightMode: 'auto', height: 110, textSize: 'extra-large' },
        });
      }
      await host.apply({
        type: 'updateObject',
        id: host.data,
        changes: { text: overflowing ? 'Line\n'.repeat(20) : '' },
      });
      await page.getByTestId(`rf__node-${host.data}`).click();
      const toolbar = page.getByRole('toolbar', { name: 'Object toolbar' });
      await toolbar
        .getByRole('button', { name: 'Height settings', exact: true })
        .click();
      const input = toolbar.getByRole('spinbutton', {
        name: 'Object height',
        exact: true,
      });
      await expect(input).toHaveValue('110');
      await input.fill('90');
      await input.press('Enter');
      await expect
        .poll(() => host.getBoard().layout.objects[host.data].minHeight)
        .toBe(90);
      await expect(input).toHaveValue('90');
      if (overflowing)
        expect(
          host.getBoard().layout.objects[host.data].height,
        ).toBeGreaterThan(90);
      else expect(host.getBoard().layout.objects[host.data].height).toBe(90);
      const renderedHeight = () =>
        page
          .getByTestId(`rf__node-${host.data}`)
          .evaluate((element) => (element as HTMLElement).offsetHeight);
      if (overflowing) await expect.poll(renderedHeight).toBeGreaterThan(90);
      else await expect.poll(renderedHeight).toBe(90);
      await expect(
        toolbar.getByRole('button', { name: 'Auto height', exact: true }),
      ).toHaveAttribute('aria-pressed', 'true');
    });
  }
}

test('object icon search uses offline concept aliases and clears with undo', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.setLegend({
    revision: 'icons',
    catalog: {
      schemaVersion: 1,
      types: [
        {
          id: 'Data',
          name: 'Data',
          icon: '★',
          description: '',
          style: { shape: 'ellipse', fill: '#abcdef', width: 220, height: 100 },
        },
      ],
    },
  });
  const object = card(page, 'Player data');
  await object.click();
  const toolbar = page.getByRole('toolbar', {
    name: 'Object toolbar',
    exact: true,
  });
  await toolbar
    .getByRole('combobox', { name: 'Object type', exact: true })
    .selectOption('Data');
  await expect(object.locator('.object-type-icon')).toHaveText('★');
  await toolbar.getByRole('button', { name: 'Icon', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Object icon', exact: true });
  const icon = picker.getByRole('textbox', { name: 'Icon', exact: true });
  await icon.fill('database');
  await picker.getByRole('button', { name: 'oil drum', exact: true }).click();
  await expect(object.locator('.object-type-icon')).toHaveText('🛢️');
  await picker.getByRole('button', { name: 'Clear icon or search' }).click();
  await expect(object.locator('.object-type-icon')).toHaveCount(0);
  await expect(
    picker.getByRole('button', { name: '🛢️', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(object.locator('.object-type-icon')).toHaveText('🛢️');
});

test('mixed canvas selection edits objects and relationships through tabs', async ({
  page,
}) => {
  const host = await fixture(page);
  await connect(page);
  const id = host.getBoard().edges[0].id;
  await card(page, 'Player data').click();
  const edge = page
    .getByTestId('rf__edge-' + id)
    .locator('.react-flow__edge-interaction');
  await page.keyboard.down('Shift');
  await edge.dispatchEvent('click', { shiftKey: true });
  await page.keyboard.up('Shift');
  const editor = page.getByRole('toolbar', {
    name: /^(Object|Group|Relationship) toolbar$/,
  });
  const tabs = editor.getByRole('tablist');
  await expect(tabs).toBeVisible();
  const controls = editor.locator('.selection-toolbar-controls');
  const editorBox = await editor.boundingBox();
  const tabsBox = await tabs.boundingBox();
  const controlsBox = await controls.boundingBox();
  expect(editorBox).not.toBeNull();
  expect(tabsBox).not.toBeNull();
  expect(controlsBox).not.toBeNull();
  expect(editorBox!.width).toBeCloseTo(
    Math.max(tabsBox!.width, controlsBox!.width) + 10,
    0,
  );
  expect(editorBox!.height).toBeCloseTo(controlsBox!.height + 10, 0);
  const activeTab = await editor
    .getByRole('tab', { name: 'Objects' })
    .boundingBox();
  expect(activeTab).not.toBeNull();
  expect(activeTab!.y + activeTab!.height).toBeCloseTo(editorBox!.y + 1, 0);
  await expect(
    editor.locator('.selection-tabs button[aria-selected="true"]'),
  ).toHaveCSS('z-index', '3');
  await expect(
    editor.locator('.selection-tabs button[aria-selected="false"]'),
  ).toHaveCSS('z-index', '1');
  await expect(editor.getByRole('tab', { name: 'Objects' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await editor.getByRole('tab', { name: 'Relationships' }).click();
  const relationshipEditorBox = await editor.boundingBox();
  const relationshipTabsBox = await tabs.boundingBox();
  const relationshipControlsBox = await controls.boundingBox();
  expect(relationshipEditorBox).not.toBeNull();
  expect(relationshipTabsBox).not.toBeNull();
  expect(relationshipControlsBox).not.toBeNull();
  expect(relationshipEditorBox!.width).toBeCloseTo(
    Math.max(relationshipTabsBox!.width, relationshipControlsBox!.width) + 10,
    0,
  );
  expect(relationshipEditorBox!.height).toBeCloseTo(
    relationshipControlsBox!.height + 10,
    0,
  );
  const activeRelationshipTab = await editor
    .getByRole('tab', { name: 'Relationships' })
    .boundingBox();
  expect(activeRelationshipTab).not.toBeNull();
  expect(activeRelationshipTab!.y + activeRelationshipTab!.height).toBeCloseTo(
    relationshipEditorBox!.y + 1,
    0,
  );
  await expect(
    editor.locator('.selection-tabs button[aria-selected="true"]'),
  ).toHaveCSS('z-index', '3');
  await expect(
    editor.locator('.selection-tabs button[aria-selected="false"]'),
  ).toHaveCSS('z-index', '1');
  await editor.getByLabel('Routing style').click();
  await editor.getByRole('button', { name: 'Straight', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.connectors[id].routing)
    .toBe('straight');
  expect(host.getBoard().nodes[0].text).toBe('Player data');
});

test('Legend drag moves a discontiguous selection in its displayed order', async ({
  page,
}) => {
  const host = await fixture(page);
  await newLegendType(page, 'Input');
  await newLegendType(page, 'Process');
  await newLegendType(page, 'Output');
  const legend = page.getByRole('region', { name: 'Legend', exact: true });
  const input = legend.getByRole('button', { name: 'Add Input', exact: true });
  const output = legend.getByRole('button', {
    name: 'Add Output',
    exact: true,
  });
  await input.click();
  await output.click({ modifiers: ['Control'] });
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await output.dispatchEvent('dragstart', { dataTransfer: transfer });
  const target = legend.locator(':scope > ul > .legend-gap').last();
  await target.dispatchEvent('dragover', { dataTransfer: transfer });
  await expect(target).toHaveClass(/legend-gap-active/);
  await target.dispatchEvent('drop', { dataTransfer: transfer });
  await expect
    .poll(() => host.getBoard().legendOrder)
    .toEqual(['type:Process', 'type:Input', 'type:Output']);
  await expect(legend.getByRole('button', { name: /^Add / })).toHaveText([
    'Process',
    'Input',
    'Output',
  ]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(legend.getByRole('button', { name: /^Add / })).toHaveText([
    'Input',
    'Process',
    'Output',
  ]);
});

test('Listen records shortcuts and sequences, cancels and validates conflicts', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = structuredClone(host.getBoard());
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
  await dialog.getByRole('tab', { name: 'Hotkeys' }).click();
  const editing = dialog.getByRole('region', { name: 'Editing', exact: true });
  const listen = editing.getByRole('button', {
    name: 'Listen for Duplicate selection',
  });
  const binding = editing.getByLabel('Duplicate selection', { exact: true });
  const undo = dialog.getByRole('button', { name: 'Undo settings change' });
  await listen.click();
  await page.keyboard.press('Control+Shift+k');
  await expect(undo).toBeEnabled();
  await expect(binding).toHaveValue('Mod+Shift+k');
  await listen.click();
  await page.keyboard.press('x');
  await page.keyboard.press('Escape');
  await expect(listen).toHaveAttribute('aria-pressed', 'false');
  await expect(binding).toHaveValue('Mod+Shift+k');
  const navigation = dialog.getByRole('region', { name: 'Canvas navigation' });
  await navigation
    .getByRole('button', { name: 'Listen for Select nearby object right' })
    .click();
  await page.keyboard.press('j');
  await page.keyboard.press('ArrowRight');
  await expect(
    navigation.getByLabel('Select nearby object right', { exact: true }),
  ).toHaveValue('j ArrowRight');
  await undo.click();
  await expect(
    navigation.getByLabel('Select nearby object right', { exact: true }),
  ).toHaveValue('n ArrowRight, n l, Alt+ArrowRight');
  await listen.click();
  await page.keyboard.press('Control+c');
  await listen.click();
  await expect(dialog.getByRole('alert')).toContainText('conflicts');
  await expect(
    dialog.getByRole('button', { name: 'Undo settings change' }),
  ).toBeEnabled();
  expect(host.getBoard()).toEqual(before);
});

test('type label saves when clicking another object, group, or pane and respects Escape', async ({
  page,
}) => {
  const host = await fixture(page);
  const groupId = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: groupId, kind: 'group', text: 'Subsystem group', entries: [] },
    visual: {
      ...defaultVisual({ x: 80, y: 420 }, 'group'),
      width: 260,
      height: 160,
    },
  });

  // Untyped object -> type label -> click another object immediately
  await card(page, 'Player data').click();
  const objectInput = page
    .getByRole('toolbar', { name: 'Object toolbar' })
    .getByRole('textbox', { name: 'Type label', exact: true });
  await objectInput.fill('Service');
  await card(page, 'Movement system').click();
  await expect
    .poll(
      () => host.getBoard().nodes.find((n) => n.id === host.data)?.objectType,
    )
    .toBe('Service');
  await expect(
    page.getByTestId(`rf__node-${host.data}`).locator('.object-type'),
  ).toHaveText('Service');
  expect(host.getLegend().catalog.types).toHaveLength(0);

  // Untyped group -> type label -> click an object, then edit again -> click pane
  await card(page, 'Subsystem group').click({ position: { x: 15, y: 15 } });
  const groupInput = page
    .getByRole('toolbar', { name: 'Group toolbar' })
    .getByRole('textbox', { name: 'Type label', exact: true });
  await groupInput.fill('Subsystem');
  await card(page, 'Player data').click();
  await expect
    .poll(() => host.getBoard().nodes.find((n) => n.id === groupId)?.objectType)
    .toBe('Subsystem');
  await expect(
    page.getByTestId(`rf__node-${groupId}`).locator('.object-type'),
  ).toHaveText('Subsystem');
  expect(host.getBoard().templates ?? []).toHaveLength(0);

  await card(page, 'Subsystem group').click({ position: { x: 15, y: 15 } });
  await groupInput.fill('Domain');
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 700, y: 550 } });
  await expect
    .poll(() => host.getBoard().nodes.find((n) => n.id === groupId)?.objectType)
    .toBe('Domain');

  // Escape cancels and does not save when clicking another object
  await card(page, 'Player data').click();
  await objectInput.fill('Cancelled');
  await objectInput.press('Escape');
  await card(page, 'Movement system').click();
  await page.waitForTimeout(100);
  expect(
    host.getBoard().nodes.find((n) => n.id === host.data)?.objectType,
  ).toBe('Service');

  // Save type does not emit a duplicate setObjectTypeLabel
  const beforeMessages = host.messages.length;
  await card(page, 'Movement system').click();
  await objectInput.fill('Worker');
  await page
    .getByRole('toolbar', { name: 'Object toolbar' })
    .getByRole('button', { name: 'Save type', exact: true })
    .click();
  await expect
    .poll(() => host.getLegend().catalog.types.map((t) => t.name))
    .toEqual(['Worker']);
  const sent = host.messages
    .slice(beforeMessages)
    .map((m) => (m as { intent?: { type?: string } }).intent?.type);
  expect(sent).not.toContain('setObjectTypeLabel');

  // Bulk type label on multiple untyped objects saves on click-away
  await page
    .getByRole('dialog', { name: 'Type editor', exact: true })
    .press('Escape');
  const thirdId = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: thirdId, text: 'Third node' },
    visual: defaultVisual({ x: 520, y: 260 }, 'rectangle'),
  });
  await card(page, 'Player data').click();
  await card(page, 'Third node').click({ modifiers: ['Shift'] });
  const bulkInput = page
    .getByRole('toolbar', { name: 'Object toolbar' })
    .getByRole('textbox', { name: 'Type label', exact: true });
  await bulkInput.fill('Shared');
  await card(page, 'Movement system').click();
  await expect
    .poll(
      () => host.getBoard().nodes.find((n) => n.id === host.data)?.objectType,
    )
    .toBe('Shared');
  await expect
    .poll(() => host.getBoard().nodes.find((n) => n.id === thirdId)?.objectType)
    .toBe('Shared');
});
