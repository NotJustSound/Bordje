import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  copySelection,
  pasteSelection,
  selectionCenter,
} from '../board/editing/clipboard';
import {
  allObjects,
  createBoard,
  defaultVisual,
  validateBoard,
} from '../board/model';
import {
  emptyCatalog,
  typedLayout,
  type TypeCatalog,
} from '../board/legend/types';
import { editTemplate } from '../board/legend/templates';
import { parseClientMessage } from '../board/protocol/messages';

suite('Board clipboard snapshots', () => {
  function fixture() {
    const board = createBoard(randomUUID(), 'Source');
    const [frame, child, nested, outside, edge, crossing] = Array.from(
      { length: 6 },
      () => randomUUID(),
    );
    board.nodes = [
      {
        id: frame,
        text: 'Frame',
        kind: 'group',
        entries: [
          {
            id: nested,
            text: 'Nested',
            kind: 'group',
            entries: [
              {
                id: child,
                text: 'Child',
                comment: 'Keep me',
                file: 'src/a.ts',
                url: 'https://example.com',
                groupId: frame,
              },
            ],
          },
        ],
      },
      { id: outside, text: 'Outside' },
    ];
    for (const [index, node] of allObjects(board).entries())
      board.layout.objects[node.id] = defaultVisual(
        { x: index * 100, y: index * 30 },
        node.kind ?? 'rectangle',
      );
    board.edges = [
      {
        id: edge,
        source: nested,
        target: child,
        label: 'Internal',
        direction: 'both',
      },
      {
        id: crossing,
        source: child,
        target: outside,
        label: 'Crossing',
        direction: 'forward',
      },
    ];
    for (const e of board.edges)
      board.layout.connectors[e.id] = {
        routing: 'elbow',
        sourceSide: 'top',
        targetSide: 'left',
        bendPoints: [{ x: 100, y: 200 }],
        labelOffset: { x: 8, y: 12 },
        labelOrientation: 'vertical',
        lineStyle: 'dotted',
        startMarker: 'diamond-open',
        strokeWidth: 5,
      };
    return { board, frame, child, nested, outside, edge, crossing };
  }
  test('snapshots nested Group frames and internal routes, excluding context-only outside objects', () => {
    const { board, frame, child } = fixture();
    const before = structuredClone(board);
    const snapshot = copySelection(board, emptyCatalog(), [frame]);
    assert.equal(allObjects(snapshot).length, 3);
    assert.equal(snapshot.edges.length, 1);
    board.nodes[0].text = 'Changed after copy';
    const target = createBoard(randomUUID(), 'Target');
    const { board: pasted, ids } = pasteSelection(
      target,
      emptyCatalog(),
      snapshot,
      { x: 32, y: 64 },
      randomUUID,
    );
    assert.equal(pasted.nodes[0].text, 'Frame');
    assert.equal(pasted.nodes[0].kind, 'group');
    assert.equal(pasted.nodes[0].entries![0].entries!.length, 1);
    assert.equal(ids.length, 4);
    const pastedChild = allObjects(pasted).find((n) => n.text === 'Child')!;
    assert.equal(pastedChild.file, 'src/a.ts');
    assert.equal(pastedChild.comment, 'Keep me');
    assert.equal(pastedChild.url, 'https://example.com');
    assert.notEqual(pastedChild.groupId, frame);
    assert.equal(
      pasted.layout.objects[pastedChild.id].x,
      before.layout.objects[child].x + 32,
    );
    const route = pasted.layout.connectors[pasted.edges[0].id];
    assert.deepEqual(route.bendPoints, [{ x: 132, y: 264 }]);
    assert.deepEqual(route.labelOffset, { x: 8, y: 12 });
    assert.equal(route.startMarker, 'diamond-open');
    assert.equal(route.labelOrientation, 'vertical');
    assert.equal(route.strokeWidth, 5);
    assert.equal(route.lineStyle, 'dotted');
    assert.ok(ids.includes(pasted.edges[0].source));
    assert.ok(ids.includes(pasted.edges[0].target));
    assert.deepEqual(target.nodes, []);
    assert.equal(snapshot.nodes[0].id, frame);
    validateBoard(pasted);
    const second = pasteSelection(
      pasted,
      emptyCatalog(),
      snapshot,
      { x: 64, y: 96 },
      randomUUID,
    );
    assert.ok(second.ids.every((id) => !ids.includes(id)));
    assert.equal(allObjects(second.board).length, 6);
  });
  test('selected connectors include endpoints and descendants; empty selection copies the whole board', () => {
    const { board, crossing, outside, child } = fixture();
    const snapshot = copySelection(board, emptyCatalog(), [crossing]);
    assert.deepEqual(
      new Set(allObjects(snapshot).map((node) => node.id)),
      new Set([outside, child]),
    );
    assert.equal(snapshot.edges.length, 1);
    assert.equal(copySelection(board, emptyCatalog(), []).edges.length, 2);
    assert.throws(
      () => copySelection(board, emptyCatalog(), [randomUUID()]),
      /no longer exist/,
    );
    const center = selectionCenter(snapshot);
    assert.ok(Number.isFinite(center.x) && Number.isFinite(center.y));
  });
  test('retains compatible types, detaches missing/conflicting types with effective appearance and leaves catalogs intact', () => {
    const { board, child } = fixture();
    const catalog: TypeCatalog = {
      schemaVersion: 1,
      types: [
        {
          id: 'Note',
          name: 'Note',
          description: '',
          style: { shape: 'ellipse', fill: '#abcdef', width: 200, height: 100 },
        },
      ],
    };
    allObjects(board).find((n) => n.id === child)!.typeId = 'Note';
    board.layout.objects[child] = typedLayout(board.layout.objects[child]);
    const snapshot = copySelection(board, catalog, [child]);
    const target = createBoard(randomUUID(), 'Target');
    const compatible = pasteSelection(
      target,
      catalog,
      snapshot,
      { x: 0, y: 0 },
      randomUUID,
    ).board;
    assert.equal(compatible.nodes[0].typeId, 'Note');
    const conflict = structuredClone(catalog);
    conflict.types[0].style.fill = '#ff0000';
    for (const targetCatalog of [emptyCatalog(), conflict]) {
      const pasted = pasteSelection(
        target,
        targetCatalog,
        snapshot,
        { x: 0, y: 0 },
        randomUUID,
      ).board;
      assert.equal(pasted.nodes[0].typeId, undefined);
      assert.equal(pasted.nodes[0].objectType, 'Note');
      assert.equal(pasted.layout.objects[pasted.nodes[0].id].fill, '#abcdef');
      assert.equal(pasted.layout.objects[pasted.nodes[0].id].shape, 'ellipse');
      assert.equal(pasted.legend, undefined);
    }
  });
  test('keeps drawing data and immutable image references without changing source snapshots', () => {
    const source = createBoard(randomUUID(), 'Media');
    const image = randomUUID(),
      drawing = randomUUID();
    source.nodes = [
      {
        id: image,
        text: 'Caption',
        image: `bordje.assets/images/${randomUUID()}.png`,
      },
      { id: drawing, text: '' },
    ];
    source.layout.objects[image] = defaultVisual({ x: 0, y: 0 });
    source.layout.objects[drawing] = {
      ...defaultVisual({ x: 300, y: 0 }),
      drawing: {
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        strokeWidth: 3,
      },
    };
    const snapshot = copySelection(source, emptyCatalog(), []);
    const result = pasteSelection(
      source,
      emptyCatalog(),
      snapshot,
      { x: 32, y: 32 },
      randomUUID,
    ).board;
    assert.equal(result.nodes[2].image, source.nodes[0].image);
    assert.deepEqual(
      result.layout.objects[result.nodes[3].id].drawing,
      source.layout.objects[drawing].drawing,
    );
    assert.equal(source.nodes.length, 2);
  });
  test('group types keep compatible assignments and detach with resolved appearance on other boards', () => {
    let source = createBoard(randomUUID(), 'Groups');
    const id = randomUUID();
    source.nodes = [{ id, text: 'Instance', kind: 'group', entries: [] }];
    source.layout.objects[id] = defaultVisual({ x: 0, y: 0 }, 'group');
    source = editTemplate(
      source,
      emptyCatalog(),
      { type: 'saveTemplate', id, name: 'Reusable' },
      randomUUID,
    );
    const snapshot = copySelection(source, emptyCatalog(), [id]);
    const same = pasteSelection(
      source,
      emptyCatalog(),
      snapshot,
      { x: 32, y: 32 },
      randomUUID,
    ).board;
    assert.equal(same.nodes[1].templateId, source.nodes[0].templateId);
    const different = pasteSelection(
      createBoard(randomUUID(), 'Other'),
      emptyCatalog(),
      snapshot,
      { x: 10, y: 20 },
      randomUUID,
    ).board;
    assert.equal(different.nodes[0].templateId, undefined);
    assert.equal(different.nodes[0].kind, 'group');
    assert.equal(
      different.layout.objects[different.nodes[0].id].fill,
      snapshot.layout.objects[id].fill,
    );
    assert.equal(different.templates, undefined);
  });
  test('validates paste positions at the host message boundary', () => {
    const message = {
      type: 'intent',
      operationId: randomUUID(),
      revision: 1,
      intent: { type: 'pasteContext', position: { x: 10, y: 20 } },
    };
    assert.deepEqual(parseClientMessage(message), message);
    for (const position of [null, { x: Infinity, y: 0 }, { x: '1', y: 2 }])
      assert.throws(() =>
        parseClientMessage({
          ...message,
          intent: { type: 'pasteContext', position },
        }),
      );
  });
});
