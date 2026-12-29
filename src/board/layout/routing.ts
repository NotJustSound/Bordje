import type { Position, Side } from '../model';

export const connectorStub = 30;
export const connectorGap = 9;
const horizontal = (side: Side) => side === 'left' || side === 'right';
export function stub(point: Position, side: Side): Position {
  return {
    x:
      point.x +
      (side === 'left' ? -connectorStub : side === 'right' ? connectorStub : 0),
    y:
      point.y +
      (side === 'top' ? -connectorStub : side === 'bottom' ? connectorStub : 0),
  };
}
/** Shorten close facing approaches to fit the gap, even with offset endpoints. */
export function closeFacingRoute(
  source: Position,
  target: Position,
  sourceSide: Side,
  targetSide: Side,
): Position[] | undefined {
  const dx = target.x - source.x,
    dy = target.y - source.y;
  const facing =
    (sourceSide === 'right' &&
      targetSide === 'left' &&
      dx > 0 &&
      dx < 2 * connectorStub) ||
    (sourceSide === 'left' &&
      targetSide === 'right' &&
      dx < 0 &&
      -dx < 2 * connectorStub) ||
    (sourceSide === 'bottom' &&
      targetSide === 'top' &&
      dy > 0 &&
      dy < 2 * connectorStub) ||
    (sourceSide === 'top' &&
      targetSide === 'bottom' &&
      dy < 0 &&
      -dy < 2 * connectorStub);
  if (!facing) return undefined;
  const midpoint = {
    x: (source.x + target.x) / 2,
    y: (source.y + target.y) / 2,
  };
  return horizontal(sourceSide)
    ? [
        source,
        { x: midpoint.x, y: source.y },
        { x: midpoint.x, y: target.y },
        target,
      ]
    : [
        source,
        { x: source.x, y: midpoint.y },
        { x: target.x, y: midpoint.y },
        target,
      ];
}
/** Remove redundant bends while retaining the fixed endpoint sections. */
export function compactRoute(points: Position[]): Position[] {
  const result = points.map(({ x, y }) => ({ x, y }));
  for (let i = 2; i < result.length - 2;) {
    const a = result[i - 1],
      b = result[i],
      c = result[i + 1];
    if ((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)) {
      result.splice(i, 1);
      i = Math.max(2, i - 1);
    } else i++;
  }
  return result;
}
export function customRoute(
  source: Position,
  target: Position,
  sourceSide: Side,
  targetSide: Side,
  bends: Position[],
): Position[] {
  const a = stub(source, sourceSide),
    b = stub(target, targetSide);
  // Straightening a manual route can remove every saved bend. Once either
  // endpoint moves, join the stubs orthogonally instead of crossing adapters.
  if (bends.length === 0) {
    const sourceHorizontal = horizontal(sourceSide),
      targetHorizontal = horizontal(targetSide);
    const bridge =
      sourceHorizontal && targetHorizontal
        ? [
            { x: (a.x + b.x) / 2, y: a.y },
            { x: (a.x + b.x) / 2, y: b.y },
          ]
        : !sourceHorizontal && !targetHorizontal
          ? [
              { x: a.x, y: (a.y + b.y) / 2 },
              { x: b.x, y: (a.y + b.y) / 2 },
            ]
          : [sourceHorizontal ? { x: b.x, y: a.y } : { x: a.x, y: b.y }];
    return compactRoute([source, a, ...bridge, b, target]);
  }
  const first = bends[0],
    last = bends[bends.length - 1];
  return compactRoute([
    source,
    a,
    horizontal(sourceSide) ? { x: a.x, y: first.y } : { x: first.x, y: a.y },
    ...bends,
    horizontal(targetSide) ? { x: b.x, y: last.y } : { x: last.x, y: b.y },
    b,
    target,
  ]);
}

export interface MovingRoute {
  points: Position[];
  keepSourceLane: boolean;
  keepTargetLane: boolean;
  translateWithEndpoints?: boolean;
}

