import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { defaultVisual } from '../../src/board/model';
import { fixture } from './canvas.helpers';

for (const gesture of ['middle', 'right', 'Space'] as const) {
  test(`${gesture} drag pans across the graph without changing selection or history`, async ({
    page,
  }) => {
    const host = await fixture(page, true);
    const a = randomUUID(),
      b = randomUUID(),
      group = randomUUID(),
      edge = randomUUID();
    for (const [id, x] of [
      [a, 100],
      [b, 550],
    ] as const) {
      await host.apply({
        type: 'addObject',
        node: { id, text: id === a ? 'A' : 'B' },
        visual: defaultVisual({ x, y: 180 }),
      });
    }
    await host.apply({
      type: 'addObject',
      node: { id: group, text: 'Frame', kind: 'group' },
      visual: {
        ...defaultVisual({ x: 300, y: 420 }, 'group'),
        width: 300,
        height: 180,
      },
    });
    await host.apply({
      type: 'addConnector',
      edge: { id: edge, source: a, target: b, label: '', direction: 'forward' },
      visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
    });
    const first = page.getByTestId(`rf__node-${a}`);
    const second = page.getByTestId(`rf__node-${b}`);
    const frame = page.getByTestId(`rf__node-${group}`);
    const connection = page.getByTestId(`rf__edge-${edge}`);
    const pane = page.locator('.react-flow__pane');
    const viewport = page.locator('.react-flow__viewport');
    await first.click();
    await second.click({ modifiers: ['Shift'] });
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
    const before = structuredClone(host.getBoard());
    const revision = host.revision();
    const messages = host.messages.length;
    const button = gesture === 'Space' ? 'left' : gesture;
    for (const target of [pane, first, frame, connection]) {
      const bounds = (await target.boundingBox())!;
      const x =
        bounds.x +
        (target === pane ? 90 : target === frame ? 20 : bounds.width / 2);
      const y =
        bounds.y +
        (target === pane ? 500 : target === frame ? 16 : bounds.height / 2);
      await page.mouse.move(x, y);
      expect(
        await target.evaluate(
          (el, { x, y }) => el.contains(document.elementFromPoint(x, y)),
          { x, y },
        ),
      ).toBe(true);
      const transform = await viewport.getAttribute('style');
      if (gesture === 'Space') await page.keyboard.down('Space');
      await page.mouse.down({ button });
      await page.mouse.move(x + 18, y + 12, { steps: 4 });
      await page.mouse.up({ button });
      if (gesture === 'Space') await page.keyboard.up('Space');
      await expect(viewport).not.toHaveAttribute('style', transform!);
      await expect(first).toHaveClass(/selected/);
      await expect(second).toHaveClass(/selected/);
      await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
      await expect(
        page.locator('.react-flow__edge.selected, .context-menu'),
      ).toHaveCount(0);
    }
    expect(host.messages.slice(messages)).toEqual([]);
    expect(host.revision()).toBe(revision);
    expect(host.getBoard()).toEqual(before);
    if (gesture === 'right') {
      const line = (await connection.boundingBox())!;
      await page.mouse.click(
        line.x + line.width / 2,
        line.y + line.height / 2,
        { button: 'right' },
      );
      await expect(
        page.getByRole('menuitem', { name: 'Reset Position', exact: true }),
      ).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(first).toHaveClass(/selected/);
      await expect(second).toHaveClass(/selected/);
    }
    await frame.click({ position: { x: 20, y: 16 } });
    await expect(frame).toHaveClass(/selected/);
    await expect(first).not.toHaveClass(/selected/);
  });
}
