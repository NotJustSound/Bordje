import { customRoute } from '../board/layout/routing';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cleanLayout } from '../board/layout/commands';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
  type Board,
} from '../board/model';
import { parseClientMessage } from '../board/protocol/messages';

function fixture(): Board {
  const board = createBoard(randomUUID(), 'Layout');
  board.nodes = ['First', 'Second', 'Third'].map((text) => ({
    id: randomUUID(),
    text,
    typeId: 'step',
    comment: 'Preserve me',
    extension: true,
  }));
  for (const node of board.nodes)
    board.layout.objects[node.id] = {
      x: 100,
      y: 100,
      width: 200,
      height: 120,
      extra: true,
    };
  for (let i = 0; i < 2; i++) {
    const id = randomUUID();
    board.edges.push({
      id,
      source: board.nodes[i].id,
      target: board.nodes[i + 1].id,
      label: 'continues',
      direction: 'forward',
    });
    board.layout.connectors[id] = {
      routing: 'straight',
      sourceSide: 'bottom',
      targetSide: 'top',
      lineStyle: 'dotted',
      color: '#abcdef',
      bendPoints: [{ x: 3000, y: 3000 }],
      extra: true,
    };
  }
  return board;
}

function huggingFixture(
  positions = [
    [0, 0],
    [200, 0],
    [400, 0],
    [600, 0],
  ],
): Board {
  const board = createBoard(randomUUID(), 'Rigid clusters');
  for (const [x, y] of positions) {
    const id = randomUUID();
    board.nodes.push({ id, text: `Member ${board.nodes.length}` });
    board.layout.objects[id] = {
      ...defaultVisual({ x, y }),
      width: 200,
      height: 120,
    };
  }
  // Three external relationships from different members must all affect placement.
  for (let i = 0; i < 3; i++) {
    const id = randomUUID(),
      edgeId = randomUUID();
    board.nodes.push({ id, text: `Outside ${i}` });
    board.layout.objects[id] = {
      ...defaultVisual({ x: 0, y: 0 }),
      width: 80,
      height: 80,
    };
    board.edges.push({
      id: edgeId,
      source: id,
      target: board.nodes[i].id,
      label: `External ${i}`,
      direction: 'forward',
    });
    board.layout.connectors[edgeId] = {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      bendPoints: [{ x: -500, y: -500 }],
    };
  }
  return board;
}

function assertRigid(before: Board, next: Board, ids: string[]) {
  const a = before.layout.objects[ids[0]],
    b = next.layout.objects[ids[0]];
  const dx = b.x - a.x,
    dy = b.y - a.y;
  for (const id of ids)
    assert.deepEqual(next.layout.objects[id], {
      ...before.layout.objects[id],
      x: before.layout.objects[id].x + dx,
      y: before.layout.objects[id].y + dy,
    });
  for (const edge of before.edges)
    if (ids.includes(edge.source) && ids.includes(edge.target))
      assert.deepEqual(next.layout.connectors[edge.id], {
        ...before.layout.connectors[edge.id],
        bendPoints: before.layout.connectors[edge.id].bendPoints?.map((p) => ({
          x: p.x + dx,
          y: p.y + dy,
        })),
      });
}

