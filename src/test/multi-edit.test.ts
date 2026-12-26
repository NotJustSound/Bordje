import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  applyOperation,
  applyOperations,
  createBoard,
  defaultVisual,
  type Operation,
} from '../board/model';
import { selectionOperations } from '../board/editing/multi-edit';
import { parseClientMessage } from '../board/protocol/messages';
import { emptyCatalog } from '../board/legend/types';

suite('Selection property edits', () => {
  test('validates allowed changes and rejects file, type-style and target injection', () => {
    const id = randomUUID();
    const message = (edit: unknown, ids: string[] = [id]) => ({
      type: 'intent',
      operationId: randomUUID(),
      revision: 1,
      intent: { type: 'editSelection', ids, edit },
    });
    for (const edit of [
      { type: 'setFile', file: 'source.ts' },
      {
        type: 'setType',
        typeId: 'injected',
        visual: defaultVisual({ x: 0, y: 0 }),
      },
      { type: 'updateObject', changes: { file: 'source.ts' } },
      { type: 'delete' },
      { type: 'assignType', typeId: 'two\nlines' },
    ])
      assert.throws(() => parseClientMessage(message(edit)));
    for (const ids of [[], [id, id], ['invalid']])
      assert.throws(() =>
        parseClientMessage(message({ type: 'invertConnector' }, ids)),
      );
    let board = createBoard(randomUUID(), 'Selection');
    board = applyOperation(board, {
      type: 'addObject',
      node: { id, text: 'Typed', typeId: 'shared' },
      visual: { x: 0, y: 0, width: 200, height: 120 },
    });
    const local = selectionOperations(board, emptyCatalog(), [id], {
      type: 'updateVisual',
      changes: { fill: '#abcdef' },
    }).reduce(applyOperation, board);
    assert.equal(local.layout.objects[id].fill, '#abcdef');
    assert.throws(
      () =>
        selectionOperations(board, emptyCatalog(), [id], {
          type: 'assignType',
          typeId: 'missing',
        }),
      /missing/,
    );
    assert.throws(
      () =>
        selectionOperations(board, emptyCatalog(), [id], {
          type: 'invertConnector',
        }),
      /Connector/,
    );
    assert.throws(
      () =>
        selectionOperations(board, emptyCatalog(), [id, randomUUID()], {
          type: 'updateObject',
          changes: { text: 'Shared' },
        }),
      /Object/,
    );
    assert.equal(board.nodes[0].text, 'Typed');
    const parsed = parseClientMessage(
      message({
        type: 'updateObject',
        id: randomUUID(),
        changes: { text: 'Shared' },
      }),
    );
    assert.equal(parsed.type, 'intent');
    assert.ok(
      parsed.type === 'intent' && parsed.intent.type === 'editSelection',
    );
    const operations = selectionOperations(
      board,
      emptyCatalog(),
      parsed.intent.ids,
      parsed.intent.edit,
    );
    assert.equal(operations[0].type === 'updateObject' && operations[0].id, id);
  });
});

suite('Board property transactions', () => {
  const board = createBoard(randomUUID(), 'Batch');
  const [a, b, c, frame, edge, other] = Array.from({ length: 6 }, () =>
    randomUUID(),
  );
  board.nodes.push({
    id: frame,
    text: 'Frame',
    kind: 'group',
    entries: [a, b, c].map((id) => ({ id, text: 'x' })),
  });
  board.layout.objects[frame] = {
    ...defaultVisual({ x: 0, y: 0 }, 'group'),
    width: 340,
    height: 140,
  };
  for (const [i, id] of [a, b, c].entries())
    board.layout.objects[id] = {
      ...defaultVisual({ x: 20 + 100 * i, y: 20 }),
      width: 100,
      height: 100,
      widthMode: 'auto',
      minWidth: 100,
    };
  for (const id of [edge, other]) {
    board.edges.push({
      id,
      source: b,
      target: c,
      label: '',
      direction: 'forward',
    });
    board.layout.connectors[id] = {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      bendPoints: [
        { x: 210, y: 40 },
        { x: 210, y: 80 },
      ],
    };
  }

  function compare(operations: Operation[]) {
    const original = structuredClone(board);
    const expected = operations.reduce(applyOperation, board);
    const result = applyOperations(board, operations);
    assert.deepEqual(result, expected);
    assert.deepEqual(board, original);
    return result;
  }

  test('matches ordered object, group paint, type and relationship edits together', () => {
    compare([
      { type: 'updateObject', id: a, changes: { comment: 'Note' } },
      { type: 'updateVisual', id: b, changes: { fill: '#abcdef' } },
      {
        type: 'setType',
        id: c,
        typeId: 'shared',
        visual: { ...board.layout.objects[c], widthMode: 'fixed' },
      },
      {
        type: 'updateVisual',
        id: frame,
        changes: { groupFillColour: '#ff0000' },
      },
      { type: 'invertConnector', id: edge },
      {
        type: 'updateConnectorVisual',
        id: other,
        changes: { endMarker: 'diamond-open' },
      },
    ]);
  });

  test('preserves ordered automatic growth, hugging, frame fit and manual bends', () => {
    const result = compare([
      { type: 'updateObject', id: a, changes: { text: 'W'.repeat(60) } },
      { type: 'updateConnector', id: edge, changes: { label: 'Moved' } },
      { type: 'updateObject', id: b, changes: { text: 'W'.repeat(30) } },
    ]);
    assert.ok(result.layout.objects[b].x > 120);
    assert.ok(result.layout.objects[frame].width > 340);
    assert.ok(result.layout.connectors[edge].bendPoints![0].x > 210);
  });

  test('fits previously unmeasured text before a later edit shortens it', () => {
    const imported = structuredClone(board);
    imported.nodes[0].entries![0].text = 'W'.repeat(60);
    const operations: Operation[] = [
      { type: 'invertConnector', id: edge },
      { type: 'updateObject', id: a, changes: { text: 'x' } },
    ];
    assert.deepEqual(
      applyOperations(imported, operations),
      operations.reduce(applyOperation, imported),
    );
  });

  test('rejects missing targets and invalid values even when overwritten', () => {
    const original = structuredClone(board);
    const paint: Operation = {
      type: 'updateVisual',
      id: a,
      changes: { fill: '#abcdef' },
    };
    assert.throws(
      () => applyOperations(board, [paint, { ...paint, id: randomUUID() }]),
      /Object no longer exists/,
    );
    const invalid: Operation = {
      ...paint,
      id: b,
      changes: { fill: 'invalid' },
    };
    assert.throws(() => applyOperations(board, [paint, invalid]));
    assert.throws(() => applyOperations(board, [invalid, { ...paint, id: b }]));
    assert.deepEqual(board, original);
  });
});
