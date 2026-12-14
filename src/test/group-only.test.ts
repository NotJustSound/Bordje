import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
  validateBoard,
} from '../board/model';
import { parseClientMessage } from '../board/protocol/messages';
import { isShape } from '../board/rendering/shapes';
import { parseCatalog } from '../board/legend/types';

suite('Group-only frames', () => {
  const fixture = () => {
    const board = createBoard(randomUUID(), 'Nested Groups');
    const outer = randomUUID(),
      inner = randomUUID(),
      child = randomUUID();
    board.nodes = [
      {
        id: outer,
        text: 'Outer',
        kind: 'group',
        entries: [
          {
            id: inner,
            text: 'Inner',
            kind: 'group',
            entries: [{ id: child, text: 'Child' }],
          },
        ],
      },
    ];
    board.layout.objects[outer] = defaultVisual({ x: 0, y: 0 }, 'group');
    board.layout.objects[inner] = defaultVisual({ x: 20, y: 20 }, 'group');
    board.layout.objects[child] = defaultVisual({ x: 40, y: 40 });
    return board;
  };

  test('nested Groups retain explicit membership and metadata through serialization', () => {
    const board = fixture();
    board.nodes[0].customMetadata = { value: 'preserved' };
    assert.deepEqual(parseBoard(serializeBoard(board)), board);
    assert.equal(isShape('group'), true);
    assert.equal(isShape('container'), false);
  });

  test('rejects retired kinds, shapes and collapse data at every nesting depth', () => {
    for (const nested of [false, true]) {
      for (const change of [
        { kind: 'container' },
        { collapsed: false },
        { collapsed: true },
      ]) {
        const board = fixture();
        const node = nested ? board.nodes[0].entries![0] : board.nodes[0];
        Object.assign(node, change);
        const before = serializeBoard(board);
        assert.throws(() => parseBoard(before), /kind|Collapsed frames/);
        assert.equal(serializeBoard(board), before);
      }
      const board = fixture();
      const node = nested ? board.nodes[0].entries![0] : board.nodes[0];
      Object.assign(board.layout.objects[node.id], { shape: 'container' });
      assert.throws(() => validateBoard(board), /geometry|shape/);
    }
  });

  test('rejects container types and retired collapse operations at the host boundary', () => {
    assert.throws(
      () =>
        parseCatalog(
          JSON.stringify({
            schemaVersion: 1,
            types: [
              {
                id: 'Legacy',
                name: 'Legacy',
                description: '',
                style: {
                  shape: 'container',
                  fill: '#ffffff',
                  width: 200,
                  height: 120,
                },
              },
            ],
          }),
        ),
      /geometry|shape/,
    );
    assert.throws(
      () =>
        parseClientMessage({
          type: 'intent',
          operationId: randomUUID(),
          revision: 1,
          intent: {
            type: 'operation',
            operation: {
              type: 'setCollapsed',
              id: randomUUID(),
              collapsed: true,
            },
          },
        }),
      /Unsupported/,
    );
  });
});
