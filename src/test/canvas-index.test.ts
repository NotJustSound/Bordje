import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  allObjects,
  applyOperations,
  createBoard,
  defaultVisual,
  linkedSelectionIds,
  selectionIds,
  type Board,
  type Position,
} from '../board/model';
import {
  alignedSegments,
  compactRoute,
  routeIntersectsBox,
  type MovingRoute,
} from '../board/layout/routing';
import { textSizePixels } from '../board/rendering/text-formatting';
import {
  graph,
  reconcileEdges,
  reconcileNodes,
  type ConnectorEdge,
  type ObjectNode,
} from '../webview/canvas/graph';
import {
  getRenderedRouteIndex,
  invalidateRenderedRoutes,
  RouteSpatialIndex,
  updateCanvasIndex,
} from '../webview/canvas/canvas-index';
import {
  snapDrag,
  snapDragIndexed,
  snapResize,
  snapResizeIndexed,
  type SnapRect,
} from '../webview/canvas/snapping';
import { IntervalIndex, SpatialIndex } from '../webview/canvas/spatial-index';
import {
  movedGeometry,
  prepareMovingRoutes,
} from '../webview/connections/moving-routes';

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sortedIds(items: readonly { id: string }[]): string[] {
  return items.map((item) => item.id).sort();
}

function refPointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function refRouteDistance(points: Position[], point: { x: number; y: number }) {
  if (points.length === 1)
    return Math.hypot(point.x - points[0].x, point.y - points[0].y);
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const d = refPointToSegmentDistance(
      point.x,
      point.y,
      points[i - 1].x,
      points[i - 1].y,
      points[i].x,
      points[i].y,
    );
    if (d < best) best = d;
  }
  return best;
}

