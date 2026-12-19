import { boxesOverlap } from '../../src/board/layout/placement';
import { shadeColour } from '../../src/board/rendering/colours';
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  allObjects,
} from '../../src/board/model';
import { parseClientMessage } from '../../src/board/protocol/messages';
import {
  fixture,
  card,
  openSelectionProperties,
  setCustomColour,
  dragObject,
} from './canvas.helpers';

for (const theme of [
  {
    name: 'dark',
    background: '#1e1e1e',
    foreground: '#cccccc',
    hover: '#333333',
  },
  {
    name: 'light',
    background: '#ffffff',
    foreground: '#333333',
    hover: '#e8e8e8',
  },
  {
    name: 'high-contrast',
    background: '#000000',
    foreground: '#ffffff',
    hover: '#222222',
  },
]) {
  test(`workbench controls retain their roles and focus in ${theme.name}`, async ({
    page,
  }, testInfo) => {
    const host = await fixture(page);
    await page.evaluate((theme) => {
      document.body.className = `vscode-${theme.name}`;
      const tokens = {
        'editor-background': theme.background,
        foreground: theme.foreground,
        'icon-foreground': theme.foreground,
        'sideBar-background': theme.background,
        'input-background': theme.hover,
        'input-foreground': theme.foreground,
        'dropdown-background': theme.hover,
        'dropdown-foreground': theme.foreground,
        'toolbar-hoverBackground': theme.hover,
        'toolbar-activeBackground': theme.hover,
        'inputOption-activeBackground': '#164e63',
        'inputOption-activeForeground': '#cffafe',
        'inputOption-activeBorder': '#22d3ee',
        'list-hoverBackground': '#666666',
        'list-inactiveSelectionBackground': '#777777',
        'button-background': '#0078d4',
        'button-hoverBackground': '#026ec1',
        'button-secondaryBackground': '#3a3d41',
        'button-secondaryHoverBackground': '#45494e',
        focusBorder: '#f38518',
        ...(theme.name === 'high-contrast'
          ? {
              contrastBorder: '#ffffff',
              contrastActiveBorder: '#f38518',
              'toolbar-hoverOutline': '#f38518',
            }
          : {}),
      };
      for (const [token, value] of Object.entries(tokens))
        document.documentElement.style.setProperty(`--vscode-${token}`, value);
    }, theme);
    await host.setLegend({
      revision: 'styling',
      catalog: {
        schemaVersion: 1,
        types: [
          {
            id: 'Service',
            name: 'Service',
            description: '',
            style: {
              shape: 'rectangle',
              fill: '#4ec9b0',
              width: 200,
              height: 120,
            },
          },
        ],
      },
    });
    const before = structuredClone(host.getBoard());
    const settings = page.getByRole('button', {
      name: 'Settings',
      exact: true,
    });
    // Utility actions stay together at the right edge when controls wrap.
    const commentBounds = (await page
      .getByRole('button', { name: 'Board comment', exact: true })
      .boundingBox())!;
    const jsonBounds = (await page
      .getByRole('button', { name: 'Open as JSON', exact: true })
      .boundingBox())!;
    expect(commentBounds.y).toBe(jsonBounds.y);
    expect(commentBounds.x + commentBounds.width).toBe(
      page.viewportSize()!.width - 8,
    );
    const bounds = await settings.boundingBox();
    await expect(settings).toHaveCSS('border-top-width', '0px');
    await expect(settings).toHaveCSS('width', '32px');
    await expect(settings).toHaveCSS('height', '32px');
    await expect(settings.locator('svg')).toHaveCSS('width', '24px');
    await settings.hover();
    const toolbarHighlight =
      theme.name === 'light'
        ? 'rgb(232, 232, 232)'
        : theme.name === 'dark'
          ? 'rgb(51, 51, 51)'
          : 'rgb(34, 34, 34)';
    await expect(settings).toHaveCSS('background-color', toolbarHighlight);
    // Persistent selection differs even when the theme's hover and mouse-down
    // colours are identical. Moving the pointer never removes the on-state.
    const snap = page.getByRole('button', {
      name: 'Snap to grid',
      exact: true,
    });
    await snap.hover();
    await expect(snap).toHaveCSS('background-color', 'rgb(22, 78, 99)');
    await expect(snap).toHaveCSS('color', 'rgb(207, 250, 254)');
    await expect(snap).toHaveCSS('outline-color', 'rgb(34, 211, 238)');
    await expect(snap).toHaveCSS('outline-style', 'solid');
    const snapBounds = await snap.boundingBox();
    await page.mouse.move(1000, 750);
    await expect(snap).toHaveCSS('background-color', 'rgb(22, 78, 99)');
    await snap.click();
    await expect(snap).toHaveAttribute('aria-pressed', 'false');
    await expect(snap).not.toHaveCSS('background-color', 'rgb(22, 78, 99)');
    await page.mouse.move(1000, 750);
    await expect(snap).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await snap.click();
    await expect(snap).toHaveAttribute('aria-pressed', 'true');
    expect(await snap.boundingBox()).toEqual(snapBounds);
    // A keyboard-focused action keeps its focus outline even under the pointer.
    await page.keyboard.press('Tab');
    await settings.focus();
    await expect(settings).toHaveCSS('outline-color', 'rgb(243, 133, 24)');
    await expect(settings).toHaveCSS('outline-style', 'solid');
    expect(await settings.boundingBox()).toEqual(bounds);
    const create = page.getByRole('button', { name: 'Create', exact: true });
    await expect(create).toBeHidden();
    const type = page.getByRole('button', { name: 'Add Service', exact: true });
    await type.hover();
    await expect(type).toHaveCSS('background-color', 'rgb(102, 102, 102)');
    await type.click();
    await page.mouse.move(1000, 750);
    await expect(type).toHaveAttribute('aria-pressed', 'true');
    await expect(type).toHaveCSS('background-color', 'rgb(119, 119, 119)');
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await card(page, 'Player data').click();
    const editor = page.getByRole('toolbar', {
      name: 'Object toolbar',
      exact: true,
    });
    const bold = editor.getByRole('button', {
      name: 'Object bold',
      exact: true,
    });
    await expect(bold).toHaveCSS('border-top-width', '0px');
    await expect(
      editor.getByRole('textbox', { name: 'Type label', exact: true }),
    ).toHaveCSS('height', '32px');
    await bold.hover();
    await expect(bold).not.toHaveCSS('background-color', 'rgb(2, 110, 193)');
    expect(host.getBoard()).toEqual(before);
    if (theme.name === 'high-contrast') {
      await expect(bold).toHaveCSS('outline-color', 'rgb(243, 133, 24)');
      await page.mouse.move(1000, 750);
      await expect(bold).toHaveCSS('outline-color', 'rgb(255, 255, 255)');
    }
    await expect(bold).toHaveCSS('height', '32px');
    await expect(bold).toHaveCSS('width', '32px');
    await bold.click();
    await expect(bold).toHaveAttribute('aria-pressed', 'true');
    await expect(bold).toHaveCSS('background-color', 'rgb(22, 78, 99)');
    await expect(bold).toHaveCSS(
      'box-shadow',
      'rgb(34, 211, 238) 0px 0px 0px 1px inset',
    );
    await page.mouse.move(1000, 750);
    await expect(bold).toHaveCSS('background-color', 'rgb(22, 78, 99)');
    await bold.hover();
    await expect(bold).toHaveCSS('background-color', 'rgb(22, 78, 99)');
    const canvasScreenshot = testInfo.outputPath(`canvas-${theme.name}.png`);
    await page.screenshot({ path: canvasScreenshot });
    await testInfo.attach(`canvas-${theme.name}`, {
      path: canvasScreenshot,
      contentType: 'image/png',
    });
    await type.dblclick();
    const typeEditor = page.getByRole('dialog', { name: 'Type editor' });
    const displayName = typeEditor.getByRole('button', {
      name: 'Display type name',
    });
    await page.mouse.move(1000, 750);
    await expect(displayName).toHaveAttribute('aria-pressed', 'true');
    await expect(displayName).toHaveCSS('background-color', toolbarHighlight);
    for (const name of [
      'Type shape',
      'Type icon',
      'Type description',
      'Delete type',
    ]) {
      const action = typeEditor.getByRole('button', { name, exact: true });
      await expect(action).toHaveCSS('border-top-width', '0px');
      await expect(action).toHaveCSS('width', '32px');
      await expect(action).toHaveCSS('height', '32px');
      await expect(action.locator('svg')).toHaveCSS('width', '24px');
    }
    await page.keyboard.press('Tab');
    await expect(displayName).toBeFocused();
    await page.keyboard.press('Tab');
    const typeName = typeEditor.getByRole('textbox', { name: 'Type name' });
    await expect(typeName).toBeFocused();
    await expect(typeName).toHaveCSS('outline-color', 'rgb(243, 133, 24)');
    await page.keyboard.press('Escape');
    await expect(typeEditor).toHaveCount(0);
    await settings.click();
    const dialog = page.getByRole('dialog', { name: 'Bordje settings' });
    const display = dialog
      .getByRole('region', { name: 'Canvas display' })
      .getByRole('button', { name: 'Show Legend' });
    await expect(display).toHaveAttribute('aria-pressed', 'true');
    await expect(display.locator('svg')).toHaveCSS('width', '24px');
    await expect(dialog.getByRole('tab', { name: 'UI' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const close = dialog.getByRole('button', { name: 'Close', exact: true });
    await close.hover();
    await expect(close).toHaveCSS('border-top-width', '0px');
    await expect(close).not.toHaveCSS('background-color', 'rgb(2, 110, 193)');
    const settingsScreenshot = testInfo.outputPath(
      `settings-${theme.name}.png`,
    );
    await page.screenshot({ path: settingsScreenshot });
    await testInfo.attach(`settings-${theme.name}`, {
      path: settingsScreenshot,
      contentType: 'image/png',
    });
  });
}

test('brightness changes theme references and custom colours', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  await page
    .getByRole('button', { name: 'Object colour', exact: true })
    .click();
  await page.getByRole('button', { name: 'Function', exact: true }).click();
  const slider = page.getByRole('slider', { name: 'Colour brightness' });
  await slider.fill('35');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].fill)
    .toBe('function35');
  await expect(
    page.getByRole('button', { name: 'Function', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  const exact = page.getByRole('spinbutton', { name: 'Brightness value' });
  await exact.fill('72');
  await exact.press('Enter');
  await expect(slider).toHaveValue('72');
  await page.getByRole('button', { name: 'Decrease brightness' }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].fill)
    .toBe('function71');
  await setCustomColour(page, '#123456');
  await slider.fill('65');
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].fill)
    .toBe(shadeColour('#123456', 65));
});

