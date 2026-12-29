import type { Position } from '../../board/model';

/** Read the M/L vertices of the zero-radius paths used for connector routing. */
export function pathPoints(path: string): Position[] {
  const number = String.raw`[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?`;
  const vertex = new RegExp(
    String.raw`[ML]\s*(${number})[ ,]+(${number})`,
    'gi',
  );
  return Array.from(path.matchAll(vertex), (match) => ({
    x: Number(match[1]),
    y: Number(match[2]),
  }));
}

/** Shortest Euclidean distance from `(x, y)` to a polyline. */
export function distanceToPolyline(
  points: readonly Position[],
  x: number,
  y: number,
): number {
  let best = Infinity;
  if (points.length === 1) return Math.hypot(x - points[0].x, y - points[0].y);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    let d: number;
    if (lengthSq < 1e-12) {
      d = Math.hypot(x - a.x, y - a.y);
    } else {
      const t = Math.max(
        0,
        Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lengthSq),
      );
      d = Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
    }
    if (d < best) best = d;
  }
  return best;
}