function makeRichDeterministicBoard(): {
  board: Board;
  routes: Map<string, Position[]>;
} {
  const board = createBoard('det-board', 'Deterministic Edge Cases');
  const addObj = (
    id: string,
    x: number,
    y: number,
    width: number,
    height: number,
    opts: {
      text?: string;
      kind?: 'group';
      groupId?: string;
      entries?: Board['nodes'];
      textSize?: number;
    } = {},
  ) => {
    const node = {
      id,
      text: opts.text ?? id,
      ...(opts.kind ? { kind: opts.kind } : {}),
      ...(opts.groupId ? { groupId: opts.groupId } : {}),
      ...(opts.entries ? { entries: opts.entries } : {}),
    };
    board.layout.objects[id] = {
      ...defaultVisual({ x, y }, opts.kind === 'group' ? 'group' : 'rectangle'),
      width,
      height,
      ...(opts.textSize !== undefined ? { textSize: opts.textSize } : {}),
    };
    return node;
  };

  // 3-level nested groups in negative coordinates
  const leafA = addObj('leaf-a', -4000, -3000, 120, 60, {
    text: 'Deep leaf A',
  });
  const leafB = addObj('leaf-b', -3800, -3000, 120, 60, {
    groupId: 'link-1',
    text: 'Deep leaf B',
  });
  const innerGroup = addObj('group-inner', -4040, -3040, 400, 160, {
    kind: 'group',
    entries: [leafA, leafB],
  });
  const midGroup = addObj('group-mid', -4080, -3080, 480, 240, {
    kind: 'group',
    entries: [innerGroup],
  });
  const outerGroup = addObj('group-outer', -4120, -3120, 560, 320, {
    kind: 'group',
    entries: [midGroup],
  });

  // Coincident items (exact same bounds)
  const coinc1 = addObj('coinc-1', -200, -100, 100, 80);
  const coinc2 = addObj('coinc-2', -200, -100, 100, 80);
  const coinc3 = addObj('coinc-3', -200, -100, 100, 80, { groupId: 'link-1' });

  // Distant alignment anchors across huge cross-axis gaps
  const distantX = addObj('distant-x', -200, 25000, 140, 80, {
    text: 'Distant X anchor\n'.repeat(6),
    textSize: 24,
  });
  const distantY = addObj('distant-y', 30000, -100, 140, 80);

  // Equal-spacing row with blocker scenario
  const rowA = addObj('row-a', 0, 500, 100, 80);
  const rowB = addObj('row-b', 200, 500, 100, 80);
  const rowC = addObj('row-c', 400, 500, 100, 80);
  const rowFrame = addObj('row-frame', -20, 480, 560, 140, { kind: 'group' });

  board.nodes.push(
    outerGroup,
    coinc1,
    coinc2,
    coinc3,
    distantX,
    distantY,
    rowA,
    rowB,
    rowC,
    rowFrame,
  );

  // Connections: self-loop, bundled manual routes, automatic route, long U-shape
  const addEdge = (
    id: string,
    source: string,
    target: string,
    visual: Partial<Board['layout']['connectors'][string]> = {},
  ) => {
    board.edges.push({ id, source, target, label: id, direction: 'forward' });
    board.layout.connectors[id] = {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      ...visual,
    };
  };
  addEdge('self-loop', 'leaf-a', 'leaf-a', {
    targetSide: 'right',
    bendPoints: [
      { x: -3850, y: -2970 },
      { x: -3850, y: -3080 },
      { x: -3940, y: -3080 },
    ],
  });
  addEdge('bundle-1', 'leaf-a', 'row-a', {
    bendPoints: [
      { x: -3850, y: -2970 },
      { x: -3850, y: 200 },
      { x: -30, y: 200 },
      { x: -30, y: 540 },
    ],
  });
  addEdge('bundle-2', 'leaf-b', 'row-b', {
    bendPoints: [
      { x: -3650, y: -2970 },
      { x: -3650, y: 200 },
      { x: 170, y: 200 },
      { x: 170, y: 540 },
    ],
  });
  addEdge('bundle-3', 'coinc-1', 'row-c', {
    bendPoints: [
      { x: -70, y: -60 },
      { x: -70, y: 200 },
      { x: 370, y: 200 },
      { x: 370, y: 540 },
    ],
  });
  addEdge('auto-edge', 'row-a', 'distant-x', {
    bendOrigin: 'automatic',
    bendPoints: [
      { x: 130, y: 540 },
      { x: 130, y: 12000 },
      { x: -230, y: 12000 },
      { x: -230, y: 25040 },
    ],
  });
  addEdge('long-u', 'distant-x', 'distant-y', {
    bendPoints: [
      { x: -600, y: 25040 },
      { x: -600, y: -15000 },
      { x: 30000, y: -15000 },
      { x: 30000, y: -60 },
    ],
  });
  addEdge('internal-coinc', 'coinc-1', 'coinc-2', {
    bendPoints: [
      { x: -70, y: -60 },
      { x: -70, y: -10 },
      { x: -230, y: -10 },
      { x: -230, y: -60 },
    ],
  });
  addEdge('straight-edge', 'row-b', 'row-c', { routing: 'straight' });

  const routes = new Map<string, Position[]>([
    [
      'self-loop',
      [
        { x: -3880, y: -2970 },
        { x: -3850, y: -2970 },
        { x: -3850, y: -3080 },
        { x: -3940, y: -3080 },
        { x: -3940, y: -3000 },
      ],
    ],
    [
      'bundle-1',
      [
        { x: -3880, y: -2970 },
        { x: -3850, y: -2970 },
        { x: -3850, y: 200 },
        { x: -30, y: 200 },
        { x: -30, y: 540 },
        { x: 0, y: 540 },
      ],
    ],
    [
      'bundle-2',
      [
        { x: -3680, y: -2970 },
        { x: -3650, y: -2970 },
        { x: -3650, y: 200 },
        { x: 170, y: 200 },
        { x: 170, y: 540 },
        { x: 200, y: 540 },
      ],
    ],
    [
      'bundle-3',
      [
        { x: -100, y: -60 },
        { x: -70, y: -60 },
        { x: -70, y: 200 },
        { x: 370, y: 200 },
        { x: 370, y: 540 },
        { x: 400, y: 540 },
      ],
    ],
    [
      'auto-edge',
      [
        { x: 100, y: 540 },
        { x: 130, y: 540 },
        { x: 130, y: 12000 },
        { x: -230, y: 12000 },
        { x: -230, y: 25040 },
        { x: -200, y: 25040 },
      ],
    ],
    [
      'long-u',
      [
        { x: -200, y: 25040 },
        { x: -600, y: 25040 },
        { x: -600, y: -15000 },
        { x: 30000, y: -15000 },
        { x: 30000, y: -60 },
      ],
    ],
    [
      'internal-coinc',
      [
        { x: -100, y: -60 },
        { x: -70, y: -60 },
        { x: -70, y: -10 },
        { x: -230, y: -10 },
        { x: -230, y: -60 },
        { x: -200, y: -60 },
      ],
    ],
    [
      'straight-edge',
      [
        { x: 300, y: 540 },
        { x: 400, y: 540 },
      ],
    ],
  ]);

  return { board, routes };
}