for (const bundleConnections of [true, false]) {
  test(`palette entries and exact legacy colours follow theme changes (bundling ${bundleConnections})`, async ({
    page,
  }) => {
    const host = await fixture(page);
    await card(page, 'Player data').click();
    await openSelectionProperties(page);
    await page
      .getByRole('button', { name: 'Object colour', exact: true })
      .click();
    const picker = page.getByRole('group', {
      name: 'Colour scheme',
      exact: true,
    });
    await expect(picker.getByRole('button')).toHaveCount(9);
    expect(
      await picker
        .getByRole('button')
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute('aria-label')),
        ),
    ).toEqual([
      'Custom colour',
      'Function',
      'Type / Class',
      'String',
      'Control keyword',
      'Variable',
      'Constant',
      'Comment',
      'Number',
    ]);
    await page.getByRole('button', { name: 'Function', exact: true }).click();
    await expect
      .poll(() => host.getBoard().layout.objects[host.data].fill)
      .toBe('function');
    const colours = {
      function: '#102030',
      type: '#abcdef',
      string: '#112244',
      keyword: '#987654',
      variable: '#223344',
      constant: '#445577',
      comment: '#778899',
      number: '#ffff00',
    };
    const theme = async (values: typeof colours) => {
      await host.post({ type: 'syntaxColours', colours: values });
    };
    await theme(colours);
    const fill = page
      .getByTestId(`rf__node-${host.data}`)
      .locator('.object-shape path')
      .first();
    await expect(fill).toHaveCSS('fill', 'rgb(16, 32, 48)');
    await expect(
      page.getByRole('button', { name: 'Function', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true');
    // Old literal matches use the palette entry too, including values from a non-default theme.
    await host.apply({
      type: 'updateVisual',
      id: host.system,
      changes: { fill: '#102030' },
    });
    const groupId = randomUUID(),
      frameId = randomUUID();
    for (const [id, kind, colour, x] of [
      [groupId, 'group', 'keyword', 60],
      [frameId, 'group', 'string', 350],
    ] as const)
      await host.apply({
        type: 'addObject',
        node: { id, kind, entries: [], text: 'Themed frame' },
        visual: { ...defaultVisual({ x, y: 600 }, kind), fill: colour },
      });
    const textId = randomUUID(),
      drawingId = randomUUID(),
      customId = randomUUID();
    await host.apply({
      type: 'addObject',
      node: { id: textId, text: 'Theme text' },
      visual: { ...defaultVisual({ x: 80, y: 350 }, 'text'), fill: 'keyword' },
    });
    await host.apply({
      type: 'addObject',
      node: { id: drawingId, text: '' },
      visual: {
        ...defaultVisual({ x: 300, y: 350 }),
        fill: 'comment',
        drawing: {
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
          ],
          strokeWidth: 3,
        },
      },
    });
    await host.apply({
      type: 'addObject',
      node: { id: customId, text: 'Fixed custom' },
      visual: { ...defaultVisual({ x: 550, y: 350 }), fill: '#123456' },
    });
    const edgeId = randomUUID();
    await host.apply({
      type: 'addConnector',
      edge: {
        id: edgeId,
        source: host.data,
        target: host.system,
        label: '',
        direction: 'both',
      },
      visual: {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
        color: 'string',
      },
    });
    await host.setLegend({
      revision: 'palette',
      catalog: {
        schemaVersion: 1,
        types: [
          {
            id: 'theme',
            name: 'Themed type',
            description: '',
            style: {
              shape: 'rectangle',
              fill: 'type',
              width: 200,
              height: 120,
            },
          },
        ],
      },
    });
    await host.post({
      type: 'state',
      board: host.getBoard(),
      revision: host.revision(),
      missing: [],
      legend: host.getLegend(),
      uiPreferences: { showLegend: true, bundleConnections },
    });
    const before = structuredClone(host.getBoard());
    // Swapping palette values also checks that computed colours are never resolved twice.
    await theme({
      function: '#4ec9b0',
      type: '#112233',
      string: '#ee2211',
      keyword: '#ffffff',
      variable: '#334455',
      constant: '#556677',
      comment: '#123123',
      number: '#445566',
    });
    await expect(fill).toHaveCSS('fill', 'rgb(78, 201, 176)');
    await expect(
      page.getByTestId(`rf__node-${groupId}`).locator('.object-shape rect'),
    ).toHaveCSS('stroke', 'rgb(255, 255, 255)');
    await expect(
      page.getByTestId(`rf__node-${frameId}`).locator('.object-shape rect'),
    ).toHaveCSS('stroke', 'rgb(238, 34, 17)');
    await expect(
      page.getByTestId(`rf__node-${host.system}`).locator('.object-shape rect'),
    ).toHaveCSS('fill', 'rgb(78, 201, 176)');
    await expect(card(page, 'Player data')).toHaveCSS('color', 'rgb(0, 0, 0)');
    await expect(card(page, 'Theme text')).toHaveCSS(
      'color',
      'rgb(255, 255, 255)',
    );
    await expect(
      page.getByTestId(`rf__node-${drawingId}`).locator('polyline'),
    ).toHaveCSS('stroke', 'rgb(18, 49, 35)');
    await expect(
      page.getByTestId(`rf__node-${customId}`).locator('.object-shape rect'),
    ).toHaveCSS('fill', 'rgb(18, 52, 86)');
    await expect(
      page
        .getByRole('button', { name: 'Add Themed type', exact: true })
        .locator('.type-icon rect'),
    ).toHaveCSS('fill', 'rgb(17, 34, 51)');
    await expect(
      page.locator(`[data-id="${edgeId}"] .react-flow__edge-path`),
    ).toHaveCSS('stroke', 'rgb(238, 34, 17)');
    if (bundleConnections)
      await expect(
        page.locator('.connection-arrow-marker stop').first(),
      ).toHaveCSS('stop-color', 'rgb(238, 34, 17)');
    else
      await expect(
        page.locator('.react-flow__arrowhead polyline').first(),
      ).toHaveCSS('fill', 'rgb(238, 34, 17)');
    expect(host.getBoard()).toEqual(before);
    await page.getByRole('button', { name: 'Number', exact: true }).click();
    await expect
      .poll(() => host.getBoard().layout.objects[host.data].fill)
      .toBe('number');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard()).toEqual(before);
    await expect(fill).toHaveCSS('fill', 'rgb(78, 201, 176)');
  });
}

