import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  type Board,
} from '../board/model';

suite('Deleting interior hugging objects', () => {
  function sequence(axis: 'x' | 'y', count = 4) {
    const board = createBoard(randomUUID(), 'Hugging deletion');
    const ids = Array.from({ length: count }, () => randomUUID());
    for (const [i, id] of ids.entries()) {
      board.nodes.push({ id, text: `Item ${i}` });
      board.layout.objects[id] = {
        ...defaultVisual({ x: 100, y: 100 }),
        [axis]: 100 + i * 100,
        width: 100,
        height: 100,
      };
    }
    return { board, ids };
  }
  function group(board: Board, ids: string[]) {
    const id = randomUUID();
    return {
      board: applyOperation(board, { type: 'createGroup', ids, groupId: id }),
      id,
    };
  }

  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? 'width' : 'height';
    test(`${axis}: closes multiple interior holes without moving the lead or crossing gaps`, () => {
      const { board, ids } = sequence(axis, 6);
      board.layout.objects[ids[5]][axis] += 20;
      const before = structuredClone(board);
      const result = applyOperation(board, {
        type: 'delete',
        ids: [ids[1], ids[2]],
      });
      assert.equal(result.layout.objects[ids[0]][axis], 100);
      assert.equal(result.layout.objects[ids[3]][axis], 200);
      assert.equal(result.layout.objects[ids[4]][axis], 300);
      assert.deepEqual(
        result.layout.objects[ids[5]],
        board.layout.objects[ids[5]],
      );
      assert.deepEqual(board, before);
    });
    test(`${axis}: leaves end deletions and unrelated rows or columns fixed`, () => {
      const { board, ids } = sequence(axis);
      const other = axis === 'x' ? 'y' : 'x';
      board.layout.objects[ids[3]][other] += 300;
      const result = applyOperation(board, { type: 'delete', ids: [ids[0]] });
      for (const id of ids.slice(1))
        assert.deepEqual(result.layout.objects[id], board.layout.objects[id]);
      const tail = applyOperation(board, { type: 'delete', ids: [ids[2]] });
      assert.deepEqual(
        tail.layout.objects[ids[1]],
        board.layout.objects[ids[1]],
      );
    });
    for (const mode of ['fitted', 'oversized', 'blocked'] as const) {
      test(`${axis}: ${mode} enclosing group only shrinks when its contents permit it`, () => {
        const { board: initial, ids } = sequence(axis);
        const { board, id: frame } = group(initial, ids);
        if (mode === 'oversized') board.layout.objects[frame][size] += 80;
        if (mode === 'blocked') {
          const blocker = randomUUID();
          board.nodes[0].entries!.push({
            id: blocker,
            text: 'Keep frame wide',
          });
          board.layout.objects[blocker] = {
            ...board.layout.objects[ids[3]],
            [axis === 'x' ? 'y' : 'x']: 220,
          };
          board.layout.objects[frame][axis === 'x' ? 'height' : 'width'] = 240;
        }
        const result = applyOperation(board, { type: 'delete', ids: [ids[1]] });
        assert.equal(result.layout.objects[ids[2]][axis], 200);
        assert.equal(
          result.layout.objects[frame][size],
          board.layout.objects[frame][size] - (mode === 'fitted' ? 100 : 0),
        );
        assert.equal(
          result.nodes[0].entries!.length,
          mode === 'blocked' ? 4 : 3,
        );
      });
    }
    test(`${axis}: deleting a hugging group moves the following group and its descendants and routes`, () => {
      const { board, ids } = sequence(axis, 3);
      const children: string[] = [];
      for (const id of ids) {
        const node = board.nodes.find((n) => n.id === id)!;
        node.kind = 'group';
        const child = randomUUID();
        children.push(child);
        node.entries = [{ id: child, text: 'Nested' }];
        board.layout.objects[id].shape = 'group';
        board.layout.objects[child] = {
          ...defaultVisual({
            x: board.layout.objects[id].x + 20,
            y: board.layout.objects[id].y + 20,
          }),
          width: 40,
          height: 40,
        };
      }
      const edge = randomUUID();
      board.edges.push({
        id: edge,
        source: ids[2],
        target: children[2],
        label: '',
        direction: 'forward',
      });
      board.layout.connectors[edge] = {
        routing: 'elbow',
        sourceSide: 'bottom',
        targetSide: 'top',
        color: '#ffffff',
        lineStyle: 'solid',
        bendPoints: [{ x: 350, y: 350 }],
      };
      const result = applyOperation(board, { type: 'delete', ids: [ids[1]] });
      assert.equal(result.layout.objects[ids[2]][axis], 200);
      assert.equal(result.layout.objects[children[2]][axis], 220);
      assert.equal(result.layout.objects[children[1]], undefined);
      assert.equal(result.layout.connectors[edge].bendPoints![0][axis], 250);
    });
    test(`${axis}: protruding nested contents prevent the enclosing group from shrinking`, () => {
      const { board: initial, ids } = sequence(axis);
      const { board, id: frame } = group(initial, ids);
      const nested = randomUUID();
      const child = randomUUID();
      board.nodes[0].entries!.push({
        id: nested,
        text: '',
        kind: 'group',
        entries: [{ id: child, text: 'Outside nested frame' }],
      });
      const cross = axis === 'x' ? 'y' : 'x';
      board.layout.objects[nested] = {
        ...defaultVisual({ x: 100, y: 100 }, 'group'),
        [cross]: 220,
        width: 40,
        height: 40,
      };
      board.layout.objects[child] = {
        ...defaultVisual({ x: 100, y: 100 }),
        [axis]: 440,
        [cross]: 220,
        width: 40,
        height: 40,
      };
      board.layout.objects[frame][axis === 'x' ? 'height' : 'width'] = 240;
      const result = applyOperation(board, { type: 'delete', ids: [ids[1]] });
      assert.equal(
        result.layout.objects[frame][size],
        board.layout.objects[frame][size],
      );
      assert.deepEqual(
        result.layout.objects[child],
        board.layout.objects[child],
      );
    });
    test(`${axis}: nested fitted groups shrink together`, () => {
      const { board: initial, ids } = sequence(axis);
      const inner = group(initial, ids);
      const outer = group(inner.board, [inner.id]);
      const result = applyOperation(outer.board, {
        type: 'delete',
        ids: [ids[1]],
      });
      for (const id of [inner.id, outer.id])
        assert.equal(
          result.layout.objects[id][size],
          outer.board.layout.objects[id][size] - 100,
        );
    });
    test(`${axis}: touching elements with different owners stay fixed`, () => {
      const { board: initial, ids } = sequence(axis);
      const { board } = group(initial, [ids[0], ids[1]]);
      const result = applyOperation(board, { type: 'delete', ids: [ids[1]] });
      assert.deepEqual(
        result.layout.objects[ids[2]],
        board.layout.objects[ids[2]],
      );
    });
  }
});
