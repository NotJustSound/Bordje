import type { Position } from '../../board/model';
import {
  connectionLaneOffsets,
  overlappingLanes as overlaps,
} from './connection-lanes';

export const connectionWidth = 2;
const epsilon = 1e-6;
// Saved bends and measured handles can differ by fractions of a pixel even
// when their paths coincide visually. Resolve those differences only for display.
const coincidenceTolerance = 0.01;
type Segment = {
  id: string;
  index: number;
  a: Position;
  b: Position;
  ux: number;
  uy: number;
  line: number;
  low: number;
  high: number;
  approach: number;
};
export type ConnectionBand = {
  points: Position[];
  bundled: boolean;
  /** Display-only corner families; routing and lane ordering remain polylines. */
  corners?: {
    point: Position;
    key: string;
    junction: string;
    offset: number;
  }[];
};

function normalizedRoutes(routes: ReadonlyMap<string, Position[]>) {
  const coordinateMap = (axis: 'x' | 'y') => {
    const unique = new Set<number>();
    for (const points of routes.values())
      for (let i = 0; i < points.length; i++) unique.add(points[i][axis]);
    const values = Array.from(unique).sort((a, b) => a - b);
    const coordinates = new Map<number, number>();
    let anchor = -Infinity;
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value - anchor > coincidenceTolerance) anchor = value;
      coordinates.set(value, anchor);
    }
    return coordinates;
  };
  const xs = coordinateMap('x'),
    ys = coordinateMap('y');
  const normalized = new Map<string, Position[]>();
  for (const [id, route] of routes) {
    const points: Position[] = [];
    for (let i = 0; i < route.length; i++) {
      const point = route[i];
      const next = { x: xs.get(point.x)!, y: ys.get(point.y)! };
      const last = points[points.length - 1];
      if (last && Math.hypot(next.x - last.x, next.y - last.y) < epsilon)
        continue;
      if (points.length >= 2) {
        const before = points[points.length - 2];
        const dx = last.x - before.x,
          dy = last.y - before.y;
        const ex = next.x - last.x,
          ey = next.y - last.y;
        // Endpoint stubs split straight runs into several segments. Remove those
        // artificial boundaries so lane ordering and mitres span the whole run.
        if (Math.abs(dx * ey - dy * ex) < epsilon && dx * ex + dy * ey > 0)
          points.pop();
      }
      points.push(next);
    }
    normalized.set(id, points);
  }
  postponeThroughCorrections(normalized);
  return normalized;
}

/** A small through-line jog must not become a third turning branch. Extend its
 * straight approach beyond the fan-out before correcting the endpoint position.
 * Index junction rays once, rather than searching every route for every jog. */