test('panning offscreen and back preserves painted objects and connections', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Movement system').click();
  await host.apply({
    type: 'addConnector',
    edge: {
      id: randomUUID(),
      source: host.data,
      target: host.system,
      label: 'Updates',
      direction: 'forward',
    },
    visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
  });
  await card(page, 'Movement system').click();
  const original = structuredClone(host.getBoard());
  const canvas = page.locator('.canvas');
  await expect(page.getByText('Updates', { exact: true })).toBeVisible();
  const bounds = (await canvas.boundingBox())!;
  // Avoid the fixed Legend and controls while moving both objects out of view.
  const start = {
    x: bounds.x + bounds.width - 400,
    y: bounds.y + bounds.height - 120,
  };
  await page.mouse.move(start.x, start.y);
  // Compare the same keyboard-focus state before and after Space panning.
  await canvas.focus();
  await page.keyboard.press('Space');
  // Let hover transitions settle before comparing the canvas after panning.
  await page.waitForTimeout(200);
  const before = await canvas.screenshot();
  const viewport = page.locator('.react-flow__viewport');
  const transform = await viewport.evaluate(
    (element) => (element as HTMLElement).style.transform,
  );
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(start.x, start.y);
    await page.keyboard.down('Space');
    await page.mouse.down();
    await page.mouse.move(start.x - 800, start.y - 400, { steps: 20 });
    await page.mouse.up();
    await page.keyboard.up('Space');
    expect(
      await viewport.evaluate(
        (element) => (element as HTMLElement).style.transform,
      ),
    ).not.toBe(transform);
    await page.mouse.move(start.x - 800, start.y - 400);
    await page.keyboard.down('Space');
    await page.mouse.down();
    await page.mouse.move(start.x, start.y, { steps: 20 });
    await page.mouse.up();
    await page.keyboard.up('Space');
    await expect
      .poll(async () => (await canvas.screenshot()).equals(before))
      .toBe(true);
  }
  expect(host.getBoard()).toEqual(original);
});

test('maximum zoom matches a fresh rasterization of the canvas', async ({
  page,
}) => {
  const host = await fixture(page);
  const original = structuredClone(host.getBoard());
  const canvas = page.locator('.canvas');
  const viewport = page.locator('.react-flow__viewport');
  await expect(viewport).toHaveCSS('will-change', 'auto');
  await card(page, 'Movement system').hover();
  await page.mouse.wheel(0, -2400);
  await expect(viewport).toHaveCSS('transform', /matrix\(3, 0, 0, 3,/);
  // Let wheel zoom settle before capturing the final scale.
  await page.waitForTimeout(500);
  await expect(viewport).toHaveCSS('will-change', 'auto');
  const zoomed = await canvas.screenshot();
  // Force a fresh paint without changing the geometry React Flow measures.
  // Some descendants set their own visibility, so hide the entire subtree.
  const hidden = await page.addStyleTag({
    content:
      '.react-flow__viewport, .react-flow__viewport * { visibility: hidden !important; }',
  });
  expect((await canvas.screenshot()).equals(zoomed)).toBe(false);
  await hidden.evaluate((style) => (style as HTMLStyleElement).remove());
  await expect
    .poll(async () => (await canvas.screenshot()).equals(zoomed))
    .toBe(true);
  expect(host.getBoard()).toEqual(original);
});

test('selected objects expose comments with undoable canvas editing', async ({
  page,
}) => {
  const host = await fixture(page);
  const object = card(page, 'Movement system');
  const node = object.locator('..');
  const id = await node.getAttribute('data-id');
  const original = structuredClone(host.getBoard());
  await expect(
    page
      .getByRole('toolbar', { name: 'Object toolbar' })
      .getByRole('button', { name: 'Add comment' }),
  ).toHaveCount(0);
  await object.click();
  const bubble = page
    .getByRole('toolbar', { name: 'Object toolbar' })
    .getByRole('button', { name: 'Add comment' });
  await expect(bubble).toHaveCSS('opacity', '0.4');
  await bubble.click();
  const editor = page.getByRole('textbox', {
    name: 'Object comment',
    exact: true,
  });
  await expect(editor).toBeFocused();
  await editor.fill('A useful comment\nWith more detail');
  await page.getByRole('button', { name: 'Copy context', exact: true }).focus();
  await expect(editor).toHaveCount(0);
  await expect
    .poll(
      () => host.getBoard().nodes.find((object) => object.id === id)?.comment,
    )
    .toBe('A useful comment\nWith more detail');
  await expect(
    page
      .getByRole('toolbar', { name: 'Object toolbar' })
      .getByRole('button', { name: 'Edit comment' }),
  ).toHaveCSS('opacity', '1');
  await expect(
    page.getByRole('dialog', { name: 'Selection editor' }),
  ).toHaveCount(0);
  expect(host.getBoard().layout).toEqual(original.layout);
  await page
    .getByRole('toolbar', { name: 'Object toolbar' })
    .getByRole('button', { name: 'Edit comment' })
    .click();
  await expect(editor).toHaveValue('A useful comment\nWith more detail');
  await editor.fill('Discard this draft');
  await editor.press('Escape');
  await expect(editor).toHaveCount(0);
  expect(
    host.getBoard().nodes.find((object) => object.id === id)?.comment,
  ).toBe('A useful comment\nWith more detail');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard()).toEqual(original);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Object toolbar' })
    .getByRole('button', { name: 'Edit comment' })
    .click();
  await editor.fill('');
  await card(page, 'Player data').click();
  await expect(editor).toHaveCount(0);
  await expect
    .poll(
      () => host.getBoard().nodes.find((object) => object.id === id)?.comment,
    )
    .toBe('');
  await object.click();
  await expect(
    page
      .getByRole('toolbar', { name: 'Object toolbar' })
      .getByRole('button', { name: 'Add comment' }),
  ).toHaveCSS('opacity', '0.4');
});

test('comment boxes fit saved text and drafts without resizing or changing zoom', async ({
  page,
}) => {
  const host = await fixture(page);
  const comment = Array.from(
    { length: 12 },
    (_, index) => `Line ${index + 1}: Describe the behavior of this object.`,
  ).join('\n');
  await host.apply({
    type: 'updateObject',
    id: host.system,
    changes: { comment },
  });
  const original = structuredClone(host.getBoard());
  const object = card(page, 'Movement system');
  await object.click();
  await page
    .getByRole('toolbar', { name: 'Object toolbar' })
    .getByRole('button', { name: 'Edit comment' })
    .click();
  const editor = page.getByRole('textbox', {
    name: 'Object comment',
    exact: true,
  });
  const panel = page.locator('.object-comment-editor');
  const viewport = page.locator('.react-flow__viewport');
  const zoom = await viewport.evaluate(
    (element) => getComputedStyle(element).transform,
  );
  const fontSize = await editor.evaluate(
    (element) => getComputedStyle(element).fontSize,
  );
  const fits = async () => {
    await expect
      .poll(() =>
        editor.evaluate((element) => ({
          vertical: element.scrollHeight <= element.clientHeight,
          horizontal: element.scrollWidth <= element.clientWidth,
          unobscured: (() => {
            const bounds = element.getBoundingClientRect();
            return [
              [bounds.left + 4, bounds.top + 4],
              [bounds.right - 4, bounds.bottom - 4],
            ].every(([x, y]) =>
              element.contains(document.elementFromPoint(x, y)),
            );
          })(),
        })),
      )
      .toEqual({ vertical: true, horizontal: true, unobscured: true });
    await expect
      .poll(() =>
        panel.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return (
            bounds.left >= 15 &&
            bounds.top >= 15 &&
            bounds.right <= window.innerWidth - 15 &&
            bounds.bottom <= window.innerHeight - 15
          );
        }),
      )
      .toBe(true);
  };
  await expect(editor).toHaveValue(comment);
  await fits();
  const initialHeight = (await editor.boundingBox())!.height;
  await editor.fill('A short comment');
  await fits();
  expect((await editor.boundingBox())!.height).toBeLessThan(initialHeight);
  await editor.fill('A wrapped comment with more detail. '.repeat(60));
  await fits();
  await page.setViewportSize({ width: 640, height: 450 });
  await editor.fill('AnUnbrokenWord'.repeat(60));
  await fits();
  await expect(editor).toHaveCSS('font-size', fontSize);
  await expect(viewport).toHaveCSS('transform', zoom);
  await editor.press('Escape');
  expect(host.getBoard()).toEqual(original);
});