function makeRandomBoard(
  seed: number,
  objectCount: number,
  edgeCount: number,
  spread: number,
): { board: Board; routes: Map<string, Position[]> } {
  const rand = mulberry32(seed);
  const board = createBoard(`rand-${seed}`, `Random ${seed}`);
  const ids: string[] = [];
  for (let i = 0; i < objectCount; i++) {
    const id = `n-${i}`;
    ids.push(id);
    // Mix negative coordinates, coincident clusters, and wide gaps.
    const x =
      i % 15 === 0 && i > 0
        ? board.layout.objects[ids[i - 1]].x
        : Math.round((rand() - 0.5) * spread);
    const y =
      i % 15 === 0 && i > 0
        ? board.layout.objects[ids[i - 1]].y
        : Math.round((rand() - 0.5) * spread);
    const width = 40 + Math.floor(rand() * 200);
    const height = 40 + Math.floor(rand() * 140);
    const kind = i % 17 === 0 ? 'group' : undefined;
    const groupId = i % 19 === 0 ? `g-${i % 4}` : undefined;
    board.nodes.push({
      id,
      text: `Obj ${i}`,
      ...(kind ? { kind } : {}),
      ...(groupId ? { groupId } : {}),
    });
    board.layout.objects[id] = {
      ...defaultVisual({ x, y }, kind ?? 'rectangle'),
      width,
      height,
    };
  }
  const routes = new Map<string, Position[]>();
  const sharedLanes = [-200, 0, 200, 500, 1200];
  for (let i = 0; i < edgeCount; i++) {
    const id = `e-${i}`;
    const source = ids[Math.floor(rand() * ids.length)];
    const target = i % 13 === 0 ? source : ids[Math.floor(rand() * ids.length)];
    const sv = board.layout.objects[source];
    const tv = board.layout.objects[target];
    const manual = rand() < 0.7;
    const laneY = sharedLanes[i % sharedLanes.length];
    const bends: Position[] = [
      { x: sv.x + sv.width + 30, y: sv.y + sv.height / 2 },
      { x: sv.x + sv.width + 30, y: laneY },
      { x: tv.x - 30, y: laneY },
      { x: tv.x - 30, y: tv.y + tv.height / 2 },
    ];
    board.edges.push({
      id,
      source,
      target,
      label: `L${i}`,
      direction: 'forward',
    });
    board.layout.connectors[id] = {
      routing: i % 9 === 0 ? 'straight' : 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      ...(manual
        ? {
            bendPoints: bends,
            ...(i % 11 === 0 ? { bendOrigin: 'automatic' as const } : {}),
          }
        : {}),
    };
    if (i % 9 === 0) {
      routes.set(id, [
        { x: sv.x + sv.width, y: sv.y + sv.height / 2 },
        { x: tv.x, y: tv.y + tv.height / 2 },
      ]);
    } else {
      routes.set(id, [
        { x: sv.x + sv.width, y: sv.y + sv.height / 2 },
        ...bends,
        { x: tv.x, y: tv.y + tv.height / 2 },
      ]);
    }
  }
  return { board, routes };
}

/** Exact original unindexed `prepareMovingRoutes` algorithm used as test oracle. */
function referencePrepareMovingRoutes(
  moved: ObjectNode[],
  edges: ConnectorEdge[],
  renderedConnectionRoutes: ReadonlyMap<string, Position[]>,
) {
  const movingIds = new Set(
    moved.flatMap((node) => [
      node.id,
      ...allObjects({ nodes: node.data.object.entries ?? [] }).map(
        (entry) => entry.id,
      ),
    ]),
  );
  const routes = [...renderedConnectionRoutes]
    .filter(([id]) =>
      edges.some(
        (edge) =>
          edge.id === id &&
          !edge.hidden &&
          edge.data?.visual.routing === 'elbow' &&
          edge.data.visual.bendOrigin !== 'automatic',
      ),
    )
    .map(([id, points]) => [id, compactRoute(points)] as const);
  const movingTogether = new Set(
    edges
      .filter(
        (edge) => movingIds.has(edge.source) && movingIds.has(edge.target),
      )
      .map((edge) => edge.id),
  );
  const bundled = routes.filter(([id, route]) =>
    route
      .slice(1, -2)
      .some((_, offset) =>
        routes.some(
          ([peerId, peer]) =>
            peerId !== id && alignedSegments(peer, route, offset + 1).length,
        ),
      ),
  );
  const affected = new Set(
    edges
      .filter(
        (edge) => movingIds.has(edge.source) || movingIds.has(edge.target),
      )
      .map((edge) => edge.id),
  );
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const [id, route] of bundled) {
      if (affected.has(id)) continue;
      if (
        bundled.some(
          ([peerId, peer]) =>
            affected.has(peerId) &&
            route
              .slice(1, -2)
              .some(
                (_, index) => alignedSegments(peer, route, index + 1).length,
              ),
        )
      ) {
        affected.add(id);
        expanded = true;
      }
    }
  }
  const keepTerminalLane = (id: string, route: Position[], index: number) =>
    routes.some(([peerId, peer]) => {
      if (peerId === id) return false;
      const edge = edges.find((edge) => edge.id === peerId)!;
      return alignedSegments(peer, route, index).some(
        (segment) =>
          (segment !== 1 && segment !== peer.length - 3) ||
          (segment === 1 && !movingIds.has(edge.source)) ||
          (segment === peer.length - 3 && !movingIds.has(edge.target)),
      );
    });
  const pinnedRoutes = new Map(
    routes
      .filter(
        ([id]) =>
          edges.some(
            (edge) =>
              edge.id === id && edge.data?.visual.bendPoints !== undefined,
          ) &&
          (movingTogether.has(id) ||
            (affected.has(id) && bundled.some(([peerId]) => peerId === id))),
      )
      .map(([id, route]): [string, MovingRoute] => [
        id,
        {
          points: route,
          translateWithEndpoints: movingTogether.has(id),
          keepSourceLane: keepTerminalLane(id, route, 1),
          keepTargetLane: keepTerminalLane(id, route, route.length - 3),
        },
      ]),
  );
  return { movingIds, pinnedRoutes };
}

