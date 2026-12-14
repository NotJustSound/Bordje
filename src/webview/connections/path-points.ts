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