suite('Readable board layout', () => {
  test('hugging rows, columns, grids and branches move as rigid boxes with every external connection', async () => {
    for (const positions of [
      [
        [0, 0],
        [200, 0],
        [400, 0],
        [600, 0],
      ],
      [
        [0, 0],
        [0, 120],
        [0, 240],
        [0, 360],
      ],
      [
        [0, 0],
        [200, 0],
        [0, 120],
        [200, 120],
      ],
      [
        [0, 0],
        [200, 0],
        [400, 0],
        [200, 120],
      ],
    ]) {
      for (const direction of ['right', 'down'] as const) {
        const board = huggingFixture(positions),
          before = structuredClone(board);
        const ids = board.nodes.slice(0, 4).map((n) => n.id);
        // A manual internal route stays unchanged relative to the cluster.
        const id = randomUUID();
        board.edges.push({
          id,
          source: ids[0],
          target: ids[1],
          label: 'Inside',
          direction: 'both',
        });
        board.layout.connectors[id] = {
          routing: 'elbow',
          sourceSide: 'bottom',
          targetSide: 'bottom',
          bendPoints: [
            { x: 100, y: 600 },
            { x: 300, y: 600 },
          ],
        };
        const next = await cleanLayout(board, { direction, ids: [] });
        assertRigid(board, next, ids);
        assert.deepEqual(next.nodes, board.nodes);
        assert.deepEqual(next.edges, board.edges);
        const axis = direction === 'right' ? 'x' : 'y';
        const size = direction === 'right' ? 'width' : 'height';
        const start = Math.min(
          ...ids.map((id) => next.layout.objects[id][axis]),
        );
        for (const node of board.nodes.slice(4)) {
          const visual = next.layout.objects[node.id];
          assert.ok(
            visual[axis] + visual[size] < start,
            'Each external predecessor must precede the entire cluster',
          );
        }
        for (const edge of board.edges.slice(0, 3))
          assert.equal(next.layout.connectors[edge.id].bendPoints, undefined);
        assert.deepEqual(board.layout.objects, before.layout.objects);
        assert.deepEqual(
          await cleanLayout(board, { direction, ids: [] }),
          next,
        );
        parseBoard(serializeBoard(next));
      }
    }
  });
  test('selection expands through a whole hugging cluster while unrelated objects stay fixed', async () => {
    const board = huggingFixture();
    const next = await cleanLayout(board, {
      direction: 'down',
      ids: [board.nodes[1].id],
    });
    assertRigid(
      board,
      next,
      board.nodes.slice(0, 4).map((n) => n.id),
    );
    assert.ok(next.layout.objects[board.nodes[0].id].y >= 140);
    for (const node of board.nodes.slice(4))
      assert.deepEqual(
        next.layout.objects[node.id],
        board.layout.objects[node.id],
      );
  });
  test('legacy linked groups preserve their gaps and combine with touching members', async () => {
    const board = huggingFixture([
      [0, 0],
      [200, 0],
      [900, 300],
      [1500, 600],
    ]);
    const groupId = randomUUID();
    for (const node of board.nodes.slice(1, 4)) node.groupId = groupId;
    const next = await cleanLayout(board, {
      direction: 'down',
      ids: [board.nodes[0].id],
    });
    assertRigid(
      board,
      next,
      board.nodes.slice(0, 4).map((n) => n.id),
    );
    for (const node of board.nodes.slice(4))
      assert.deepEqual(
        next.layout.objects[node.id],
        board.layout.objects[node.id],
      );
  });
  test('hugging does not cross frame ownership or include drawings', async () => {
    const board = huggingFixture();
    const [member] = board.nodes.splice(1, 1);
    const frame = {
      id: randomUUID(),
      text: 'Frame',
      kind: 'group' as const,
      entries: [member],
    };
    board.nodes.push(frame);
    board.layout.objects[frame.id] = {
      ...defaultVisual({ x: 190, y: -10 }, 'group'),
      x: 190,
      y: -10,
      width: 220,
      height: 140,
      shape: 'group',
    };
    const drawn = board.nodes[1].id;
    board.layout.objects[drawn].drawing = {
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
      strokeWidth: 2,
    };
    const next = await cleanLayout(board, {
      direction: 'down',
      ids: [board.nodes[0].id],
    });
    for (const node of board.nodes.slice(1))
      assert.deepEqual(
        next.layout.objects[node.id],
        board.layout.objects[node.id],
      );
    assert.deepEqual(
      next.layout.objects[member.id],
      board.layout.objects[member.id],
    );
  });
  test('layers a chain in both directions, preserves semantics, dimensions, and unknown properties', async () => {
    for (const direction of ['right', 'down'] as const) {
      const board = fixture(),
        before = structuredClone(board);
      const next = await cleanLayout(board, { direction, ids: [] });
      assert.deepEqual(board, before);
      assert.deepEqual(next.nodes, before.nodes);
      assert.deepEqual(next.edges, before.edges);
      parseBoard(serializeBoard(next));
      const axis = direction === 'right' ? 'x' : 'y';
      const size = direction === 'right' ? 'width' : 'height';
      for (let i = 1; i < next.nodes.length; i++) {
        const a = next.layout.objects[next.nodes[i - 1].id],
          b = next.layout.objects[next.nodes[i].id];
        assert.ok(b[axis] >= a[axis] + a[size] + 60);
      }
      for (const node of next.nodes) {
        assert.equal(next.layout.objects[node.id].width, 200);
        assert.equal(next.layout.objects[node.id].extra, true);
        assert.equal(next.layout.objects[node.id].shape, undefined);
      }
      for (const visual of Object.values(next.layout.connectors)) {
        assert.equal(visual.routing, 'elbow');
        assert.equal(visual.lineStyle, 'dotted');
        assert.equal(visual.extra, true);
        assert.equal(visual.color, '#abcdef');
        assert.ok(!visual.bendPoints?.some((p) => p.x === 3000));
      }
      assert.deepEqual(await cleanLayout(board, { direction, ids: [] }), next);
    }
  });
  test('routes a branch and merge around intervening objects', async () => {
    const board = fixture();
    const extra = randomUUID();
    board.nodes.push({ id: extra, text: 'Join' });
    board.layout.objects[extra] = defaultVisual({ x: 100, y: 100 });
    board.edges = [];
    board.layout.connectors = {};
    for (const [a, b] of [
      [0, 1],
      [0, 2],
      [1, 3],
      [2, 3],
      [0, 3],
    ]) {
      const id = randomUUID();
      board.edges.push({
        id,
        source: board.nodes[a].id,
        target: board.nodes[b].id,
        label: 'flows',
        direction: 'forward',
      });
      board.layout.connectors[id] = {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
      };
    }
    const next = await cleanLayout(board, { direction: 'right', ids: [] });
    for (const edge of next.edges) {
      const a = next.layout.objects[edge.source],
        b = next.layout.objects[edge.target];
      const visual = next.layout.connectors[edge.id];
      const route = customRoute(
        { x: a.x + a.width, y: a.y + a.height / 2 },
        { x: b.x, y: b.y + b.height / 2 },
        'right',
        'left',
        visual.bendPoints ?? [],
      );
      for (let i = 1; i < route.length; i++) {
        const start = route[i - 1],
          end = route[i];
        assert.ok(start.x === end.x || start.y === end.y);
        for (const node of next.nodes.filter(
          (n) => n.id !== edge.source && n.id !== edge.target,
        )) {
          const v = next.layout.objects[node.id];
          const crosses =
            start.x === end.x
              ? start.x > v.x &&
                start.x < v.x + v.width &&
                Math.max(start.y, end.y) > v.y &&
                Math.min(start.y, end.y) < v.y + v.height
              : start.y > v.y &&
                start.y < v.y + v.height &&
                Math.max(start.x, end.x) > v.x &&
                Math.min(start.x, end.x) < v.x + v.width;
          assert.equal(
            crosses,
            false,
            'Connector must avoid intervening objects',
          );
        }
      }
    }
  });
  test('partial layout leaves outside geometry unchanged, avoids it, and resets boundary bends', async () => {
    const board = fixture();
    const outside = board.nodes[2].id;
    const next = await cleanLayout(board, {
      direction: 'right',
      ids: board.nodes.slice(0, 2).map((n) => n.id),
    });
    assert.deepEqual(
      next.layout.objects[outside],
      board.layout.objects[outside],
    );
    assert.deepEqual(next.nodes, board.nodes);
    assert.deepEqual(next.edges, board.edges);
    assert.equal(
      next.layout.connectors[board.edges[1].id].bendPoints,
      undefined,
    );
    const a = next.layout.objects[board.nodes[0].id],
      b = next.layout.objects[outside];
    assert.ok(a.y >= b.y + b.height);
  });

  test('nested group cleanup preserves all relative positions, frame sizes and manual routes', async () => {
    let board = fixture();
    const first = board.nodes[0].id,
      second = board.nodes[1].id,
      outside = board.nodes[2].id;
    const inner = randomUUID(),
      outer = randomUUID();
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [first, second],
      groupId: inner,
    });
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [inner, outside],
      groupId: outer,
    });
    const next = await cleanLayout(board, { direction: 'down', ids: [outer] });
    assert.deepEqual(next.nodes, board.nodes);
    assertRigid(board, next, [outer, inner, first, second, outside]);
    parseBoard(serializeBoard(next));
  });
  test('rejects partial contents that cannot fit and preserves the original', async () => {
    const board = fixture();
    const entries = board.nodes.splice(0, 2);
    const id = randomUUID();
    board.nodes.unshift({ id, text: 'Small', kind: 'group', entries });
    board.layout.objects[id] = defaultVisual({ x: 100, y: 100 }, 'group');
    const before = serializeBoard(board);
    await assert.rejects(
      cleanLayout(board, { direction: 'right', ids: entries.map((n) => n.id) }),
      /does not fit/,
    );
    assert.equal(serializeBoard(board), before);
  });
  test('cycles, duplicate edges, self loops, disconnected objects and nested entries remain valid', async () => {
    const board = fixture();
    for (const [source, target] of [
      [board.nodes[2].id, board.nodes[0].id],
      [board.nodes[0].id, board.nodes[0].id],
      [board.nodes[0].id, board.nodes[1].id],
    ]) {
      const id = randomUUID();
      board.edges.push({
        id,
        source,
        target,
        label: 'feedback',
        direction: 'both',
      });
      board.layout.connectors[id] = {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
      };
    }
    const isolated = randomUUID();
    board.nodes.push({ id: isolated, text: 'Isolated' });
    board.layout.objects[isolated] = defaultVisual({ x: 0, y: 0 });
    const entries = board.nodes.splice(0, 2);
    const id = randomUUID();
    board.nodes.unshift({
      id,
      text: 'Nested Group',
      kind: 'group',
      entries,
    });
    board.layout.objects[id] = defaultVisual({ x: 0, y: 0 }, 'group');
    const next = await cleanLayout(board, { direction: 'down', ids: [] });
    assert.deepEqual(next.nodes, board.nodes);
    assert.deepEqual(next.edges, board.edges);
    parseBoard(serializeBoard(next));
  });
  test('empty boards work and messages reject malformed selections and directions', async () => {
    const board = createBoard(randomUUID(), 'Empty');
    assert.deepEqual(
      await cleanLayout(board, { direction: 'right', ids: [] }),
      board,
    );
    await assert.rejects(
      cleanLayout(fixture(), { direction: 'right', ids: [randomUUID()] }),
      /unknown/,
    );
    const envelope = { type: 'intent', operationId: randomUUID(), revision: 1 };
    for (const intent of [
      { type: 'cleanLayout', direction: 'up', ids: [] },
      { type: 'cleanLayout', direction: 'right', ids: ['bad'] },
    ]) {
      assert.throws(
        () => parseClientMessage({ ...envelope, intent }),
        /Invalid layout/,
      );
    }
  });
});