for (const mode of ['shape', 'legend'] as const) {
  for (const target of ['object', 'connector handle']) {
    test(`${mode} add mode places an object over an existing ${target}`, async ({
      page,
    }) => {
      const host = await fixture(page);
      await host.setLegend({
        revision: 'one',
        catalog: {
          schemaVersion: 1,
          types: [
            {
              id: 'note',
              name: 'Note',
              description: '',
              style: {
                shape: 'sticky',
                fill: '#ff00ff',
                width: 160,
                height: 100,
              },
            },
          ],
        },
      });
      const original = structuredClone(host.getBoard());
      const object = card(page, 'Movement system');
      await object.click();
      const node = object.locator('..');
      const id = await node.getAttribute('data-id');
      const visual = original.layout.objects[id!];
      const bounds = (await node.boundingBox())!;
      const hit =
        target === 'connector handle'
          ? page.getByLabel('left connector for Movement system', {
              exact: true,
            })
          : object;
      const hitBounds = (await hit.boundingBox())!;
      const position =
        target === 'object'
          ? { x: 30, y: 30 }
          : { x: hitBounds.width / 2, y: hitBounds.height / 2 };
      const expectedPosition = {
        x:
          visual.x +
          (hitBounds.x + position.x - bounds.x) / (bounds.width / visual.width),
        y:
          visual.y +
          (hitBounds.y + position.y - bounds.y) /
            (bounds.height / visual.height),
      };
      await page
        .getByRole('button', {
          name: mode === 'shape' ? 'Rectangle' : 'Add Note',
          exact: true,
        })
        .click();
      await hit.click({ position });
      await expect
        .poll(() => host.getBoard().nodes.length)
        .toBe(original.nodes.length + 1);
      const created = host.getBoard().nodes.at(-1)!;
      const placed = host.getBoard().layout.objects[created.id];
      // Browser click coordinates are rounded to screen pixels.
      expect(Math.abs(placed.x - expectedPosition.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(placed.y - expectedPosition.y)).toBeLessThanOrEqual(1);
      expect(created.typeId).toBe(mode === 'legend' ? 'note' : undefined);
      expect(host.getBoard().edges).toEqual(original.edges);
      expect(host.getBoard().nodes.slice(0, -1)).toEqual(original.nodes);
      await expect(
        page.getByTestId(`rf__node-${created.id}`).getByLabel('Object text'),
      ).toBeFocused();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect.poll(() => host.getBoard()).toEqual(original);
    });
  }
}

test('Text tool uses the current theme foreground for preview and placement', async ({
  page,
}) => {
  const host = await fixture(page, true);

  for (const [colour, css] of [
    ['#dedede', 'rgb(222, 222, 222)'],
    ['#242424', 'rgb(36, 36, 36)'],
  ]) {
    await page.evaluate((value) => {
      document.body.style.setProperty('--vscode-foreground', value);
    }, colour);
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const pane = page.locator('.react-flow__pane');
    const position = { x: colour === '#dedede' ? 300 : 600, y: 500 };
    await pane.hover({ position });
    await expect(page.locator('.drop-preview')).toHaveCSS('color', css);
    await pane.click({ position });
    await expect
      .poll(() => host.getBoard().nodes.length)
      .toBe(colour === '#dedede' ? 1 : 2);
    const id = host.getBoard().nodes.at(-1)!.id;
    expect(host.getBoard().layout.objects[id].fill).toBe(colour);
    await expect(
      page.getByTestId(`rf__node-${id}`).locator('.inline-text'),
    ).toHaveCSS('color', css);
  }

  const firstText = host.getBoard().nodes[0].id;
  await expect(
    page.getByTestId(`rf__node-${firstText}`).locator('.object-text'),
  ).toHaveCSS('color', 'rgb(222, 222, 222)');
  const lastText = host.getBoard().nodes.at(-1)!.id;
  await page.keyboard.press('Escape');
  await page.getByTestId(`rf__node-${lastText}`).click();
  await openSelectionProperties(page);
  await setCustomColour(page, '#00aa55');
  await expect(
    page.getByTestId(`rf__node-${lastText}`).locator('.object-text'),
  ).toHaveCSS('color', 'rgb(0, 170, 85)');
});

for (const bundleConnections of [true, false]) {
  test(`close offset connectors curve without foldback (bundling ${bundleConnections})`, async ({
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
        label: '',
        direction: 'forward',
      },
      visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
    });
    const path = page
      .getByTestId(`rf__edge-${id}`)
      .locator('.react-flow__edge-interaction');
    for (const side of ['right', 'left', 'bottom', 'top'] as const) {
      const horizontal = side === 'right' || side === 'left';
      const sign = side === 'right' || side === 'bottom' ? 1 : -1;
      const opposite = {
        right: 'left',
        left: 'right',
        bottom: 'top',
        top: 'bottom',
      } as const;
      await host.apply({
        type: 'updateConnectorVisual',
        id,
        changes: { sourceSide: side, targetSide: opposite[side] },
      });
      for (const gap of [0.25, 10, 40, 59.5]) {
        for (const offset of [-40, 1, 40]) {
          const source = host.getBoard().layout.objects[host.data];
          const target = host.getBoard().layout.objects[host.system];
          const x =
            source.x +
            (horizontal
              ? sign > 0
                ? source.width + 18 + gap
                : -target.width - 18 - gap
              : offset);
          const y =
            source.y +
            (!horizontal
              ? sign > 0
                ? source.height + 18 + gap
                : -target.height - 18 - gap
              : offset);
          await host.apply({
            type: 'transform',
            items: [{ id: host.system, x, y }],
          });
          await host.post({
            type: 'state',
            revision: host.revision(),
            board: host.getBoard(),
            missing: [],
            legend: host.getLegend(),
            uiPreferences: { showLegend: false, bundleConnections },
          });
          await expect
            .poll(async () =>
              path.evaluate(
                (element, expected) => {
                  const path = element as SVGPathElement;
                  const length = path.getTotalLength();
                  const start = path.getPointAtLength(0),
                    end = path.getPointAtLength(length);
                  if (
                    Math.abs(end.x - expected.x) > 0.001 ||
                    Math.abs(end.y - expected.y) > 0.001
                  )
                    return `endpoint ${end.x},${end.y}; expected ${expected.x},${expected.y}; ${path.getAttribute('d')}`;
                  let previous = start;
                  for (let i = 1; i <= 100; i++) {
                    const point = path.getPointAtLength((length * i) / 100);
                    if (
                      (point.x - previous.x) * (end.x - start.x) < -0.001 ||
                      (point.y - previous.y) * (end.y - start.y) < -0.001
                    )
                      return `foldback: ${path.getAttribute('d')}`;
                    previous = point;
                  }
                  return path.getAttribute('d')!.includes(' A ')
                    ? 'ok'
                    : `missing curve: ${path.getAttribute('d')}`;
                },
                {
                  x: horizontal
                    ? sign > 0
                      ? x - 9
                      : x + target.width + 9
                    : x + target.width / 2,
                  y: !horizontal
                    ? sign > 0
                      ? y - 9
                      : y + target.height + 9
                    : y + target.height / 2,
                },
              ),
            )
            .toBe('ok');
          expect(
            host.getBoard().layout.connectors[id].bendPoints,
          ).toBeUndefined();
        }
      }
    }
  });

  test(`AI connector renders around intervening objects (bundling ${bundleConnections})`, async ({
    page,
  }) => {
    const host = await fixture(page, true);
    const source = randomUUID(),
      target = randomUUID(),
      blocker = randomUUID();
    for (const [id, text, x, y, width, height] of [
      [source, 'Source', 60, 200, 200, 120],
      [target, 'Target', 800, 200, 200, 120],
      [blocker, 'Blocker', 420, 120, 200, 280],
    ] as const)
      await host.apply({
        type: 'addObject',
        node: { id, text },
        visual: { ...defaultVisual({ x, y }), width, height },
      });
    const result = await host.propose([
      {
        type: 'addRelationship',
        id: 'route',
        source,
        target,
        label: '',
        direction: 'forward',
      },
    ]);
    const edge = result.candidate.edges[0];
    await host.post({
      type: 'state',
      revision: host.revision(),
      board: host.getBoard(),
      missing: [],
      legend: host.getLegend(),
      uiPreferences: { showLegend: false, bundleConnections },
    });
    expect(
      result.candidate.layout.connectors[edge.id].bendPoints?.length,
    ).toBeGreaterThan(0);
    const path = page.locator(
      `[data-testid="rf__edge-${edge.id}"] .react-flow__edge-path`,
    );
    await expect(path).toBeVisible();
    const rectangle = await page
      .getByTestId(`rf__node-${blocker}`)
      .boundingBox();
    expect(rectangle).not.toBeNull();
    expect(
      await path.evaluate((element, rectangle) => {
        const svg = element as SVGPathElement,
          transform = svg.getScreenCTM()!;
        for (let d = 0; d <= svg.getTotalLength(); d += 2) {
          const p = svg.getPointAtLength(d),
            point = new DOMPoint(p.x, p.y).matrixTransform(transform);
          if (
            point.x > rectangle!.x &&
            point.x < rectangle!.x + rectangle!.width &&
            point.y > rectangle!.y &&
            point.y < rectangle!.y + rectangle!.height
          )
            return true;
        }
        return false;
      }, rectangle),
    ).toBe(false);
  });
}

