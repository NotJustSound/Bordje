import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { allObjects, defaultVisual } from '../../src/board/model';
import { card, fixture } from './canvas.helpers';

test('keyboard workflow navigates connectors and groups, cycles connections, edits with F2, adds toolbar shapes and drives smart popovers', async ({
  page,
}) => {
  const host = await fixture(page, true);
  const aId = randomUUID();
  const bId = randomUUID();
  const cId = randomUUID();
  const groupId = randomUUID();
  const childTopId = randomUUID();
  const childBottomId = randomUUID();
  const edgeHighId = randomUUID();
  const edgeLowId = randomUUID();

  // Start from an empty board so geometry is completely explicit:
  // Player data (80, 150) -> connected to Right High (520, 100) and Right Low (520, 260),
  // plus Group Box (80, 360) with Child Top and Child Bottom stacked inside.
  await host.apply({
    type: 'addObject',
    node: { id: aId, text: 'Player data' },
    visual: { ...defaultVisual({ x: 80, y: 150 }), width: 200, height: 120 },
  });
  await host.apply({
    type: 'addObject',
    node: { id: bId, text: 'Right High' },
    visual: { ...defaultVisual({ x: 520, y: 50 }), width: 160, height: 80 },
  });
  await host.apply({
    type: 'addObject',
    node: { id: cId, text: 'Right Low' },
    visual: { ...defaultVisual({ x: 520, y: 160 }), width: 160, height: 80 },
  });
  await host.apply({
    type: 'addConnector',
    edge: {
      id: edgeHighId,
      source: aId,
      target: bId,
      label: 'high',
      direction: 'forward',
    },
    visual: { sourceSide: 'right', targetSide: 'left', routing: 'elbow' },
  });
  await host.apply({
    type: 'addConnector',
    edge: {
      id: edgeLowId,
      source: aId,
      target: cId,
      label: 'low',
      direction: 'forward',
    },
    visual: { sourceSide: 'right', targetSide: 'left', routing: 'elbow' },
  });
  await host.apply({
    type: 'addObject',
    node: { id: groupId, text: 'Group Box', kind: 'group' },
    visual: { ...defaultVisual({ x: 80, y: 360 }), width: 260, height: 280 },
  });
  await host.apply({
    type: 'addObject',
    node: { id: childTopId, text: 'Child Top' },
    visual: defaultVisual({ x: 120, y: 420 }),
  });
  await host.apply({
    type: 'addObject',
    node: { id: childBottomId, text: 'Child Bottom' },
    visual: defaultVisual({ x: 120, y: 520 }),
  });
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await page.waitForTimeout(300);

  // 1) Navigation follows connectors first and handles group enter/exit.
  await card(page, 'Player data').click();
  await page.locator('.canvas').focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect(card(page, 'Right Low')).toHaveClass(/selected/);
  await page.keyboard.press('n');
  await page.keyboard.press('j');
  await expect(card(page, 'Player data')).toHaveClass(/selected/);

  // Down falls back to Group Box (both connected targets are above Player data's center),
  // Down again enters Child Top, Down moves to Child Bottom,
  // Up goes back to Child Top, Up at top selects Group Box itself.
  await page.keyboard.press('Alt+ArrowDown');
  await expect(card(page, 'Group Box')).toHaveClass(/selected/);
  await page.keyboard.press('Alt+ArrowDown');
  await expect(card(page, 'Child Top')).toHaveClass(/selected/);
  await page.keyboard.press('Alt+ArrowDown');
  await expect(card(page, 'Child Bottom')).toHaveClass(/selected/);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(card(page, 'Child Top')).toHaveClass(/selected/);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(card(page, 'Group Box')).toHaveClass(/selected/);

  // 2) F2 enters object text editing and F2 again commits and returns focus to canvas.
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await page.waitForTimeout(300);
  await card(page, 'Right High').click();
  await page.locator('.canvas').focus();
  await page.keyboard.press('F2');
  await expect(page.locator('textarea.inline-text')).toBeFocused();
  await page.locator('textarea.inline-text').fill('Renamed High');
  await page.keyboard.press('F2');
  await expect(page.locator('textarea.inline-text')).toHaveCount(0);
  await expect
    .poll(() =>
      allObjects(host.getBoard()).some((n) => n.text === 'Renamed High'),
    )
    .toBe(true);
  await expect(page.locator('.canvas')).toBeFocused();

  // 3) Toolbar hotkeys + smart DimensionSettings popover (auto-focus, 'a' toggles Auto, Enter commits & closes).
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('b');
  await expect.poll(() => host.getBoard().layout.objects[bId].bold).toBe(true);
  await expect(
    page.getByRole('button', { name: 'Width settings', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('w');
  const widthInput = page.getByLabel('Object width', { exact: true });
  await expect(widthInput).toBeFocused();
  const autoButton = page.getByRole('button', {
    name: 'Auto width',
    exact: true,
  });
  const wasAuto = await autoButton.getAttribute('aria-pressed');
  await page.keyboard.press('a');
  await expect(autoButton).toHaveAttribute(
    'aria-pressed',
    wasAuto === 'true' ? 'false' : 'true',
  );
  await expect(widthInput).toBeFocused();
  await expect(widthInput).toBeEnabled();
  await widthInput.fill('240');
  await page.keyboard.press('Enter');
  await expect.poll(() => host.getBoard().layout.objects[bId].width).toBe(240);
  await expect(widthInput).toBeFocused();
  await expect(widthInput).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(widthInput).toHaveCount(0);
  await expect(page.locator('.canvas')).toBeFocused();
  await expect(
    page.getByRole('button', { name: 'Object colour', exact: true }),
  ).toBeEnabled();

  // 4) Colour popover ('p') and Shape dialog ('s') open cleanly with focus inside.
  await page.keyboard.press('p');
  await expect(
    page.getByRole('dialog', { name: 'Object colours' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('dialog', { name: 'Object colours' }),
  ).toHaveCount(0);
  await page.keyboard.press('s');
  await expect(
    page.getByRole('dialog', { name: 'Select shape' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Select shape' })).toHaveCount(
    0,
  );

  // 5) Connection selection cycling with r + ArrowRight.
  await page.getByRole('button', { name: 'Fit View', exact: true }).click();
  await page.waitForTimeout(300);
  await card(page, 'Player data').click();
  await page.locator('.canvas').focus();
  await page.keyboard.press('r');
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator(`.react-flow__edge[data-id="${edgeHighId}"]`),
  ).toHaveClass(/selected/);
  await page.keyboard.press('r');
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator(`.react-flow__edge[data-id="${edgeLowId}"]`),
  ).toHaveClass(/selected/);

  // Relationship toolbar hotkey ('y' opens routing style popover, 'x' swaps ends).
  await page.keyboard.press('y');
  await expect(
    page.getByRole('dialog', { name: 'Routing styles' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('dialog', { name: 'Routing styles' }),
  ).toHaveCount(0);

  // F2 edits connection label and F2 again commits.
  await page.keyboard.press('F2');
  await expect(page.locator('textarea.inline-text')).toBeFocused();
  await page.locator('textarea.inline-text').fill('low-updated');
  await page.keyboard.press('F2');
  await expect
    .poll(() => host.getBoard().edges.find((e) => e.id === edgeLowId)?.label)
    .toBe('low-updated');

  // 6) Modifier creation shortcuts (Mod+Shift+ArrowRight and Alt+Shift+ArrowDown).
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await card(page, 'Right Low').click();
  await page.locator('.canvas').focus();
  const countBefore = allObjects(host.getBoard()).length;
  await page.keyboard.press(
    process.platform === 'darwin'
      ? 'Meta+Shift+ArrowRight'
      : 'Control+Shift+ArrowRight',
  );
  await expect
    .poll(() => allObjects(host.getBoard()).length)
    .toBe(countBefore + 1);
  await expect(page.locator('textarea.inline-text')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('textarea.inline-text')).toHaveCount(0);

  // 7) Add toolbar items to center via a 1 and a 2.
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.locator('.canvas').focus();
  const countBeforeToolbar = allObjects(host.getBoard()).length;
  await page.keyboard.press('a');
  await page.keyboard.press('1');
  await expect
    .poll(() => allObjects(host.getBoard()).length)
    .toBe(countBeforeToolbar + 1);
  await expect(page.locator('textarea.inline-text')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('textarea.inline-text')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Undo', exact: true }),
  ).toBeEnabled();
  await page.locator('.canvas').focus();
  await page.keyboard.press('a');
  await page.keyboard.press('2');
  await expect
    .poll(() => allObjects(host.getBoard()).length)
    .toBe(countBeforeToolbar + 2);
});