function postponeThroughCorrections(routes: Map<string, Position[]>) {
  const candidates = [...routes.values()].filter(
    (points) => points.length >= 4,
  );
  if (!candidates.length) return;
  const ray = (a: Position, b: Position) => {
    const dx = b.x - a.x,
      dy = b.y - a.y;
    if (Math.abs(dx) > epsilon && Math.abs(dy) > epsilon) return;
    return `${b.x},${b.y},${Math.sign(dx)},${Math.sign(dy)}`;
  };
  const junctions = new Map<string, { count: number; reach: number }>();
  for (const points of routes.values()) {
    for (let i = 1; i < points.length - 1; i++) {
      for (const [neighbour, departure] of [
        [points[i - 1], points[i + 1]],
        [points[i + 1], points[i - 1]],
      ]) {
        const key = ray(neighbour, points[i]);
        if (!key) continue;
        const junction = junctions.get(key) ?? { count: 0, reach: 0 };
        junction.count++;
        junction.reach = Math.max(
          junction.reach,
          Math.hypot(departure.x - points[i].x, departure.y - points[i].y),
        );
        junctions.set(key, junction);
      }
    }
  }
  for (const points of candidates) {
    for (const reversed of [false, true]) {
      const own = reversed ? [...points].reverse() : points;
      for (let i = 1; i < own.length - 2; i++) {
        const before = own[i - 1],
          a = own[i],
          b = own[i + 1],
          after = own[i + 2];
        const key = ray(before, a);
        const junction = key ? junctions.get(key) : undefined;
        const count = junction?.count ?? 0;
        if (count < 3) continue;
        const incoming = Math.hypot(a.x - before.x, a.y - before.y);
        const ux = (a.x - before.x) / incoming,
          uy = (a.y - before.y) / incoming;
        const dx = after.x - b.x,
          dy = after.y - b.y;
        const jog = Math.hypot(b.x - a.x, b.y - a.y);
        const clearance = count * connectionWidth + 16;
        if (
          Math.abs(dx * uy - dy * ux) > epsilon ||
          junction!.reach <= clearance + 16 ||
          dx * ux + dy * uy <= clearance + 16 ||
          Math.abs((b.x - a.x) * ux + (b.y - a.y) * uy) > epsilon ||
          jog > count * connectionWidth + 8 ||
          jog < epsilon
        )
          continue;
        // Keep both new bends orthogonal and leave the endpoints in place.
        const first = { x: a.x + ux * clearance, y: a.y + uy * clearance };
        const second = { x: b.x + ux * clearance, y: b.y + uy * clearance };
        points[reversed ? points.length - 1 - i : i] = first;
        points[reversed ? points.length - 2 - i : i + 1] = second;
      }
    }
  }
}

/** Reserve adjacent lanes for collinear overlaps without denting through runs.
 * Direction never changes lane order.
 * These display coordinates must never be persisted as manual routing bends.
 */
