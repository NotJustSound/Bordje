import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  applyOperation,
  allObjects,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
  type Board,
} from '../board/model';
import {
  buildAiEdit,
  planningContext,
  aiEditInputSchema,
  type AiEditInput,
} from '../board/ai/ai-edits';
import { boardContext } from '../board/ai/context';
import { emptyCatalog } from '../board/legend/types';

suite('Semantic AI edits', () => {
  let board: Board;
  const catalog = emptyCatalog();
  const input = (edits: AiEditInput['edits']): AiEditInput => ({
    boardHandle: 'window:board',
    revision: 1,
    legendRevision: 'legend',
    explanation: 'One complete capability',
    edits,
  });
  setup(() => {
    board = createBoard(randomUUID(), 'Planning');
  });
  test('board comments support both schema versions, validation, undo operations, and semantic export', () => {
    for (const version of [2, 3] as const) {
      board.schemaVersion = version;
      const next = applyOperation(board, {
        type: 'setBoardComment',
        comment: 'Plan an adventure',
      });
      assert.equal(next.comment, 'Plan an adventure');
      assert.equal(parseBoard(serializeBoard(next)).schemaVersion, version);
      assert.match(
        boardContext(next, catalog, [], 'connections'),
        /Plan an adventure/,
      );
      assert.throws(
        () => parseBoard(JSON.stringify({ ...next, comment: 3 })),
        /comment/,
      );
      assert.equal(board.comment, undefined);
    }
  });
  test('places additions beside focused content, avoids occupied space, and preserves existing positions', () => {
    const focus = randomUUID(),
      blocker = randomUUID(),
      distant = randomUUID();
    for (const [id, x, y] of [
      [focus, 0, 0],
      [blocker, 240, 0],
      [distant, 4000, 0],
    ] as const) {
      board = applyOperation(board, {
        type: 'addObject',
        node: { id, text: id },
        visual: { ...defaultVisual({ x, y }), width: 160, height: 80 },
      });
    }
    const before = structuredClone(board.layout.objects);
    const proposal = buildAiEdit(
      board,
      catalog,
      input([{ type: 'addObject', id: 'new', text: 'Next step' }]),
      randomUUID,
      [focus],
    );
    const added = allObjects(proposal.candidate).find(
      (node) => node.text === 'Next step',
    )!;
    const v = proposal.candidate.layout.objects[added.id];
    assert.ok(
      v.x + v.width <= 240 || v.y >= 80 || v.y + v.height <= 0 || v.x >= 400,
    );
    assert.ok(Math.abs(v.x) < 1000);
    for (const id of [focus, blocker, distant])
      assert.deepEqual(proposal.candidate.layout.objects[id], before[id]);
    const edge = randomUUID();
    board.edges.push({
      id: edge,
      source: focus,
      target: blocker,
      label: '',
      direction: 'forward',
    });
    board.layout.connectors[edge] = {
      routing: 'straight',
      sourceSide: 'right',
      targetSide: 'left',
    };
    const relationshipFocus = buildAiEdit(
      board,
      catalog,
      input([{ type: 'addObject', id: 'new', text: 'Edge step' }]),
      randomUUID,
      [edge],
    );
    const edgeStep = allObjects(relationshipFocus.candidate).find(
      (node) => node.text === 'Edge step',
    )!;
    assert.ok(
      Math.abs(relationshipFocus.candidate.layout.objects[edgeStep.id].x) <
        1000,
    );
  });
  test('temporary references, forward group members, and relationships resolve without touching the board', () => {
    const before = serializeBoard(board);
    const proposal = buildAiEdit(
      board,
      catalog,
      input([
        {
          type: 'addGroup',
          id: 'frame',
          text: 'Scheduling',
          members: ['task', 'date'],
        },
        {
          type: 'addRelationship',
          id: 'link',
          source: 'task',
          target: 'date',
          label: 'Due',
          direction: 'forward',
        },
        {
          type: 'addObject',
          id: 'task',
          text: 'Task',
          comment: 'A unit of work',
        },
        { type: 'addObject', id: 'date', text: 'Date' },
        { type: 'setBoardComment', comment: 'Schedule work' },
      ]),
      randomUUID,
    );
    assert.equal(serializeBoard(board), before);
    const frame = proposal.candidate.nodes[0];
    assert.equal(frame.kind, 'group');
    assert.equal(frame.entries?.length, 2);
    assert.equal(proposal.candidate.edges[0].source, frame.entries![0].id);
    assert.equal(
      proposal.changes.filter((c) => c.action === 'added').length,
      4,
    );
    assert.equal(
      planningContext(proposal.candidate, catalog).identities.get('n1'),
      frame.id,
    );
    assert.equal(
      'layout' in planningContext(proposal.candidate, catalog),
      false,
    );
    parseBoard(serializeBoard(proposal.candidate));
  });
  test('renames, comments, types, reconnections, membership, and deletions preserve unrelated fields', () => {
    const a = randomUUID(),
      b = randomUUID(),
      edge = randomUUID();
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: a, text: 'Old', file: 'src/example.ts', custom: 42 },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: b, text: 'Target' },
      visual: defaultVisual({ x: 300, y: 0 }),
    });
    board = applyOperation(board, {
      type: 'addConnector',
      edge: { id: edge, source: a, target: b, label: '', direction: 'forward' },
      visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
    });
    const proposal = buildAiEdit(
      board,
      catalog,
      input([
        {
          type: 'updateObject',
          id: a,
          changes: { text: 'New', comment: 'Details' },
        },
        { type: 'addGroup', id: 'group', text: 'Frame', members: [a] },
        { type: 'setMembership', id: a, parentId: null },
        {
          type: 'updateRelationship',
          id: edge,
          changes: {
            source: b,
            target: a,
            label: 'Updated',
            direction: 'both',
          },
        },
        { type: 'delete', ids: [b] },
      ]),
      randomUUID,
    );
    assert.equal(proposal.candidate.edges.length, 0);
    assert.ok(
      proposal.changes.some((c) => c.id === edge && c.action === 'removed'),
    );
    const node = allObjects(proposal.candidate).find((n) => n.id === a)!;
    assert.equal(node.file, 'src/example.ts');
    assert.equal(node.custom, 42);
    assert.deepEqual(
      proposal.candidate.layout.objects[a],
      board.layout.objects[a],
    );
    assert.equal(node.comment, 'Details');
  });
  test('assigns existing ordinary and Group types without changing catalog or ordinary geometry', () => {
    const typed = {
      schemaVersion: 1 as const,
      types: [
        {
          id: 'task',
          name: 'Task',
          description: '',
          style: {
            shape: 'rectangle' as const,
            fill: '#336699',
            width: 160,
            height: 100,
          },
        },
        {
          id: 'frame',
          name: 'Frame',
          description: '',
          style: {
            shape: 'group' as const,
            fill: '#336699',
            width: 480,
            height: 320,
          },
        },
      ],
    };
    const original = JSON.stringify(typed);
    const proposal = buildAiEdit(
      board,
      typed,
      input([
        { type: 'addObject', id: 'a', text: 'A', typeId: 'task' },
        { type: 'addGroup', id: 'g', text: 'G', members: ['a'] },
        { type: 'setType', id: 'g', typeId: 'frame' },
      ]),
      randomUUID,
    );
    const group = proposal.candidate.nodes[0];
    assert.equal(group.typeId, 'frame');
    assert.equal(group.kind, 'group');
    assert.equal(
      proposal.candidate.layout.objects[group.entries![0].id].width,
      160,
    );
    assert.equal(proposal.candidate.schemaVersion, 3);
    assert.equal(JSON.stringify(typed), original);
    assert.throws(
      () =>
        buildAiEdit(
          board,
          typed,
          input([
            { type: 'addObject', id: 'a', text: 'A' },
            { type: 'setType', id: 'a', typeId: 'frame' },
          ]),
          randomUUID,
        ),
      /Group types/,
    );
  });
  test('rejects cycles, unknown references, unsupported edits, duplicate references and no-ops', () => {
    for (const edits of [
      [{ type: 'addObject', id: 'a', text: 'A', file: '../secret.ts' }],
      [{ type: 'setFile', id: 'a', file: 'src/secret.ts' }],
      [{ type: 'updateObject', id: 'unknown', changes: { text: 'oops' } }],
      [{ type: 'addGroup', id: 'frame', text: '', members: ['frame'] }],
      [
        { type: 'addObject', id: 'a', text: 'A' },
        { type: 'addObject', id: 'a', text: 'B' },
      ],
      [
        { type: 'setBoardComment', comment: '' },
        { type: 'setBoardComment', comment: '' },
        { type: 'delete', ids: ['unknown'] },
      ],
    ])
      assert.throws(() =>
        buildAiEdit(
          board,
          catalog,
          { ...input([]), edits } as AiEditInput,
          randomUUID,
        ),
      );
    assert.throws(() =>
      aiEditInputSchema.parse({ ...input([]), arbitrary: true }),
    );
  });
  test('unrelated manually resized frames stay fixed and new nested frames fit their members', () => {
    const original = randomUUID(),
      member = randomUUID();
    board = applyOperation(board, {
      type: 'addObject',
      node: {
        id: original,
        text: 'Existing frame',
        kind: 'group',
        entries: [],
      },
      visual: defaultVisual({ x: 0, y: 0 }, 'group'),
    });
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: member, text: 'Existing member' },
      visual: defaultVisual({ x: 40, y: 40 }),
    });
    board.layout.objects[original].width = 80;
    const before = structuredClone(board.layout.objects[original]);
    const proposal = buildAiEdit(
      board,
      catalog,
      input([
        { type: 'addGroup', id: 'outer', text: 'Outer', members: ['inner'] },
        { type: 'addGroup', id: 'inner', text: 'Inner', members: ['new'] },
        { type: 'addObject', id: 'new', text: 'New' },
      ]),
      randomUUID,
    );
    assert.deepEqual(proposal.candidate.layout.objects[original], before);
    const outer = proposal.candidate.nodes.find((n) => n.text === 'Outer')!;
    const inner = outer.entries![0];
    const a = proposal.candidate.layout.objects[outer.id],
      b = proposal.candidate.layout.objects[inner.id];
    assert.equal(a.x, b.x - 20);
    assert.equal(a.width, b.width + 40);
    parseBoard(serializeBoard(proposal.candidate));
  });
  test('does not impose object-count limits on a coherent edit', () => {
    const proposal = buildAiEdit(
      board,
      catalog,
      input(
        Array.from({ length: 12 }, (_, i) => ({
          type: 'addObject' as const,
          id: `part${i}`,
          text: `Part ${i}`,
        })),
      ),
      randomUUID,
    );
    assert.equal(proposal.candidate.nodes.length, 12);
  });
});