function assertSnapEqual(
  actual: ReturnType<typeof snapDrag>,
  expected: ReturnType<typeof snapDrag>,
  label: string,
) {
  assert.equal(actual.offset.x, expected.offset.x, `${label} offset.x`);
  assert.equal(actual.offset.y, expected.offset.y, `${label} offset.y`);
  assert.deepEqual(actual.guides, expected.guides, `${label} guides`);
}

suite('Canvas spatial, snap, route, and topology indexes', () => {
  test('SpatialIndex matches exhaustive scans across edge cases', () => {
    const empty = new SpatialIndex<string>([]);
    assert.equal(empty.size, 0);
    assert.equal(empty.rootBounds, undefined);
    assert.equal(
      empty.enclosesAll({ left: 0, top: 0, right: 1, bottom: 1 }),
      true,
    );
    assert.deepEqual(empty.queryPoint(0, 0), []);
    assert.deepEqual(
      empty.queryEnclosed({ left: 0, top: 0, right: 1, bottom: 1 }),
      [],
    );

    const entries = [
      { item: 'neg', minX: -5000, minY: -3000, maxX: -4800, maxY: -2900 },
      { item: 'zero', minX: 10, minY: 10, maxX: 10, maxY: 10 },
      { item: 'c1', minX: 50, minY: 50, maxX: 100, maxY: 100 },
      { item: 'c2', minX: 50, minY: 50, maxX: 100, maxY: 100 },
      { item: 'span', minX: -10000, minY: 0, maxX: 10000, maxY: 5 },
    ];
    const index = new SpatialIndex(entries, 2);
    assert.equal(index.size, 5);
    assert.ok(index.estimatedBytes > 0);
    assert.equal(
      index.enclosesAll({
        left: -10000,
        top: -3000,
        right: 10000,
        bottom: 100,
      }),
      true,
    );
    assert.equal(
      index.enclosesAll({ left: -9999, top: -3000, right: 10000, bottom: 100 }),
      false,
    );

    const boxes = [
      { left: 10, top: 10, right: 10, bottom: 10 },
      { left: 50, top: 50, right: 100, bottom: 100 },
      { left: 0, top: 0, right: 10, bottom: 10 },
      { left: -6000, top: -4000, right: -4500, bottom: -2500 },
      { left: 999, top: -10, right: 1001, bottom: 20 },
    ];
    for (const box of boxes) {
      const refOverlap = entries
        .filter(
          (e) =>
            e.maxX >= box.left &&
            e.minX <= box.right &&
            e.maxY >= box.top &&
            e.minY <= box.bottom,
        )
        .map((e) => e.item)
        .sort();
      assert.deepEqual(index.queryBox(box).sort(), refOverlap);

      const refEnclosed = entries
        .filter(
          (e) =>
            e.minX >= box.left &&
            e.minY >= box.top &&
            e.maxX <= box.right &&
            e.maxY <= box.bottom,
        )
        .map((e) => e.item)
        .sort();
      assert.deepEqual(index.queryEnclosed(box).sort(), refEnclosed);
    }
    assert.deepEqual(index.queryPoint(10, 10).sort(), ['zero']);
    assert.deepEqual(index.queryPoint(75, 75).sort(), ['c1', 'c2']);
    assert.deepEqual(index.queryPoint(500, 2).sort(), ['span']);
  });

  test('IntervalIndex matches exhaustive open-overlap checks', () => {
    const entries = [
      { item: 'neg', start: -500, end: -100 },
      { item: 'touch-l', start: 0, end: 100 },
      { item: 'zero', start: 100, end: 100 },
      { item: 'touch-r', start: 100, end: 200 },
      { item: 'wide', start: -200, end: 400 },
      { item: 'dup1', start: 50, end: 150 },
      { item: 'dup2', start: 50, end: 150 },
    ];
    const index = new IntervalIndex(entries);
    const queries = [
      [-600, -500],
      [-500, -499],
      [0, 100],
      [100, 100],
      [99, 101],
      [100, 200],
      [-1000, 1000],
    ];
    for (const [qStart, qEnd] of queries) {
      const actual: string[] = [];
      index.queryOpenOverlap(qStart, qEnd, (item) => actual.push(item));
      const expected = entries
        .filter((e) => Math.min(e.end, qEnd) > Math.max(e.start, qStart))
        .map((e) => e.item);
      assert.deepEqual(actual.sort(), expected.sort());
    }
  });

  test('Indexed snapping, routing, selection and spatial queries match exhaustive references on deterministic edge-case board', () => {
    const { board, routes } = makeRichDeterministicBoard();
    const snap = graph(board, []);
    const index = updateCanvasIndex(
      undefined,
      snap.board,
      snap.nodes,
      snap.edges,
    );

    // Topology queries match board/model references.
    for (const ids of [
      ['leaf-a'],
      ['leaf-b'],
      ['group-outer'],
      ['coinc-1', 'row-a'],
    ]) {
      assert.deepEqual(
        index.linkedSelectionIds(ids).sort(),
        linkedSelectionIds(snap.board, ids).sort(),
      );
      assert.deepEqual(
        index.selectionIds(ids).sort(),
        selectionIds(snap.board, ids).sort(),
      );
    }

    // Incident and internal edges match exhaustive scans (self-loop deduplicated).
    const testSets = [
      new Set(['leaf-a']),
      new Set(['coinc-1', 'coinc-2']),
      new Set(['row-a', 'row-b', 'row-c']),
    ];
    for (const set of testSets) {
      assert.deepEqual(
        sortedIds(index.incidentEdges(set)),
        sortedIds(
          snap.edges.filter((e) => set.has(e.source) || set.has(e.target)),
        ),
      );
      assert.deepEqual(
        sortedIds(index.internalEdges(set)),
        sortedIds(
          snap.edges.filter((e) => set.has(e.source) && set.has(e.target)),
        ),
      );
    }

    // Snapping matches exhaustive snapDrag/snapResize including coincident ties,
    // distant alignment anchors, negative coords, and excluded carried children.
    const visibleRects = index.visibleRects as SnapRect[];
    const snapIndex = index.snapIndex;
    const carried = new Set(index.descendantsById.get('group-outer') ?? []);
    const outerNode = index.nodeById.get('group-outer')!;
    const movingVariants: {
      moving: SnapRect[];
      exclude?: ReadonlySet<string>;
    }[] = [
      {
        moving: [
          {
            id: outerNode.id,
            x: outerNode.position.x + 2,
            y: outerNode.position.y - 3,
            width: outerNode.data.visual.width,
            height: outerNode.data.visual.height,
            kind: 'group',
          },
        ],
        exclude: carried,
      },
      {
        moving: [{ id: 'coinc-1', x: -197, y: -98, width: 100, height: 80 }],
      },
      {
        moving: [{ id: 'row-c', x: 400, y: 500, width: 100, height: 80 }],
      },
    ];
    for (const { moving, exclude } of movingVariants) {
      const refTargets = visibleRects.filter((r) => !exclude?.has(r.id));
      for (const zoom of [0.25, 0.5, 1, 2]) {
        for (const spacing of [20, 25, false] as const) {
          assertSnapEqual(
            snapDragIndexed(moving, snapIndex, zoom, spacing, exclude),
            snapDrag(moving, refTargets, zoom, spacing),
            `det snapDrag z=${zoom} s=${spacing}`,
          );
        }
      }
    }

    for (const dir of [
      [-1, -1],
      [0, -1],
      [1, -1],
      [-1, 0],
      [1, 0],
      [-1, 1],
      [0, 1],
      [1, 1],
    ]) {
      const rect = { x: -200, y: -100, width: 102, height: 79 };
      const exclude = new Set(['coinc-1']);
      const refTargets = visibleRects.filter((r) => !exclude.has(r.id));
      assert.deepEqual(
        snapResizeIndexed(rect, dir, snapIndex, 1, 20, undefined, exclude),
        snapResize(rect, dir, refTargets, 1, 20),
      );
    }

    // RouteSpatialIndex matches exhaustive checks (including long U-shape crossing empty space).
    const routeMap = new Map<string, Position[]>();
    for (const [id, pts] of routes) routeMap.set(id, pts);
    invalidateRenderedRoutes();
    const routeIndex = getRenderedRouteIndex(routeMap);
    const viewBoxes = [
      { left: -700, top: -16000, right: -500, bottom: -14000 },
      { left: -500, top: 100, right: 500, bottom: 300 },
      { left: -20000, top: -20000, right: 40000, bottom: 40000 },
      { left: 10000, top: 10000, right: 11000, bottom: 11000 },
    ];
    for (const box of viewBoxes) {
      const refHits = [...routes]
        .filter(([, pts]) => routeIntersectsBox(pts, box))
        .map(([id]) => id)
        .sort();
      assert.deepEqual(routeIndex.queryIntersectingBox(box).sort(), refHits);
      const vp = routeIndex.queryViewport(box);
      const actualVp =
        vp === 'all' ? [...routes.keys()].sort() : [...vp].sort();
      assert.deepEqual(actualVp, refHits);
    }
    const hitPoint = { x: -600, y: 0 };
    const refRouteHits = [...routes]
      .map(([id, pts]) => ({ id, distance: refRouteDistance(pts, hitPoint) }))
      .filter((h) => h.distance <= 5)
      .sort(
        (a, b) =>
          a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
    assert.deepEqual(routeIndex.hitTest(hitPoint, 5), refRouteHits);

    // prepareMovingRoutes & movedGeometry exact match.
    for (const moveIds of [
      ['leaf-a'],
      ['group-outer'],
      ['coinc-1', 'coinc-2'],
      ['row-a'],
    ]) {
      const movedNodes = moveIds.map((id) => {
        const node = index.nodeById.get(id)!;
        return {
          ...node,
          position: { x: node.position.x + 40, y: node.position.y + 20 },
        };
      });
      const indexedPrep = prepareMovingRoutes(
        movedNodes,
        snap.edges,
        routes,
        index,
      );
      const refPrep = referencePrepareMovingRoutes(
        movedNodes,
        snap.edges,
        routes,
      );
      assert.deepEqual(
        [...indexedPrep.movingIds].sort(),
        [...refPrep.movingIds].sort(),
      );
      assert.deepEqual(
        [...indexedPrep.pinnedRoutes].sort(([a], [b]) => a.localeCompare(b)),
        [...refPrep.pinnedRoutes].sort(([a], [b]) => a.localeCompare(b)),
      );
      assert.deepEqual(
        movedGeometry(snap.board, movedNodes, indexedPrep.pinnedRoutes, index),
        movedGeometry(snap.board, movedNodes, refPrep.pinnedRoutes),
      );
    }
  });

  test('Randomized sparse and dense boards match exhaustive references', () => {
    const configs = [
      { seed: 42, objects: 120, edges: 180, spread: 40000 }, // sparse
      { seed: 1337, objects: 140, edges: 240, spread: 1600 }, // dense
    ];
    for (const { seed, objects, edges, spread } of configs) {
      const { board, routes } = makeRandomBoard(seed, objects, edges, spread);
      const snap = graph(board, []);
      const nodes: ObjectNode[] = snap.nodes.map((n, i) => ({
        ...n,
        hidden: i % 29 === 0,
        selectable: i % 31 !== 0,
      }));
      const index = updateCanvasIndex(undefined, snap.board, nodes, snap.edges);
      const rand = mulberry32(seed + 99);
      const visibleRects = index.visibleRects as SnapRect[];
      const snapIndex = index.snapIndex;

      // 30 drag snap queries
      for (let t = 0; t < 30; t++) {
        const pick = nodes[Math.floor(rand() * nodes.length)];
        const moving: SnapRect[] = [
          {
            id: pick.id,
            x: pick.position.x + Math.round((rand() - 0.5) * 14),
            y: pick.position.y + Math.round((rand() - 0.5) * 14),
            width: pick.data.visual.width,
            height: pick.data.visual.height,
            kind: pick.data.object.kind,
          },
        ];
        const zoom = [0.25, 0.5, 1, 2][t % 4];
        const spacing = ([20, 25, false] as const)[t % 3];
        assertSnapEqual(
          snapDragIndexed(moving, snapIndex, zoom, spacing),
          snapDrag(moving, visibleRects, zoom, spacing),
          `seed=${seed} drag#${t}`,
        );
      }

      // 24 resize snap queries across all directions
      const dirs = [
        [-1, -1],
        [0, -1],
        [1, -1],
        [-1, 0],
        [1, 0],
        [-1, 1],
        [0, 1],
        [1, 1],
      ];
      for (let t = 0; t < 24; t++) {
        const pick = nodes[Math.floor(rand() * nodes.length)];
        const exclude = new Set([pick.id]);
        const rect = {
          x: pick.position.x,
          y: pick.position.y,
          width: 40 + Math.round(rand() * 200),
          height: 40 + Math.round(rand() * 140),
        };
        const dir = dirs[t % dirs.length];
        const zoom = [0.5, 1, 2][t % 3];
        const spacing = ([20, 25, false] as const)[t % 3];
        const minimum = { width: 40, height: 40 };
        assert.deepEqual(
          snapResizeIndexed(
            rect,
            dir,
            snapIndex,
            zoom,
            spacing,
            minimum,
            exclude,
          ),
          snapResize(
            rect,
            dir,
            visibleRects.filter((r) => !exclude.has(r.id)),
            zoom,
            spacing,
            minimum,
          ),
        );
      }

      // 20 box selection, viewport culling, and hit-test queries
      const routeIndex = new RouteSpatialIndex(routes);
      for (let t = 0; t < 20; t++) {
        const x1 = (rand() - 0.5) * spread;
        const y1 = (rand() - 0.5) * spread;
        const x2 = x1 + rand() * (spread * 0.4);
        const y2 = y1 + rand() * (spread * 0.4);
        const box = { left: x1, top: y1, right: x2, bottom: y2 };

        const refSelection = nodes
          .filter((node) => {
            if (node.hidden || node.selectable === false) return false;
            const w = node.measured?.width ?? node.data.visual.width;
            const h = node.measured?.height ?? node.data.visual.height;
            if (node.data.object.kind)
              return (
                node.position.x >= box.left &&
                node.position.y >= box.top &&
                node.position.x + w <= box.right &&
                node.position.y + h <= box.bottom
              );
            return (
              node.position.x < box.right &&
              node.position.y < box.bottom &&
              node.position.x + w > box.left &&
              node.position.y + h > box.top
            );
          })
          .map((n) => n.id)
          .sort();
        assert.deepEqual(
          sortedIds(index.querySelectionHits(box)),
          refSelection,
        );

        const refViewportObjs = nodes
          .filter((node) => {
            if (node.hidden) return false;
            const v = node.data.visual;
            const w = node.measured?.width ?? v.width;
            const h = node.measured?.height ?? v.height;
            const font = Math.max(16, textSizePixels(v.textSize));
            const label =
              node.data.definition?.name ??
              node.data.object.objectType ??
              (node.data.object.typeId
                ? 'Missing type: ' + node.data.object.typeId
                : '');
            const dx = font * 4;
            const dy =
              2 * font * (node.data.object.text.length + label.length + 4);
            return (
              node.position.x - dx <= box.right &&
              node.position.y - dy <= box.bottom &&
              node.position.x + w + dx >= box.left &&
              node.position.y + h + dy >= box.top
            );
          })
          .map((n) => n.id)
          .sort();
        const vpObjs = index.queryViewportObjects(box);
        assert.deepEqual(
          vpObjs === 'all'
            ? nodes
                .filter((n) => !n.hidden)
                .map((n) => n.id)
                .sort()
            : [...vpObjs].sort(),
          refViewportObjs,
        );

        const refRoutes = [...routes]
          .filter(([, pts]) => routeIntersectsBox(pts, box))
          .map(([id]) => id)
          .sort();
        assert.deepEqual(
          routeIndex.queryIntersectingBox(box).sort(),
          refRoutes,
        );

        const pt = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
        const refObjHits = nodes
          .filter((node) => {
            if (node.hidden) return false;
            const w = node.measured?.width ?? node.data.visual.width;
            const h = node.measured?.height ?? node.data.visual.height;
            return (
              pt.x >= node.position.x &&
              pt.x <= node.position.x + w &&
              pt.y >= node.position.y &&
              pt.y <= node.position.y + h
            );
          })
          .map((n) => n.id)
          .sort();
        assert.deepEqual(sortedIds(index.hitTestObjects(pt)), refObjHits);
      }

      // Moving routes equivalence on random subsets
      const movedNodes = nodes.slice(0, 6).map((n) => ({
        ...n,
        position: { x: n.position.x + 20, y: n.position.y - 20 },
      }));
      const indexedPrep = prepareMovingRoutes(
        movedNodes,
        snap.edges,
        routes,
        index,
      );
      const refPrep = referencePrepareMovingRoutes(
        movedNodes,
        snap.edges,
        routes,
      );
      assert.deepEqual(
        [...indexedPrep.movingIds].sort(),
        [...refPrep.movingIds].sort(),
      );
      assert.deepEqual(
        [...indexedPrep.pinnedRoutes].sort(([a], [b]) => a.localeCompare(b)),
        [...refPrep.pinnedRoutes].sort(([a], [b]) => a.localeCompare(b)),
      );
      assert.deepEqual(
        movedGeometry(snap.board, movedNodes, indexedPrep.pinnedRoutes, index),
        movedGeometry(snap.board, movedNodes, refPrep.pinnedRoutes),
      );
    }
  });

  test('Indexes stay accurate across selection, move, resize, delete, reconnect, undo/redo and replacement', () => {
    const boardId = randomUUID();
    const idA = randomUUID();
    const idB = randomUUID();
    const idC = randomUUID();
    const idAB = randomUUID();
    const idZ = randomUUID();
    const initial = createBoard(boardId, 'Lifecycle');
    for (const [id, x] of [
      [idA, 0],
      [idB, 300],
      [idC, 600],
    ] as const) {
      initial.nodes.push({ id, text: id });
      initial.layout.objects[id] = {
        ...defaultVisual({ x, y: 0 }),
        width: 120,
        height: 80,
      };
    }
    initial.edges.push({
      id: idAB,
      source: idA,
      target: idB,
      label: '',
      direction: 'forward',
    });
    initial.layout.connectors[idAB] = {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
    };

    const sync = (
      prevBoardSnap: ReturnType<typeof graph> | undefined,
      prevNodes: ObjectNode[],
      prevEdges: ConnectorEdge[],
      prevIdx: ReturnType<typeof updateCanvasIndex> | undefined,
      nextBoard: Board,
      lookup: ReadonlyMap<string, Pick<ObjectNode, 'measured'>> = new Map(),
    ) => {
      const snap = graph(nextBoard, [], undefined, undefined, prevBoardSnap);
      const nodes = reconcileNodes(
        prevNodes,
        snap.nodes,
        new Set(),
        false,
        lookup,
      );
      const edges = reconcileEdges(prevEdges, snap.edges, new Set());
      const index = updateCanvasIndex(prevIdx, snap.board, nodes, edges);
      return { snap, nodes, edges, index };
    };

    let state = sync(undefined, [], [], undefined, initial);
    const snapIdxBeforeSelection = state.index.snapIndex;
    const tokenBeforeSelection = state.index.geometryToken;

    // Selection-only update preserves geometryToken and snapIndex identity.
    const selectedNodes = state.nodes.map((n, i) => ({
      ...n,
      selected: i === 0,
    }));
    const afterSelect = updateCanvasIndex(
      state.index,
      state.snap.board,
      selectedNodes,
      state.edges,
    );
    assert.equal(afterSelect.geometryToken, tokenBeforeSelection);
    assert.equal(afterSelect.snapIndex, snapIdxBeforeSelection);

    // Move
    const moved = applyOperations(initial, [
      { type: 'transform', items: [{ id: idA, x: 50, y: 100 }] },
    ]);
    state = sync(state.snap, selectedNodes, state.edges, afterSelect, moved);
    assert.notEqual(state.index.geometryToken, tokenBeforeSelection);
    assert.equal(state.index.nodeById.get(idA)?.position.x, 50);
    assert.deepEqual(sortedIds(state.index.hitTestObjects({ x: 80, y: 120 })), [
      idA,
    ]);
    assert.deepEqual(state.index.hitTestObjects({ x: 20, y: 20 }), []);

    // Resize via host and measured dimensions
    const resized = applyOperations(moved, [
      {
        type: 'transform',
        items: [{ id: idB, x: 300, y: 0, width: 220, height: 140 }],
      },
    ]);
    state = sync(
      state.snap,
      state.nodes,
      state.edges,
      state.index,
      resized,
      new Map([[idB, { measured: { width: 220, height: 140 } }]]),
    );
    assert.deepEqual(
      sortedIds(state.index.hitTestObjects({ x: 500, y: 120 })),
      [idB],
    );

    // Reconnect idAB: idB -> idC
    const reconnected = applyOperations(resized, [
      {
        type: 'reconnectConnector',
        id: idAB,
        end: 'target',
        objectId: idC,
        side: 'left',
      },
    ]);
    state = sync(
      state.snap,
      state.nodes,
      state.edges,
      state.index,
      reconnected,
    );
    assert.deepEqual(sortedIds(state.index.incidentEdges([idB])), []);
    assert.deepEqual(sortedIds(state.index.incidentEdges([idC])), [idAB]);

    // Delete idC (cascades idAB)
    const deleted = applyOperations(reconnected, [
      { type: 'delete', ids: [idC] },
    ]);
    state = sync(state.snap, state.nodes, state.edges, state.index, deleted);
    assert.equal(state.index.nodeById.has(idC), false);
    assert.equal(state.index.edgeById.has(idAB), false);
    assert.deepEqual(sortedIds(state.index.incidentEdges([idA])), []);

    // Undo back to initial
    state = sync(state.snap, state.nodes, state.edges, state.index, initial);
    assert.equal(state.index.nodeById.has(idC), true);
    assert.deepEqual(sortedIds(state.index.incidentEdges([idB])), [idAB]);
    assert.equal(state.index.nodeById.get(idA)?.position.x, 0);

    // Complete document replacement
    const replacement = createBoard(randomUUID(), 'Replaced');
    replacement.nodes.push({ id: idZ, text: 'Only' });
    replacement.layout.objects[idZ] = defaultVisual({ x: -100, y: -100 });
    state = sync(
      state.snap,
      state.nodes,
      state.edges,
      state.index,
      replacement,
    );
    assert.equal(state.index.nodeById.size, 1);
    assert.equal(state.index.edgeById.size, 0);
    assert.equal(state.index.nodeById.has(idA), false);
    assert.equal(state.index.hitTestTopObject({ x: -50, y: -50 })?.id, idZ);
    assert.ok(allObjects(replacement).length === 1);
  });

  test('getRenderedRouteIndex lazily caches and invalidates spatial index on mutation', () => {
    const map = new Map<string, Position[]>();
    map.set('r1', [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    invalidateRenderedRoutes();
    const idx1 = getRenderedRouteIndex(map);
    assert.equal(getRenderedRouteIndex(map), idx1);
    assert.deepEqual(
      idx1.queryIntersectingBox({ left: 40, top: -10, right: 60, bottom: 10 }),
      ['r1'],
    );

    map.set('r1', [
      { x: 200, y: 0 },
      { x: 300, y: 0 },
    ]);
    invalidateRenderedRoutes();
    const idx2 = getRenderedRouteIndex(map);
    assert.notEqual(idx2, idx1);
    assert.deepEqual(
      idx2.queryIntersectingBox({ left: 40, top: -10, right: 60, bottom: 10 }),
      [],
    );
    assert.deepEqual(
      idx2.queryIntersectingBox({
        left: 240,
        top: -10,
        right: 260,
        bottom: 10,
      }),
      ['r1'],
    );

    assert.equal(map.delete('r1'), true);
    invalidateRenderedRoutes();
    assert.equal(map.delete('r1'), false);
    assert.equal(getRenderedRouteIndex(map).size, 0);
  });
});
