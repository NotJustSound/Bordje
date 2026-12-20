import {
  alignParallelRoutes,
  closeFacingRoute,
  customRoute,
  reconnectRoute,
  moveSegment,
  moveSegments,
  alignedSegments,
  snapSegmentDelta,
  snapConnectionSegment,
  stub,
} from '../board/layout/routing';
import { typedLayout } from '../board/legend/types';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  allObjects,
  applyOperation,
  orderedObjects,
  selectionIds,
  hasRenderingOrder,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
  validateBoard,
  type Board,
  type Operation,
} from '../board/model';
import { parseClientMessage } from '../board/protocol/messages';
function fixture() {
  let board = createBoard(randomUUID(), 'Movement system');
  const data = randomUUID(),
    system = randomUUID();
  board = applyOperation(board, {
    type: 'addObject',
    node: {
      id: data,
      text: 'Player data',
      objectType: 'Data',
      file: 'src/player.ts',
    },
    visual: defaultVisual({ x: 10, y: 20 }, 'cylinder'),
  });
  board = applyOperation(board, {
    type: 'addObject',
    node: {
      id: system,
      text: 'Movement system',
      objectType: 'System',
      file: 'src/player.ts',
    },
    visual: defaultVisual({ x: 400, y: 20 }),
  });
  board = applyOperation(board, {
    type: 'addConnector',
    edge: {
      id: randomUUID(),
      source: system,
      target: data,
      label: 'updates',
      direction: 'forward',
    },
    visual: { routing: 'elbow', sourceSide: 'left', targetSide: 'right' },
  });
  return { board, data, system };
}
suite('General canvas model', () => {
  test('close facing attachments use a single forward lane', () => {
    for (const [source, target, sourceSide, targetSide] of [
      [{ x: 0, y: 0 }, { x: 40, y: 0 }, 'right', 'left'],
      [{ x: 40, y: 0 }, { x: 0, y: 0 }, 'left', 'right'],
      [{ x: 0, y: 0 }, { x: 0, y: 40 }, 'bottom', 'top'],
      [{ x: 0, y: 40 }, { x: 0, y: 0 }, 'top', 'bottom'],
    ] as const) {
      assert.deepEqual(
        closeFacingRoute(source, target, sourceSide, targetSide),
        [
          source,
          { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 },
          { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 },
          target,
        ],
      );
    }
    assert.equal(
      closeFacingRoute({ x: 0, y: 0 }, { x: 60, y: 0 }, 'right', 'left'),
      undefined,
    );
    assert.equal(
      closeFacingRoute({ x: 0, y: 0 }, { x: -40, y: 0 }, 'right', 'left'),
      undefined,
    );
  });
  test('close offset facing approaches shorten without reversing on either axis', () => {
    for (const horizontal of [true, false]) {
      for (const sign of [-1, 1]) {
        for (const gap of [0.01, 1, 20, 59.99]) {
          for (const offset of [-100, -1, 0, 1, 100]) {
            const source = { x: 100, y: 100 };
            const target = horizontal
              ? { x: source.x + sign * gap, y: source.y + offset }
              : { x: source.x + offset, y: source.y + sign * gap };
            const points = closeFacingRoute(
              source,
              target,
              horizontal
                ? sign > 0
                  ? 'right'
                  : 'left'
                : sign > 0
                  ? 'bottom'
                  : 'top',
              horizontal
                ? sign > 0
                  ? 'left'
                  : 'right'
                : sign > 0
                  ? 'top'
                  : 'bottom',
            )!;
            assert.ok(points);
            assert.deepEqual(points[0], source);
            assert.deepEqual(points[3], target);
            for (let i = 1; i < points.length; i++) {
              const a = points[i - 1],
                b = points[i];
              assert.ok(a.x === b.x || a.y === b.y);
              assert.ok((b.x - a.x) * (target.x - source.x) >= 0);
              assert.ok((b.y - a.y) * (target.y - source.y) >= 0);
            }
          }
        }
      }
    }
    for (const target of [
      { x: 60, y: 10 },
      { x: 0, y: 10 },
      { x: -10, y: 10 },
    ])
      assert.equal(
        closeFacingRoute({ x: 0, y: 0 }, target, 'right', 'left'),
        undefined,
      );
    assert.equal(
      closeFacingRoute({ x: 0, y: 0 }, { x: 10, y: 10 }, 'right', 'right'),
      undefined,
    );
  });
  test('reconnection validates endpoints and atomically changes only the requested end', () => {
    const { board, data, system } = fixture();
    const id = board.edges[0].id;
    board.layout.connectors[id].bendPoints = [{ x: 100, y: 200 }];
    const operation: Operation = {
      type: 'reconnectConnector',
      id,
      end: 'source',
      objectId: data,
      side: 'bottom',
    };
    const next = applyOperation(board, operation);
    assert.equal(next.edges[0].source, data);
    assert.equal(next.edges[0].target, data);
    assert.equal(next.edges[0].label, board.edges[0].label);
    assert.equal(next.layout.connectors[id].sourceSide, 'bottom');
    assert.equal(next.layout.connectors[id].targetSide, 'right');
    assert.equal(next.layout.connectors[id].bendPoints, undefined);
    assert.equal(board.edges[0].source, system);
    assert.ok(board.layout.connectors[id].bendPoints);
    assert.throws(
      () => applyOperation(board, { ...operation, objectId: randomUUID() }),
      /Object no longer exists/,
    );
    for (const invalid of [
      { end: 'middle' },
      { side: 'center' },
      { objectId: '../file' },
    ]) {
      assert.throws(
        () =>
          parseClientMessage({
            type: 'intent',
            operationId: randomUUID(),
            revision: 1,
            intent: {
              type: 'operation',
              operation: { ...operation, ...invalid },
            },
          }),
        /Invalid connector endpoint/,
      );
    }
  });

  test('internal route previews translate every bend even when their lanes were pinned', () => {
    const points = customRoute(
      { x: 0, y: 0 },
      { x: 300, y: 100 },
      'right',
      'left',
      [
        { x: 100, y: 0 },
        { x: 100, y: -60 },
        { x: 200, y: -60 },
        { x: 200, y: 100 },
      ],
    );
    for (const delta of [
      { x: 60, y: 80 },
      { x: -100, y: -50 },
    ]) {
      const moved = reconnectRoute(
        {
          points,
          keepSourceLane: true,
          keepTargetLane: true,
          translateWithEndpoints: true,
        },
        { x: delta.x, y: delta.y },
        { x: 300 + delta.x, y: 100 + delta.y },
        'right',
        'left',
      );
      assert.deepEqual(
        moved,
        points.map((p) => ({ x: p.x + delta.x, y: p.y + delta.y })),
      );
    }
  });
  test('moving endpoints extends a shared trunk without adding perpendicular detours', () => {
    const source = { x: 0, y: 0 },
      target = { x: 300, y: 100 };
    const points = customRoute(source, target, 'right', 'left', [
      { x: 150, y: 0 },
      { x: 150, y: 100 },
    ]);
    const moved = reconnectRoute(
      { points, keepSourceLane: true, keepTargetLane: false },
      source,
      { x: 400, y: 200 },
      'right',
      'left',
    );
    assert.deepEqual(moved.slice(2, -2), [
      { x: 150, y: 0 },
      { x: 150, y: 200 },
    ]);
    // A lane shared with a stationary branch stays at its existing coordinate.
    const pinned = reconnectRoute(
      { points, keepSourceLane: true, keepTargetLane: true },
      { x: 0, y: -50 },
      target,
      'right',
      'left',
    );
    assert.ok(
      pinned.some(
        (p, i) => i > 0 && p.y === 0 && pinned[i - 1].y === 0 && p.x === 150,
      ),
    );
    for (const route of [moved, pinned])
      assert.ok(
        route.every(
          (p, i) => !i || p.x === route[i - 1].x || p.y === route[i - 1].y,
        ),
      );
  });

  test('straight shared lanes branch near moved endpoints and remain orthogonal on both axes', () => {
    for (const vertical of [false, true]) {
      const transpose = (p: { x: number; y: number }) =>
        vertical ? { x: p.y, y: p.x } : p;
      const source = transpose({ x: 0, y: 0 }),
        target = transpose({ x: 300, y: 0 });
      const sourceSide = vertical ? 'bottom' : 'right',
        targetSide = vertical ? 'top' : 'left';
      const points = customRoute(source, target, sourceSide, targetSide, []);
      const moved = reconnectRoute(
        { points, keepSourceLane: true, keepTargetLane: false },
        source,
        transpose({ x: 400, y: 100 }),
        sourceSide,
        targetSide,
      );
      assert.deepEqual(moved.slice(2, -2), [transpose({ x: 370, y: 0 })]);
      assert.ok(
        moved.every(
          (p, i) => !i || p.x === moved[i - 1].x || p.y === moved[i - 1].y,
        ),
      );
    }
  });
  test('a shared lane perpendicular to an attachment remains pinned when its object moves sideways', () => {
    const points = customRoute(
      { x: 0, y: 0 },
      { x: 300, y: 100 },
      'right',
      'left',
      [
        { x: 30, y: 50 },
        { x: 150, y: 50 },
        { x: 150, y: 100 },
      ],
    );
    const moved = reconnectRoute(
      { points, keepSourceLane: true, keepTargetLane: false },
      { x: 50, y: 0 },
      { x: 300, y: 100 },
      'right',
      'left',
    );
    assert.ok(
      moved.some(
        (p, i) =>
          i > 0 &&
          p.x === 30 &&
          moved[i - 1].x === 30 &&
          p.y !== moved[i - 1].y,
      ),
    );
    assert.ok(
      moved.every(
        (p, i) => !i || p.x === moved[i - 1].x || p.y === moved[i - 1].y,
      ),
    );
  });
  test('empty manual bends stay orthogonal for every attachment and endpoint position', () => {
    const sides = ['left', 'right', 'top', 'bottom'] as const;
    for (const sourceSide of sides) {
      for (const targetSide of sides) {
        for (const target of [
          { x: 300, y: 100 },
          { x: -300, y: -100 },
          { x: 0, y: 300 },
          { x: 300, y: 0 },
          { x: 0, y: 0 },
        ]) {
          const source = { x: 0, y: 0 };
          const route = customRoute(source, target, sourceSide, targetSide, []);
          assert.deepEqual(route.slice(0, 2), [
            source,
            stub(source, sourceSide),
          ]);
          assert.deepEqual(route.slice(-2), [stub(target, targetSide), target]);
          assert.ok(
            route.every(
              (p, i) =>
                i === 0 || p.x === route[i - 1].x || p.y === route[i - 1].y,
            ),
            `${sourceSide} to ${targetSide}: ${JSON.stringify(route)}`,
          );
          assert.deepEqual(
            customRoute(
              source,
              target,
              sourceSide,
              targetSide,
              route.slice(2, -2),
            ),
            route,
          );
          for (const keepSourceLane of [false, true]) {
            for (const keepTargetLane of [false, true]) {
              const moved = reconnectRoute(
                { points: route, keepSourceLane, keepTargetLane },
                { x: -50, y: 40 },
                { x: target.x + 70, y: target.y - 80 },
                sourceSide,
                targetSide,
              );
              assert.ok(
                moved.every(
                  (p, i) =>
                    !i || p.x === moved[i - 1].x || p.y === moved[i - 1].y,
                ),
                `${sourceSide} to ${targetSide}: ${JSON.stringify(moved)}`,
              );
            }
          }
        }
      }
    }
  });
  test('nearby connector corners snap and collapse into one straight line on either axis', () => {
    const horizontal = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 60 },
      { x: 200, y: 60 },
      { x: 200, y: 0 },
      { x: 270, y: 0 },
      { x: 300, y: 0 },
    ];
    for (const route of [
      horizontal,
      horizontal.map((p) => ({ x: p.y, y: p.x })),
    ]) {
      assert.equal(snapSegmentDelta(route, 3, -54, 6), -60);
      assert.equal(snapSegmentDelta(route, 3, -53, 6), -53);
      assert.equal(snapSegmentDelta(route, 3, -57, 3), -60);
      assert.equal(snapSegmentDelta(route, 3, -56, 3), -56);
      const merged = moveSegment(route, 3, snapSegmentDelta(route, 3, -56, 6));
      assert.deepEqual(merged, [
        route[0],
        route[1],
        route.at(-2),
        route.at(-1),
      ]);
      assert.equal(moveSegment(route, 3, -53).length, route.length);
    }
  });
  test('moving redundant automatic sections as one lane never creates diagonals', () => {
    const original = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 100, y: 0 },
      { x: 150, y: 0 },
      { x: 150, y: 100 },
      { x: 270, y: 100 },
      { x: 300, y: 100 },
    ];
    for (const route of [
      original,
      original.map(({ x, y }) => ({ x: y, y: x })),
      [...original].reverse(),
    ]) {
      const reference = [route[1], route[2]];
      const indices = alignedSegments(route, reference, 0);
      for (const delta of [50, 100, -50]) {
        const moved = moveSegments(route, indices, delta);
        assert.deepEqual(
          moved,
          moveSegments(route, [...indices].reverse(), delta),
        );
        assert.deepEqual(moved.slice(0, 2), route.slice(0, 2));
        assert.deepEqual(moved.slice(-2), route.slice(-2));
        assert.ok(
          moved.every(
            (p, i) =>
              i === 0 || p.x === moved[i - 1].x || p.y === moved[i - 1].y,
          ),
        );
        for (const index of indices)
          assert.deepEqual(moveSegment(route, index, delta), moved);
      }
    }
  });
  test('separate aligned sections move from original indices even when bends collapse', () => {
    const route = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 150, y: 100 },
      { x: 150, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 270, y: 100 },
      { x: 300, y: 100 },
    ];
    for (const delta of [50, 100, -100]) {
      const moved = moveSegments(route, [1, 5], delta);
      assert.deepEqual(moved, moveSegments(route, [5, 1], delta));
      assert.ok(
        moved.every(
          (p, i) => i === 0 || p.x === moved[i - 1].x || p.y === moved[i - 1].y,
        ),
      );
      assert.deepEqual(route[2], { x: 100, y: 0 });
    }
  });
  test('connector label positions persist, invert and reject invalid input', () => {
    const { board } = fixture();
    const id = board.edges[0].id;
    const edited = applyOperation(board, {
      type: 'updateConnectorVisual',
      id,
      changes: {
        labelPosition: 0.25,
        labelOffset: { x: 0, y: -40 },
        labelOrientation: 'vertical',
      },
    });
    assert.deepEqual(parseBoard(serializeBoard(edited)), edited);
    const inverted = applyOperation(edited, { type: 'invertConnector', id });
    assert.deepEqual(inverted.layout.connectors[id].labelOffset, {
      x: 0,
      y: -40,
    });
    assert.equal(inverted.layout.connectors[id].labelOrientation, 'vertical');
    for (const changes of [
      { labelOffset: null },
      { labelOffset: { x: NaN, y: 0 } },
      { labelOffset: { x: 0, y: Infinity } },
      { labelOffset: { x: '0', y: 2 } },
      { labelOrientation: 'diagonal' },
      { labelOrientation: null },
    ]) {
      assert.throws(
        () =>
          applyOperation(board, {
            type: 'updateConnectorVisual',
            id,
            changes,
          } as Operation),
        /label/,
      );
      const invalid = structuredClone(board);
      Object.assign(invalid.layout.connectors[id], changes);
      assert.throws(() => validateBoard(invalid), /routing/);
    }
    assert.equal(
      applyOperation(edited, { type: 'invertConnector', id }).layout.connectors[
        id
      ].labelPosition,
      0.75,
    );
    for (const labelPosition of [-1, 1.1, NaN, Infinity, '0.5', null]) {
      assert.throws(
        () =>
          applyOperation(board, {
            type: 'updateConnectorVisual',
            id,
            changes: { labelPosition },
          } as Operation),
        /label position/,
      );
      const invalid = structuredClone(board);
      invalid.layout.connectors[id].labelPosition = labelPosition as number;
      assert.throws(() => validateBoard(invalid), /routing/);
    }
  });
  test('connector bends persist, invert, duplicate and reject malformed host input', () => {
    const { board, data, system } = fixture();
    const id = board.edges[0].id;
    const bendPoints = [
      { x: 300, y: 80 },
      { x: 300, y: 200 },
      { x: 250, y: 200 },
    ];
    const edited = applyOperation(board, {
      type: 'updateConnectorVisual',
      id,
      changes: { bendPoints },
    });
    assert.deepEqual(parseBoard(serializeBoard(edited)), edited);
    assert.deepEqual(
      applyOperation(edited, { type: 'invertConnector', id }).layout.connectors[
        id
      ].bendPoints,
      [...bendPoints].reverse(),
    );
    const idMap = {
      [data]: randomUUID(),
      [system]: randomUUID(),
      [id]: randomUUID(),
    };
    const copied = applyOperation(edited, {
      type: 'duplicate',
      ids: [data, system],
      idMap,
    });
    assert.deepEqual(
      copied.layout.connectors[idMap[id]].bendPoints,
      bendPoints.map((p) => ({ x: p.x + 32, y: p.y + 32 })),
    );
    for (const invalid of [
      [{ x: NaN, y: 0 }],
      [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ],
      Array(257).fill({ x: 0, y: 0 }),
    ]) {
      assert.throws(
        () =>
          parseClientMessage({
            type: 'intent',
            revision: 1,
            operationId: randomUUID(),
            intent: {
              type: 'operation',
              operation: {
                type: 'updateConnectorVisual',
                id,
                changes: { bendPoints: invalid },
              },
            },
          }),
        /bends/,
      );
    }
  });
  test('nearby overlapping parallel routes share deterministic lanes and retain endpoint stubs', () => {
    const route = (id: string, x: number, y = 0) => ({
      id,
      points: customRoute(
        { x: 0, y },
        { x: 300, y: y + 100 },
        'right',
        'left',
        [
          { x, y },
          { x, y: y + 100 },
        ],
      ),
    });
    const routes = [
      route('a', 160),
      route('b', 167),
      route('far', 185),
      route('apart', 166, 200),
    ];
    const aligned = alignParallelRoutes(routes, 20);
    assert.deepEqual(aligned, alignParallelRoutes([...routes].reverse(), 20));
    assert.ok(aligned.get('b')!.some((point) => point.x === 160));
    assert.ok(!aligned.get('b')!.some((point) => point.x === 167));
    assert.ok(aligned.get('far')!.some((point) => point.x === 185));
    assert.ok(aligned.get('apart')!.some((point) => point.x === 166));
    for (const original of routes) {
      const moved = aligned.get(original.id)!;
      assert.deepEqual(moved.slice(0, 2), original.points.slice(0, 2));
      assert.deepEqual(moved.slice(-2), original.points.slice(-2));
      assert.ok(
        moved.every(
          (point, i) =>
            i === 0 || point.x === moved[i - 1].x || point.y === moved[i - 1].y,
        ),
      );
    }
    const transposed = routes.map(({ id, points }) => ({
      id,
      points: points.map(({ x, y }) => ({ x: y, y: x })),
    }));
    const horizontal = alignParallelRoutes(transposed, 20);
    assert.deepEqual(
      horizontal.get('b'),
      aligned.get('b')!.map(({ x, y }) => ({ x: y, y: x })),
    );
  });
  test('manual segments snap to the nearest parallel peer but remain free outside tolerance', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 150, y: 0 },
      { x: 150, y: 100 },
      { x: 270, y: 100 },
      { x: 300, y: 100 },
    ];
    const peer = [
      { x: 200, y: 400 },
      { x: 200, y: 200 },
    ];
    const diagonal = [
      { x: 198, y: 200 },
      { x: 199, y: 400 },
    ];
    assert.deepEqual(
      snapConnectionSegment(points, 2, 46, 6, [diagonal, peer]),
      {
        delta: 50,
        guide: [
          { x: 200, y: 0 },
          { x: 200, y: 400 },
        ],
      },
    );
    assert.deepEqual(snapConnectionSegment(points, 2, 43, 6, [peer]), {
      delta: 43,
    });
    assert.deepEqual(snapConnectionSegment(points, 2, 46, 6, [diagonal]), {
      delta: 46,
    });
    const transpose = (route: { x: number; y: number }[]) =>
      route.map(({ x, y }) => ({ x: y, y: x }));
    assert.deepEqual(
      snapConnectionSegment(transpose(points), 2, 46, 6, [transpose(peer)]),
      {
        delta: 50,
        guide: [
          { x: 0, y: 200 },
          { x: 400, y: 200 },
        ],
      },
    );
    const nearer = [
      { x: 197, y: 300 },
      { x: 197, y: 500 },
    ];
    assert.equal(
      snapConnectionSegment(points, 2, 46, 6, [peer, nearer]).delta,
      47,
    );
    assert.equal(
      snapConnectionSegment(points, 2, 46, 6, [nearer, peer]).delta,
      47,
    );
    // Screen tolerance increases in board units when zoomed out.
    assert.equal(
      snapConnectionSegment(points, 2, 43, 6 / 0.5, [peer]).delta,
      50,
    );
    assert.deepEqual(
      snapConnectionSegment(points, 2, 0, 6, [
        [
          { x: 151, y: 0 },
          { x: 151, y: 0 },
        ],
      ]),
      { delta: 0 },
    );
  });
  test('segment drags preserve short endpoint sections and orthogonal corners', () => {
    const route = customRoute(
      { x: 0, y: 0 },
      { x: 300, y: 100 },
      'right',
      'left',
      [
        { x: 150, y: 0 },
        { x: 150, y: 100 },
      ],
    );
    for (let i = 1; i < route.length - 2; i++) {
      const moved = moveSegment(route, i, 60);
      const restored = customRoute(
        route[0],
        route.at(-1)!,
        'right',
        'left',
        moved.slice(2, -2),
      );
      assert.deepEqual(restored, moved);
      assert.deepEqual(moved.slice(0, 2), [
        { x: 0, y: 0 },
        { x: 30, y: 0 },
      ]);
      assert.deepEqual(moved.slice(-2), [
        { x: 270, y: 100 },
        { x: 300, y: 100 },
      ]);
      assert.ok(
        moved.every(
          (p, index) =>
            index === 0 ||
            p.x === moved[index - 1].x ||
            p.y === moved[index - 1].y,
        ),
      );
    }
  });
  test('rendering order persists, preserves peer order and keeps Group frames behind contents', () => {
    const { board, data, system } = fixture();
    assert.equal(hasRenderingOrder(board), false);
    const front = applyOperation(board, {
      type: 'reorderObject',
      id: data,
      placement: 'foreground',
    });
    assert.deepEqual(
      orderedObjects(front).map((object) => object.id),
      [system, data],
    );
    assert.deepEqual(parseBoard(serializeBoard(front)), front);
    assert.equal(hasRenderingOrder(front), true);
    assert.deepEqual(front.nodes, board.nodes);
    assert.deepEqual(front.edges, board.edges);
    assert.equal(board.layout.objects[data].zIndex, undefined);
    const typed = applyOperation(front, {
      type: 'setType',
      id: data,
      typeId: 'example',
      visual: typedLayout(front.layout.objects[data]),
    });
    assert.equal(
      typed.layout.objects[data].zIndex,
      front.layout.objects[data].zIndex,
    );
    const back = applyOperation(front, {
      type: 'reorderObject',
      id: data,
      placement: 'background',
    });
    assert.deepEqual(
      orderedObjects(back).map((object) => object.id),
      [data, system],
    );
    const frame = randomUUID();
    const contained = applyOperation(back, {
      type: 'addObject',
      node: { id: frame, text: 'Group', kind: 'group' },
      visual: {
        ...defaultVisual({ x: 0, y: 0 }, 'group'),
        width: 1000,
        height: 500,
      },
    });
    const raisedGroup = applyOperation(contained, {
      type: 'reorderObject',
      id: frame,
      placement: 'foreground',
    });
    assert.deepEqual(
      orderedObjects(raisedGroup).map((object) => object.id),
      [frame, data, system],
    );
    assert.deepEqual(raisedGroup.nodes, contained.nodes);
    const third = randomUUID();
    const peers = applyOperation(front, {
      type: 'addObject',
      node: { id: third, text: 'Third' },
      visual: defaultVisual({ x: 800, y: 20 }),
    });
    const reordered = applyOperation(peers, {
      type: 'reorderObject',
      id: third,
      placement: 'foreground',
    });
    assert.deepEqual(
      orderedObjects(reordered).map((object) => object.id),
      [system, data, third],
    );
    assert.throws(
      () =>
        applyOperation(board, {
          type: 'reorderObject',
          id: randomUUID(),
          placement: 'foreground',
        }),
      /no longer exists/,
    );
    assert.throws(
      () =>
        applyOperation(board, {
          type: 'reorderObject',
          id: data,
          placement: 'sideways',
        } as unknown as Operation),
      /Invalid rendering order/,
    );
    for (const zIndex of [
      NaN,
      Infinity,
      0.5,
      Number.MAX_SAFE_INTEGER + 1,
      'front',
    ]) {
      const invalid = structuredClone(board);
      invalid.layout.objects[data].zIndex = zIndex as number;
      assert.throws(
        () => validateBoard(invalid),
        /Invalid object rendering order/,
      );
    }
  });

  test('text formatting survives serialization, duplication and type assignment', () => {
    const { board, data } = fixture();
    const formatted = applyOperation(board, {
      type: 'updateVisual',
      id: data,
      changes: {
        textSize: 57,
        textAlign: 'right',
        bold: true,
        italic: true,
        underline: true,
      },
    });
    assert.deepEqual(parseBoard(serializeBoard(formatted)), formatted);
    const copy = randomUUID();
    const duplicated = applyOperation(formatted, {
      type: 'duplicate',
      ids: [data],
      idMap: { [data]: copy },
    });
    for (const key of ['textSize', 'textAlign', 'bold', 'italic', 'underline'])
      assert.equal(
        duplicated.layout.objects[copy][key],
        formatted.layout.objects[data][key],
      );
    const typed = applyOperation(formatted, {
      type: 'setType',
      id: data,
      typeId: 'example',
      visual: typedLayout(formatted.layout.objects[data]),
    });
    assert.equal(typed.layout.objects[data].bold, undefined);
    assert.equal(typed.layout.objects[data].textSize, undefined);
    assert.equal(typed.layout.objects[data].textAlign, undefined);
    for (const changes of [
      { textSize: 'huge' },
      { textSize: 0 },
      { textSize: -1 },
      { textSize: 1.5 },
      { textAlign: 'justify' },
      { bold: 'yes' },
      { italic: 1 },
      { underline: null },
    ]) {
      assert.throws(
        () =>
          applyOperation(board, {
            type: 'updateVisual',
            id: data,
            changes,
          } as unknown as Operation),
        /Invalid text/,
      );
      const invalid = structuredClone(formatted);
      Object.assign(invalid.layout.objects[data], changes);
      assert.throws(() => validateBoard(invalid), /Invalid text/);
    }
  });

  test('connector line styles persist, preserve routing, and reject invalid values', () => {
    const { board } = fixture();
    const id = board.edges[0].id;
    assert.equal(board.layout.connectors[id].lineStyle, undefined);
    assert.deepEqual(parseBoard(serializeBoard(board)), board);
    for (const lineStyle of ['solid', 'striped', 'dotted'] as const) {
      const edited = applyOperation(board, {
        type: 'updateConnectorVisual',
        id,
        changes: { lineStyle },
      });
      assert.equal(edited.layout.connectors[id].lineStyle, lineStyle);
      assert.equal(edited.layout.connectors[id].routing, 'elbow');
      assert.deepEqual(parseBoard(serializeBoard(edited)), edited);
      assert.equal(board.layout.connectors[id].lineStyle, undefined);
    }
    assert.throws(() =>
      parseClientMessage({
        type: 'intent',
        operationId: randomUUID(),
        revision: 1,
        intent: {
          type: 'operation',
          operation: {
            type: 'updateConnectorVisual',
            id,
            changes: { lineStyle: 'invalid' },
          },
        },
      }),
    );
    board.layout.connectors[id].lineStyle = 'invalid' as 'solid';
    assert.throws(() => validateBoard(board));
  });
  test('inverting swaps endpoints and attachments atomically and is reversible', () => {
    const { board } = fixture();
    const edge = board.edges[0];
    edge.extra = 'preserved';
    board.layout.connectors[edge.id].extra = 'preserved';
    const operation: Operation = { type: 'invertConnector', id: edge.id };
    const inverted = applyOperation(board, operation);
    assert.equal(inverted.edges[0].source, edge.target);
    assert.equal(inverted.edges[0].target, edge.source);
    assert.equal(inverted.edges[0].direction, edge.direction);
    assert.equal(inverted.edges[0].extra, 'preserved');
    assert.deepEqual(inverted.layout.connectors[edge.id], {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      extra: 'preserved',
    });
    assert.deepEqual(applyOperation(inverted, operation), board);
    assert.throws(
      () =>
        applyOperation(board, { type: 'invertConnector', id: randomUUID() }),
      /no longer exists/,
    );
    assert.throws(() =>
      parseClientMessage({
        type: 'intent',
        operationId: randomUUID(),
        revision: 1,
        intent: {
          type: 'operation',
          operation: { type: 'invertConnector', id: 'invalid' },
        },
      }),
    );
  });
  test('round trips meaning, presentation and unknown properties without changing identities', () => {
    const { board, data } = fixture();
    board.extra = { reason: 'design intent' };
    board.nodes[0].custom = ['health'];
    board.layout.objects[data].extra = true;
    const updated = applyOperation(board, {
      type: 'updateObject',
      id: data,
      changes: { text: 'Player\nstate' },
    });
    const moved = applyOperation(updated, {
      type: 'transform',
      items: [{ id: data, x: 33, y: 44, width: 300, height: 180 }],
    });
    assert.deepEqual(parseBoard(serializeBoard(moved)), moved);
    assert.equal(moved.nodes[0].id, data);
    assert.deepEqual(moved.nodes[0].custom, ['health']);
    assert.equal(moved.layout.objects[data].extra, true);
    assert.equal(board.layout.objects[data].x, 10);
    assert.equal(moved.edges[0].label, 'updates');
    assert.equal(moved.nodes[0].objectType, 'Data');
  });
  test('file targets round trip and cannot change the path or survive replacement', () => {
    const { board, data: id } = fixture();
    const target = { line: 42, text: 'function play(' };
    const operation = { type: 'setFileTarget', id, target } as const;
    delete board.nodes[0].file;
    assert.throws(() => applyOperation(board, operation), /no file link/);
    board.nodes[0].file = 'src/example.ts';
    const linked = parseBoard(serializeBoard(applyOperation(board, operation)));
    assert.deepEqual(linked.nodes[0].fileTarget, target);
    for (const invalid of [
      {},
      { line: 0 },
      { line: 1.5 },
      { line: Number.MAX_SAFE_INTEGER + 1 },
      { text: ' ' },
      { text: 'x'.repeat(513) },
      { text: 'a\nb' },
      { line: 1, file: '../escape' },
    ]) {
      assert.throws(
        () => applyOperation(board, { ...operation, target: invalid }),
        /file target/,
      );
    }
    const cleared = applyOperation(linked, { type: 'setFileTarget', id });
    assert.equal(cleared.nodes[0].fileTarget, undefined);
    assert.equal(cleared.nodes[0].file, 'src/example.ts');
    for (const file of ['other.ts', undefined])
      assert.equal(
        applyOperation(linked, { type: 'setFile', id, file }).nodes[0]
          .fileTarget,
        undefined,
      );
    delete linked.nodes[0].file;
    assert.throws(() => parseBoard(JSON.stringify(linked)), /file target/);
  });
  test('web links round trip separately from file links and reject unsafe schemes', () => {
    const { board, data } = fixture();
    board.nodes[0].file = 'src/example.ts';
    const changed = applyOperation(board, {
      type: 'updateObject',
      id: data,
      changes: { url: 'https://example.com/reference?q=1#details' },
    });
    assert.equal(
      parseBoard(serializeBoard(changed)).nodes[0].url,
      'https://example.com/reference?q=1#details',
    );
    assert.equal(changed.nodes[0].file, 'src/example.ts');
    const cleared = applyOperation(changed, {
      type: 'updateObject',
      id: data,
      changes: { url: '' },
    });
    assert.equal(cleared.nodes[0].file, 'src/example.ts');
    for (const url of [
      'javascript:alert(1)',
      'file:///tmp/file',
      'vscode://command',
      'ftp://example.com',
      'https://',
      'https://example.com/with space',
    ]) {
      assert.throws(
        () =>
          applyOperation(board, {
            type: 'updateObject',
            id: data,
            changes: { url },
          }),
        /web link/,
      );
      assert.throws(
        () =>
          parseBoard(
            JSON.stringify({
              ...board,
              nodes: [{ ...board.nodes[0], url }, ...board.nodes.slice(1)],
            }),
          ),
        /web link/,
      );
      assert.throws(
        () =>
          parseClientMessage({
            type: 'intent',
            operationId: randomUUID(),
            revision: 1,
            intent: {
              type: 'operation',
              operation: { type: 'updateObject', id: data, changes: { url } },
            },
          }),
        /web link/,
      );
    }
  });
  test('allows parallel relationships, recursion and cycles', () => {
    const initial = fixture();
    let board = initial.board;
    const { data, system } = initial;
    for (const [source, target] of [
      [system, data],
      [data, system],
      [data, data],
    ])
      board = applyOperation(board, {
        type: 'addConnector',
        edge: {
          id: randomUUID(),
          source,
          target,
          label: 'reads',
          direction: 'both',
        },
        visual: {
          routing: 'straight',
          sourceSide: 'top',
          targetSide: 'bottom',
        },
      });
    assert.equal(board.edges.length, 4);
  });
  test('creates an adjacent object and relationship atomically', () => {
    const { board, system } = fixture();
    const id = randomUUID();
    const edgeId = randomUUID();
    const linked = applyOperation(board, {
      type: 'addLinkedObject',
      node: { id, text: '' },
      visual: defaultVisual({ x: 720, y: 20 }),
      edge: {
        id: edgeId,
        source: system,
        target: id,
        label: '',
        direction: 'forward',
      },
      connectorVisual: {
        routing: 'elbow',
        sourceSide: 'right',
        targetSide: 'left',
      },
    });
    assert.equal(linked.nodes.length, board.nodes.length + 1);
    assert.equal(linked.edges.length, board.edges.length + 1);
    assert.equal(board.layout.objects[id], undefined);
    assert.throws(
      () =>
        applyOperation(board, {
          type: 'addLinkedObject',
          node: { id: randomUUID(), text: '' },
          visual: defaultVisual({ x: 720, y: 20 }),
          edge: {
            id: randomUUID(),
            source: id,
            target: id,
            label: '',
            direction: 'forward',
          },
          connectorVisual: {
            routing: 'elbow',
            sourceSide: 'right',
            targetSide: 'left',
          },
        }),
      /relationship must target the new object/i,
    );
  });
  test('copies the source outline colour to new connectors and allows it to change', () => {
    const { board, system, data } = fixture();
    const edgeId = randomUUID();
    const created = applyOperation(board, {
      type: 'addConnector',
      edge: {
        id: edgeId,
        source: system,
        target: data,
        label: '',
        direction: 'forward',
      },
      visual: {
        routing: 'straight',
        sourceSide: 'right',
        targetSide: 'left',
        color: board.layout.objects[system].border,
      },
    });
    assert.equal(
      created.layout.connectors[edgeId].color,
      board.layout.objects[system].border,
    );
    const edited = applyOperation(created, {
      type: 'updateConnectorVisual',
      id: edgeId,
      changes: { color: '#123456' },
    });
    assert.equal(edited.layout.connectors[edgeId].color, '#123456');
    assert.throws(
      () =>
        applyOperation(edited, {
          type: 'updateConnectorVisual',
          id: edgeId,
          changes: { color: 'red' },
        }),
      /invalid connector colour/i,
    );
  });
  test('duplicates selected objects and only internal connections with fresh IDs', () => {
    const { board, data, system } = fixture();
    const idMap = Object.fromEntries(
      [data, system, board.edges[0].id].map((id) => [id, randomUUID()]),
    );
    const copy = applyOperation(board, {
      type: 'duplicate',
      ids: [data, system],
      idMap,
    });
    assert.equal(copy.nodes.length, 4);
    assert.equal(copy.edges.length, 2);
    assert.equal(copy.edges[1].source, idMap[system]);
    assert.equal(copy.edges[1].target, idMap[data]);
    assert.equal(copy.nodes[2].file, board.nodes[0].file);
    assert.equal(copy.layout.objects[idMap[data]].x, 42);
    const single = applyOperation(board, {
      type: 'duplicate',
      ids: [data],
      idMap: { [data]: randomUUID() },
    });
    assert.equal(single.edges.length, 1);
    assert.throws(
      () =>
        applyOperation(board, {
          type: 'duplicate',
          ids: [data],
          idMap: { [data]: system },
        }),
      /Duplicate id/,
    );
  });
  test('deletion removes incident connectors and layout but leaves other objects', () => {
    const { board, data, system } = fixture();
    const result = applyOperation(board, { type: 'delete', ids: [data] });
    assert.deepEqual(
      result.nodes.map((n) => n.id),
      [system],
    );
    assert.equal(result.edges.length, 0);
    assert.deepEqual(Object.keys(result.layout.objects), [system]);
    assert.deepEqual(result.layout.connectors, {});
  });
  test('validates appearance updates and preserves unrelated extensions', () => {
    const { board, data } = fixture();
    const styled = applyOperation(board, {
      type: 'updateVisual',
      id: data,
      changes: { fill: '#112233', shape: 'diamond' },
    });
    assert.equal(styled.layout.objects[data].shape, 'diamond');
    const edge = styled.edges[0].id;
    const updated = applyOperation(styled, {
      type: 'updateConnector',
      id: edge,
      changes: { label: 'consumes', direction: 'none' },
    });
    assert.equal(updated.edges[0].direction, 'none');
    const routed = applyOperation(updated, {
      type: 'updateConnectorVisual',
      id: edge,
      changes: { routing: 'straight' },
    });
    assert.equal(routed.layout.connectors[edge].routing, 'straight');
  });
  test('rejects invalid geometry, IDs, paths, endpoints and unsupported versions', () => {
    const { board, data } = fixture();
    const invalid: ((b: Board) => void)[] = [
      (b) => {
        b.nodes[0].id = b.id;
      },
      (b) => {
        b.edges[0].target = randomUUID();
      },
      (b) => {
        b.layout.objects[data].width = 0;
      },
      (b) => {
        b.layout.objects[data].x = Infinity;
      },
      (b) => {
        b.layout.objects[data].fill = 'url(evil)';
      },
      (b) => {
        b.nodes[0].file = '../escape';
      },
      (b) => {
        delete b.layout.objects[data];
      },
    ];
    for (const change of invalid) {
      const b = structuredClone(board);
      change(b);
      assert.throws(() => validateBoard(b));
    }
    assert.throws(() => parseBoard('{broken'), /Invalid JSON/);
    assert.throws(() => parseBoard('{"schemaVersion":1}'), /version 1/);
    assert.throws(() => parseBoard('{"schemaVersion":99}'), /Unsupported/);
    assert.throws(
      () =>
        applyOperation(board, {
          type: 'updateObject',
          id: data,
          changes: { file: '../bad' },
        } as unknown as Operation),
      /Unsupported changes/,
    );
  });
  test('webview cannot forge file links, including nested operation properties', () => {
    const { board, data } = fixture();
    const envelope = (operation: unknown) => ({
      type: 'intent',
      operationId: randomUUID(),
      revision: 1,
      intent: { type: 'operation', operation },
    });
    assert.throws(
      () =>
        parseClientMessage(
          envelope({ type: 'setFile', id: data, file: 'src/file.ts' }),
        ),
      /host/,
    );
    assert.throws(
      () =>
        parseClientMessage(
          envelope({
            type: 'addObject',
            node: board.nodes[0],
            visual: board.layout.objects[data],
          }),
        ),
      /host/,
    );
    const linkedId = randomUUID();
    assert.throws(
      () =>
        parseClientMessage(
          envelope({
            type: 'addLinkedObject',
            node: { id: linkedId, text: '', file: 'src/file.ts' },
            visual: defaultVisual({ x: 700, y: 20 }),
            edge: {
              id: randomUUID(),
              source: data,
              target: linkedId,
              label: '',
              direction: 'forward',
            },
            connectorVisual: {
              routing: 'elbow',
              sourceSide: 'right',
              targetSide: 'left',
            },
          }),
        ),
      /host/,
    );
    assert.throws(
      () =>
        parseClientMessage(
          envelope({
            type: 'updateObject',
            id: data,
            changes: { file: 'src/file.ts' },
          }),
        ),
      /Unsupported/,
    );
  });
});

