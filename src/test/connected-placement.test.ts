import * as assert from 'node:assert/strict';
import { adjacentPosition } from '../webview/canvas/connected-placement';
import { sides } from '../board/model';

suite('Connected object placement', () => {
  const visual = { x: 100, y: 200, width: 160, height: 80 };
  for (const side of sides) {
    test(`${side} connections alternate outward on the perpendicular axis`, () => {
      const origin = adjacentPosition(visual, side);
      const horizontal = side === 'left' || side === 'right';
      const axis = horizontal ? 'y' : 'x';
      const step = 1.5 * (horizontal ? visual.height : visual.width);
      const occupied = [origin];
      for (const offset of [1, -1, 2, -2, 3, -3, 4]) {
        const expected = { ...origin, [axis]: origin[axis] + offset * step };
        assert.deepEqual(adjacentPosition(visual, side, occupied), expected);
        occupied.push(expected);
      }
    });
  }

  test('only exact positions trigger displacement, regardless of object size', () => {
    const origin = adjacentPosition(visual, 'right');
    assert.deepEqual(
      adjacentPosition(visual, 'right', [{ x: origin.x + 0.01, y: origin.y }]),
      origin,
    );
    assert.deepEqual(adjacentPosition(visual, 'right', [origin]), {
      x: origin.x,
      y: origin.y + 120,
    });
  });
});