test('Legend collapses and sidebar width can be resized', async ({ page }) => {
  await fixture(page);
  const hideLegend = page.getByRole('button', {
    name: 'Hide Legend',
    exact: true,
  });
  await expect(hideLegend).toHaveAttribute('aria-pressed', 'true');
  await hideLegend.click();
  await expect(
    page.getByRole('button', { name: 'Show Legend', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'New type' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Selection', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.inspector')).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Board comment', exact: true })
    .click();

  const sidebar = page.locator('.inspector');
  const before = (await sidebar.boundingBox())!.width;
  const splitter = page.getByRole('separator', { name: 'Resize sidebar' });
  const splitterBox = (await splitter.boundingBox())!;
  await page.mouse.move(
    splitterBox.x + splitterBox.width / 2,
    splitterBox.y + splitterBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    splitterBox.x - 60,
    splitterBox.y + splitterBox.height / 2,
  );
  await page.mouse.up();
  await expect
    .poll(async () => (await sidebar.boundingBox())!.width)
    .toBeGreaterThan(before);
});

test('floating property controls fit a narrow canvas', async ({ page }) => {
  await fixture(page);
  await card(page, 'Player data').click();
  await openSelectionProperties(page);
  const editor = page.getByRole('toolbar', {
    name: /^(Object|Group|Relationship) toolbar$/,
  });
  await expect(
    editor.getByRole('button', { name: 'Object shape', exact: true }),
  ).toBeVisible();
  await expect(
    editor.getByRole('button', { name: 'Attach file', exact: true }),
  ).toBeVisible();
  await expect(
    editor.getByRole('button', { name: 'Width settings', exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 430, height: 480 });
  await expect
    .poll(async () => {
      const bounds = (await editor.boundingBox())!;
      return bounds.x + bounds.width;
    })
    .toBeLessThanOrEqual(430);
  const bounds = (await editor.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  await expect(page.locator('.inspector')).toHaveCount(0);
});

test('Board Comment closes entirely without resizing the canvas and retains its width and saved text', async ({
  page,
}) => {
  const host = await fixture(page);
  const sidebar = page.locator('.inspector');
  const canvas = page.locator('.canvas');
  const toggle = page.getByRole('button', {
    name: 'Board comment',
    exact: true,
  });
  await expect(sidebar).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle.locator('svg')).toHaveCount(1);
  const canvasBounds = (await canvas.boundingBox())!;
  expect(canvasBounds.x).toBe(0);
  expect(canvasBounds.width).toBe(page.viewportSize()!.width);
  await toggle.click();
  await expect(
    sidebar.getByRole('heading', { name: 'Board Comment', exact: true }),
  ).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(sidebar.getByRole('button')).toHaveCount(1);
  await expect(sidebar.locator('.selection-actions')).toHaveCount(0);
  await page
    .getByRole('separator', { name: 'Resize sidebar' })
    .press('ArrowLeft');
  const width = (await sidebar.boundingBox())!.width;
  const panelBounds = (await sidebar.boundingBox())!;
  expect(panelBounds.x + panelBounds.width).toBe(canvasBounds.width - 12);
  expect(panelBounds.y).toBe((await page.locator('.legend').boundingBox())!.y);
  const field = sidebar.getByRole('textbox', {
    name: 'Board comment',
    exact: true,
  });
  await field.fill('Keep the board goal visible');
  // Closing commits the active field through the existing native edit path.
  await sidebar
    .getByRole('button', { name: 'Close board comment', exact: true })
    .click();
  await expect
    .poll(() => host.getBoard().comment)
    .toBe('Keep the board goal visible');
  await expect(sidebar).toHaveCount(0);
  await expect(toggle).toBeFocused();
  expect(await canvas.boundingBox()).toEqual(canvasBounds);
  await toggle.press('Space');
  await expect(field).toHaveValue('Keep the board goal visible');
  expect((await sidebar.boundingBox())!.width).toBe(width);
  await card(page, 'Player data').click();
  await expect(
    sidebar.getByRole('heading', { name: 'Board Comment', exact: true }),
  ).toBeVisible();
  await expect(sidebar.getByLabel('Text', { exact: true })).toHaveCount(0);
  await expect(sidebar.locator('.selection-actions')).toHaveCount(0);
  await toggle.click();
  await expect(sidebar).toHaveCount(0);
  await toggle.click();
  await page.setViewportSize({ width: 640, height: 450 });
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBe(640);
  const content = (await sidebar.locator('.inspector-content').boundingBox())!;
  expect(content.y + content.height).toBeLessThanOrEqual(450 - 12);
  await expect(
    sidebar.getByRole('button', { name: 'Close board comment', exact: true }),
  ).toBeInViewport();
});

test('Legend creates a type immediately and opens its editor only on double-click', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = structuredClone(host.getBoard());
  const editor = page.getByRole('dialog', { name: 'Type editor' });
  await page.getByRole('button', { name: 'New type', exact: true }).click();
  const row = page.getByRole('button', { name: 'Add New Type', exact: true });
  await expect(row).toBeVisible();
  await expect(editor).toHaveCount(0);
  expect(host.getBoard().nodes).toEqual(before.nodes);
  await row.dblclick();
  await expect(editor.getByLabel('Type name', { exact: true })).toHaveValue(
    'New Type',
  );
  const bounds = (await row.boundingBox())!;
  expect((await editor.boundingBox())!.x).toBeGreaterThan(
    bounds.x + bounds.width,
  );
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await page.getByRole('button', { name: 'New type', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Add New Type 2', exact: true }),
  ).toBeVisible();
});

test('Fit View keeps objects and connection handles clear of floating Properties', async ({
  page,
}) => {
  const host = await fixture(page);
  const before = structuredClone(host.getBoard());
  const sidebar = page.getByRole('complementary', { name: 'Board comment' });
  await card(page, 'Movement system').click();
  await page
    .getByRole('button', { name: 'Board comment', exact: true })
    .click();
  const handle = page.getByLabel('right connector for Movement system', {
    exact: true,
  });
  for (const viewportWidth of [1280, 1024]) {
    await page.setViewportSize({ width: viewportWidth, height: 800 });
    await page.getByRole('button', { name: 'Fit View', exact: true }).click();
    await expect
      .poll(async () => {
        const bounds = (await handle.boundingBox())!;
        return bounds.x + bounds.width < (await sidebar.boundingBox())!.x;
      })
      .toBe(true);
    await handle.hover();
    await expect(page.locator('.create-preview.visible')).toHaveCount(1);
    expect(host.getBoard()).toEqual(before);
  }
});

test('relationship handles appear on selection and click creates the previewed connected object', async ({
  page,
}) => {
  const host = await fixture(page);
  const source = card(page, 'Movement system');
  const handle = source.locator('..').locator('[data-handleid="right"]');
  await expect(handle).toHaveCSS('visibility', 'hidden');
  await expect(handle.locator('span')).toHaveCount(0);
  const hiddenFrom = (await handle.boundingBox())!;
  expect(hiddenFrom.width).toBeGreaterThan(0);
  expect(
    await handle.evaluate((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return document
        .elementsFromPoint(x + width / 2, y + height / 2)
        .includes(element);
    }),
  ).toBe(false);
  const hiddenTarget = (await card(page, 'Player data')
    .locator('..')
    .locator('[data-handleid="left"]')
    .boundingBox())!;
  await page.mouse.move(
    hiddenFrom.x + hiddenFrom.width / 2,
    hiddenFrom.y + hiddenFrom.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    hiddenTarget.x + hiddenTarget.width / 2,
    hiddenTarget.y + hiddenTarget.height / 2,
    { steps: 12 },
  );
  await page.mouse.up();
  expect(host.getBoard().edges).toHaveLength(0);
  await source.click();
  await expect(handle).toBeVisible();
  await expect(
    card(page, 'Player data')
      .locator('..')
      .locator('.relationship-handle')
      .first(),
  ).toHaveCSS('visibility', 'hidden');
  await expect(handle).toHaveCSS('right', '-24px');
  const selectedBox = (await source.boundingBox())!;
  const handleBox = (await handle.boundingBox())!;
  expect(
    handleBox.x + handleBox.width / 2 - selectedBox.x - selectedBox.width,
  ).toBeCloseTo(24, 0);
  // The larger hit area animates before the pointer reaches the small ball.
  await page.mouse.move(handleBox.x + 3, handleBox.y + handleBox.height / 2);
  await expect(handle.locator('span')).toHaveCSS('opacity', '1');
  await expect
    .poll(() =>
      handle.evaluate(
        (element) => getComputedStyle(element, '::before').transform,
      ),
    )
    .toBe('matrix(2.15, 0, 0, 2.15, 0, 0)');
  const preview = page.locator('.create-preview.visible');
  await expect(preview).toHaveCount(1);
  await expect(preview).toHaveCSS('opacity', '0.7');
  const previewBox = (await preview.boundingBox())!;
  await handle.hover();
  await handle.click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(3);
  expect(host.getBoard().edges).toHaveLength(1);
  const newNode = host.getBoard().nodes[2];
  await expect(
    page.getByTestId(`rf__node-${newNode.id}`).getByLabel('Object text'),
  ).toBeFocused();
  const layout = host.getBoard().layout.objects[newNode.id];
  expect(layout).toMatchObject({ x: 920, y: 150 });
  expect(host.getBoard().edges[0]).toMatchObject({
    source: host.system,
    target: newNode.id,
  });
  expect(
    host.getBoard().layout.connectors[host.getBoard().edges[0].id],
  ).toMatchObject({
    sourceSide: 'right',
    targetSide: 'left',
  });
  const actualBox = (await page
    .getByTestId(`rf__node-${newNode.id}`)
    .boundingBox())!;
  expect(actualBox.x).toBeCloseTo(previewBox.x, 0);
  expect(actualBox.y).toBeCloseTo(previewBox.y, 0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().nodes.length).toBe(2);
  expect(host.getBoard().edges).toHaveLength(0);
  await page
    .locator('.react-flow__pane')
    .click({ position: { x: 250, y: 30 } });
  await expect(handle).toHaveCSS('visibility', 'hidden');
});

for (const side of ['right', 'left', 'top', 'bottom'] as const) {
  test(`${side} connection preview and creation avoid occupied rectangles`, async ({
    page,
  }) => {
    const host = await fixture(page);
    const source = host.getBoard().layout.objects[host.system];
    const horizontal = side === 'right' || side === 'left';
    const origin = {
      x:
        source.x +
        (side === 'right'
          ? source.width + 120
          : side === 'left'
            ? -source.width - 120
            : 0),
      y:
        source.y +
        (side === 'bottom'
          ? source.height + 120
          : side === 'top'
            ? -source.height - 120
            : 0),
    };
    const axis = horizontal ? 'y' : 'x';
    const step = 1.5 * (horizontal ? source.height : source.width);
    for (const offset of [0, 1, -1]) {
      await host.apply({
        type: 'addObject',
        node: { id: randomUUID(), text: `Occupied ${offset}` },
        visual: { ...source, ...origin, [axis]: origin[axis] + offset * step },
      });
    }
    await card(page, 'Movement system').click();
    const handle = page.getByLabel(`${side} connector for Movement system`, {
      exact: true,
    });
    await handle.hover();
    const preview = page.locator('.create-preview.visible');
    await expect(preview).toHaveCount(1);
    const previewBox = (await preview.boundingBox())!;
    const before = host.getBoard().nodes.length;
    await handle.click();
    await expect.poll(() => host.getBoard().nodes.length).toBe(before + 1);
    const added = host.getBoard().nodes.at(-1)!;
    const placed = host.getBoard().layout.objects[added.id];
    for (const other of allObjects(host.getBoard()).filter(
      (n) => n.id !== added.id && !n.kind,
    ))
      expect(
        boxesOverlap(placed, host.getBoard().layout.objects[other.id]),
      ).toBe(false);
    const actualBox = (await page
      .getByTestId(`rf__node-${added.id}`)
      .boundingBox())!;
    expect(actualBox.x).toBeCloseTo(previewBox.x, 0);
    expect(actualBox.y).toBeCloseTo(previewBox.y, 0);
    expect(host.getBoard().edges.at(-1)).toMatchObject({
      source: host.system,
      target: added.id,
    });
  });
}

test('arrow hover previews the selected project type and the resulting connection on every side', async ({
  page,
}) => {
  const host = await fixture(page);
  await host.setLegend({
    revision: 'one',
    catalog: {
      schemaVersion: 1,
      types: [
        {
          id: 'decision',
          name: 'Decision',
          description: '',
          style: { shape: 'diamond', fill: '#ff00ff', width: 160, height: 100 },
        },
      ],
    },
  });
  await card(page, 'Movement system').click();
  await openSelectionProperties(page);
  await page
    .getByRole('combobox', { name: 'Object type' })
    .selectOption('decision');

  for (const side of ['top', 'right', 'bottom', 'left']) {
    const handle = page.getByLabel(`${side} connector for Movement system`, {
      exact: true,
    });
    await handle.hover();
    const preview = page.locator('.create-preview.visible');
    await expect(preview).toHaveAttribute('data-shape', 'diamond');
    await expect(preview).toHaveText('');
    await expect(preview.locator('.object-shape')).toHaveCount(1);
    expect(await preview.locator('.object-shape').innerHTML()).toBe(
      await card(page, 'Movement system').locator('.object-shape').innerHTML(),
    );
    const previewBox = (await preview.boundingBox())!;
    const previewRoute = await page
      .locator('.create-connection-preview path')
      .evaluate((element) => {
        const path = element as SVGPathElement;
        return [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
          const p = path.getPointAtLength(path.getTotalLength() * fraction);
          return { x: p.x, y: p.y };
        });
      });
    expect(host.getBoard().nodes).toHaveLength(2);
    expect(host.getBoard().edges).toHaveLength(0);
    await handle.click();
    await expect.poll(() => host.getBoard().nodes.length).toBe(3);
    expect(host.getBoard().edges).toHaveLength(1);
    const copy = host.getBoard().nodes[2];
    expect(copy).toMatchObject({ typeId: 'decision', text: '' });
    await expect(page.getByLabel('Object text', { exact: true })).toHaveValue(
      '',
    );
    const actual = page.getByTestId(`rf__node-${copy.id}`);
    await expect(actual.locator('.object-shape')).toBeVisible();
    const actualBox = (await actual.boundingBox())!;
    expect(actualBox.x).toBeCloseTo(previewBox.x, 0);
    expect(actualBox.y).toBeCloseTo(previewBox.y, 0);
    expect(actualBox.width).toBeCloseTo(previewBox.width, 0);
    expect(actualBox.height).toBeCloseTo(previewBox.height, 0);
    // Hover coordinates are local to the source; saved edge coordinates are absolute.
    const savedRoute = await page
      .locator('.connection-arrow-path')
      .evaluate((element) => {
        const path = element as SVGPathElement;
        return [0, 0.25, 0.5, 0.75, 1].map((fraction) => {
          const p = path.getPointAtLength(path.getTotalLength() * fraction);
          return { x: p.x, y: p.y };
        });
      });
    const source = host.getBoard().layout.objects[host.system];
    for (const [index, point] of savedRoute.entries()) {
      expect(point.x).toBeCloseTo(previewRoute[index].x + source.x, 2);
      expect(point.y).toBeCloseTo(previewRoute[index].y + source.y, 2);
    }
    await page.mouse.move(400, 30);
    await expect(page.locator('.create-preview.visible')).toHaveCount(0);
    await expect(page.locator('.create-connection-preview')).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => host.getBoard().nodes.length).toBe(2);
    await card(page, 'Movement system').click();
  }
});