export function connectionBands(
  routes: ReadonlyMap<string, Position[]>,
): Map<string, ConnectionBand> {
  const segments: Segment[] = [];
  const byId = new Map<string, Segment[]>();
  for (const [id, points] of normalizedRoutes(routes)) {
    const own: Segment[] = [];
    const first = points[0],
      last = points[points.length - 1];
    const reverseApproach =
      first &&
      last &&
      (first.x > last.x || (first.x === last.x && first.y > last.y));
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length < epsilon) continue;
      const sign =
        b.x - a.x < -epsilon || (Math.abs(b.x - a.x) < epsilon && b.y < a.y)
          ? -1
          : 1;
      const ux = ((b.x - a.x) / length) * sign;
      const uy = ((b.y - a.y) / length) * sign;
      const start = a.x * ux + a.y * uy;
      const end = b.x * ux + b.y * uy;
      const segment: Segment = {
        id,
        index: own.length,
        a,
        b,
        ux,
        uy,
        line: -a.x * uy + a.y * ux,
        low: Math.min(start, end),
        high: Math.max(start, end),
        // Resolve approach from a geometric endpoint order so reversing a
        // connection cannot move its colour to a different lane.
        approach: (() => {
          if (reverseApproach) {
            for (let j = i + 1; j < points.length; j++) {
              const p = points[j];
              const distance = -(p.x - a.x) * uy + (p.y - a.y) * ux;
              if (Math.abs(distance) > epsilon) return Math.sign(distance);
            }
            for (let j = i - 2; j >= 0; j--) {
              const p = points[j];
              const distance = -(p.x - a.x) * uy + (p.y - a.y) * ux;
              if (Math.abs(distance) > epsilon) return Math.sign(distance);
            }
          } else {
            for (let j = i - 2; j >= 0; j--) {
              const p = points[j];
              const distance = -(p.x - a.x) * uy + (p.y - a.y) * ux;
              if (Math.abs(distance) > epsilon) return Math.sign(distance);
            }
            for (let j = i + 1; j < points.length; j++) {
              const p = points[j];
              const distance = -(p.x - a.x) * uy + (p.y - a.y) * ux;
              if (Math.abs(distance) > epsilon) return Math.sign(distance);
            }
          }
          return 0;
        })(),
      };
      segments.push(segment);
      own.push(segment);
    }
    byId.set(id, own);
  }
  const direction = (segment: Segment) =>
    Math.sign(
      (segment.b.x - segment.a.x) * segment.ux +
        (segment.b.y - segment.a.y) * segment.uy,
    );
  const relativeApproach = (segment: Segment, peer: Segment) => {
    // A route continuing beyond the join is the reference. Infer a shorter
    // branch's side at that join, rather than from a later shared corner.
    const contains =
      segment.low <= peer.low + epsilon && segment.high >= peer.high - epsilon;
    if (
      contains &&
      (segment.low < peer.low - epsilon || segment.high > peer.high + epsilon)
    )
      return 0;
    const own = byId.get(segment.id)!;
    const i = segment.index;
    for (const [endpoint, neighbour] of [
      [segment.a, own[i - 1]?.a],
      [segment.b, own[i + 1]?.b],
    ] as const) {
      const along = endpoint.x * segment.ux + endpoint.y * segment.uy;
      if (
        !neighbour ||
        along <= peer.low + epsilon ||
        along >= peer.high - epsilon
      )
        continue;
      const across =
        -(neighbour.x - endpoint.x) * segment.uy +
        (neighbour.y - endpoint.y) * segment.ux;
      if (Math.abs(across) > epsilon) return Math.sign(across);
    }
    return segment.approach;
  };
  const approachDifference = (segment: Segment, peer: Segment) =>
    relativeApproach(segment, peer) - relativeApproach(peer, segment);
  type Order = { preference: number; stable: number };
  const orders = new Map<Segment, Map<string, Order>>();
  const laneOrder = (segment: Segment, peer: Segment): Order => {
    const cached = orders.get(segment)?.get(peer.id);
    if (cached !== undefined) return cached;
    const own = byId.get(segment.id)!;
    const others = byId.get(peer.id)!;
    const index = segment.index;
    const common = (candidate: Segment) =>
      others.find((other) => overlaps(candidate, other));
    const run = [{ segment, peer }];
    // Carry approach order around a continuous shared bend. Canonical normals
    // reverse at some turns, so transport the order using traversal direction.
    for (const step of [-1, 1]) {
      for (let i = index + step; i >= 0 && i < own.length; i += step) {
        const candidate = own[i],
          other = common(candidate);
        const previous = own[i - step],
          previousOther = common(previous);
        if (!other || !previousOther) break;
        const joint = step > 0 ? candidate.a : candidate.b;
        const reaches = (part: Segment) => {
          const distance = joint.x * part.ux + joint.y * part.uy;
          return (
            distance >= part.low - epsilon && distance <= part.high + epsilon
          );
        };
        if (!reaches(other) || !reaches(previousOther)) break;
        run.push({ segment: candidate, peer: other });
      }
    }
    run.sort((a, b) => {
      const evidence =
        Math.abs(approachDifference(b.segment, b.peer)) -
        Math.abs(approachDifference(a.segment, a.peer));
      return (
        evidence ||
        Math.min(a.segment.a.x, a.segment.b.x) -
          Math.min(b.segment.a.x, b.segment.b.x) ||
        Math.min(a.segment.a.y, a.segment.b.y) -
          Math.min(b.segment.a.y, b.segment.b.y) ||
        a.segment.ux - b.segment.ux
      );
    });
    const anchor = run[0];
    const sign = direction(anchor.segment) * direction(segment);
    const order = {
      preference: approachDifference(anchor.segment, anchor.peer) * sign,
      stable: segment.id.localeCompare(peer.id) * sign,
    };
    const values = orders.get(segment) ?? new Map<string, Order>();
    values.set(peer.id, order);
    orders.set(segment, values);
    return order;
  };
  const laneOffsets = connectionLaneOffsets(
    segments,
    byId,
    (a, b) => {
      const order = laneOrder(a, b);
      return order.preference || order.stable;
    },
    connectionWidth,
    (a, b) => laneOrder(a, b).preference,
  );
  const result = new Map<string, ConnectionBand>();
  for (const [id, own] of byId) {
    const pieces: {
      a: Position;
      b: Position;
      baseA: Position;
      baseB: Position;
    }[] = [];
    const corners: NonNullable<ConnectionBand['corners']> = [];
    let bundled = false;
    for (const segment of own) {
      bundled ||= laneOffsets.has(segment);
      const offset = laneOffsets.get(segment) ?? 0;
      const point = (base: Position) => ({
        x: base.x - segment.uy * offset,
        y: base.y + segment.ux * offset,
      });
      pieces.push({
        a: point(segment.a),
        b: point(segment.b),
        baseA: segment.a,
        baseB: segment.b,
      });
    }
    const points: Position[] = [];
    for (let i = 0; i < pieces.length; i++) {
      const current = pieces[i],
        previous = pieces[i - 1];
      if (!previous) points.push(current.a);
      else {
        const dx = previous.b.x - previous.a.x,
          dy = previous.b.y - previous.a.y;
        const ex = current.b.x - current.a.x,
          ey = current.b.y - current.a.y;
        const cross = dx * ey - dy * ex;
        const t =
          ((current.a.x - previous.a.x) * ey -
            (current.a.y - previous.a.y) * ex) /
          cross;
        const intersection = {
          x: previous.a.x + t * dx,
          y: previous.a.y + t * dy,
        };
        // Mitre ordinary corners; bevel reversals and acute corners rather than
        // creating long spikes when two near-parallel sections meet.
        if (
          Math.abs(cross) > epsilon &&
          Math.hypot(
            intersection.x - previous.b.x,
            intersection.y - previous.b.y,
          ) <=
            connectionWidth * routes.size * 2
        ) {
          points[points.length - 1] = intersection;
          const length = Math.hypot(dx, dy),
            nextLength = Math.hypot(ex, ey);
          const turn = Math.sign(cross);
          const nx = (-dy / length) * turn,
            ny = (dx / length) * turn;
          const mx = (-ey / nextLength) * turn,
            my = (ex / nextLength) * turn;
          const origin = previous.baseB;
          const offset =
            (intersection.x - origin.x) * nx + (intersection.y - origin.y) * ny;
          const nextOffset =
            (intersection.x - origin.x) * mx + (intersection.y - origin.y) * my;
          // A common circular centre exists when both legs have the same
          // inward offset. A lone exiting branch has no parallel arc to match;
          // use its unbundled leg's offset to share the trunk's tangent position.
          const previousBundled = laneOffsets.has(own[i - 1]);
          const currentBundled = laneOffsets.has(own[i]);
          if (
            Math.hypot(origin.x - current.baseA.x, origin.y - current.baseA.y) <
              epsilon &&
            (Math.abs(offset - nextOffset) < epsilon ||
              previousBundled !== currentBundled)
          ) {
            const bisector = { x: nx + mx, y: ny + my };
            const key = [origin.x, origin.y, bisector.x, bisector.y]
              .map((value) =>
                (Math.abs(value) < epsilon ? 0 : value).toFixed(5),
              )
              .join(',');
            corners.push({
              point: intersection,
              key,
              junction: `${origin.x},${origin.y}`,
              offset: previousBundled && !currentBundled ? nextOffset : offset,
            });
          }
        } else if (
          Math.hypot(previous.b.x - current.a.x, previous.b.y - current.a.y) >
          epsilon
        )
          points.push(current.a);
      }
      points.push(current.b);
    }
    result.set(id, {
      points: bundled ? points : routes.get(id)!,
      bundled,
      ...(bundled && corners.length ? { corners } : {}),
    });
  }
  return result;
}
