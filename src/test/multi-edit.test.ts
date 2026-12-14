import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyOperation, createBoard, defaultVisual } from '../board/model';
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