suite('Linked object groups', () => {
  test('links and merges groups without geometry changes; unlink dissolves the selected group', () => {
    const { board, data, system } = fixture();
    const groupId = randomUUID();
    const linked = applyOperation(board, {
      type: 'linkGroup',
      ids: [data, system],
      groupId,
    });
    assert.deepEqual(linked.layout, board.layout);
    assert.deepEqual(
      new Set(selectionIds(linked, [data])),
      new Set([data, system]),
    );
    assert.equal(parseBoard(serializeBoard(linked)).nodes[0].groupId, groupId);
    const extra = randomUUID();
    const added = applyOperation(linked, {
      type: 'addObject',
      node: { id: extra, text: 'AudioSource' },
      visual: defaultVisual({ x: 800, y: 20 }),
    });
    const merged = applyOperation(added, {
      type: 'linkGroup',
      ids: [data, extra],
      groupId: randomUUID(),
    });
    assert.equal(new Set(merged.nodes.map((n) => n.groupId)).size, 1);
    assert.equal(selectionIds(merged, [extra]).length, 3);
    const unlinked = applyOperation(merged, {
      type: 'unlinkGroup',
      ids: [system],
    });
    assert.ok(unlinked.nodes.every((n) => n.groupId === undefined));
    assert.deepEqual(unlinked.layout, merged.layout);
    assert.ok(board.nodes.every((n) => n.groupId === undefined));
  });
  test('duplicate gets independent membership and delete includes the whole group and incident connectors', () => {
    const { board, data, system } = fixture();
    const linked = applyOperation(board, {
      type: 'linkGroup',
      ids: [data, system],
      groupId: randomUUID(),
    });
    const idMap = Object.fromEntries(
      [data, system, board.edges[0].id].map((id) => [id, randomUUID()]),
    );
    const copied = applyOperation(linked, {
      type: 'duplicate',
      ids: [data],
      idMap,
    });
    assert.deepEqual(
      new Set(selectionIds(copied, [idMap[data]])),
      new Set([idMap[data], idMap[system]]),
    );
    assert.notEqual(copied.nodes[0].groupId, copied.nodes[2].groupId);
    const deleted = applyOperation(copied, { type: 'delete', ids: [data] });
    assert.deepEqual(
      deleted.nodes.map((n) => n.id),
      [idMap[data], idMap[system]],
    );
    assert.equal(deleted.edges.length, 1);
  });
  test('rejects invalid messages and missing members at the host boundary', () => {
    const { board, data, system } = fixture();
    const envelope = {
      type: 'intent',
      operationId: randomUUID(),
      revision: 1,
      intent: {
        type: 'operation',
        operation: {
          type: 'linkGroup',
          ids: [data, system],
          groupId: randomUUID(),
        },
      },
    };
    assert.deepEqual(parseClientMessage(envelope), envelope);
    assert.throws(() =>
      parseClientMessage({
        ...envelope,
        intent: {
          type: 'operation',
          operation: { ...envelope.intent.operation, groupId: 'invalid' },
        },
      }),
    );
    assert.throws(() =>
      applyOperation(board, {
        type: 'linkGroup',
        ids: [data],
        groupId: randomUUID(),
      }),
    );
    assert.throws(() =>
      applyOperation(board, {
        type: 'linkGroup',
        ids: [data, randomUUID()],
        groupId: randomUUID(),
      }),
    );
    assert.throws(() =>
      validateBoard({
        ...board,
        nodes: board.nodes.map((n) => ({ ...n, groupId: 123 })),
      }),
    );
  });
  test('frame and group expansion reach all linked members, including nested entries', () => {
    const { board, data, system } = fixture();
    const frame = randomUUID();
    const nested = applyOperation(board, {
      type: 'addObject',
      node: { id: frame, text: 'Group', kind: 'group' },
      visual: { ...defaultVisual({ x: 0, y: 0 }, 'group'), width: 300 },
    });
    const linked = applyOperation(nested, {
      type: 'linkGroup',
      ids: [data, system],
      groupId: randomUUID(),
    });
    assert.deepEqual(
      new Set(selectionIds(linked, [frame])),
      new Set([frame, data, system]),
    );
  });
});