test('child connection drags ignore their frame and connect siblings or create children', async ({
  page,
}) => {
  const host = await fixture(page);
  const frame = randomUUID();
  await host.apply({
    type: 'addObject',
    node: { id: frame, text: 'Module', kind: 'group' },
    visual: {
      ...defaultVisual({ x: 40, y: 100 }, 'group'),
      width: 800,
      height: 500,
    },
  });
  expect(
    host.getBoard().nodes.find((node) => node.id === frame)!.entries,
  ).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: host.system }),
      expect.objectContaining({ id: host.data }),
    ]),
  );
  await card(page, 'Movement system').click();
  const handle = page.getByLabel('left connector for Movement system', {
    exact: true,
  });
  await handle.hover();
  await expect(page.locator('.create-preview.visible')).toHaveCount(1);
  await expect(page.locator('.create-connection-preview')).not.toHaveAttribute(
    'data-routed-to',
    frame,
  );
  const from = (await handle.boundingBox())!;
  const bounds = (await card(page, 'Module').boundingBox())!;
  const gap = { x: bounds.x + 340, y: bounds.y + 300 };
  const sibling = (await card(page, 'Player data').boundingBox())!;
  const line = page.locator(
    '.react-flow__connection path.react-flow__edge-path',
  );
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(gap.x, gap.y, { steps: 15 });
  await expect(page.locator('.drop-preview')).toHaveCount(1);
  const gapPath = await line.getAttribute('d');
  await page.mouse.move(
    sibling.x + sibling.width - 15,
    sibling.y + sibling.height / 2,
    { steps: 15 },
  );
  await expect(page.locator('.drop-preview')).toHaveCount(0);
  await expect(line).not.toHaveAttribute('d', gapPath!);
  await page.mouse.up();
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  expect(host.getBoard().edges[0]).toMatchObject({
    source: host.system,
    target: host.data,
  });

  await card(page, 'Movement system').click();
  const nextFrom = (await handle.boundingBox())!;
  await page.mouse.move(
    nextFrom.x + nextFrom.width / 2,
    nextFrom.y + nextFrom.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(gap.x, gap.y, { steps: 15 });
  await expect(page.locator('.drop-preview')).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(() => host.getBoard().edges.length).toBe(2);
  const created = host.getBoard().edges[1].target;
  expect(created).not.toBe(frame);
  expect(
    host.getBoard().nodes.find((node) => node.id === frame)!.entries,
  ).toEqual(expect.arrayContaining([expect.objectContaining({ id: created })]));
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
});

