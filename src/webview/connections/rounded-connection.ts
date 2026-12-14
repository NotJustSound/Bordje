import type { Position } from '../../board/model';
import { connectionWidth, type ConnectionBand } from './connection-bands';

const epsilon = 1e-6;

function bend(before: Position, point: Position, after: Position) {
  const incoming = Math.hypot(point.x - before.x, point.y - before.y);
  const outgoing = Math.hypot(after.x - point.x, after.y - point.y);
  if (incoming < epsilon || outgoing < epsilon) return;
  const ux = (point.x - before.x) / incoming;
  const uy = (point.y - before.y) / incoming;
  const vx = (after.x - point.x) / outgoing;
  const vy = (after.y - point.y) / outgoing;
  const cross = ux * vy - uy * vx;
  if (Math.abs(cross) < epsilon) return;
  const tangent = Math.abs(cross) / (1 + ux * vx + uy * vy);
  return {
    incoming,
    outgoing,
    ux,
    uy,
    vx,
    vy,
    cross,
    tangent,
    limit: Math.min(incoming, outgoing) / (2 * tangent),
  };
}

/** Round display bends while retaining the original route for editing and saving. */
export function roundedConnectionPath(
  points: Position[],
  radius = 8,
  radii?: ReadonlyMap<Position, number>,
): string {
  if (!points.length) return '';
  const path = [`M ${points[0].x} ${points[0].y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const point = points[i];
    const corner = bend(points[i - 1], point, points[i + 1]);
    const r = corner ? Math.min(radii?.get(point) ?? radius, corner.limit) : 0;
    if (!corner || r <= epsilon) {
      path.push(`L ${point.x} ${point.y}`);
      continue;
    }
    const distance = r * corner.tangent;
    const start = {
      x: point.x - corner.ux * distance,
      y: point.y - corner.uy * distance,
    };
    const end = {
      x: point.x + corner.vx * distance,
      y: point.y + corner.vy * distance,
    };
    path.push(
      `L ${start.x} ${start.y} A ${r} ${r} 0 0 ${corner.cross > 0 ? 1 : 0} ${end.x} ${end.y}`,
    );
  }
  if (points.length > 1) {
    const last = points[points.length - 1];
    path.push(`L ${last.x} ${last.y}`);
  }
  return path.join(' ');
}

/** Plan a corner once for every lane, including the tightest available segment.
 * Parallel lanes use concentric arcs, with radius R minus their inward offset.
 * Grow the reference radius for wide/translated families so their innermost
 * lane still curves. If the segments cannot fit, retain the ordered sharp corner.
 */
export function roundedConnectionPaths(
  bands: ReadonlyMap<string, ConnectionBand>,
): Map<string, string> {
  const groups = new Map<
    string,
    { point: Position; offset: number; limit: number }[]
  >();
  for (const band of bands.values()) {
    for (const corner of band.corners ?? []) {
      const i = band.points.indexOf(corner.point);
      if (i <= 0 || i >= band.points.length - 1) continue;
      const geometry = bend(
        band.points[i - 1],
        corner.point,
        band.points[i + 1],
      );
      if (!geometry) continue;
      // Opposite branches at a junction share one reference radius. Independent
      // family radii make unequal splits peel away at different trunk positions.
      const group = groups.get(corner.junction) ?? [];
      group.push({ ...corner, limit: geometry.limit });
      groups.set(corner.junction, group);
    }
  }
  const radii = new Map<Position, number>();
  for (const group of groups.values()) {
    const base = Math.min(
      Math.max(8, ...group.map((corner) => corner.offset + connectionWidth)),
      ...group.map((corner) => corner.limit + corner.offset),
    );
    const fits = group.every((corner) => base - corner.offset > epsilon);
    for (const corner of group)
      radii.set(corner.point, fits ? base - corner.offset : 0);
  }
  return new Map(
    [...bands].map(([id, band]) => [
      id,
      roundedConnectionPath(band.points, 8, radii),
    ]),
  );
}
