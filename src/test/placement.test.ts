import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  allObjects,
  createBoard,
  defaultVisual,
  applyOperation,
  type Board,
} from '../board/model';
import {
  boxesOverlap,
  chooseConnectionSides,
  connectionSides,
  inspectPlacement,
  placeNear,
} from '../board/layout/placement';
import {
  buildAiEdit,
  planningContext,
  type AiEditInput,
} from '../board/ai/ai-edits';
import { emptyCatalog } from '../board/legend/types';

suite('Incremental AI placement', () => {
  let board: Board;
  const add = (
    text: string,
    x: number,
    y: number,
    width = 200,
    height = 120,
  ) => {
    const id = randomUUID();
    board.nodes.push({ id, text });
    board.layout.objects[id] = { ...defaultVisual({ x, y }), width, height };
    return id;
  };
  const build = (edits: AiEditInput['edits']) =>
    buildAiEdit(
      board,
      emptyCatalog(),
      {
        boardHandle: 'window:board',
        revision: 1,
        legendRevision: 'legend',
        explanation: 'Extend the diagram',
        edits,
      },
      randomUUID,
    ).candidate;
  setup(() => {
    board = createBoard(randomUUID(), 'Placement');
  });
  test('new spaced objects centre-align in all directions with unequal dimensions', () => {
    const anchor = add('Anchor', 100, 200, 300, 160);
    for (const mode of ['spaced', 'row', 'column'] as const)
      for (const side of ['left', 'right', 'top', 'bottom'] as const) {
        const horizontal = side === 'left' || side === 'right';
        if (mode === 'row' && !horizontal) continue;
        if (mode === 'column' && horizontal) continue;
        const point = placeNear(
          board,
          anchor,
          { width: 140, height: 60 },
          { mode, side },
        );
        if (horizontal) assert.equal(point.y + 30, 280);
        else assert.equal(point.x + 70, 250);
      }
  });
  test('clear established edge alignment takes precedence over the centre default', () => {
    add('Top aligned peer', -400, 200, 200, 80);
    const anchor = add('Anchor', 100, 200, 300, 160);
    const point = placeNear(
      board,
      anchor,
      { width: 140, height: 60 },
      { mode: 'row', side: 'right' },
    );
    assert.equal(point.y, 200);
  });
  test('automatic ports follow the dominant centre displacement in every quadrant', () => {
    const anchor = add('Anchor', 0, 0, 300, 80);
    for (const [dx, dy, sourceSide, targetSide] of [
      [-70, 300, 'bottom', 'top'],
      [70, -300, 'top', 'bottom'],
      [-300, 70, 'left', 'right'],
      [300, -70, 'right', 'left'],
      [300, 300, 'right', 'left'],
    ] as const) {
      const target = add('Target', 150 + dx - 50, 40 + dy - 120, 100, 240);
      const expected = { sourceSide, targetSide };
      assert.deepEqual(
        connectionSides(
          board.layout.objects[anchor],
          board.layout.objects[target],
        ),
        expected,
      );
      assert.deepEqual(chooseConnectionSides(board, anchor, target), expected);
      board.nodes.pop();
      delete board.layout.objects[target];
    }
  });
  test('chooses a clear side of the middle of a hugged column, keeping existing geometry fixed', () => {
    add('Top', 0, 0);
    const middle = add('Middle', 0, 120);
    add('Bottom', 0, 240);
    const before = structuredClone(board);
    const point = placeNear(board, middle, { width: 200, height: 120 });
    assert.ok(point.x >= 200 || point.x <= -200);
    for (const n of board.nodes)
      assert.equal(
        boxesOverlap(
          { ...point, width: 200, height: 120 },
          board.layout.objects[n.id],
        ),
        false,
      );
    assert.deepEqual(board, before);
  });
  test('uses nearby spacing only and distinguishes occupied ports from placement blockers', () => {
    const a = add('A', 0, 0),
      b = add('B', 260, 0);
    const edge = randomUUID();
    board.edges.push({
      id: edge,
      source: a,
      target: b,
      label: '',
      direction: 'forward',
    });
    board.layout.connectors[edge] = {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
    };
    const [details] = inspectPlacement(board, [a], { width: 200, height: 120 });
    assert.equal(details.spacing.horizontal, 60);
    assert.deepEqual(details.sides.right.connected, [edge]);
    assert.deepEqual(details.sides.right.blockedBy, [b]);
    assert.deepEqual(details.sides.left.blockedBy, []);
    assert.equal('layout' in planningContext(board, emptyCatalog()), false);
    assert.equal(
      planningContext(board, emptyCatalog()).relationships[0].sourceSide,
      undefined,
    );
    assert.throws(() => inspectPlacement(board, []));
    assert.throws(() => inspectPlacement(board, [a, a]));
    assert.throws(() =>
      inspectPlacement(board, [a], { width: Infinity, height: 120 }),
    );
  });
  test('checks full rectangles for differently sized blockers and new objects', () => {
    const a = add('A', 0, 0);
    const b = add('Wide blocker', 300, 1, 600, 250);
    const point = placeNear(
      board,
      a,
      { ...board.layout.objects[a], width: 350, height: 200 },
      { side: 'right' },
    );
    assert.equal(
      boxesOverlap(
        { ...point, width: 350, height: 200 },
        board.layout.objects[b],
        20,
      ),
      false,
    );
    assert.notEqual(point.y, 0);
  });
  test('connects diagonal members of hugged columns through their facing horizontal ports', () => {
    const healthSystem = add('HealthSystem', 140, 720),
      health = add('Health', 140, 840, 200, 80),
      damage = add('Damage', 140, 920.19, 200, 80),
      baseHealth = add('BaseHealth', 500, 1000.19, 200, 80),
      maxHealth = add('MaxHealth', 500, 1080.19, 200, 80),
      maxDamage = add('MaxDamage', 500, 1160.19, 200, 80);
    for (const ids of [
      [healthSystem, health, damage],
      [baseHealth, maxHealth, maxDamage],
    ])
      board = applyOperation(board, {
        type: 'createGroup',
        ids,
        groupId: randomUUID(),
      });
    const next = build([
      {
        type: 'addRelationship',
        id: 'cap',
        source: maxHealth,
        target: health,
        label: 'Caps',
        direction: 'forward',
      },
    ]);
    const edge = next.edges[0];
    assert.equal(next.layout.connectors[edge.id].sourceSide, 'left');
    assert.equal(next.layout.connectors[edge.id].targetSide, 'right');
    assert.deepEqual(next.layout.objects, board.layout.objects);
    const [details] = inspectPlacement(board, [maxHealth], {
      width: 40,
      height: 40,
    });
    assert.deepEqual(details.sides.bottom.connectorBlockedBy, [maxDamage]);
    assert.deepEqual(details.sides.top.connectorBlockedBy, [baseHealth]);
    assert.deepEqual(details.sides.left.connectorBlockedBy, []);
  });
  test('distinguishes a clear connector port from a blocked new-object slot', () => {
    const a = add('A', 0, 0),
      b = add('B', 260, 0);
    const [details] = inspectPlacement(board, [a]);
    assert.deepEqual(details.sides.right.blockedBy, [b]);
    assert.deepEqual(details.sides.right.connectorBlockedBy, []);
    assert.deepEqual(chooseConnectionSides(board, a, b), {
      sourceSide: 'right',
      targetSide: 'left',
    });
  });
  test('can use the same clear side at both ends of a hugged relationship', () => {
    const a = add('A', 0, 0),
      b = add('B', 0, 120);
    assert.deepEqual(chooseConnectionSides(board, a, b), {
      sourceSide: 'right',
      targetSide: 'right',
    });
    assert.deepEqual(chooseConnectionSides(board, b, a), {
      sourceSide: 'right',
      targetSide: 'right',
    });
  });
  test('checks endpoint clearance after later hugging insertions and preserves label-only manual routes', () => {
    const a = add('A', 0, 0),
      b = add('B', 0, 320);
    const next = build([
      {
        type: 'addRelationship',
        id: 'ab',
        source: a,
        target: b,
        label: '',
        direction: 'forward',
      },
      {
        type: 'addObject',
        id: 'hug',
        text: 'Hugged',
        placement: { anchor: a, mode: 'hug', side: 'bottom' },
      },
    ]);
    assert.notEqual(
      next.layout.connectors[next.edges[0].id].sourceSide,
      'bottom',
    );
    board = next;
    const edge = next.edges[0].id;
    board.layout.connectors[edge] = {
      routing: 'elbow',
      sourceSide: 'left',
      targetSide: 'left',
      bendPoints: [{ x: -100, y: 180 }],
    };
    const updated = build([
      { type: 'updateRelationship', id: edge, changes: { label: 'Renamed' } },
    ]);
    assert.deepEqual(
      updated.layout.connectors[edge],
      board.layout.connectors[edge],
    );
  });
  test('retargeted AI relationships recalculate ports and discard obsolete bends', () => {
    const a = add('A', 0, 0),
      b = add('B', 400, 0),
      c = add('C', 0, 400);
    board = build([
      {
        type: 'addRelationship',
        id: 'ab',
        source: a,
        target: b,
        label: '',
        direction: 'forward',
      },
    ]);
    const edge = board.edges[0].id;
    board.layout.connectors[edge].routing = 'straight';
    board.layout.connectors[edge].bendPoints = [{ x: 250, y: 60 }];
    const next = build([
      { type: 'updateRelationship', id: edge, changes: { target: c } },
    ]);
    assert.deepEqual(next.layout.connectors[edge], {
      routing: 'elbow',
      colourMode: 'source',
      sourceSide: 'bottom',
      targetSide: 'top',
      bendOrigin: 'automatic',
    });
  });
  test('row and column intentions retain alignment and geometry-derived connector sides', () => {
    const a = add('A', 0, 0);
    const next = build([
      {
        type: 'addObject',
        id: 'b',
        text: 'B',
        placement: { anchor: a, mode: 'column' },
      },
      {
        type: 'addRelationship',
        id: 'ab',
        source: a,
        target: 'b',
        label: '',
        direction: 'forward',
      },
    ]);
    const b = next.nodes.find((n) => n.text === 'B')!;
    assert.equal(next.layout.objects[b.id].x, 20);
    assert.ok(next.layout.objects[b.id].y > 120);
    assert.equal(next.layout.connectors[next.edges[0].id].sourceSide, 'bottom');
    assert.equal(next.layout.connectors[next.edges[0].id].targetSide, 'top');
    assert.deepEqual(
      connectionSides(next.layout.objects[b.id], next.layout.objects[a]),
      { sourceSide: 'top', targetSide: 'bottom' },
    );
  });
  test('implicit additions continue a hugged column and inside additions append to its tail', () => {
    const a = add('A', 40, 40),
      b = add('B', 40, 160);
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [a, b],
      groupId: randomUUID(),
    });
    const frame = board.nodes[0];
    for (const placement of [
      { anchor: a },
      { anchor: frame.id, mode: 'inside' as const },
    ]) {
      const next = build([
        { type: 'addObject', id: 'new', text: 'New', placement },
      ]);
      const n = allObjects(next).find((n) => n.text === 'New')!;
      assert.equal(next.layout.objects[n.id].x, 40);
      assert.equal(
        next.layout.objects[n.id].y,
        placement.mode === 'inside' ? 280 : 160,
      );
      assert.equal(next.nodes[0].entries?.length, 3);
    }
  });
  test('implicit additions follow a spaced column while explicit placement takes precedence', () => {
    add('A', 0, 0);
    const b = add('B', 0, 200);
    const next = build([
      { type: 'addObject', id: 'new', text: 'New', placement: { anchor: b } },
    ]);
    const n = next.nodes.find((n) => n.text === 'New')!;
    assert.equal(next.layout.objects[n.id].x, 20);
    assert.equal(next.layout.objects[n.id].y, 400);
    const explicit = build([
      {
        type: 'addObject',
        id: 'new',
        text: 'New',
        placement: { anchor: b, mode: 'spaced', side: 'right' },
      },
    ]);
    assert.ok(
      explicit.layout.objects[explicit.nodes.find((n) => n.text === 'New')!.id]
        .x > 200,
    );
  });
  test('column placement retains a shared centre for unequal widths', () => {
    add('Wide', 0, 0, 300, 120);
    const anchor = add('Narrow', 50, 200, 200, 120);
    const next = build([
      {
        type: 'addObject',
        id: 'new',
        text: 'New',
        width: 100,
        placement: { anchor },
      },
    ]);
    const n = next.nodes.find((n) => n.text === 'New')!;
    assert.equal(next.layout.objects[n.id].x, 100);
    assert.equal(next.layout.objects[n.id].y, 400);
  });
  test('flow inference keeps new predecessors upstream and follows leftward flow', () => {
    const a = add('A', 400, 0),
      b = add('B', 0, 0);
    board = build([
      {
        type: 'addRelationship',
        id: 'flow',
        source: a,
        target: b,
        label: '',
        direction: 'forward',
      },
    ]);
    const next = build([
      { type: 'addObject', id: 'new', text: 'Predecessor' },
      {
        type: 'addRelationship',
        id: 'before',
        source: 'new',
        target: a,
        label: '',
        direction: 'forward',
      },
    ]);
    const n = next.nodes.find((n) => n.text === 'Predecessor')!;
    assert.equal(next.layout.objects[n.id].y, 15);
    assert.ok(next.layout.objects[n.id].x > 400);
  });
  test('AI edits clear obsolete detours when the new facing route fits', () => {
    const source = add('A', 0, 0),
      target = add('B', 900, 0);
    add('Blocker', 480, 0);
    board = build([
      {
        type: 'addRelationship',
        id: 'ab',
        source,
        target,
        label: '',
        direction: 'forward',
      },
    ]);
    const edge = board.edges[0].id;
    assert.ok(board.layout.connectors[edge].bendPoints?.length);
    const next = build([
      {
        type: 'updateObject',
        id: target,
        changes: { position: { x: 260, y: 100 } },
      },
    ]);
    const route = next.layout.connectors[edge];
    assert.equal(route.sourceSide, 'right');
    assert.equal(route.targetSide, 'left');
    assert.equal(Object.hasOwn(route, 'bendPoints'), false);
  });
  test('moving an automatically routed endpoint recalculates ports', () => {
    const a = add('A', 0, 0),
      b = add('B', 400, 0);
    board = build([
      {
        type: 'addRelationship',
        id: 'ab',
        source: a,
        target: b,
        label: '',
        direction: 'forward',
      },
    ]);
    const next = build([
      { type: 'updateObject', id: b, changes: { position: { x: 0, y: 400 } } },
    ]);
    assert.equal(next.layout.connectors[next.edges[0].id].sourceSide, 'bottom');
    assert.equal(next.layout.connectors[next.edges[0].id].targetSide, 'top');
  });
  test('hugging inserts into a sequence and shifts its continuation without ELK or extra connectors', () => {
    const a = add('A', 0, 0),
      b = add('B', 0, 120),
      c = add('C', 0, 240);
    const next = build([
      {
        type: 'addObject',
        id: 'new',
        text: 'Inserted',
        placement: { anchor: a, mode: 'hug', side: 'bottom' },
      },
    ]);
    const inserted = next.nodes.find((n) => n.text === 'Inserted')!;
    assert.equal(next.layout.objects[inserted.id].y, 120);
    assert.equal(next.layout.objects[b].y, 210);
    assert.equal(next.layout.objects[c].y, 330);
    assert.equal(next.edges.length, 0);
    assert.equal(board.layout.objects[b].y, 120);
  });
  test('hugging nested frame members retains membership and surrounding structure', () => {
    const a = add('A', 40, 40),
      b = add('B', 40, 160);
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [a, b],
      groupId: randomUUID(),
    });
    const frame = board.nodes.find((n) => n.kind === 'group')!;
    const next = build([
      {
        type: 'addObject',
        id: 'new',
        text: 'Inserted',
        placement: { anchor: a, mode: 'hug', side: 'bottom' },
      },
    ]);
    const group = allObjects(next).find((n) => n.id === frame.id)!;
    assert.equal(group.entries?.length, 3);
    assert.equal(next.layout.objects[b].y, 250);
    assert.equal(next.layout.objects[a].x, 40);
  });
  test('rejects hugging reflow that collides with unrelated objects without mutating input', () => {
    const a = add('A', 0, 0);
    add('B', 0, 120);
    add('Unrelated', 20, 300);
    const before = structuredClone(board);
    assert.throws(
      () =>
        build([
          {
            type: 'addObject',
            id: 'new',
            text: 'Inserted',
            placement: { anchor: a, mode: 'hug', side: 'bottom' },
          },
        ]),
      /overlap/,
    );
    assert.deepEqual(board, before);
  });
  test('resolves forward placement anchors and rejects cyclic and missing intentions atomically', () => {
    const next = build([
      {
        type: 'addObject',
        id: 'b',
        text: 'B',
        placement: { anchor: 'a', mode: 'row' },
      },
      { type: 'addObject', id: 'a', text: 'A' },
    ]);
    const a = next.nodes.find((n) => n.text === 'A')!,
      b = next.nodes.find((n) => n.text === 'B')!;
    assert.equal(next.layout.objects[a.id].y, next.layout.objects[b.id].y);
    assert.ok(next.layout.objects[b.id].x > next.layout.objects[a.id].x);
    assert.throws(
      () =>
        build([
          { type: 'addObject', id: 'a', text: 'A', placement: { anchor: 'b' } },
          { type: 'addObject', id: 'b', text: 'B', placement: { anchor: 'a' } },
        ]),
      /cycle/,
    );
    assert.throws(
      () =>
        build([
          {
            type: 'addObject',
            id: 'a',
            text: 'A',
            placement: { anchor: 'missing' },
          },
        ]),
      /anchor/,
    );
    assert.equal(board.nodes.length, 0);
  });
  test('row placement stays aligned when both adjacent slots are occupied', () => {
    const anchor = add('Middle', 0, 0);
    add('Left', -320, 0);
    add('Right', 320, 0);
    const point = placeNear(
      board,
      anchor,
      { width: 200, height: 120 },
      { mode: 'row' },
    );
    assert.equal(point.y, 0);
    assert.ok(point.x >= 640 || point.x <= -640);
    assert.throws(
      () =>
        placeNear(
          board,
          anchor,
          { width: 200, height: 120 },
          { mode: 'row', side: 'top' },
        ),
      /horizontal/,
    );
  });
  test('automatic hugging preserves the existing horizontal arrangement', () => {
    const anchor = add('A', 0, 0);
    add('B', 200, 0);
    const next = build([
      {
        type: 'addObject',
        id: 'new',
        text: 'New',
        placement: { anchor, mode: 'hug' },
      },
    ]);
    const n = next.nodes.find((n) => n.text === 'New')!;
    assert.equal(next.layout.objects[n.id].y, 0);
  });
  test('hugging checks a new object even when its position matches its temporary origin', () => {
    const anchor = add('Anchor', 200, 0);
    add('Blocker', 40, 20);
    assert.throws(
      () =>
        build([
          {
            type: 'addObject',
            id: 'new',
            text: 'New',
            placement: { anchor, mode: 'hug', side: 'left' },
          },
        ]),
      /overlap/,
    );
  });
  test('spaced additions retain and grow an existing Group', () => {
    const anchor = add('Member', 40, 60),
      frame = randomUUID();
    board.nodes = [
      {
        id: frame,
        text: 'Existing Group',
        kind: 'group',
        entries: board.nodes,
      },
    ];
    board.layout.objects[frame] = defaultVisual({ x: 0, y: 0 }, 'group');
    const next = build([
      {
        type: 'addObject',
        id: 'new',
        text: 'Next',
        placement: { anchor, side: 'right' },
      },
    ]);
    const group = next.nodes[0],
      n = group.entries!.find((n) => n.text === 'Next')!;
    assert.equal(group.id, frame);
    assert.equal(group.entries!.length, 2);
    assert.ok(
      next.layout.objects[frame].x + next.layout.objects[frame].width >=
        next.layout.objects[n.id].x + next.layout.objects[n.id].width + 20,
    );
  });
  test('inside placement fits the Group and keeps unrelated objects fixed', () => {
    const frame = randomUUID();
    board.nodes.push({ id: frame, text: 'Frame', kind: 'group', entries: [] });
    board.layout.objects[frame] = defaultVisual({ x: 0, y: 0 }, 'group');
    const distant = add('Distant', 1200, 0);
    const next = build([
      {
        type: 'addObject',
        id: 'new',
        text: 'Member',
        placement: { anchor: frame, mode: 'inside' },
      },
    ]);
    assert.equal(
      next.nodes.find((n) => n.id === frame)?.entries?.[0].text,
      'Member',
    );
    assert.deepEqual(
      next.layout.objects[distant],
      board.layout.objects[distant],
    );
  });
});
