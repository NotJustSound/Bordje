import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  allObjects,
  applyOperation,
  connectorMarker,
  connectorMarkers,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
  validateOperation,
} from '../board/model';
import { boardContext } from '../board/ai/context';
import { emptyCatalog } from '../board/legend/types';
import { graph } from '../webview/canvas/graph';
import {
  connectionArrows,
  type ArrowEnds,
} from '../webview/connections/connection-arrows';
import { connectionBands } from '../webview/connections/connection-bands';

function example() {
  let board = createBoard(randomUUID(), 'Relationships');
  const source = randomUUID(),
    target = randomUUID(),
    id = randomUUID();
  for (const [nodeId, fill, x] of [
    [source, 'keyword', 0],
    [target, 'string', 400],
  ] as const)
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: nodeId, text: nodeId },
      visual: { ...defaultVisual({ x, y: 0 }), fill },
    });
  board = applyOperation(board, {
    type: 'addConnector',
    edge: { id, source, target, label: '', direction: 'forward' },
    visual: {
      routing: 'straight',
      sourceSide: 'right',
      targetSide: 'left',
      color: '#123456',
    },
  });
  return { board, source, target, id };
}

suite('Flexible connectors', () => {
  test('legacy directions keep their defaults and all endpoint symbols round-trip', () => {
    const { board, id } = example();
    assert.equal(
      connectorMarker(board.layout.connectors[id], 'forward', 'start'),
      'none',
    );
    assert.equal(
      connectorMarker(board.layout.connectors[id], 'forward', 'end'),
      'arrow',
    );
    for (const startMarker of connectorMarkers)
      for (const endMarker of connectorMarkers) {
        const next = applyOperation(board, {
          type: 'updateConnectorVisual',
          id,
          changes: {
            startMarker,
            endMarker,
            strokeWidth: 5,
            lineStyle: 'dotted',
          },
        });
        const restored = parseBoard(serializeBoard(next));
        assert.equal(restored.layout.connectors[id].startMarker, startMarker);
        assert.equal(restored.layout.connectors[id].endMarker, endMarker);
        assert.equal(restored.layout.connectors[id].strokeWidth, 5);
        const reset = applyOperation(next, {
          type: 'updateConnector',
          id,
          changes: { direction: 'both' },
        });
        assert.equal(reset.layout.connectors[id].startMarker, undefined);
        assert.equal(
          connectorMarker(reset.layout.connectors[id], 'both', 'start'),
          'arrow',
        );
      }
  });

  test('endpoint colour rules react to edits, inversion and reconnection, without changing custom colours', () => {
    const { board, id, source, target } = example();
    let next = applyOperation(board, {
      type: 'updateConnectorVisual',
      id,
      changes: {
        colourMode: 'target',
        startMarker: 'diamond-open',
        endMarker: 'triangle',
      },
    });
    assert.equal(graph(next, []).edges[0].data!.visual.color, 'string');
    next = applyOperation(next, {
      type: 'updateVisual',
      id: target,
      changes: { fill: 'number' },
    });
    assert.equal(graph(next, []).edges[0].data!.visual.color, 'number');
    next = applyOperation(next, { type: 'invertConnector', id });
    assert.equal(graph(next, []).edges[0].data!.visual.color, 'keyword');
    assert.equal(next.edges[0].source, target);
    assert.equal(next.layout.connectors[id].startMarker, 'diamond-open');
    next = applyOperation(next, {
      type: 'updateConnectorVisual',
      id,
      changes: { colourMode: 'source' },
    });
    assert.equal(graph(next, []).edges[0].data!.visual.color, 'number');
    next = applyOperation(next, {
      type: 'reconnectConnector',
      id,
      end: 'source',
      objectId: source,
      side: 'bottom',
    });
    assert.equal(graph(next, []).edges[0].data!.visual.color, 'keyword');
    next = applyOperation(next, {
      type: 'updateConnectorVisual',
      id,
      changes: { colourMode: 'custom' },
    });
    assert.equal(graph(next, []).edges[0].data!.visual.color, '#123456');
  });

  test('invalid symbols, colour modes and thickness are rejected at the message boundary', () => {
    const { id } = example();
    for (const changes of [
      { startMarker: 'unknown' },
      { endMarker: 4 },
      { colourMode: 'parent' },
      { strokeWidth: 0 },
      { strokeWidth: 13 },
      { strokeWidth: NaN },
      { strokeWidth: Infinity },
    ])
      assert.throws(() =>
        validateOperation({ type: 'updateConnectorVisual', id, changes }),
      );
  });

  test('different symbols at coincident tips remain separate, and shafts stop before hollow markers', () => {
    const route = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    const routes = new Map([
      ['a', route],
      ['b', route],
    ]);
    const options = new Map<string, ArrowEnds>([
      [
        'a',
        { start: false, end: true, endType: 'diamond-open', colour: 'red' },
      ],
      ['b', { start: false, end: true, endType: 'triangle', colour: 'blue' }],
    ]);
    const result = connectionArrows(routes, connectionBands(routes), options);
    assert.equal(result.arrows.size, 2);
    assert.equal(result.arrows.get('a')!.end!.kind, 'diamond-open');
    assert.equal(result.insets.get('a')!.end, 14);
    assert.equal(result.insets.get('b')!.end, 8);
  });

  test('copied semantic context retains explicit endpoint notation', () => {
    const { board, id } = example();
    const next = applyOperation(board, {
      type: 'updateConnectorVisual',
      id,
      changes: {
        startMarker: 'diamond-filled',
        endMarker: 'none',
        lineStyle: 'striped',
      },
    });
    const context = boardContext(
      next,
      emptyCatalog(),
      allObjects(next).map((node) => node.id),
      'connections',
    );
    assert.ok(context.includes('markers: ["diamond-filled","none"]'));
    assert.ok(context.includes('lineStyle: "striped"'));
  });
});
