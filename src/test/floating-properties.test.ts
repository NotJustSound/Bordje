import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  allObjects,
  applyOperation,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
} from '../board/model';
import {
  emptyCatalog,
  resolveVisual,
  saveObjectLabel,
  setObjectTypeLabel,
  type TypeCatalog,
} from '../board/legend/types';
import { convertLegendType, createLegendType } from '../board/legend/instances';
import {
  legendRows,
  validateLegendOrder,
  type LegendEntry,
} from '../board/legend/order';
import { replaceLegend } from '../board/legend/edits';
import { compactSelection } from '../board/ai/compact-board';
import {
  editTemplate,
  groupTypeSettings,
  placeTemplate,
  resolveGroupTypes,
} from '../board/legend/templates';
import { parseClientMessage } from '../board/protocol/messages';

suite('Floating property operations', () => {
  test('editable labels assign normalized existing types, detach preserving actuals and save a new type atomically', () => {
    const id = randomUUID();
    const catalog: TypeCatalog = {
      schemaVersion: 1,
      types: [
        {
          id: 'Existing',
          name: 'Existing',
          description: '',
          style: { shape: 'ellipse', fill: 'string', width: 180, height: 90 },
        },
      ],
    };
    let board = applyOperation(createBoard(randomUUID(), 'Types'), {
      type: 'addObject',
      node: { id, text: 'Object' },
      visual: { ...defaultVisual({ x: 80, y: 80 }), underline: true },
    });
    board = setObjectTypeLabel(board, catalog, id, ' existing ');
    assert.equal(board.nodes[0].typeId, 'Existing');
    board = applyOperation(
      { ...board, legend: catalog },
      {
        type: 'updateVisual',
        id,
        changes: { fill: 'number', underline: true },
      },
    );
    const actual = resolveVisual(
      board.nodes[0],
      board.layout.objects[id],
      catalog,
    );
    const local = setObjectTypeLabel(board, catalog, id, 'New type');
    assert.equal(local.nodes[0].typeId, undefined);
    assert.equal(local.nodes[0].objectType, 'New type');
    assert.deepEqual(local.layout.objects[id], actual);
    const saved = saveObjectLabel(board, catalog, id, 'New type', randomUUID);
    assert.equal(saved.nodes[0].typeId, 'New type');
    assert.equal(saved.nodes[0].objectType, undefined);
    assert.equal(
      saved.legend!.types.find((type) => type.id === 'New type')!.style.fill,
      'number',
    );
    assert.equal(
      saved.legend!.types.find((type) => type.id === 'Existing')!.style.fill,
      'string',
    );
    assert.equal(
      saved.legend!.types.find((type) => type.id === 'New type')!.style
        .underline,
      true,
    );
    assert.equal(board.nodes[0].typeId, 'Existing');
    assert.throws(
      () => setObjectTypeLabel(board, catalog, id, 'bad\nlabel'),
      /single-line/,
    );
  });
  test('group type saving and detaching retain independent fill, outline and style; group shape cannot change', () => {
    const id = randomUUID();
    let board = applyOperation(createBoard(randomUUID(), 'Groups'), {
      type: 'addObject',
      node: { id, text: 'Frame', kind: 'group', entries: [] },
      visual: defaultVisual({ x: 0, y: 0 }, 'group'),
    });
    board = applyOperation(board, {
      type: 'updateVisual',
      id,
      changes: {
        groupFill: true,
        groupFillColour: 'number',
        groupOutlineOpacity: 0.45,
        groupFillOpacity: 0.2,
        groupAutoColour: 'outline',
        groupOutlineColour: 'keyword',
        groupOutlineStyle: 'solid',
      },
    });
    board = saveObjectLabel(
      board,
      emptyCatalog(),
      id,
      'Frame type',
      randomUUID,
    );
    const template = board.templates![0];
    assert.deepEqual(groupTypeSettings(template), {
      name: 'Frame type',
      key: 'Frame type',
      icon: '',
      displayName: true,
      width: 480,
      height: 320,
      description: '',
      fill: '#889bb0',
      groupOutline: true,
      groupFill: true,
      groupFillColour: 'number',
      groupOutlineOpacity: 0.45,
      groupFillOpacity: 0.2,
      groupAutoColour: 'outline',
      groupOutlineColour: 'keyword',
      groupOutlineStyle: 'solid',
    });
    const placed = placeTemplate(
      board,
      template.id,
      { x: 600, y: 0 },
      randomUUID,
    );
    assert.equal(
      placed.board.layout.objects[placed.rootId].groupAutoColour,
      'outline',
    );
    assert.equal(
      placed.board.layout.objects[placed.rootId].groupFillOpacity,
      0.2,
    );
    assert.throws(
      () =>
        applyOperation(placed.board, {
          type: 'updateVisual',
          id,
          changes: { groupOutlineOpacity: 1.5 },
        }),
      /opacity/,
    );
    let local = applyOperation(placed.board, {
      type: 'updateVisual',
      id,
      changes: { groupOutlineStyle: 'striped', groupOutlineColour: 'string' },
    });
    assert.equal(
      resolveGroupTypes(local).layout.objects[placed.rootId].groupOutlineStyle,
      'solid',
    );
    local = saveObjectLabel(
      local,
      emptyCatalog(),
      id,
      'Frame type',
      randomUUID,
    );
    assert.equal(
      resolveGroupTypes(local).layout.objects[placed.rootId].groupOutlineStyle,
      'striped',
    );
    const detached = setObjectTypeLabel(
      local,
      emptyCatalog(),
      id,
      'Another frame',
    );
    assert.equal(detached.nodes[0].templateId, undefined);
    assert.equal(detached.layout.objects[id].groupOutlineColour, 'string');
    assert.throws(
      () =>
        applyOperation(board, {
          type: 'updateVisual',
          id,
          changes: { shape: 'ellipse' },
        }),
      /group shape/,
    );
    assert.throws(
      () =>
        applyOperation(board, {
          type: 'updateVisual',
          id,
          changes: { groupOutlineColour: 'invalid' },
        }),
      /group colour/,
    );
    parseBoard(serializeBoard(detached));
    const removed = editTemplate(
      local,
      emptyCatalog(),
      { type: 'deleteTemplate', templateId: template.id },
      randomUUID,
    );
    assert.equal(removed.layout.objects[id].groupOutlineColour, 'string');
  });
  test('compacting nested selection preserves internal structure, links, routes, catalog and crossing relationships', () => {
    const frame = randomUUID(),
      a = randomUUID(),
      b = randomUUID(),
      outside = randomUUID(),
      internal = randomUUID(),
      crossing = randomUUID();
    const board = createBoard(randomUUID(), 'Source');
    board.nodes = [
      {
        id: frame,
        kind: 'group',
        text: 'Frame',
        entries: [
          { id: a, text: 'A', file: 'src/a.ts' },
          { id: b, text: 'B' },
        ],
      },
      { id: outside, text: 'Outside' },
    ];
    board.layout.objects = {
      [frame]: defaultVisual({ x: 0, y: 0 }, 'group'),
      [a]: defaultVisual({ x: 20, y: 20 }),
      [b]: defaultVisual({ x: 240, y: 20 }),
      [outside]: defaultVisual({ x: 900, y: 0 }),
    };
    board.edges = [
      {
        id: internal,
        source: a,
        target: b,
        label: 'Inside',
        direction: 'both',
      },
      {
        id: crossing,
        source: a,
        target: outside,
        label: 'Boundary',
        direction: 'forward',
      },
    ];
    board.layout.connectors = Object.fromEntries(
      [internal, crossing].map((id) => [
        id,
        {
          routing: 'elbow' as const,
          sourceSide: 'right' as const,
          targetSide: 'left' as const,
          bendPoints: [{ x: 230, y: 80 }],
          startMarker: 'diamond-filled' as const,
        },
      ]),
    );
    const snapshot = structuredClone(board);
    const result = compactSelection(
      board,
      emptyCatalog(),
      [frame],
      'Detail.bordje.json',
      'Detail',
      randomUUID,
    );
    assert.deepEqual(board, snapshot);
    assert.deepEqual(result.destination.nodes, [board.nodes[0]]);
    assert.deepEqual(result.destination.edges, [board.edges[0]]);
    assert.deepEqual(
      result.destination.layout.connectors[internal],
      board.layout.connectors[internal],
    );
    assert.equal(
      result.source.nodes.find((node) => node.id === result.linkId)!.file,
      'Detail.bordje.json',
    );
    assert.equal(result.source.edges[0].source, result.linkId);
    assert.equal(result.source.edges[0].target, outside);
    assert.equal(
      result.source.layout.connectors[crossing].startMarker,
      'diamond-filled',
    );
    assert.equal(
      result.source.layout.connectors[crossing].bendPoints,
      undefined,
    );
    assert.equal(allObjects(result.source).length, 2);
    const child = compactSelection(
      board,
      emptyCatalog(),
      [a],
      'Child.bordje.json',
      'Child',
      randomUUID,
    );
    assert.equal(child.source.nodes[0].entries!.at(-1)!.id, child.linkId);
    assert.equal(child.source.nodes[0].entries![0].id, b);
    assert.equal(child.destination.nodes[0].file, 'src/a.ts');
    assert.equal(
      compactSelection(
        { ...board, schemaVersion: 2 },
        emptyCatalog(),
        [a],
        'Legacy.bordje.json',
        'Legacy',
        randomUUID,
      ).destination.schemaVersion,
      3,
    );
    parseBoard(serializeBoard(result.source));
    parseBoard(serializeBoard(result.destination));
    assert.throws(
      () =>
        compactSelection(
          board,
          emptyCatalog(),
          [],
          'x.bordje.json',
          'X',
          randomUUID,
        ),
      /Select/,
    );
  });
  test('host messages reject malformed compact selections and invalid type labels', () => {
    const message = (intent: unknown) => ({
      type: 'intent',
      operationId: randomUUID(),
      revision: 1,
      intent,
    });
    assert.throws(
      () => parseClientMessage(message({ type: 'compactToBoard', ids: [] })),
      /Select/,
    );
    assert.throws(
      () =>
        parseClientMessage(
          message({ type: 'compactToBoard', ids: ['invalid'] }),
        ),
      /Select/,
    );
    assert.throws(
      () =>
        parseClientMessage(
          message({
            type: 'setObjectTypeLabel',
            id: randomUUID(),
            label: 'bad\nlabel',
            legendRevision: '1',
          }),
        ),
      /Invalid/,
    );
  });
  test('local blank icons suppress inherited icons and detaching stores the effective icon', () => {
    const id = randomUUID();
    const catalog: TypeCatalog = {
      schemaVersion: 1,
      types: [
        {
          id: 'Icon type',
          name: 'Icon type',
          icon: '🗄️',
          description: '',
          style: {
            shape: 'rectangle',
            fill: '#abcdef',
            width: 140,
            height: 80,
          },
        },
      ],
    };
    let board = applyOperation(
      { ...createBoard(randomUUID(), 'Icons'), legend: catalog },
      {
        type: 'addObject',
        node: { id, text: '', typeId: 'Icon type' },
        visual: { x: 0, y: 0, width: 140, height: 80 },
      },
    );
    const effectiveIcon = () =>
      resolveVisual(board.nodes[0], board.layout.objects[id], catalog).icon;
    assert.equal(effectiveIcon(), '🗄️');
    board = applyOperation(board, {
      type: 'updateVisual',
      id,
      changes: { icon: '' },
    });
    assert.equal(effectiveIcon(), '');
    board = applyOperation(board, {
      type: 'updateVisual',
      id,
      changes: { icon: null },
    });
    assert.equal(effectiveIcon(), '🗄️');
    assert.equal(board.layout.objects[id].icon, undefined);
    const detached = setObjectTypeLabel(board, catalog, id, '');
    assert.equal(detached.layout.objects[id].icon, '🗄️');
  });

  test('converting a Group type keeps its Legend section and detaches frames with children', () => {
    const frame = randomUUID();
    let board = applyOperation(createBoard(randomUUID(), 'Frames'), {
      type: 'addObject',
      node: { id: frame, kind: 'group', text: '', entries: [] },
      visual: {
        ...defaultVisual({ x: 0, y: 0 }, 'group'),
        icon: '⭐',
        groupFill: true,
      },
    });
    const child = randomUUID();
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: child, text: 'Child' },
      visual: { ...defaultVisual({ x: 24, y: 24 }), width: 80, height: 60 },
    });
    assert.equal(board.nodes[0].entries?.[0].id, child);
    const catalog = emptyCatalog();
    board = createLegendType(board, catalog, frame, randomUUID);
    const { id } = board.templates![0];
    assert.equal(board.templates![0].root.entries?.length, 0);
    board = editTemplate(
      board,
      catalog,
      { type: 'assignTemplate', templateId: id, id: frame },
      randomUUID,
    );
    const section = randomUUID();
    board.legendOrder = [
      { id: section, name: '', entries: [('template:' + id) as LegendEntry] },
    ];
    const content = editTemplate(
      board,
      catalog,
      { type: 'saveTemplate', templateId: id, id: frame, name: 'New Type' },
      randomUUID,
    );
    assert.throws(
      () =>
        convertLegendType(
          content,
          catalog,
          ('template:' + id) as LegendEntry,
          'ellipse',
          randomUUID,
        ),
      /Only a Group can have children/,
    );
    const converted = convertLegendType(
      board,
      catalog,
      ('template:' + id) as LegendEntry,
      'ellipse',
      randomUUID,
    );
    assert.equal(converted.templates?.length, 0);
    assert.equal(converted.nodes[0].templateId, undefined);
    assert.equal(converted.nodes[0].entries?.[0].id, child);
    assert.equal(converted.layout.objects[frame].icon, '⭐');
    assert.equal(converted.layout.objects[frame].groupFill, true);
    assert.deepEqual(converted.legendOrder, [
      { id: section, name: '', entries: ['type:New Type'] },
    ]);
    const roundTrip = convertLegendType(
      converted,
      converted.legend!,
      'type:New Type',
      'group',
      randomUUID,
    );
    assert.equal(roundTrip.templates?.[0].root.entries?.length, 0);
    assert.equal(roundTrip.nodes[0].entries?.[0].id, child);
  });

  test('Legend order survives a catalog replacement and rejects duplicate entry references', () => {
    let board = createLegendType(
      createBoard(randomUUID(), 'Legend order'),
      emptyCatalog(),
      undefined,
      randomUUID,
    );
    board = createLegendType(board, board.legend!, undefined, randomUUID);
    const id = randomUUID();
    board.legendOrder = [
      { id, name: 'First', entries: ['type:New Type 2'] },
      'type:New Type',
    ];
    const catalog = structuredClone(board.legend!);
    catalog.types[1].id = catalog.types[1].name = 'Renamed';
    const next = replaceLegend(board, board.legend!, catalog, [
      { from: 'New Type 2', to: 'Renamed' },
    ]).board;
    assert.deepEqual(legendRows(parseBoard(serializeBoard(next)), catalog), [
      { id, name: 'First', entries: ['type:Renamed'] },
      'type:New Type',
    ]);
    assert.throws(
      () =>
        validateLegendOrder([
          'type:Renamed',
          { id, name: '', entries: ['type:Renamed'] },
        ]),
      /duplicate Legend entry/,
    );
  });
});
