import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createBoard, defaultVisual, type Board } from '../board/model';
import { buildAiEdit, type AiEditInput } from '../board/ai/ai-edits';
import { boardContext, contextSnapshot } from '../board/ai/context';
import { emptyCatalog } from '../board/legend/types';

suite('Spatial AI edits', () => {
  let board: Board;
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID();
  setup(() => {
    board = createBoard(randomUUID(), 'Geometry');
    board.nodes = [
      { id: a, text: 'A' },
      { id: b, text: 'B' },
      { id: c, text: 'C' },
    ];
    for (const [i, id] of [a, b, c].entries())
      board.layout.objects[id] = {
        ...defaultVisual({ x: i * 400, y: 0 }),
        width: 160,
        height: 80,
      };
  });
  const build = (
    edits: AiEditInput['edits'],
    scope: Partial<Pick<AiEditInput, 'preserve' | 'movable'>> = {},
  ) =>
    buildAiEdit(
      board,
      emptyCatalog(),
      {
        boardHandle: 'test',
        revision: 1,
        legendRevision: 'legend',
        explanation: 'Edit the drawing',
        edits,
        ...scope,
      },
      randomUUID,
    );

  test('exports type defaults once with independent dimension overrides and explicit untyped bounds', () => {
    const catalog = {
      schemaVersion: 1 as const,
      types: [
        {
          id: 'Task',
          name: 'Task',
          description: 'Step',
          style: {
            shape: 'rounded' as const,
            fill: '#336699',
            width: 160,
            height: 80,
          },
        },
      ],
    };
    board.nodes[0].typeId = 'Task';
    board.nodes[1].typeId = 'Task';
    board.layout.objects[b].width = 200;
    const snapshot = contextSnapshot(board, catalog, [], 'connections');
    assert.deepEqual(snapshot.nodes[0].pos, [0, 0]);
    assert.equal(snapshot.nodes[0].w, undefined);
    assert.equal(snapshot.nodes[0].h, undefined);
    assert.equal(snapshot.nodes[1].w, 200);
    assert.equal(snapshot.nodes[1].h, undefined);
    assert.equal(snapshot.nodes[2].h, 80);
    const text = boardContext(board, catalog, [], 'connections');
    assert.match(text, /size: \[160,80\]/);
    assert.match(text, /pos: \[400,0\], w: 200/);
    const semantic = boardContext(board, catalog, [], 'connections', {
      includeGeometry: false,
      includePorts: false,
    });
    assert.doesNotMatch(semantic, /pos:|size:| w:| h:/);
  });

  test('moves existing anchors before forward relative additions and keeps unrelated bounds fixed', () => {
    const result = build(
      [
        {
          type: 'addObject',
          id: 'child',
          text: 'Child',
          width: 120,
          height: 60,
          placement: { anchor: a, mode: 'row', side: 'right', gap: 50 },
        },
        {
          type: 'updateObject',
          id: a,
          changes: { position: { x: -400, y: 200 }, width: 180 },
        },
      ],
      { movable: [a], preserve: [b, c] },
    );
    const child = result.candidate.nodes.find((n) => n.text === 'Child')!;
    assert.equal(result.candidate.layout.objects[child.id].x, -170);
    assert.equal(result.candidate.layout.objects[child.id].y, 210);
    assert.equal(
      result.candidate.layout.objects[child.id].y + 60 / 2,
      result.candidate.layout.objects[a].y + 80 / 2,
    );
    assert.deepEqual(
      result.candidate.layout.objects[b],
      board.layout.objects[b],
    );
    assert.equal(board.layout.objects[a].x, 0);
  });
  test('explicit spacing can be smaller than the default clearance without shifting existing objects', () => {
    for (const gap of [0, 10, 40]) {
      const result = build([
        {
          type: 'addObject',
          id: 'near',
          text: 'Near',
          width: 80,
          height: 80,
          placement: { anchor: a, mode: 'row', side: 'right', gap },
        },
      ]);
      const node = result.candidate.nodes.find((n) => n.text === 'Near')!;
      assert.equal(result.candidate.layout.objects[node.id].x, 160 + gap);
      assert.deepEqual(
        result.candidate.layout.objects[a],
        board.layout.objects[a],
      );
    }
  });

  test('checks overlap, conflicting placement and implicit hugging movement atomically', () => {
    const before = structuredClone(board);
    assert.throws(
      () =>
        build([
          {
            type: 'updateObject',
            id: a,
            changes: { position: { x: 400, y: 0 } },
          },
        ]),
      /overlap/,
    );
    assert.throws(
      () =>
        build([
          {
            type: 'addObject',
            id: 'bad',
            text: 'Bad',
            position: { x: 0, y: 200 },
            placement: { anchor: a },
          },
        ]),
      /position or placement/,
    );
    assert.throws(
      () =>
        build(
          [
            {
              type: 'updateObject',
              id: a,
              changes: { position: { x: 0, y: 200 } },
            },
          ],
          { preserve: [a] },
        ),
      /preserved/,
    );
    assert.throws(
      () =>
        build(
          [
            {
              type: 'updateObject',
              id: a,
              changes: { position: { x: 0, y: 200 } },
            },
          ],
          { movable: [] },
        ),
      /movable/,
    );
    board.layout.objects[b].x = 160;
    assert.throws(
      () =>
        build(
          [
            {
              type: 'addObject',
              id: 'hug',
              text: 'Hug',
              placement: { anchor: a, mode: 'hug', side: 'right' },
            },
          ],
          { preserve: [b] },
        ),
      /preserved/,
    );
    board = before;
    assert.deepEqual(board, before);
  });

  test('moves Group descendants together while preserving membership and rejects undersized frames', () => {
    const group = randomUUID();
    board.nodes = [
      { id: group, text: 'Group', kind: 'group', entries: [board.nodes[0]] },
      ...board.nodes.slice(1),
    ];
    board.layout.objects[group] = {
      ...defaultVisual({ x: -20, y: -20 }, 'group'),
      width: 200,
      height: 120,
    };
    const result = build(
      [
        {
          type: 'updateObject',
          id: group,
          changes: { position: { x: -20, y: 180 } },
        },
      ],
      { movable: [group], preserve: [b, c] },
    );
    assert.equal(result.candidate.layout.objects[a].y, 200);
    assert.equal(result.candidate.nodes[0].entries![0].id, a);
    assert.throws(
      () =>
        build([{ type: 'updateObject', id: group, changes: { width: 40 } }]),
      /fit/,
    );
    assert.throws(
      () =>
        build(
          [
            {
              type: 'updateObject',
              id: group,
              changes: { position: { x: -20, y: 180 } },
            },
          ],
          { preserve: [a] },
        ),
      /preserved/,
    );
    board.layout.objects[group].width = 40;
    const comment = build(
      [{ type: 'updateObject', id: a, changes: { comment: 'Only a note' } }],
      { preserve: [group] },
    );
    assert.equal(comment.candidate.layout.objects[group].width, 40);
  });

  test('explicit ports constrain routing and attachment-only changes appear in the diff', () => {
    const result = build([
      {
        type: 'addRelationship',
        id: 'edge',
        source: a,
        target: b,
        label: '',
        direction: 'forward',
        sourceSide: 'bottom',
        targetSide: 'bottom',
      },
    ]);
    board = result.candidate;
    const edge = board.edges[0].id;
    assert.equal(board.layout.connectors[edge].sourceSide, 'bottom');
    assert.match(
      boardContext(board, emptyCatalog(), [], 'connections'),
      /ports: \["S","S"\]/,
    );
    const next = build([
      {
        type: 'updateRelationship',
        id: edge,
        changes: { sourceSide: 'top', targetSide: 'top' },
      },
    ]);
    assert.equal(next.candidate.layout.connectors[edge].sourceSide, 'top');
    assert.ok(
      next.changes.some(
        (change) => change.id === edge && change.action === 'updated',
      ),
    );
    const oldRoute = structuredClone(next.candidate.layout.connectors[edge]);
    board = next.candidate;
    const rename = build([
      { type: 'updateRelationship', id: edge, changes: { label: 'Depends' } },
    ]);
    assert.deepEqual(rename.candidate.layout.connectors[edge], oldRoute);
  });

  test('reroutes only incident connections after movement and retains requested port constraints', () => {
    board = build([
      {
        type: 'addRelationship',
        id: 'ab',
        source: a,
        target: b,
        label: '',
        direction: 'forward',
      },
      {
        type: 'addRelationship',
        id: 'bc',
        source: b,
        target: c,
        label: '',
        direction: 'forward',
      },
    ]).candidate;
    const [ab, bc] = board.edges;
    // A clear automatic elbow can move without changing its stored visual.
    // Start with saved bends so the incident route has a change to report.
    board.layout.connectors[ab.id].bendPoints = [{ x: 280, y: 40 }];
    const unrelated = structuredClone(board.layout.connectors[bc.id]);
    const next = build([
      { type: 'updateObject', id: a, changes: { position: { x: 0, y: 200 } } },
    ]);
    assert.deepEqual(next.candidate.layout.connectors[bc.id], unrelated);
    assert.equal(next.candidate.layout.connectors[ab.id].bendPoints, undefined);
    assert.ok(next.changes.some((change) => change.id === ab.id));
  });
  test('a complex batch can hug new Group members with forward relationships to deferred objects', () => {
    const result = build([
      {
        type: 'addObject',
        id: 'first',
        text: 'First',
        position: { x: 0, y: 400 },
      },
      {
        type: 'addObject',
        id: 'second',
        text: 'Second',
        placement: { anchor: 'first', mode: 'hug', side: 'bottom' },
      },
      {
        type: 'addGroup',
        id: 'frame',
        text: 'Frame',
        members: ['first', 'second', 'third'],
      },
      {
        type: 'addObject',
        id: 'third',
        text: 'Third',
        placement: { anchor: 'second', mode: 'hug', side: 'bottom' },
      },
      {
        type: 'addRelationship',
        id: 'future',
        source: 'second',
        target: 'third',
        label: '',
        direction: 'forward',
      },
    ]);
    const group = result.candidate.nodes.find((n) => n.text === 'Frame')!;
    assert.equal(group.entries!.length, 3);
    const positions = group
      .entries!.map((n) => result.candidate.layout.objects[n.id].y)
      .sort((a, b) => a - b);
    assert.deepEqual(positions, [400, 490, 580]);
    assert.equal(result.candidate.edges.length, 1);
  });
});
