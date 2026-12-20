/** Local geometry queries and incremental placement; no editor or layout-engine dependency. */
import {
  allObjects,
  invariant,
  hugsSide,
  sides,
  siblingPosition,
  type Board,
  type ObjectLayout,
  type Position,
  type Side,
} from '../model';
import { defaultShapeSize } from '../rendering/shapes';
import { connectorStub, stub } from './routing';

export interface PlacementIntent {
  anchor: string;
  mode?: 'spaced' | 'hug' | 'row' | 'column' | 'inside';
  side?: Side | 'auto';
  gap?: number;
}
type Box = Pick<ObjectLayout, 'x' | 'y' | 'width' | 'height'>;
const oppositeSides: Record<Side, Side> = {
  top: 'bottom',
  right: 'left',
  bottom: 'top',
  left: 'right',
};
export const oppositeSide = (side: Side): Side => oppositeSides[side];
export function boxesOverlap(a: Box, b: Box, padding = 0): boolean {
  return (
    a.x < b.x + b.width + padding &&
    a.x + a.width + padding > b.x &&
    a.y < b.y + b.height + padding &&
    a.y + a.height + padding > b.y
  );
}
export function connectionSides(
  a: Box,
  b: Box,
): { sourceSide: Side; targetSide: Side } {
  const dx = b.x + b.width / 2 - a.x - a.width / 2;
  const dy = b.y + b.height / 2 - a.y - a.height / 2;
  const sourceSide: Side =
    Math.abs(dx) >= Math.abs(dy)
      ? dx >= 0
        ? 'right'
        : 'left'
      : dy >= 0
        ? 'bottom'
        : 'top';
  return { sourceSide, targetSide: oppositeSide(sourceSide) };
}
function parents(board: Board) {
  return new Map(
    allObjects(board).flatMap((n) =>
      (n.entries ?? []).map((e) => [e.id, n.id] as const),
    ),
  );
}
/** Infer only unambiguous sibling patterns; unrelated frames never vote. */
export function inferredPlacement(
  board: Board,
  anchor: string,
  ignored = new Set<string>(),
): Omit<PlacementIntent, 'anchor'> {
  const membership = parents(board);
  const a = board.layout.objects[anchor];
  const node = allObjects(board).find((n) => n.id === anchor);
  if (!a || node?.kind || a.drawing) return {};
  const peers = allObjects(board).filter(
    (n) =>
      n.id !== anchor &&
      !n.kind &&
      !ignored.has(n.id) &&
      !board.layout.objects[n.id].drawing &&
      membership.get(n.id) === membership.get(anchor),
  );
  const hugging = sides.filter((side) =>
    peers.some((n) => hugsSide(a, board.layout.objects[n.id], side)),
  );
  const horizontal = hugging.some((s) => s === 'left' || s === 'right');
  const vertical = hugging.some((s) => s === 'top' || s === 'bottom');
  if (horizontal !== vertical)
    return { mode: 'hug', side: horizontal ? 'right' : 'bottom' };
  if (hugging.length) return {};
  const aligned = (axis: 'x' | 'y', size: 'width' | 'height') =>
    peers.some((n) => {
      const b = board.layout.objects[n.id];
      return [0, 0.5, 1].some(
        (f) => Math.abs(a[axis] + a[size] * f - b[axis] - b[size] * f) <= 2,
      );
    });
  const row = aligned('y', 'height'),
    column = aligned('x', 'width');
  // Incident relationships establish flow even when neighbouring boxes are staggered.
  const flows = board.edges.flatMap((e) => {
    if (
      e.source === e.target ||
      (e.source !== anchor && e.target !== anchor) ||
      e.direction !== 'forward'
    )
      return [];
    const other = e.source === anchor ? e.target : e.source;
    if (!peers.some((n) => n.id === other)) return [];
    return [
      connectionSides(
        board.layout.objects[e.source],
        board.layout.objects[e.target],
      ).sourceSide,
    ];
  });
  if (
    flows.length &&
    flows.every((s) => s === flows[0]) &&
    (!(row !== column) || row === (flows[0] === 'left' || flows[0] === 'right'))
  )
    return {
      mode: flows[0] === 'left' || flows[0] === 'right' ? 'row' : 'column',
      side: flows[0],
    };
  if (row !== column) return { mode: row ? 'row' : 'column' };
  return {};
}
function ancestors(board: Board, id: string): Set<string> {
  const membership = parents(board),
    result = new Set<string>();
  for (let owner = membership.get(id); owner; owner = membership.get(owner))
    result.add(owner);
  return result;
}
function portPoint(box: Box, side: Side): Position {
  return {
    x:
      box.x +
      (side === 'left' ? 0 : side === 'right' ? box.width : box.width / 2),
    y:
      box.y +
      (side === 'top' ? 0 : side === 'bottom' ? box.height : box.height / 2),
  };
}
/** Check only the fixed outward endpoint section, not the complete connector route. */
function portBlockers(
  board: Board,
  id: string,
  side: Side,
  occupied: ReturnType<typeof obstacles>,
): string[] {
  const a = portPoint(board.layout.objects[id], side),
    b = stub(a, side);
  const horizontal = side === 'left' || side === 'right';
  const corridor = {
    x: Math.min(a.x, b.x) - (horizontal ? 0 : 1),
    y: Math.min(a.y, b.y) - (horizontal ? 1 : 0),
    width: horizontal ? connectorStub : 2,
    height: horizontal ? 2 : connectorStub,
  };
  return occupied
    .filter((b) => b.id !== id && boxesOverlap(corridor, b))
    .map((b) => b.id);
}
/** Choose clear ports locally; this does not route around distant obstacles. */
export function rankedConnectionSides(
  board: Board,
  source: string,
  target: string,
) {
  const a = board.layout.objects[source],
    b = board.layout.objects[target];
  invariant(a && b, 'Connection endpoint no longer exists.');
  const preferred = connectionSides(a, b);
  const ports = (id: string, box: Box) => {
    const occupied = obstacles(board, id, new Set([id]));
    return sides.map((side) => ({
      side,
      point: portPoint(box, side),
      blocked: portBlockers(board, id, side, occupied).length > 0 ? 1 : 0,
    }));
  };
  const distance = (p: Position, q: Position) =>
    Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
  const away = (p: Position, q: Position, side: Side) =>
    Math.max(
      0,
      side === 'left'
        ? q.x - p.x
        : side === 'right'
          ? p.x - q.x
          : side === 'top'
            ? q.y - p.y
            : p.y - q.y,
    );
  const targetPorts = ports(target, b);
  const choices = ports(source, a).flatMap((p) =>
    targetPorts.map((q) => ({
      sourceSide: p.side,
      targetSide: q.side,
      blocked: p.blocked + q.blocked,
      cost:
        distance(stub(p.point, p.side), stub(q.point, q.side)) +
        2 * (away(p.point, q.point, p.side) + away(q.point, p.point, q.side)),
      preference:
        Number(p.side !== preferred.sourceSide) +
        Number(q.side !== preferred.targetSide),
    })),
  );
  choices.sort(
    (a, b) =>
      a.blocked - b.blocked || a.preference - b.preference || a.cost - b.cost,
  );
  const ranked = choices.map(({ sourceSide, targetSide }) => ({
    sourceSide,
    targetSide,
  }));
  return source === target
    ? [
        preferred,
        ...ranked.filter(
          (p) =>
            p.sourceSide !== preferred.sourceSide ||
            p.targetSide !== preferred.targetSide,
        ),
      ]
    : ranked;
}
export function chooseConnectionSides(
  board: Board,
  source: string,
  target: string,
) {
  return rankedConnectionSides(board, source, target)[0];
}
/** Inspect only an anchor's aligned neighbours; detailed spacing is never broadcast globally. */
export function localSpacing(
  board: Board,
  id: string,
  ignored = new Set<string>(),
) {
  const a = board.layout.objects[id];
  invariant(a, 'Placement anchor no longer exists.');
  const membership = parents(board);
  const gaps = { horizontal: [] as number[], vertical: [] as number[] };
  for (const n of allObjects(board)) {
    if (
      ignored.has(n.id) ||
      n.id === id ||
      n.kind ||
      board.layout.objects[n.id].drawing ||
      membership.get(n.id) !== membership.get(id)
    )
      continue;
    const b = board.layout.objects[n.id];
    if (
      Math.abs(a.y - b.y) <= 2 ||
      Math.abs(a.y + a.height / 2 - b.y - b.height / 2) <= 2 ||
      Math.abs(a.y + a.height - b.y - b.height) <= 2
    )
      gaps.horizontal.push(Math.max(b.x - a.x - a.width, a.x - b.x - b.width));
    if (
      Math.abs(a.x - b.x) <= 2 ||
      Math.abs(a.x + a.width / 2 - b.x - b.width / 2) <= 2 ||
      Math.abs(a.x + a.width - b.x - b.width) <= 2
    )
      gaps.vertical.push(Math.max(b.y - a.y - a.height, a.y - b.y - b.height));
  }
  const nearest = (values: number[], fallback: number) => {
    const candidates = values
      .filter((g) => g > 2 && g <= 400)
      .sort((a, b) => a - b);
    return candidates[0] ?? fallback;
  };
  return {
    horizontal: nearest(gaps.horizontal, 120),
    vertical: nearest(gaps.vertical, 80),
  };
}
function obstacles(board: Board, anchor: string, ignored: Set<string>) {
  const owners = ancestors(board, anchor);
  return allObjects(board)
    .filter((n) => !ignored.has(n.id) && !owners.has(n.id))
    .map((n) => ({ id: n.id, ...board.layout.objects[n.id] }));
}
function sidePosition(
  a: Box,
  size: Pick<Box, 'width' | 'height'>,
  side: Side,
  gap: number,
  centred = true,
): Position {
  const point = siblingPosition(a, size, side);
  if (centred) {
    if (side === 'left' || side === 'right')
      point.y = a.y + (a.height - size.height) / 2;
    else point.x = a.x + (a.width - size.width) / 2;
  }
  if (side === 'left') point.x -= gap;
  if (side === 'right') point.x += gap;
  if (side === 'top') point.y -= gap;
  if (side === 'bottom') point.y += gap;
  return point;
}
/** Candidate generation preserves existing geometry and checks full rectangles, not just origins. */
export function placeNear(
  board: Board,
  anchor: string,
  size: Pick<Box, 'width' | 'height'>,
  intent: Omit<PlacementIntent, 'anchor'> = {},
  ignored = new Set<string>(),
): Position {
  const a = board.layout.objects[anchor];
  invariant(a, 'Placement anchor no longer exists.');
  const occupied = obstacles(board, anchor, ignored);
  const gaps = localSpacing(board, anchor, ignored);
  const preferred =
    intent.side && intent.side !== 'auto' ? intent.side : undefined;
  invariant(
    intent.mode !== 'row' ||
      !preferred ||
      preferred === 'left' ||
      preferred === 'right',
    'Row placement needs a horizontal side.',
  );
  invariant(
    intent.mode !== 'column' ||
      !preferred ||
      preferred === 'top' ||
      preferred === 'bottom',
    'Column placement needs a vertical side.',
  );
  const choices: Side[] = preferred
    ? [preferred]
    : intent.mode === 'row'
      ? ['right', 'left']
      : intent.mode === 'column'
        ? ['bottom', 'top']
        : ['right', 'bottom', 'left', 'top'];
  if (intent.mode === 'inside') {
    const owner = allObjects(board).find((n) => n.id === anchor);
    invariant(
      owner?.kind === 'group' && !owner.templateId,
      'Inside placement requires an editable canvas Group.',
    );
    const other = occupied.filter((n) => n.id !== anchor);
    // Extend downward when necessary; frame fitting remains a separate operation.
    for (let y = a.y + 20, tries = 0; tries < other.length + 2; tries++) {
      const candidate = { ...size, x: a.x + 20, y };
      const hits = other.filter((b) => boxesOverlap(candidate, b, 20));
      if (!hits.length) return { x: candidate.x, y };
      y = Math.max(...hits.map((b) => b.y + b.height + 80));
    }
  }
  const membership = parents(board);
  const linear = intent.mode === 'row' || intent.mode === 'column';
  // Preserve the local shared edge/centre when neighbouring dimensions differ.
  const ordinary = new Set(
    allObjects(board)
      .filter((n) => !n.kind && !board.layout.objects[n.id].drawing)
      .map((n) => n.id),
  );
  const crossAxis = intent.mode === 'row' ? 'y' : 'x';
  const crossSize = intent.mode === 'row' ? 'height' : 'width';
  const alignment = [0.5, 0, 1]
    .map((fraction) => ({
      fraction,
      votes: occupied.filter(
        (b) =>
          b.id !== anchor &&
          membership.get(b.id) === membership.get(anchor) &&
          ordinary.has(b.id) &&
          Math.abs(
            a[crossAxis] +
              a[crossSize] * fraction -
              b[crossAxis] -
              b[crossSize] * fraction,
          ) <= 2,
      ).length,
    }))
    .sort((a, b) => b.votes - a.votes)[0].fraction;
  const candidates: { point: Position; score: number }[] = [];
  for (const [order, side] of choices.entries()) {
    const horizontal = side === 'left' || side === 'right';
    const gap =
      intent.mode === 'hug'
        ? 0
        : (intent.gap ?? (horizontal ? gaps.horizontal : gaps.vertical));
    const origin = sidePosition(a, size, side, gap, intent.mode !== 'hug');
    if (linear)
      origin[crossAxis] =
        a[crossAxis] + (a[crossSize] - size[crossSize]) * alignment;
    const used = board.edges.filter((e) => {
      const v = board.layout.connectors[e.id];
      return (
        (e.source === anchor && v?.sourceSide === side) ||
        (e.target === anchor && v?.targetSide === side)
      );
    }).length;
    const cross = linear ? (horizontal ? 'x' : 'y') : horizontal ? 'y' : 'x';
    const offsets = new Set([0]);
    if (intent.mode !== 'hug')
      for (const b of occupied) {
        const extent = cross === 'x' ? 'width' : 'height';
        offsets.add(b[cross] + b[extent] + (linear ? gap : 40) - origin[cross]);
        offsets.add(
          b[cross] - size[extent] - (linear ? gap : 40) - origin[cross],
        );
      }
    for (const offset of offsets) {
      const point = { ...origin, [cross]: origin[cross] + offset };
      if (
        linear &&
        ((side === 'right' && point.x < origin.x) ||
          (side === 'left' && point.x > origin.x) ||
          (side === 'bottom' && point.y < origin.y) ||
          (side === 'top' && point.y > origin.y))
      )
        continue;
      const candidate = { width: size.width, height: size.height, ...point };
      if (
        occupied.some((b) =>
          boxesOverlap(
            candidate,
            b,
            intent.mode === 'hug' ||
              (b.id === anchor && intent.gap !== undefined)
              ? 0
              : 20,
          ),
        )
      )
        continue;
      // Penalise an obstructed straight corridor; no obstacle-routing pass is performed.
      const corridor = horizontal
        ? {
            x: Math.min(a.x + a.width / 2, point.x + size.width / 2),
            y: a.y + a.height / 2 - 1,
            width: Math.abs(point.x + size.width / 2 - a.x - a.width / 2),
            height: 2,
          }
        : {
            x: a.x + a.width / 2 - 1,
            y: Math.min(a.y + a.height / 2, point.y + size.height / 2),
            width: 2,
            height: Math.abs(point.y + size.height / 2 - a.y - a.height / 2),
          };
      const blocked = occupied.filter(
        (b) => b.id !== anchor && boxesOverlap(corridor, b),
      ).length;
      candidates.push({
        point,
        score: Math.abs(offset) * 3 + blocked * 1000 + used * 80 + order * 10,
      });
    }
  }
  candidates.sort((a, b) => a.score - b.score);
  invariant(
    candidates.length,
    'No free placement fits this intention. Choose another side or use spaced placement.',
  );
  return candidates[0].point;
}