/** Extend terminal sections with their objects, retaining the interior lanes.
 * A terminal lane shared with a stationary section must remain pinned instead.
 */
export function reconnectRoute(
  snapshot: MovingRoute,
  source: Position,
  target: Position,
  sourceSide: Side,
  targetSide: Side,
): Position[] {
  const points = compactRoute(snapshot.points);
  if (snapshot.translateWithEndpoints) {
    const dx = source.x - points[0].x,
      dy = source.y - points[0].y;
    const end = points[points.length - 1];
    if (
      Math.abs(target.x - end.x - dx) < 1e-6 &&
      Math.abs(target.y - end.y - dy) < 1e-6
    )
      return points.map((point) => ({ x: point.x + dx, y: point.y + dy }));
  }
  const bends = points.slice(2, -2).map((p) => ({ ...p }));
  const a = stub(source, sourceSide),
    b = stub(target, targetSide);
  if (!bends.length) {
    // Keep a straight shared lane, branching at the moved endpoint's stub.
    const first = { ...points[1] },
      last = { ...points[points.length - 2] };
    const along = first.y === last.y ? 'x' : 'y';
    first[along] = a[along];
    last[along] = b[along];
    if (
      !snapshot.keepSourceLane &&
      !snapshot.keepTargetLane &&
      source.x - points[0].x === target.x - points[points.length - 1].x &&
      source.y - points[0].y === target.y - points[points.length - 1].y
    ) {
      return customRoute(source, target, sourceSide, targetSide, []);
    }
    return customRoute(source, target, sourceSide, targetSide, [first, last]);
  }
  const sourceAxis = points[1].y === points[2].y ? 'y' : 'x';
  const targetAxis =
    points[points.length - 2].y === points[points.length - 3].y ? 'y' : 'x';
  if (!snapshot.keepSourceLane) bends[0][sourceAxis] = a[sourceAxis];
  if (!snapshot.keepTargetLane)
    bends[bends.length - 1][targetAxis] = b[targetAxis];
  // Preserve even a shared lane perpendicular to an attachment. Keeping its
  // endpoint-side corner prevents compaction from silently shifting that lane.
  if (snapshot.keepSourceLane)
    bends.unshift({ ...a, [sourceAxis]: points[1][sourceAxis] });
  if (snapshot.keepTargetLane)
    bends.push({ ...b, [targetAxis]: points[points.length - 2][targetAxis] });
  return customRoute(source, target, sourceSide, targetSide, bends);
}
/** Shift segments from one snapshot, then compact once so indices stay stable.
 * Consecutive collinear sections form one lane, including redundant corners in
 * automatic paths. Endpoint stubs stay fixed when that lane touches an endpoint.
 */
export function moveSegments(
  points: Position[],
  indices: number[],
  delta: number,
): Position[] {
  const moved = points.map(({ x, y }) => ({ x, y }));
  const selected = new Set<number>();
  for (const index of indices) {
    const a = points[index],
      b = points[index + 1];
    const axis = a.y === b.y ? 'y' : 'x';
    let first = index,
      last = index;
    while (first > 1 && points[first - 1][axis] === a[axis]) first--;
    while (last < points.length - 3 && points[last + 2][axis] === a[axis])
      last++;
    for (let i = first; i <= last; i++) selected.add(i);
    for (let i = first; i <= last + 1; i++)
      moved[i][axis] = points[i][axis] + delta;
  }
  if (selected.has(points.length - 3))
    moved.splice(points.length - 1, 0, { ...points[points.length - 2] });
  if (selected.has(1)) moved.splice(1, 0, { ...points[1] });
  return compactRoute(moved);
}

/** Shift one segment perpendicular to itself, preserving both endpoint stubs. */
export function moveSegment(
  points: Position[],
  index: number,
  delta: number,
): Position[] {
  return moveSegments(points, [index], delta);
}

