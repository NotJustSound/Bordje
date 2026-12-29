import type { Position, ConnectorMarker } from '../../board/model';
import type { ConnectionBand } from './connection-bands';

export type ArrowEnds = {
  start: boolean;
  end: boolean;
  colour: string;
  startType?: ConnectorMarker;
  endType?: ConnectorMarker;
  strokeWidth?: number;
};
export type ConnectionArrow = {
  kind?: ConnectorMarker;
  colours: string[];
  width: number;
  length: number;
  offset: number;
};
type End = 'start' | 'end';
export type ArrowInsets = Partial<Record<End, number>>;
type Tip = {
  kind: ConnectorMarker;
  strokeWidth: number;
  id: string;
  end: End;
  colour: string;
  point: Position;
  display: Position;
  ux: number;
  uy: number;
};
const tolerance = 0.01;

/** One arrow per coincident tip and pointing direction. Its bands follow the
 * displayed shafts, including source arrows on bidirectional connections.
 */
export function connectionArrows(
  routes: ReadonlyMap<string, Position[]>,
  bands: ReadonlyMap<string, ConnectionBand>,
  options: ReadonlyMap<string, ArrowEnds>,
): {
  arrows: Map<string, Partial<Record<End, ConnectionArrow>>>;
  insets: Map<string, ArrowInsets>;
} {
  const tips: Tip[] = [];
  for (const [id, ends] of options) {
    const route = routes.get(id),
      display = bands.get(id)?.points;
    if (!route?.length || !display?.length) continue;
    for (const end of ['start', 'end'] as const) {
      if (!ends[end]) continue;
      const points = end === 'start' ? route : [...route].reverse();
      const point = points[0];
      const neighbour = points.find(
        (p) => Math.hypot(p.x - point.x, p.y - point.y) > tolerance,
      );
      if (!neighbour) continue;
      const length = Math.hypot(point.x - neighbour.x, point.y - neighbour.y);
      tips.push({
        kind: (end === 'start' ? ends.startType : ends.endType) ?? 'arrow',
        strokeWidth: ends.strokeWidth ?? 2,
        id,
        end,
        colour: ends.colour,
        point,
        display: display[end === 'start' ? 0 : display.length - 1],
        ux: (point.x - neighbour.x) / length,
        uy: (point.y - neighbour.y) / length,
      });
    }
  }
  tips.sort((a, b) => a.id.localeCompare(b.id) || a.end.localeCompare(b.end));
  const groups: Tip[][] = [];
  const buckets = new Map<string, { index: number; tips: Tip[] }[]>();
  for (const tip of tips) {
    const cx = Math.floor(tip.point.x);
    const cy = Math.floor(tip.point.y);
    let best: { index: number; tips: Tip[] } | undefined;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = buckets.get(
          `${tip.kind}|${tip.strokeWidth}|${cx + dx}|${cy + dy}`,
        );
        if (!list) continue;
        for (const entry of list) {
          if (best && entry.index >= best.index) continue;
          const first = entry.tips[0];
          if (
            Math.hypot(
              tip.point.x - first.point.x,
              tip.point.y - first.point.y,
            ) <= tolerance &&
            Math.hypot(tip.ux - first.ux, tip.uy - first.uy) < 0.001
          )
            best = entry;
        }
      }
    }
    if (best) {
      best.tips.push(tip);
    } else {
      const entry = { index: groups.length, tips: [tip] };
      groups.push(entry.tips);
      const key = `${tip.kind}|${tip.strokeWidth}|${cx}|${cy}`;
      const list = buckets.get(key);
      if (list) list.push(entry);
      else buckets.set(key, [entry]);
    }
  }
  const result = new Map<string, Partial<Record<End, ConnectionArrow>>>();
  const insets = new Map<string, ArrowInsets>();
  for (const group of groups) {
    const owner = group[0];
    const nx = -owner.uy,
      ny = owner.ux;
    const across = (tip: Tip) => tip.display.x * nx + tip.display.y * ny;
    const sorted = [...group].sort(
      (a, b) => across(a) - across(b) || a.id.localeCompare(b.id),
    );
    const centre =
      group.reduce((sum, tip) => sum + across(tip), 0) / group.length;
    const arrow: ConnectionArrow = {
      ...(owner.kind !== 'arrow' ? { kind: owner.kind } : {}),
      colours: sorted.map((tip) => tip.colour),
      width: 8 + (group.length - 1) * 4 + (owner.strokeWidth - 2) * 2,
      length:
        (owner.kind.startsWith('diamond') ? 14 : 8) +
        (group.length - 1) * 2 +
        (owner.strokeWidth - 2) * 2,
      // SVG marker coordinates rotate with the shaft. Move its reference across
      // the owner's lane so the one arrow is centred over the entire bundle.
      offset: across(owner) - centre,
    };
    const own = result.get(owner.id) ?? {};
    own[owner.end] = arrow;
    result.set(owner.id, own);
    // Every shaft in a shared arrow stops at its base, including shafts whose
    // own SVG path does not carry the group's one marker.
    for (const tip of group) {
      const inset = insets.get(tip.id) ?? {};
      inset[tip.end] = arrow.length;
      insets.set(tip.id, inset);
    }
  }
  return { arrows: result, insets };
}

/** Shorten the painted shaft without moving arrow tips or routing geometry. */
export function trimArrowShaft(
  points: Position[],
  insets: ArrowInsets,
): Position[] {
  const start = insets.start ?? 0,
    end = insets.end ?? 0;
  if (!start && !end) return points;
  const lengths = points
    .slice(1)
    .map((point, i) =>
      Math.hypot(point.x - points[i].x, point.y - points[i].y),
    );
  const finish = lengths.reduce((sum, length) => sum + length, 0) - end;
  if (finish <= start) return [];
  const result: Position[] = [];
  let distance = 0;
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i];
    if (!length) continue;
    const from = Math.max(start - distance, 0),
      to = Math.min(finish - distance, length);
    if (to > from) {
      const a = points[i],
        b = points[i + 1];
      const pointAt = (offset: number) => ({
        x: a.x + ((b.x - a.x) * offset) / length,
        y: a.y + ((b.y - a.y) * offset) / length,
      });
      if (!result.length) result.push(pointAt(from));
      result.push(pointAt(to));
    }
    distance += length;
    if (distance >= finish) break;
  }
  return result;
}
