import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildAiEdit, type AiEditInput } from '../board/ai/ai-edits';
import { AiToolError, toolFailure } from '../board/ai/errors';
import { planBoardImage, imageLimits } from '../board/ai/inspection';
import { createBoard, defaultVisual } from '../board/model';
import { emptyCatalog } from '../board/legend/types';
import { parseClientMessage } from '../board/protocol/messages';

suite('AI tool feedback', () => {
  const input = (edits: AiEditInput['edits']): AiEditInput => ({
    boardHandle: 'test',
    revision: 1,
    legendRevision: 'legend',
    explanation: 'Update diagram',
    edits,
  });
  const fixture = () => {
    const board = createBoard(randomUUID(), 'Feedback');
    const a = randomUUID(),
      b = randomUUID();
    board.nodes = [
      { id: a, text: 'A' },
      { id: b, text: 'B' },
    ];
    board.layout.objects[a] = {
      ...defaultVisual({ x: 0, y: 0 }),
      width: 160,
      height: 80,
    };
    board.layout.objects[b] = {
      ...defaultVisual({ x: 400, y: 0 }),
      width: 160,
      height: 80,
    };
    return { board, a, b };
  };
  test('dismissal messages validate the edit identity', () => {
    const editId = randomUUID();
    assert.deepEqual(parseClientMessage({ type: 'dismissAiEdit', editId }), {
      type: 'dismissAiEdit',
      editId,
    });
    for (const value of [undefined, '', 123, 'not-an-id'])
      assert.throws(() =>
        parseClientMessage({ type: 'dismissAiEdit', editId: value }),
      );
  });
  test('overlap rejection identifies both objects and computed bounds without mutation', () => {
    const { board, a, b } = fixture();
    const before = JSON.stringify(board);
    assert.throws(
      () =>
        buildAiEdit(
          board,
          emptyCatalog(),
          input([
            {
              type: 'updateObject',
              id: a,
              changes: { position: { x: 420, y: 0 } },
            },
          ]),
          randomUUID,
        ),
      (error: unknown) => {
        assert.ok(error instanceof AiToolError);
        assert.equal(error.code, 'object_overlap');
        const details = error.details as {
          object: { id: string; bounds: { x: number } };
          blocker: { id: string };
        };
        assert.equal(details.object.id, a);
        assert.equal(details.object.bounds.x, 420);
        assert.equal(details.blocker.id, b);
        assert.match(error.recovery, /inspect_placement/);
        return true;
      },
    );
    assert.equal(JSON.stringify(board), before);
  });
  test('reports duplicate IDs, placement cycles and invalid membership with recovery', () => {
    const { board, a } = fixture();
    for (const [code, edits] of [
      [
        'duplicate_addition',
        [
          { type: 'addObject', id: 'same', text: 'One' },
          { type: 'addObject', id: 'same', text: 'Two' },
        ],
      ],
      [
        'placement_cycle',
        [
          {
            type: 'addObject',
            id: 'one',
            text: 'One',
            placement: { anchor: 'two' },
          },
          {
            type: 'addObject',
            id: 'two',
            text: 'Two',
            placement: { anchor: 'one' },
          },
        ],
      ],
      ['invalid_membership', [{ type: 'setMembership', id: a, parentId: a }]],
    ] as const) {
      assert.throws(
        () => buildAiEdit(board, emptyCatalog(), input([...edits]), randomUUID),
        (error: unknown) =>
          error instanceof AiToolError &&
          error.code === code &&
          !!error.recovery &&
          !!error.details,
      );
    }
  });
  test('comment-only edits do not remeasure auto-sized text', () => {
    const { board, a } = fixture();
    board.layout.objects[a].heightMode = 'auto';
    const result = buildAiEdit(
      board,
      emptyCatalog(),
      input([
        { type: 'updateObject', id: a, changes: { comment: 'Clarify intent' } },
      ]),
      randomUUID,
    );
    assert.deepEqual(
      result.candidate.layout.objects[a],
      board.layout.objects[a],
    );
  });
  test('bounds choose a readable scale and reject oversized crops instead of shrinking labels', () => {
    const { board, a, b } = fixture();
    const bounds = { x: -20, y: -20, width: 600, height: 140 };
    const plan = planBoardImage(board, emptyCatalog(), bounds);
    assert.equal(plan.scale, 10 / 16);
    for (const v of Object.values(board.layout.objects)) v.textSize = 'large';
    assert.equal(planBoardImage(board, emptyCatalog(), bounds).scale, 10 / 26);
    assert.ok(plan.width * plan.height <= imageLimits.pixels);
    board.layout.objects[a].textSize = 'small';
    assert.equal(planBoardImage(board, emptyCatalog(), bounds).scale, 10 / 26);
    board.layout.objects[b].textSize = 'small';
    assert.equal(planBoardImage(board, emptyCatalog(), bounds).scale, 1);
    assert.throws(
      () => planBoardImage(board, emptyCatalog(), { ...bounds, width: 10000 }),
      (error: unknown) =>
        error instanceof AiToolError && error.code === 'image_region_too_large',
    );
  });
  test('readable capture sizing follows type text defaults and local display overrides', () => {
    const { board, a } = fixture();
    board.nodes = [board.nodes.find((node) => node.id === a)!];
    board.edges = [];
    board.nodes[0].typeId = 'Label';
    const catalog = {
      schemaVersion: 1 as const,
      types: [
        {
          id: 'Label',
          name: 'Label',
          description: '',
          style: {
            shape: 'rectangle' as const,
            fill: '#ffffff',
            width: 200,
            height: 120,
            textSize: 'small' as const,
          },
        },
      ],
    };
    const bounds = { x: -20, y: -20, width: 600, height: 140 };
    assert.equal(planBoardImage(board, catalog, bounds).scale, 1);
    board.layout.objects[a].textSize = 'large';
    board.layout.objects[a].displayName = false;
    assert.equal(planBoardImage(board, catalog, bounds).scale, 10 / 26);
  });
  test('image protocol rejects oversized, missing and mixed success/failure payloads', () => {
    const requestId = randomUUID();
    assert.deepEqual(
      parseClientMessage({
        type: 'boardImage',
        requestId,
        error: 'Canvas changed',
      }),
      { type: 'boardImage', requestId, error: 'Canvas changed' },
    );
    for (const payload of [
      {},
      { data: 'AAAA', error: 'Oops' },
      { data: 'A'.repeat(imageLimits.bytes * 2) },
      { data: '<script>' },
    ])
      assert.throws(() =>
        parseClientMessage({ type: 'boardImage', requestId, ...payload }),
      );
  });
  test('tool errors retain compact recovery details', () => {
    const failure = toolFailure(
      new AiToolError('test', 'message', 'retry', { id: 'one' }),
    );
    assert.deepEqual(failure, {
      code: 'test',
      message: 'message',
      recovery: 'retry',
      details: { id: 'one' },
    });
  });
});