/** Align a dragged segment with its neighbouring lanes before removing collapsed bends. */
export function snapSegmentDelta(
  points: Position[],
  index: number,
  delta: number,
  tolerance: number,
): number {
  const axis = points[index].y === points[index + 1].y ? 'y' : 'x';
  const coordinate = points[index][axis] + delta;
  const neighbours = [
    points[Math.max(1, index - 1)],
    points[Math.min(points.length - 2, index + 2)],
  ];
  let nearest = tolerance,
    snapped = delta;
  for (const point of neighbours) {
    const distance = Math.abs(point[axis] - coordinate);
    if (distance <= nearest) {
      nearest = distance;
      snapped = point[axis] - points[index][axis];
    }
  }
  return snapped;
}

/** Share nearby overlapping lanes, preferring routes closest to the dot grid.
 * Endpoints and their fixed stubs never move. Membership is deterministic and
 * measured in board units, so zooming does not change routing.
 */
export function alignParallelRoutes(
  routes: { id: string; points: Position[] }[],
  gridSize: number,
): Map<string, Position[]> {
  const tolerance = gridSize / 2;
  const lanes = routes
    .flatMap((route) =>
      route.points.slice(1, -2).flatMap((a, offset) => {
        const index = offset + 1,
          b = route.points[index + 1];
        if (a.x === b.x && a.y === b.y) return [];
        const axis = a.y === b.y ? ('y' as const) : ('x' as const);
        const along = axis === 'x' ? 'y' : 'x';
        return [
          {
            id: route.id,
            index,
            axis,
            coordinate: a[axis],
            from: Math.min(a[along], b[along]),
            to: Math.max(a[along], b[along]),
          },
        ];
      }),
    )
    .sort((a, b) => {
      const gridDistance = (coordinate: number) =>
        Math.abs(coordinate - Math.round(coordinate / gridSize) * gridSize);
      return (
        gridDistance(a.coordinate) - gridDistance(b.coordinate) ||
        a.coordinate - b.coordinate ||
        a.id.localeCompare(b.id) ||
        a.index - b.index
      );
    });
  const assigned = new Map<(typeof lanes)[number], number>();
  const bucketSize = tolerance > 0 ? tolerance : 1;
  const buckets = new Map<string, Set<(typeof lanes)[number]>>();
  for (const lane of lanes) {
    const key = `${lane.axis}:${Math.floor(lane.coordinate / bucketSize)}`;
    let set = buckets.get(key);
    if (!set) {
      set = new Set();
      buckets.set(key, set);
    }
    set.add(lane);
  }
  const removeFromBucket = (lane: (typeof lanes)[number]) => {
    const key = `${lane.axis}:${Math.floor(lane.coordinate / bucketSize)}`;
    const set = buckets.get(key);
    if (!set) return;
    set.delete(lane);
    if (set.size === 0) buckets.delete(key);
  };
  for (const anchor of lanes) {
    if (assigned.has(anchor)) continue;
    assigned.set(anchor, anchor.coordinate);
    removeFromBucket(anchor);
    const center = Math.floor(anchor.coordinate / bucketSize);
    for (let offset = -1; offset <= 1; offset++) {
      const set = buckets.get(`${anchor.axis}:${center + offset}`);
      if (!set) continue;
      for (const lane of set) {
        if (
          lane.id === anchor.id ||
          Math.abs(lane.coordinate - anchor.coordinate) > tolerance ||
          Math.min(lane.to, anchor.to) <= Math.max(lane.from, anchor.from)
        )
          continue;
        assigned.set(lane, anchor.coordinate);
        set.delete(lane);
      }
      if (set.size === 0) buckets.delete(`${anchor.axis}:${center + offset}`);
    }
  }
  const lanesById = new Map<string, typeof lanes>();
  for (const lane of lanes) {
    const own = lanesById.get(lane.id);
    if (own) own.push(lane);
    else lanesById.set(lane.id, [lane]);
  }
  return new Map(
    routes.map(({ id, points }) => {
      const moved = points.map((point) => ({ ...point }));
      for (const lane of lanesById.get(id) ?? []) {
        const coordinate = assigned.get(lane)!;
        moved[lane.index][lane.axis] = coordinate;
        moved[lane.index + 1][lane.axis] = coordinate;
      }
      return [
        id,
        compactRoute([
          points[0],
          points[1],
          ...moved.slice(1, -1),
          points[points.length - 2],
          points[points.length - 1],
        ]),
      ];
    }),
  );
}