/** Targeted read-only query for a bounded set of anchors, using the requested new-object size. */
export function inspectPlacement(
  board: Board,
  ids: string[],
  requested: Partial<Pick<Box, 'width' | 'height'>> = {},
) {
  const defaults = defaultShapeSize('rectangle');
  const size = {
    width: requested.width ?? defaults.width,
    height: requested.height ?? defaults.height,
  };
  invariant(
    ids.length > 0 && ids.length <= 20 && new Set(ids).size === ids.length,
    'Inspect between one and twenty distinct objects.',
  );
  invariant(
    Number.isFinite(size.width) &&
      size.width >= 40 &&
      size.width <= 10000 &&
      Number.isFinite(size.height) &&
      size.height >= 40 &&
      size.height <= 10000,
    'Invalid placement dimensions.',
  );
  return ids.map((id) => {
    invariant(
      allObjects(board).some((n) => n.id === id),
      'Placement anchor no longer exists.',
    );
    const a = board.layout.objects[id];
    const occupied = obstacles(board, id, new Set());
    const gaps = localSpacing(board, id);
    return {
      id,
      bounds: { x: a.x, y: a.y, width: a.width, height: a.height },
      spacing: gaps,
      forSize: size,
      sides: Object.fromEntries(
        sides.map((side) => {
          const horizontal = side === 'left' || side === 'right';
          const candidate = {
            ...sidePosition(
              a,
              size,
              side,
              horizontal ? gaps.horizontal : gaps.vertical,
            ),
            ...size,
          };
          const hugging = { ...sidePosition(a, size, side, 0, false), ...size };
          return [
            side,
            {
              connectorBlockedBy: portBlockers(board, id, side, occupied),
              connected: board.edges
                .filter(
                  (e) =>
                    (e.source === id &&
                      board.layout.connectors[e.id]?.sourceSide === side) ||
                    (e.target === id &&
                      board.layout.connectors[e.id]?.targetSide === side),
                )
                .map((e) => e.id),
              blockedBy: occupied
                .filter((b) => boxesOverlap(candidate, b, 20))
                .map((b) => b.id),
              hugBlockedBy: occupied
                .filter((b) => boxesOverlap(hugging, b))
                .map((b) => b.id),
            },
          ];
        }),
      ),
    };
  });
}
