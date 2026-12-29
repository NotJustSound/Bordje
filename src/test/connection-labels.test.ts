import * as assert from 'node:assert/strict';
import {
  connectionLabelDisplays,
  connectionLabelRegistry,
} from '../webview/connections/connection-labels';
import type { Position } from '../board/model';

const horizontal = [
  { x: 0, y: 0 },
  { x: 500, y: 0 },
];
const label = (
  text = 'Reads',
  point = { x: 250, y: 0 },
): {
  text: string;
  point: Position;
  width: number;
  height: number;
  detached?: boolean;
  anchor?: Position;
  vertical?: boolean;
} => ({
  text,
  point,
  width: 60,
  height: 20,
});
const route = (original = horizontal, offset = 0, bundled = true) => ({
  original,
  display: original.map((p) => ({ x: p.x, y: p.y + offset })),
  bundled,
});

suite('Connection label ownership', () => {
  test('detached labels retain their position and never share ownership or cut a shaft', () => {
    const displays = connectionLabelDisplays(
      new Map([
        ['a', route(horizontal, -2)],
        ['b', route()],
        ['c', route()],
      ]),
      new Map([
        [
          'a',
          {
            ...label('Reads', { x: 250, y: -40 }),
            detached: true,
            anchor: { x: 250, y: 0 },
          },
        ],
        ['b', label()],
        ['c', { ...label(), vertical: true, width: 20, height: 60 }],
      ]),
    );
    assert.deepEqual(displays.get('a')?.point, { x: 250, y: -40 });
    assert.deepEqual(displays.get('a')?.origin, { x: 250, y: -2 });
    assert.equal(displays.get('a')?.gapWidth, 0);
    assert.equal(displays.get('a')?.gapHeight, 0);
    for (const id of ['a', 'b', 'c'])
      assert.deepEqual(displays.get(id)?.members, [id]);
  });
  test('equal names share one label centred across only their owning bands', () => {
    const displays = connectionLabelDisplays(
      new Map([
        ['a', route(horizontal, -2)],
        ['b', route(horizontal, 0)],
        ['c', route(horizontal, 2)],
      ]),
      new Map([
        ['a', label()],
        ['b', label()],
        ['c', label('Writes')],
      ]),
    );
    assert.equal(displays.get('a'), displays.get('b'));
    assert.deepEqual(displays.get('a')?.members, ['a', 'b']);
    assert.equal(displays.get('a')?.point.y, -1);
    assert.equal(displays.get('c')?.point.y, 2);
    assert.ok(
      Math.abs(displays.get('c')!.point.x - displays.get('a')!.point.x) >= 64,
    );
  });

  test('shared gaps cover every owning lane even in wide bundles', () => {
    const routes = new Map(
      Array.from({ length: 30 }, (_, i) => [
        String(i),
        route(horizontal, i * 2),
      ]),
    );
    const labels = new Map([...routes.keys()].map((id) => [id, label()]));
    const displays = connectionLabelDisplays(routes, labels);
    assert.equal(new Set(displays.values()).size, 1);
    assert.equal(displays.get('0')?.gapHeight, 78);
    assert.equal(displays.get('0')?.height, 20);
  });

  test('crossings, separate branches and disabled bundling retain independent labels', () => {
    const vertical: Position[] = [
      { x: 250, y: -200 },
      { x: 250, y: 200 },
    ];
    const branch: Position[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 200 },
    ];
    for (const other of [
      route(vertical),
      route(branch),
      route(horizontal, 0, false),
    ]) {
      const displays = connectionLabelDisplays(
        new Map([
          ['a', route()],
          ['b', other],
        ]),
        new Map([
          ['a', label()],
          ['b', label()],
        ]),
      );
      assert.notEqual(displays.get('a'), displays.get('b'));
    }
  });

  test('diagonal and reversed shared runs can share names without depending on mount order', () => {
    const diagonal = [
      { x: 0, y: 0 },
      { x: 500, y: 500 },
    ];
    const routes = new Map([
      ['b', route([...diagonal].reverse())],
      ['a', route(diagonal)],
    ]);
    const labels = new Map([
      ['b', label('Reads', { x: 200, y: 200 })],
      ['a', label('Reads', { x: 250, y: 250 })],
    ]);
    const displays = connectionLabelDisplays(routes, labels);
    assert.equal(displays.get('a'), displays.get('b'));
    assert.equal(displays.get('a')?.owner, 'a');
  });

  test('crossing bundled routes still avoid overlapping labels', () => {
    const horizontalRun: Position[] = [
      { x: 0, y: 0 },
      { x: 500, y: 0 },
    ];
    const verticalRun: Position[] = [
      { x: 250, y: -200 },
      { x: 250, y: 200 },
    ];
    const displays = connectionLabelDisplays(
      new Map([
        ['a', route(horizontalRun)],
        ['b', route(verticalRun)],
      ]),
      new Map([
        ['a', label('Reads', { x: 250, y: 0 })],
        ['b', label('Writes', { x: 250, y: 0 })],
      ]),
    );
    const a = displays.get('a')!;
    const b = displays.get('b')!;
    assert.ok(
      Math.abs(a.point.x - b.point.x) >= (a.width + b.width) / 2 + 4 ||
        Math.abs(a.point.y - b.point.y) >= (a.height + b.height) / 2 + 4,
    );
  });

  test('per-edge label subscriptions notify only affected edges and skip work with zero labels', async () => {
    const registry = connectionLabelRegistry({});
    let globalCalls = 0;
    const unsubGlobal = registry.subscribe(() => {
      globalCalls++;
    });
    const removeRouteA = registry.route('a', route(horizontal));
    await Promise.resolve();
    assert.equal(globalCalls, 0);

    let aCalls = 0;
    let bCalls = 0;
    const unsubA = registry.subscribeEdge('a', () => {
      aCalls++;
    });
    const unsubB = registry.subscribeEdge('b', () => {
      bCalls++;
    });
    const removeRouteB = registry.route('b', route(horizontal, 40, false));
    const removeLabelA = registry.label('a', label('Reads'));
    await Promise.resolve();
    assert.equal(aCalls, 1);
    assert.equal(bCalls, 0);
    assert.equal(registry.snapshotEdge('a')?.text, 'Reads');
    assert.equal(registry.snapshotEdge('b'), undefined);

    // Updating an unrelated unlabelled route must not notify edge 'a'.
    registry.route('b', route(horizontal, 60, false));
    await Promise.resolve();
    assert.equal(aCalls, 1);
    assert.equal(bCalls, 0);

    removeLabelA();
    removeRouteA();
    removeRouteB();
    unsubA();
    unsubB();
    unsubGlobal();
  });
});