/** Snap a manual segment to the nearest parallel rendered connection lane.
 * Axis alignment also works across gaps, like object alignment. Diagonal and
 * zero-length peer segments cannot attract an orthogonal segment.
 */
export function snapConnectionSegment(
  points: Position[],
  index: number,
  delta: number,
  tolerance: number,
  peers: Position[][],
): { delta: number; guide?: [Position, Position] } {
  const a = points[index],
    b = points[index + 1];
  const axis = a.y === b.y ? 'y' : 'x';
  const along = axis === 'x' ? 'y' : 'x';
  const coordinate = a[axis] + delta;
  const local = snapSegmentDelta(points, index, delta, tolerance);
  let nearest = Math.min(
    tolerance,
    Math.abs(points[Math.max(1, index - 1)][axis] - coordinate),
    Math.abs(points[Math.min(points.length - 2, index + 2)][axis] - coordinate),
  );
  let result: { delta: number; guide?: [Position, Position] } = {
    delta: local,
  };
  for (const route of peers) {
    for (let i = 1; i < route.length; i++) {
      const from = route[i - 1],
        to = route[i];
      if (from[axis] !== to[axis] || from[along] === to[along]) continue;
      const distance = Math.abs(from[axis] - coordinate);
      if (distance > nearest) continue;
      // Resolve ties by lane coordinate, independently of connector order.
      if (
        distance === nearest &&
        result.guide &&
        from[axis] >= result.guide[0][axis]
      )
        continue;
      nearest = distance;
      const start = Math.min(a[along], b[along], from[along], to[along]);
      const end = Math.max(a[along], b[along], from[along], to[along]);
      const point = (value: number): Position =>
        axis === 'x' ? { x: from.x, y: value } : { x: value, y: from.y };
      result = {
        delta: from[axis] - a[axis],
        guide: [point(start), point(end)],
      };
    }
  }
  return result;
}

/** Find movable segments on the same axis and coordinate as a chosen lane. */
export function alignedSegments(
  points: Position[],
  reference: Position[],
  index: number,
): number[] {
  const a = reference[index],
    b = reference[index + 1];
  if (a.x === b.x && a.y === b.y) return [];
  const axis = a.y === b.y ? 'y' : 'x';
  const along = axis === 'x' ? 'y' : 'x';
  const matches = points.slice(1, -2).flatMap((point, offset) => {
    const next = points[offset + 2];
    return Math.abs(point[axis] - a[axis]) < 0.01 &&
      Math.abs(next[axis] - a[axis]) < 0.01 &&
      point[along] !== next[along]
      ? [offset + 1]
      : [];
  });
  const overlapping = matches.filter(
    (index) =>
      Math.min(
        Math.max(points[index][along], points[index + 1][along]),
        Math.max(a[along], b[along]),
      ) >
      Math.max(
        Math.min(points[index][along], points[index + 1][along]),
        Math.min(a[along], b[along]),
      ),
  );
  return overlapping.length ? overlapping : matches;
}

/** Select a rendered segment intersecting a box, including diagonals. */
export function routeIntersectsBox(
  points: Position[],
  box: { left: number; top: number; right: number; bottom: number },
): boolean {
  return points.slice(1).some((b, index) => {
    const a = points[index];
    let from = 0,
      to = 1;
    for (const [start, delta, min, max] of [
      [a.x, b.x - a.x, box.left, box.right],
      [a.y, b.y - a.y, box.top, box.bottom],
    ]) {
      if (delta === 0) {
        if (start < min || start > max) return false;
      } else {
        const first = (min - start) / delta,
          last = (max - start) / delta;
        from = Math.max(from, Math.min(first, last));
        to = Math.min(to, Math.max(first, last));
      }
    }
    return from <= to;
  });
}