suite('Connector position operations', () => {
  test('moving an endpoint clears generated bends but preserves manual bends', () => {
    const { board, data } = fixture();
    const id = board.edges[0].id;
    const bends = [
      { x: 250, y: 100 },
      { x: 250, y: 200 },
    ];
    board.layout.connectors[id].bendPoints = bends;
    board.layout.connectors[id].bendOrigin = 'automatic';
    const move = {
      type: 'transform' as const,
      items: [{ id: data, x: 50, y: 20 }],
    };
    const automatic = applyOperation(board, move);
    assert.equal(automatic.layout.connectors[id].bendPoints, undefined);
    assert.equal(automatic.layout.connectors[id].bendOrigin, undefined);
    const manual = applyOperation(board, {
      type: 'setConnectorPositions',
      items: [{ id, bendPoints: bends }],
    });
    assert.equal(manual.layout.connectors[id].bendOrigin, undefined);
    assert.deepEqual(
      applyOperation(manual, move).layout.connectors[id].bendPoints,
      bends,
    );
  });

  for (const mode of ['selection', 'nested group']) {
    test(`${mode} transforms carry internal saved bends exactly once and leave boundary routes anchored`, () => {
      const { board: original, data, system } = fixture();
      const id = original.edges[0].id;
      const bends = [
        { x: 300, y: 80 },
        { x: 300, y: 200 },
      ];
      let board = applyOperation(original, {
        type: 'setConnectorPositions',
        items: [{ id, bendPoints: bends }],
      });
      const outside = randomUUID(),
        boundary = randomUUID(),
        loop = randomUUID();
      board = applyOperation(board, {
        type: 'addObject',
        node: { id: outside, text: 'Outside' },
        visual: defaultVisual({ x: 1000, y: 600 }),
      });
      for (const [edgeId, target] of [
        [boundary, outside],
        [loop, data],
      ])
        board = applyOperation(board, {
          type: 'addConnector',
          edge: {
            id: edgeId,
            source: data,
            target,
            label: '',
            direction: 'forward',
          },
          visual: {
            routing: 'elbow',
            sourceSide: 'right',
            targetSide: 'left',
            bendPoints: bends,
          },
        });
      let ids = [data, system];
      if (mode === 'nested group') {
        for (let i = 0; i < 2; i++) {
          const groupId = randomUUID();
          board = applyOperation(board, { type: 'createGroup', ids, groupId });
          ids = [groupId];
        }
      }
      const items = ids.map((id) => ({
        id,
        x: board.layout.objects[id].x + 75,
        y: board.layout.objects[id].y - 40,
      }));
      const moved = applyOperation(board, { type: 'transform', items });
      for (const edgeId of [id, loop])
        assert.deepEqual(
          moved.layout.connectors[edgeId].bendPoints,
          bends.map((p) => ({ x: p.x + 75, y: p.y - 40 })),
        );
      assert.deepEqual(moved.layout.connectors[boundary].bendPoints, bends);
      assert.deepEqual(board.layout.connectors[id].bendPoints, bends);
      const explicit = applyOperation(board, {
        type: 'transform',
        items,
        connectorPositions: [{ id, bendPoints: [{ x: 12, y: 34 }] }],
      });
      assert.deepEqual(explicit.layout.connectors[id].bendPoints, [
        { x: 12, y: 34 },
      ]);
      assert.deepEqual(parseBoard(serializeBoard(moved)), moved);
    });
  }
  test('reset removes bends and transform commits positions atomically', () => {
    const { board } = fixture();
    const id = board.edges[0].id;
    const bends = [
      { x: 300, y: 100 },
      { x: 300, y: 200 },
    ];
    const positioned = applyOperation(board, {
      type: 'setConnectorPositions',
      items: [{ id, bendPoints: bends }],
    });
    assert.deepEqual(positioned.layout.connectors[id].bendPoints, bends);
    const reset = applyOperation(positioned, {
      type: 'setConnectorPositions',
      items: [{ id }],
    });
    assert.equal(
      Object.hasOwn(reset.layout.connectors[id], 'bendPoints'),
      false,
    );
    assert.deepEqual(reset, board);
    const moved = applyOperation(board, {
      type: 'transform',
      items: [{ id: board.nodes[0].id, x: 50, y: 60 }],
      connectorPositions: [{ id, bendPoints: bends }],
    });
    assert.equal(moved.layout.objects[board.nodes[0].id].x, 50);
    assert.deepEqual(moved.layout.connectors[id].bendPoints, bends);
    assert.throws(
      () =>
        applyOperation(board, {
          type: 'setConnectorPositions',
          items: [{ id: randomUUID() }],
        }),
      /no longer exists/,
    );
    for (const items of [
      [{ id: 'bad' }],
      [
        {
          id,
          bendPoints: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
          ],
        },
      ],
    ]) {
      assert.throws(
        () =>
          parseClientMessage({
            type: 'intent',
            operationId: randomUUID(),
            revision: 1,
            intent: {
              type: 'operation',
              operation: { type: 'setConnectorPositions', items },
            },
          }),
        /Invalid connector positions/,
      );
    }
  });
});