test('dragging a selected handle onto an object body creates a relationship', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Movement system').click();
  const from = (await page
    .getByLabel('right connector for Movement system', { exact: true })
    .boundingBox())!;
  const target = (await card(page, 'Player data').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 15, target.y + target.height / 2, {
    steps: 15,
  });
  await page.mouse.up();
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  expect(host.getBoard().nodes).toHaveLength(2);
  expect(
    host.getBoard().layout.connectors[host.getBoard().edges[0].id],
  ).toMatchObject({
    sourceSide: 'right',
    targetSide: 'left',
  });
});
test('connection drag previews only a relationship over an existing object', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Movement system').click();
  const from = (await page
    .getByLabel('right connector for Movement system', { exact: true })
    .boundingBox())!;
  const target = (await card(page, 'Player data').boundingBox())!;
  const open = {
    x: target.x + target.width + 80,
    y: target.y + target.height / 2,
  };
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(open.x, open.y, { steps: 15 });
  await expect(page.locator('.drop-preview')).toHaveCount(1);
  const line = page.locator(
    '.react-flow__connection path.react-flow__edge-path',
  );
  await expect(line).toHaveCount(1);
  const openPath = await line.getAttribute('d');

  await page.mouse.move(target.x + 15, target.y + target.height / 2, {
    steps: 10,
  });
  await expect(page.locator('.drop-preview')).toHaveCount(0);
  await expect(line).toHaveCount(1);
  await expect(line).not.toHaveAttribute('d', openPath!);
  const leftPath = await line.getAttribute('d');
  // Moving within the same attachment side keeps the line on the object boundary.
  await page.mouse.move(target.x + 20, target.y + target.height / 2 + 5);
  await expect(line).toHaveAttribute('d', leftPath!);

  await page.mouse.move(open.x, open.y, { steps: 10 });
  await expect(page.locator('.drop-preview')).toHaveCount(1);
  await page.mouse.move(target.x + 15, target.y + target.height / 2, {
    steps: 10,
  });
  await expect(page.locator('.drop-preview')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator('.drop-preview')).toHaveCount(0);
  await expect.poll(() => host.getBoard().edges.length).toBe(1);
  expect(host.getBoard().nodes).toHaveLength(2);
});

for (const axis of ['x', 'y'] as const) {
  test(`equal ${axis} spacing displays matching measurements and commits one undoable drag`, async ({
    page,
  }) => {
    // Load the final geometry before the fixture fits the viewport. A second
    // Fit View can change screen coordinates as the drag starts.
    let board = createBoard(randomUUID(), 'Movement system');
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    // The third object starts one grid step beyond its matching-gap position.
    const positions = [80, 300, 540];
    for (const [index, id] of ids.entries())
      board = applyOperation(board, {
        type: 'addObject',
        node: { id, text: `Spacing ${index}` },
        visual: {
          ...defaultVisual({
            x: axis === 'x' ? positions[index] : 400,
            y: axis === 'y' ? positions[index] : 250,
          }),
          width: 100,
          height: 100,
        },
      });
    const host = await fixture(page, true, board);
    // Aim off-grid so only snapping makes the gaps equal. An exact 20-unit
    // drag can produce matching measurements even with grid snapping off.
    const dragNearGrid = () =>
      dragObject(
        page,
        'Spacing 2',
        axis === 'x' ? -16 : 0,
        axis === 'y' ? -16 : 0,
      );
    await dragNearGrid();
    await expect(page.getByTestId(`rf__node-${ids[2]}`)).toHaveCSS(
      'transform',
      axis === 'x'
        ? 'matrix(1, 0, 0, 1, 520, 250)'
        : 'matrix(1, 0, 0, 1, 400, 520)',
    );
    const guides = page.locator(
      `.alignment-guides [data-distance="120"][data-axis="${axis}"]`,
    );
    await expect(guides).toHaveCount(2);
    await expect(guides.locator('text')).toHaveText(['120 px', '120 px']);
    const original = host.getBoard().layout.objects[ids[2]][axis];
    expect(original).toBe(540);
    await page.mouse.up();
    await expect(page.locator('.alignment-guides [data-distance]')).toHaveCount(
      0,
    );
    await expect
      .poll(() => host.getBoard().layout.objects[ids[2]][axis])
      .toBe(520);
    expect(
      host.messages.filter((m) => JSON.stringify(m).includes('"transform"')),
    ).toHaveLength(1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect
      .poll(() => host.getBoard().layout.objects[ids[2]][axis])
      .toBe(original);
    await page
      .getByRole('button', { name: 'Snap to grid', exact: true })
      .click();
    await dragNearGrid();
    await expect(page.locator('.alignment-guides [data-distance]')).toHaveCount(
      0,
    );
    await page.mouse.up();
  });
}

test('drag previews and saves grid positions as one undoable edit', async ({
  page,
}) => {
  const host = await fixture(page);
  await dragObject(page, 'Player data', 53, 78);
  await expect(page.getByTestId(`rf__node-${host.data}`)).toHaveCSS(
    'transform',
    'matrix(1, 0, 0, 1, 140, 220)',
  );
  expect(host.getBoard().layout.objects[host.data]).toMatchObject({
    x: 80,
    y: 150,
  });
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ x: 140, y: 220 });
  expect(
    host.messages.filter((m) => JSON.stringify(m).includes('"transform"')),
  ).toHaveLength(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ x: 80, y: 150 });
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ x: 140, y: 220 });
});

