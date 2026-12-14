import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyOperation, createBoard, defaultVisual } from '../board/model';
import { buildAiEdit } from '../board/ai/ai-edits';
import { emptyCatalog, refreshTypeLayouts } from '../board/legend/types';

suite('Resizing hugging objects', () => {
  function sequence(axis: 'x' | 'y', count = 5) {
    const board = createBoard(randomUUID(), 'Hugging resize');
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
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? 'width' : 'height';
    const cross = axis === 'x' ? 'y' : 'x';
    for (const delta of [60, -40]) {
      for (const edge of ['near', 'far'] as const) {
        test(`${axis} ${edge} edge ${delta}: reflows only the original touching continuation`, () => {
          const { board, ids } = sequence(axis, 7);
          board.layout.objects[ids[0]][axis] -= 20;
          board.layout.objects[ids[6]][axis] += 20;
          const before = structuredClone(board);
          const v = board.layout.objects[ids[3]];
          const result = applyOperation(board, {
            type: 'transform',
            items: [
              {
                id: ids[3],
                x: v.x,
                y: v.y,
                [axis]: v[axis] - (edge === 'near' ? delta : 0),
                [size]: 100 + delta,
              },
            ],
          });
          for (const [i, id] of ids.entries()) {
            const expectedShift =
              edge === 'near'
                ? i > 0 && i <= 3
                  ? -delta
                  : 0
                : i > 3 && i < 6
                  ? delta
                  : 0;
            assert.equal(
              result.layout.objects[id][axis],
              before.layout.objects[id][axis] + expectedShift,
            );
            assert.equal(
              result.layout.objects[id][cross],
              before.layout.objects[id][cross],
            );
          }
          assert.deepEqual(board, before);
        });
      }
    }
    test(`${axis}: text growth and shrinkage move the whole following sequence in the same operation`, () => {
      const { board, ids } = sequence(axis);
      const v = board.layout.objects[ids[1]];
      v[`${size}Mode`] = 'auto';
      board.nodes[1].text = 'Short';
      const fitted = applyOperation(board, {
        type: 'updateObject',
        id: ids[1],
        changes: { text: 'Short' },
      });
      const grown = applyOperation(fitted, {
        type: 'updateObject',
        id: ids[1],
        changes: {
          text:
            axis === 'x'
              ? 'A much longer title for the middle object'
              : 'One\nTwo\nThree\nFour\nFive\nSix',
        },
      });
      const delta =
        grown.layout.objects[ids[1]][size] -
        fitted.layout.objects[ids[1]][size];
      assert.ok(delta > 0);
      for (const id of ids.slice(2))
        assert.equal(
          grown.layout.objects[id][axis],
          fitted.layout.objects[id][axis] + delta,
        );
      const shrunk = applyOperation(grown, {
        type: 'updateObject',
        id: ids[1],
        changes: { text: 'Short' },
      });
      assert.deepEqual(shrunk, fitted);
    });
    test(`${axis}: does not cross owners or follow drawings or unrelated rows`, () => {
      for (const boundary of ['owner', 'drawing', 'alignment'] as const) {
        const { board, ids } = sequence(axis);
        if (boundary === 'owner') {
          const group = randomUUID();
          const members = board.nodes.splice(2);
          board.nodes.push({
            id: group,
            text: '',
            kind: 'group',
            entries: members,
          });
          board.layout.objects[group] = {
            ...defaultVisual({ x: 0, y: 0 }, 'group'),
            width: 900,
            height: 900,
          };
        } else if (boundary === 'drawing') {
          board.layout.objects[ids[2]].drawing = {
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
            strokeWidth: 2,
          };
        } else board.layout.objects[ids[2]][cross] += 300;
        const result = applyOperation(board, {
          type: 'updateVisual',
          id: ids[1],
          changes: { [size]: 160 },
        });
        for (const id of ids.slice(2))
          assert.deepEqual(result.layout.objects[id], board.layout.objects[id]);
      }
    });
    test(`${axis}: carries hugging frames, descendants and internal manual routes`, () => {
      const { board, ids } = sequence(axis, 3);
      const child = randomUUID();
      board.nodes[2].kind = 'group';
      board.nodes[2].entries = [{ id: child, text: 'Child' }];
      board.layout.objects[ids[2]].shape = 'group';
      board.layout.objects[child] = {
        ...defaultVisual({ x: 120, y: 120 }),
        [axis]: 320,
        width: 40,
        height: 40,
      };
      const edge = randomUUID();
      board.edges.push({
        id: edge,
        source: ids[2],
        target: child,
        label: '',
        direction: 'forward',
      });
      board.layout.connectors[edge] = {
        routing: 'elbow',
        sourceSide: 'bottom',
        targetSide: 'top',
        bendPoints: [{ x: 350, y: 350 }],
      };
      const result = applyOperation(board, {
        type: 'updateVisual',
        id: ids[1],
        changes: { [size]: 160 },
      });
      for (const id of [ids[2], child])
        assert.equal(
          result.layout.objects[id][axis],
          board.layout.objects[id][axis] + 60,
        );
      assert.equal(result.layout.connectors[edge].bendPoints![0][axis], 410);
      board.nodes[1].typeId = 'Item';
      board.layout.objects[ids[1]][`${size}Override`] = false;
      refreshTypeLayouts(board, {
        schemaVersion: 1,
        types: [
          {
            id: 'Item',
            name: 'Item',
            description: '',
            style: {
              shape: 'rectangle',
              fill: '#ffffff',
              width: 100,
              height: 100,
              [size]: 160,
            },
          },
        ],
      });
      assert.equal(board.layout.connectors[edge].bendPoints![0][axis], 410);
    });
    test(`${axis}: derived group growth respaces outer hugging siblings`, () => {
      const { board, ids } = sequence(axis, 2);
      const child = randomUUID();
      board.nodes[0].kind = 'group';
      board.nodes[0].entries = [{ id: child, text: 'Child' }];
      board.layout.objects[ids[0]].shape = 'group';
      board.layout.objects[child] = {
        ...defaultVisual({ x: 120, y: 120 }),
        width: 60,
        height: 60,
      };
      const result = applyOperation(board, {
        type: 'updateVisual',
        id: child,
        changes: { [size]: 160 },
      });
      assert.equal(result.layout.objects[ids[0]][size], 200);
      assert.equal(result.layout.objects[ids[1]][axis], 300);
    });
    test(`${axis}: explicit multi-object transforms retain their requested geometry`, () => {
      const { board, ids } = sequence(axis, 3);
      const result = applyOperation(board, {
        type: 'transform',
        items: ids.map((id, i) => ({
          id,
          x: 100,
          y: 100,
          [axis]: 100 + i * 150,
          [size]: 150,
        })),
      });
      for (const [i, id] of ids.entries())
        assert.equal(result.layout.objects[id][axis], 100 + i * 150);
    });
    test(`${axis}: Legend dimension changes accumulate through a hugging sequence`, () => {
      const { board, ids } = sequence(axis, 3);
      for (const node of board.nodes) {
        node.typeId = 'Item';
        board.layout.objects[node.id][`${size}Override`] = false;
      }
      refreshTypeLayouts(board, {
        schemaVersion: 1,
        types: [
          {
            id: 'Item',
            name: 'Item',
            description: '',
            style: {
              shape: 'rectangle',
              fill: '#ffffff',
              width: 100,
              height: 100,
              [size]: 150,
            },
          },
        ],
      });
      for (const [i, id] of ids.entries())
        assert.equal(board.layout.objects[id][axis], 100 + i * 150);
    });
    test(`${axis}: AI resize includes implicit reflow and enforces preservation`, () => {
      const { board, ids } = sequence(axis, 3);
      const build = (preserve?: string[]) =>
        buildAiEdit(
          board,
          emptyCatalog(),
          {
            boardHandle: 'test',
            revision: 1,
            legendRevision: 'legend',
            explanation: 'Resize middle',
            edits: [
              { type: 'updateObject', id: ids[1], changes: { [size]: 160 } },
            ],
            preserve,
          },
          randomUUID,
        );
      assert.equal(build().candidate.layout.objects[ids[2]][axis], 360);
      assert.throws(() => build([ids[2]]), /preserved object bounds/);
    });
  }
});