suite('Outlined groups', () => {
  test('nested groups retain membership through moves, copies and ungrouping; members edit independently', () => {
    const { data, system, board: original } = fixture();
    let board = original;
    const group = randomUUID(),
      outer = randomUUID(),
      outside = randomUUID();
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [data, system],
      groupId: group,
    });
    assert.equal(board.nodes[0].kind, 'group');
    assert.equal(board.nodes[0].entries?.length, 2);
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: outside, text: 'Outside' },
      visual: defaultVisual({ x: 1000, y: 20 }),
    });
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [group, outside],
      groupId: outer,
    });
    assert.equal(board.nodes.length, 1);
    assert.equal(
      board.nodes[0].entries?.find((n) => n.id === group)?.entries?.length,
      2,
    );
    const before = structuredClone(board.layout.objects);
    board = applyOperation(board, {
      type: 'transform',
      items: [{ id: outer, x: before[outer].x + 100, y: before[outer].y + 60 }],
    });
    for (const id of [group, data, system, outside]) {
      assert.equal(board.layout.objects[id].x, before[id].x + 100);
      assert.equal(board.layout.objects[id].y, before[id].y + 60);
    }
    const nestedBefore = structuredClone(board.layout.objects);
    board = applyOperation(board, {
      type: 'transform',
      items: [
        { id: outer, x: nestedBefore[outer].x + 50, y: nestedBefore[outer].y },
        { id: group, x: nestedBefore[group].x + 70, y: nestedBefore[group].y },
      ],
    });
    assert.equal(board.layout.objects[system].x, nestedBefore[system].x + 70);
    assert.equal(board.layout.objects[outside].x, nestedBefore[outside].x + 50);
    const stationary = structuredClone(board.layout.objects[system]);
    board = applyOperation(board, { type: 'delete', ids: [data] });
    assert.ok(allObjects(board).some((n) => n.id === system));
    assert.deepEqual(board.layout.objects[system], stationary);
    const ids = selectionIds(board, [outer]);
    const idMap = Object.fromEntries(ids.map((id) => [id, randomUUID()]));
    board = applyOperation(board, { type: 'duplicate', ids: [outer], idMap });
    assert.equal(board.nodes.length, 2);
    assert.equal(
      board.nodes[1].entries?.find((n) => n.id === idMap[group])?.entries
        ?.length,
      1,
    );
    board = applyOperation(board, { type: 'unlinkGroup', ids: [outer] });
    assert.ok(board.nodes.some((n) => n.id === group));
    assert.equal(parseBoard(serializeBoard(board)).nodes.length, 3);
  });
  test('group shape changes are rejected without releasing their contents', () => {
    const { board, data, system } = fixture();
    const id = randomUUID();
    const grouped = applyOperation(board, {
      type: 'createGroup',
      ids: [data, system],
      groupId: id,
    });
    const before = structuredClone(grouped);
    assert.throws(
      () =>
        applyOperation(grouped, {
          type: 'updateVisual',
          id,
          changes: { shape: 'rounded' },
        }),
      /group shape/,
    );
    assert.deepEqual(grouped, before);
    validateBoard(grouped);
  });
  test('empty groups capture enclosed objects without cycles and retain name and comments', () => {
    let board = createBoard(randomUUID(), 'Groups');
    const group = randomUUID(),
      child = randomUUID();
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [],
      groupId: group,
    });
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: child, text: 'Child' },
      visual: defaultVisual({ x: 40, y: 40 }),
    });
    assert.equal(board.nodes[0].entries?.[0].id, child);
    board = applyOperation(board, {
      type: 'updateObject',
      id: group,
      changes: { text: 'Name', comment: 'Comment' },
    });
    assert.equal(board.nodes[0].text, 'Name');
    assert.equal(board.nodes[0].comment, 'Comment');
    assert.deepEqual(parseBoard(serializeBoard(board)), board);
  });
});

