import * as assert from 'node:assert/strict';
import { createBoard, defaultVisual } from '../board/model';
import { emptyCatalog } from '../board/legend/types';
import {
  graph,
  elevateSelection,
  reconcileEdges,
  reconcileNodes,
} from '../webview/canvas/graph';

function example() {
  const board = createBoard('board', 'Original');
  for (const [index, id] of ['a', 'b', 'c'].entries()) {
    board.nodes.push({ id, text: id });
    board.layout.objects[id] = defaultVisual({ x: index * 300, y: 0 });
  }
  for (const source of ['a', 'c']) {
    const id = source + 'b';
    board.edges.push({
      id,
      source,
      target: 'b',
      direction: 'forward',
      label: '',
    });
    board.layout.connectors[id] = {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      colourMode: 'target',
    };
  }
  return board;
}

suite('Canvas host reconciliation', () => {
  test('metadata and text edits reuse geometry and unrelated elements across cloned states', () => {
    const first = graph(example(), []);
    const board = structuredClone(first.board);
    board.name = 'Renamed';
    const renamed = graph(board, [], undefined, undefined, first);
    assert.equal(renamed.board.name, 'Renamed');
    assert.equal(renamed.nodes, first.nodes);
    assert.equal(renamed.edges, first.edges);
    const edited = structuredClone(board);
    edited.nodes[0].text = 'Updated';
    const next = graph(edited, [], undefined, undefined, renamed);
    assert.equal(next.nodes[0].data.object.text, 'Updated');
    assert.equal(next.nodes[0].data.visual, first.nodes[0].data.visual);
    assert.equal(next.nodes[1], first.nodes[1]);
    assert.equal(next.edges, first.edges);
    const moved = structuredClone(edited);
    moved.layout.objects.a.x = 40;
    moved.nodes.reverse();
    const after = graph(moved, [], undefined, undefined, next);
    assert.equal(after.nodes[0], first.nodes[2]);
    assert.equal(after.nodes[2].position.x, 40);
    assert.equal(after.edges[0].data!.sourceBounds.x, 40);
    assert.equal(after.edges[1], first.edges[1]);
  });
  test('dependent colours, missing files, marker themes and stacking follow the host', () => {
    const board = example();
    board.nodes[1].typeId = 'type';
    board.layout.objects.b = { x: 300, y: 0, width: 100, height: 100 };
    const catalog = emptyCatalog();
    catalog.types.push({
      id: 'type',
      name: 'Type',
      description: '',
      style: defaultVisual({ x: 0, y: 0 }),
    });
    const first = graph(board, [], catalog);
    const updated = structuredClone(catalog);
    updated.types[0].style.fill = '#123456';
    const next = graph(
      structuredClone(board),
      ['a'],
      updated,
      undefined,
      first,
    );
    assert.equal(next.nodes[0].data.missing, true);
    assert.equal(next.nodes[1].data.visual.fill, '#123456');
    assert.equal(next.nodes[2], first.nodes[2]);
    assert.deepEqual(next.edges, graph(board, [], updated).edges);
    const themed = graph(board, ['a'], updated, () => '#abcdef', next);
    assert.deepEqual(
      themed.edges,
      graph(board, [], updated, () => '#abcdef').edges,
    );
    const reordered = structuredClone(board);
    reordered.layout.objects.a.zIndex = 5;
    const ranked = graph(reordered, [], updated, undefined, themed);
    assert.deepEqual(ranked.nodes, graph(reordered, [], updated).nodes);
    const elevated = elevateSelection(ranked.nodes, ranked.edges);
    const selected = elevateSelection(
      ranked.nodes.map((node, i) => (i ? node : { ...node, selected: true })),
      ranked.edges,
    );
    assert.equal(selected.nodes[1], elevated.nodes[1]);
    assert.equal(selected.edges[0], elevated.edges[0]);
    assert.ok(selected.nodes[0].zIndex! > elevated.nodes[0].zIndex!);
  });
  test('a rejected drag restores host positions while retaining measurement and selection', () => {
    const { nodes, edges } = graph(example(), []);
    const initial = new Set(['a', 'ab']);
    const measured = { width: 200, height: 100 };
    const lookup = new Map([['a', { measured }]]);
    const controlled = reconcileNodes([], nodes, initial, false, lookup);
    const links = reconcileEdges([], edges, initial);
    assert.equal(
      reconcileNodes(controlled, nodes, initial, false, lookup),
      controlled,
    );
    assert.equal(reconcileEdges(links, edges, initial), links);
    const drag = [
      { ...controlled[0], position: { x: 50, y: 10 } },
      ...controlled.slice(1),
    ];
    assert.equal(reconcileNodes(drag, nodes, initial, true, lookup), drag);
    const restored = reconcileNodes(drag, nodes, initial, false, lookup);
    assert.equal(restored[0].position, nodes[0].position);
    assert.equal(restored[0].selected, true);
    assert.equal(restored[0].measured, measured);
    assert.equal(restored[1], controlled[1]);
  });
});