test('undo and redo shortcuts consume one action without workbench forwarding', async ({
  page,
}) => {
  const host = await fixture(page);
  // VS Code's webview listens on window in the bubble phase and forwards keys
  // even if preventDefault() was called. Reproduce that second command path.
  await page.evaluate(() => {
    window.addEventListener('keydown', (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      void (
        window as unknown as { hostMessage(value: unknown): Promise<void> }
      ).hostMessage({
        type: key === 'y' || event.shiftKey ? 'redo' : 'undo',
      });
    });
  });
  await dragObject(page, 'Player data', 53, 78);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ x: 140, y: 220 });
  await dragObject(page, 'Player data', 53, 78);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ x: 200, y: 300 });
  // Focus a canvas control rather than a text input.
  await page.getByRole('button', { name: 'Undo', exact: true }).focus();
  const historyMessages = () =>
    host.messages.filter((message) => {
      const { type } = parseClientMessage(message);
      return type === 'undo' || type === 'redo';
    }).length;
  for (const modifier of ['Control', 'Meta']) {
    for (const redo of [`${modifier}+Shift+z`, `${modifier}+y`]) {
      const count = historyMessages();
      await page.keyboard.press(`${modifier}+z`);
      await expect
        .poll(() => host.getBoard().layout.objects[host.data])
        .toMatchObject({ x: 140, y: 220 });
      expect(historyMessages()).toBe(count + 1);
      await page.keyboard.press(redo);
      await expect
        .poll(() => host.getBoard().layout.objects[host.data])
        .toMatchObject({ x: 200, y: 300 });
      expect(historyMessages()).toBe(count + 2);
    }
  }
});

for (const axis of ['x', 'y'] as const) {
  test(`dragging shows the ${axis} centre guide instead of matching edges`, async ({
    page,
  }) => {
    const host = await fixture(page, true);
    const target = randomUUID();
    const moving = randomUUID();
    for (const [id, x, y] of [
      [target, 100, 100],
      [moving, 350, 300],
    ] as const)
      await host.apply({
        type: 'addObject',
        node: { id, text: id === target ? 'Target' : 'Moving' },
        visual: {
          ...defaultVisual({
            x: axis === 'x' ? x : y,
            y: axis === 'x' ? y : x,
          }),
          width: 100,
          height: 100,
        },
      });
    await dragObject(
      page,
      'Moving',
      axis === 'x' ? -250 : 0,
      axis === 'y' ? -250 : 0,
    );
    const guide = page.locator(`.alignment-guides > line[data-axis="${axis}"]`);
    await expect(guide).toHaveCount(1);
    await expect(guide).toHaveAttribute(`${axis}1`, '150');
    await expect(guide).toHaveAttribute(`${axis}2`, '150');
    await page.mouse.up();
    await expect
      .poll(() => host.getBoard().layout.objects[moving][axis])
      .toBe(100);
    await expect(guide).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect
      .poll(() => host.getBoard().layout.objects[moving][axis])
      .toBe(350);
  });
}

test('magnet toggles grid snapping under pan and zoom', async ({ page }) => {
  const host = await fixture(page);
  const magnet = page.getByRole('button', {
    name: 'Snap to grid',
    exact: true,
  });
  await expect(magnet).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
  await page.mouse.move(700, 500);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(650, 470, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  await dragObject(page, 'Player data', 73, 4);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ x: 160, y: 150 });
  await expect(page.locator('.alignment-guides line')).toHaveCount(0);
  await magnet.click();
  await expect(magnet).toHaveAttribute('aria-pressed', 'false');
  await dragObject(page, 'Player data', 17, 13);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].x)
    .not.toBe(160);
  const moved = host.getBoard().layout.objects[host.data];
  expect(moved.x % 20).not.toBe(0);
  expect(moved.y % 20).not.toBe(0);
});

test('grid settings update the dots and snapping for movement and resizing', async ({
  page,
}) => {
  const host = await fixture(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const width = page.getByRole('spinbutton', {
    name: 'Grid width',
    exact: true,
  });
  await width.fill('0');
  await expect(page.getByRole('alert')).toContainText('whole number');
  await width.fill('25');
  await expect(page.locator('.react-flow__background pattern')).toHaveAttribute(
    'width',
    '25',
  );
  await page
    .getByRole('button', { name: /^(Close|Close shape settings)$/ })
    .click();
  await dragObject(page, 'Player data', 37, 23);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ x: 125, y: 175 });
  const dotAlignment = await page
    .getByTestId(`rf__node-${host.data}`)
    .evaluate((node) => {
      const background = document.querySelector('.react-flow__background')!;
      const pattern = background.querySelector('pattern')!;
      const dot = pattern.querySelector('circle')!;
      const transform = pattern.patternTransform.baseVal.consolidate()!.matrix;
      const nodeBounds = node.getBoundingClientRect();
      const backgroundBounds = background.getBoundingClientRect();
      return [
        (nodeBounds.x -
          backgroundBounds.x -
          pattern.x.baseVal.value -
          transform.e -
          dot.cx.baseVal.value) /
          pattern.width.baseVal.value,
        (nodeBounds.y -
          backgroundBounds.y -
          pattern.y.baseVal.value -
          transform.f -
          dot.cy.baseVal.value) /
          pattern.height.baseVal.value,
      ];
    });
  for (const coordinate of dotAlignment)
    expect(coordinate).toBeCloseTo(Math.round(coordinate), 5);
  const handle = page
    .getByTestId(`rf__node-${host.data}`)
    .locator('.react-flow__resize-control.handle.bottom.right');
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 33,
    box.y + box.height / 2 + 18,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data].width)
    .toBe(225);
  expect(host.getBoard().layout.objects[host.data].height).toBe(150);
});

test('box-selected objects snap together without rounding their internal spacing', async ({
  page,
}) => {
  const host = await fixture(page);
  await card(page, 'Movement system').click();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => host.getBoard().layout.objects[host.system].x)
    .toBe(505);
  const first = (await card(page, 'Player data').boundingBox())!;
  const last = (await card(page, 'Movement system').boundingBox())!;
  await page.mouse.move(first.x - 20, first.y - 20);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width + 20, last.y + last.height + 20, {
    steps: 12,
  });
  await page.mouse.up();
  await expect(page.locator('.react-flow__nodesselection-rect')).toBeVisible();
  await dragObject(page, 'Player data', 53, 78);
  await expect(page.locator('.alignment-guides line')).toHaveCount(0);
  await page.mouse.up();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ x: 140, y: 220 });
  expect(host.getBoard().layout.objects[host.system]).toMatchObject({
    x: 565,
    y: 220,
  });
  expect(
    host.messages.filter((m) => JSON.stringify(m).includes('"transform"')),
  ).toHaveLength(2);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect
    .poll(() => host.getBoard().layout.objects[host.data])
    .toMatchObject({ x: 80, y: 150 });
  expect(host.getBoard().layout.objects[host.system]).toMatchObject({
    x: 505,
    y: 150,
  });
});
