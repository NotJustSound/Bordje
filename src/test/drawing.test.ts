import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { drawingVisual } from '../board/rendering/drawing';
import {
  applyOperation,
  createBoard,
  parseBoard,
  serializeBoard,
  validateVisual,
} from '../board/model';

suite('Freehand drawings', () => {
  test('stroke geometry survives serialization, resizing, moving, duplication and deletion', () => {
    const id = randomUUID(),
      copy = randomUUID();
    const visual = drawingVisual(
      [
        { x: -100, y: 80 },
        { x: 30, y: 120 },
        { x: 40, y: 80 },
      ],
      '#123456',
      6,
    );
    let board = applyOperation(createBoard(randomUUID(), 'Drawing'), {
      type: 'addObject',
      node: { id, text: '' },
      visual,
    });
    board = parseBoard(serializeBoard(board));
    board = applyOperation(board, {
      type: 'transform',
      items: [{ id, x: 20, y: 40, width: 300, height: 160 }],
    });
    board = applyOperation(board, {
      type: 'duplicate',
      ids: [id],
      idMap: { [id]: copy },
    });
    assert.deepEqual(board.layout.objects[copy].drawing, visual.drawing);
    assert.equal(board.layout.objects[copy].width, 300);
    assert.equal(board.layout.objects[copy].x, 52);
    board = applyOperation(board, { type: 'delete', ids: [id] });
    assert.deepEqual(
      board.nodes.map((n) => n.id),
      [copy],
    );
  });
  test('host validation rejects malformed, excessive and out-of-bounds strokes', () => {
    const visual = drawingVisual(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      '#ffffff',
      3,
    );
    validateVisual(visual);
    for (const drawing of [
      { points: [], strokeWidth: 3 },
      {
        points: [
          { x: 0, y: 0 },
          { x: Infinity, y: 1 },
        ],
        strokeWidth: 3,
      },
      {
        points: [
          { x: 0, y: 0 },
          { x: 2, y: 1 },
        ],
        strokeWidth: 3,
      },
      { points: visual.drawing!.points, strokeWidth: 0 },
      { points: visual.drawing!.points, strokeWidth: 21 },
      {
        points: Array.from({ length: 10001 }, () => ({ x: 0, y: 0 })),
        strokeWidth: 3,
      },
    ])
      assert.throws(
        () => validateVisual({ ...visual, drawing }),
        /Invalid drawing/,
      );
  });
});