suite('Group membership gestures and insertion', () => {
  test('ungrouping a nested frame promotes its children into the surrounding group', () => {
    const { board: initial, data, system } = fixture();
    const inner = randomUUID(),
      outer = randomUUID();
    const grouped = applyOperation(initial, {
      type: 'createGroup',
      ids: [data, system],
      groupId: inner,
    });
    const nested = applyOperation(grouped, {
      type: 'createGroup',
      ids: [inner],
      groupId: outer,
    });
    const released = applyOperation(nested, {
      type: 'unlinkGroup',
      ids: [inner],
    });
    assert.equal(released.nodes.length, 1);
    assert.deepEqual(
      released.nodes[0].entries?.map((n) => n.id),
      [data, system],
    );
    assert.equal(released.layout.objects[inner], undefined);
    for (const id of [outer, data, system])
      assert.deepEqual(released.layout.objects[id], nested.layout.objects[id]);
  });
  test('single members detach, move out and rejoin without changing geometry of peers', () => {
    const { board: initial, data, system } = fixture();
    const groupId = randomUUID();
    const grouped = applyOperation(initial, {
      type: 'createGroup',
      ids: [data, system],
      groupId,
    });
    const detached = applyOperation(grouped, {
      type: 'unlinkGroup',
      ids: [data],
    });
    assert.ok(detached.nodes.some((n) => n.id === data));
    assert.deepEqual(detached.layout, grouped.layout);
    assert.equal(
      detached.nodes.find((n) => n.id === groupId)?.entries?.length,
      1,
    );
    const moved = applyOperation(grouped, {
      type: 'transform',
      items: [{ id: data, x: 3000, y: 3000 }],
    });
    assert.ok(moved.nodes.some((n) => n.id === data));
    assert.deepEqual(
      moved.layout.objects[groupId],
      grouped.layout.objects[groupId],
    );
    const joined = applyOperation(moved, {
      type: 'transform',
      items: [
        {
          id: data,
          x: initial.layout.objects[data].x,
          y: initial.layout.objects[data].y,
        },
      ],
    });
    assert.equal(
      joined.nodes.find((n) => n.id === groupId)?.entries?.length,
      2,
    );
  });
  test('resizing a frame from its top left preserves child geometry; explicit transforms still resize children', () => {
    const { board: initial, data, system } = fixture();
    const groupId = randomUUID();
    const grouped = applyOperation(initial, {
      type: 'createGroup',
      ids: [data, system],
      groupId,
    });
    const geometry = grouped.layout.objects[groupId];
    const resized = applyOperation(grouped, {
      type: 'transform',
      items: [
        {
          id: groupId,
          x: geometry.x - 100,
          y: geometry.y - 100,
          width: geometry.width + 200,
          height: geometry.height + 200,
        },
      ],
    });
    for (const id of [data, system])
      assert.deepEqual(resized.layout.objects[id], grouped.layout.objects[id]);
    const shrunk = applyOperation(resized, {
      type: 'updateVisual',
      id: groupId,
      changes: { width: 40, height: 40 },
    });
    assert.equal(shrunk.layout.objects[groupId].width, 40);
    assert.deepEqual(shrunk.layout.objects[data], grouped.layout.objects[data]);
    const renamed = applyOperation(shrunk, {
      type: 'updateObject',
      id: groupId,
      changes: { text: 'Config' },
    });
    assert.deepEqual(
      renamed.layout.objects[groupId],
      shrunk.layout.objects[groupId],
    );
    const explicit = applyOperation(resized, {
      type: 'transform',
      items: [
        {
          id: groupId,
          x: geometry.x,
          y: geometry.y,
          width: geometry.width * 2,
          height: geometry.height * 2,
        },
        { id: data, x: 50, y: 60, width: 400, height: 240 },
      ],
    });
    assert.equal(explicit.layout.objects[data].width, 400);
    assert.deepEqual(
      explicit.layout.objects[system],
      grouped.layout.objects[system],
    );
  });
  test('sibling insertion hugs its source, pushes lower siblings and grows its group atomically', () => {
    const source = randomUUID(),
      lower = randomUUID(),
      groupId = randomUUID(),
      sibling = randomUUID();
    let board = createBoard(randomUUID(), 'Class config');
    for (const [id, y] of [
      [source, 100],
      [lower, 190],
    ] as const)
      board = applyOperation(board, {
        type: 'addObject',
        node: { id, text: 'Variable' },
        visual: defaultVisual({ x: 100, y }),
      });
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [source, lower],
      groupId,
    });
    const before = structuredClone(board);
    const input = board;
    board = applyOperation(board, {
      type: 'addSiblingObject',
      source,
      node: { id: sibling, text: 'BaseHealth' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    assert.deepEqual(input, before);
    assert.equal(board.nodes.find((n) => n.id === groupId)?.entries?.length, 3);
    assert.equal(board.layout.objects[sibling].y, 190);
    assert.equal(board.layout.objects[sibling].x, 100);
    assert.equal(board.layout.objects[lower].y, 280);
    assert.equal(
      board.layout.objects[groupId].height,
      before.layout.objects[groupId].height + 90,
    );
    assert.deepEqual(board.edges, before.edges);
    assert.deepEqual(
      board.layout.objects[source],
      before.layout.objects[source],
    );
    assert.deepEqual(parseBoard(serializeBoard(board)), board);
  });
});

suite('Directional sibling insertion', () => {
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    test(`${side} insertion shifts only the remaining ungrouped hugging sequence`, () => {
      let board = createBoard(randomUUID(), 'Hugging sequence');
      const ids = Array.from({ length: 7 }, () => randomUUID());
      const horizontal = side === 'left' || side === 'right';
      const sign = side === 'left' || side === 'top' ? -1 : 1;
      const step = horizontal ? 160 : 90;
      // Lead, source, two successors, a gap, a parallel row, and a drawing.
      for (const [index, offset, cross] of [
        [0, -step, 0],
        [1, 0, 0],
        [2, step, 0],
        [3, step * 2, 0],
        [4, step * 4, 0],
        [5, step, 300],
        [6, step * 3, 0],
      ]) {
        const visual = defaultVisual({
          x: 500 + (horizontal ? offset * sign : cross),
          y: 500 + (horizontal ? cross : offset * sign),
        });
        if (index === 6)
          visual.drawing = {
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
            strokeWidth: 2,
          };
        board = applyOperation(board, {
          type: 'addObject',
          node: { id: ids[index], text: 'Item' },
          visual,
        });
      }
      const before = structuredClone(board);
      const added = randomUUID();
      const visual = {
        ...defaultVisual({ x: 0, y: 0 }),
        width: 150,
        height: 80,
      };
      const next = applyOperation(board, {
        type: 'addSiblingObject',
        source: ids[1],
        side,
        node: { id: added, text: 'Inserted' },
        visual,
      });
      const axis = horizontal ? 'x' : 'y';
      const amount = (horizontal ? visual.width : visual.height) * sign;
      for (const [index, id] of ids.entries()) {
        const expected = structuredClone(before.layout.objects[id]);
        if (index === 2 || index === 3) expected[axis] += amount;
        assert.deepEqual(next.layout.objects[id], expected);
      }
      assert.equal(
        next.layout.objects[added][axis],
        500 + (sign > 0 ? step : amount),
      );
      assert.deepEqual(board, before);
      assert.deepEqual(next.edges, before.edges);
      assert.equal(next.nodes.length, 8);
    });
    test(`${side} insertion hugs the source and shifts siblings outward within the group`, () => {
      const source = randomUUID(),
        groupId = randomUUID(),
        added = randomUUID();
      const neighbors = {
        top: randomUUID(),
        right: randomUUID(),
        bottom: randomUUID(),
        left: randomUUID(),
      };
      let board = createBoard(randomUUID(), 'Directional group');
      for (const [id, x, y] of [
        [source, 300, 300],
        [neighbors.top, 300, 180],
        [neighbors.right, 500, 300],
        [neighbors.bottom, 300, 420],
        [neighbors.left, 100, 300],
      ] as const) {
        board = applyOperation(board, {
          type: 'addObject',
          node: { id, text: id },
          visual: { ...defaultVisual({ x, y }), width: 200, height: 120 },
        });
      }
      board = applyOperation(board, {
        type: 'createGroup',
        ids: [source, ...Object.values(neighbors)],
        groupId,
      });
      const before = structuredClone(board);
      const next = applyOperation(board, {
        type: 'addSiblingObject',
        source,
        side,
        node: { id: added, text: 'Sibling' },
        visual: { ...defaultVisual({ x: 0, y: 0 }), width: 200, height: 120 },
      });
      const geometry = next.layout.objects[added];
      assert.equal(
        geometry.x,
        side === 'left' ? 100 : side === 'right' ? 500 : 300,
      );
      assert.equal(
        geometry.y,
        side === 'top' ? 180 : side === 'bottom' ? 420 : 300,
      );
      const shifted = next.layout.objects[neighbors[side]];
      const original = before.layout.objects[neighbors[side]];
      assert.equal(
        shifted.x,
        original.x + (side === 'left' ? -200 : side === 'right' ? 200 : 0),
      );
      assert.equal(
        shifted.y,
        original.y + (side === 'top' ? -120 : side === 'bottom' ? 120 : 0),
      );
      for (const other of ['top', 'right', 'bottom', 'left'] as const)
        if (other !== side)
          assert.deepEqual(
            next.layout.objects[neighbors[other]],
            before.layout.objects[neighbors[other]],
          );
      assert.deepEqual(
        next.layout.objects[source],
        before.layout.objects[source],
      );
      assert.equal(next.nodes[0].entries?.length, 6);
      const frame = next.layout.objects[groupId];
      assert.ok(
        frame.x <= geometry.x &&
          frame.y <= geometry.y &&
          frame.x + frame.width >= shifted.x + shifted.width &&
          frame.y + frame.height >= shifted.y + shifted.height,
      );
      assert.deepEqual(board, before);
      assert.deepEqual(next.edges, before.edges);
    });
  }
  test('rejects a forged insertion side', () => {
    const { board, data } = fixture();
    assert.throws(
      () =>
        applyOperation(board, {
          type: 'addSiblingObject',
          source: data,
          side: 'diagonal',
          node: { id: randomUUID(), text: '' },
          visual: defaultVisual({ x: 0, y: 0 }),
        } as unknown as Operation),
      /Invalid sibling object/,
    );
  });
});
