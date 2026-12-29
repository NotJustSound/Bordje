import type { Side } from '../../board/model';

export interface NavNode {
  id: string;
  hidden?: boolean;
  position: { x: number; y: number };
  data: {
    object: { id: string; kind?: string };
    visual: { width: number; height: number };
  };
}

export interface NavEdge {
  id: string;
  hidden?: boolean;
  source: string;
  target: string;
  data?: {
    visual: {
      sourceSide?: Side;
      targetSide?: Side;
    };
  };
}

function center(node: NavNode) {
  return {
    x: node.position.x + node.data.visual.width / 2,
    y: node.position.y + node.data.visual.height / 2,
  };
}

function directionalMetrics(
  origin: { x: number; y: number },
  point: { x: number; y: number },
  side: Side,
) {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const forward =
    side === 'right'
      ? dx
      : side === 'left'
        ? -dx
        : side === 'bottom'
          ? dy
          : -dy;
  const across =
    side === 'right' || side === 'left' ? Math.abs(dy) : Math.abs(dx);
  return {
    dx,
    dy,
    forward,
    across,
    distance: Math.hypot(dx, dy) + across,
  };
}

export function sideFromVector(dx: number, dy: number): Side {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'bottom' : 'top';
}

export function navigateObjects(
  nodes: readonly NavNode[],
  edges: readonly NavEdge[],
  parentById: ReadonlyMap<string, string>,
  childrenById: ReadonlyMap<string, readonly string[]>,
  sourceId: string | undefined,
  side: Side,
  viewportCenter: { x: number; y: number },
): string | undefined {
  const visible = nodes.filter((node) => !node.hidden);
  if (!visible.length) return undefined;
  const byId = new Map(visible.map((node) => [node.id, node]));

  if (!sourceId || !byId.has(sourceId)) {
    return visible
      .map((node) => {
        const p = center(node);
        return {
          id: node.id,
          dist: Math.hypot(p.x - viewportCenter.x, p.y - viewportCenter.y),
        };
      })
      .sort((a, b) => a.dist - b.dist || a.id.localeCompare(b.id))[0]?.id;
  }

  const source = byId.get(sourceId)!;
  const origin = center(source);

  // 1. Follow connectors first.
  const neighborCandidates: { id: string; score: number }[] = [];
  for (const edge of edges) {
    if (edge.hidden) continue;
    const isSource = edge.source === sourceId;
    const isTarget = edge.target === sourceId;
    if (!isSource && !isTarget) continue;
    const otherId = isSource ? edge.target : edge.source;
    const other = byId.get(otherId);
    if (!other || other.id === sourceId) continue;
    const explicitSide = isSource
      ? edge.data?.visual.sourceSide
      : edge.data?.visual.targetSide;
    const metrics = directionalMetrics(origin, center(other), side);
    const portMatch = explicitSide === side;
    if (!portMatch && metrics.forward <= 0) continue;
    neighborCandidates.push({
      id: other.id,
      score: (portMatch ? 0 : 10000) + metrics.distance,
    });
  }
  if (neighborCandidates.length) {
    neighborCandidates.sort(
      (a, b) => a.score - b.score || a.id.localeCompare(b.id),
    );
    return neighborCandidates[0].id;
  }

  // 2. Group hierarchy rules.
  const parentId = parentById.get(sourceId);
  if (parentId && byId.has(parentId)) {
    const siblingCandidates = visible
      .filter(
        (node) => node.id !== sourceId && parentById.get(node.id) === parentId,
      )
      .map((node) => ({
        id: node.id,
        ...directionalMetrics(origin, center(node), side),
      }))
      .filter((candidate) => candidate.forward > 0)
      .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
    if (siblingCandidates.length) return siblingCandidates[0].id;
    if (side === 'top') return parentId;
  }

  if (source.data.object.kind === 'group' && side === 'bottom') {
    const childIds = childrenById.get(sourceId) ?? [];
    const visibleChildren = childIds
      .map((id) => byId.get(id))
      .filter((node): node is NavNode => !!node)
      .sort(
        (a, b) =>
          a.position.y - b.position.y ||
          a.position.x - b.position.x ||
          a.id.localeCompare(b.id),
      );
    if (visibleChildren.length) return visibleChildren[0].id;
  }

  // 3. Nearest visible object fallback. Prefer top-level/enclosing groups
  // when moving from outside a group so Down enters via the group frame.
  const ancestorsOfSource = new Set<string>();
  let cursorParent = parentId;
  while (cursorParent) {
    ancestorsOfSource.add(cursorParent);
    cursorParent = parentById.get(cursorParent);
  }
  const hasVisibleAncestorOutside = (nodeId: string) => {
    let ancestor = parentById.get(nodeId);
    while (ancestor) {
      if (ancestor === sourceId || ancestorsOfSource.has(ancestor))
        return false;
      if (byId.has(ancestor)) return true;
      ancestor = parentById.get(ancestor);
    }
    return false;
  };
  const fallback = visible
    .filter(
      (node) =>
        node.id !== sourceId &&
        !(parentId && side !== 'top' && node.id === parentId) &&
        !hasVisibleAncestorOutside(node.id),
    )
    .map((node) => ({
      id: node.id,
      ...directionalMetrics(origin, center(node), side),
    }))
    .filter((candidate) => candidate.forward > 0)
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
  return fallback[0]?.id;
}

export function navigateFromEdge(
  nodes: readonly NavNode[],
  edge: NavEdge,
  side: Side,
): string | undefined {
  const byId = new Map(
    nodes.filter((node) => !node.hidden).map((node) => [node.id, node]),
  );
  const source = byId.get(edge.source);
  const target = byId.get(edge.target);
  if (!source) return target?.id;
  if (!target) return source.id;
  const s = center(source);
  const t = center(target);
  const diff =
    side === 'right'
      ? t.x - s.x
      : side === 'left'
        ? s.x - t.x
        : side === 'bottom'
          ? t.y - s.y
          : s.y - t.y;
  if (diff > 0) return target.id;
  if (diff < 0) return source.id;
  return target.id;
}

export function directionalConnections(
  nodes: readonly NavNode[],
  edges: readonly NavEdge[],
  sourceId: string,
  side: Side,
): string[] {
  const byId = new Map(
    nodes.filter((node) => !node.hidden).map((node) => [node.id, node]),
  );
  const source = byId.get(sourceId);
  if (!source) return [];
  const origin = center(source);
  const horizontal = side === 'left' || side === 'right';
  const matches: {
    id: string;
    portMatch: boolean;
    perp: number;
  }[] = [];
  for (const edge of edges) {
    if (edge.hidden) continue;
    const isSource = edge.source === sourceId;
    const isTarget = edge.target === sourceId;
    if (!isSource && !isTarget) continue;
    const otherId = isSource ? edge.target : edge.source;
    const other = byId.get(otherId);
    if (!other) continue;
    const explicitSide = isSource
      ? edge.data?.visual.sourceSide
      : edge.data?.visual.targetSide;
    const otherCenter = center(other);
    const metrics = directionalMetrics(origin, otherCenter, side);
    const portMatch = explicitSide === side;
    if (!portMatch && metrics.forward <= 0) continue;
    matches.push({
      id: edge.id,
      portMatch,
      perp: horizontal ? otherCenter.y : otherCenter.x,
    });
  }
  matches.sort(
    (a, b) =>
      Number(b.portMatch) - Number(a.portMatch) ||
      a.perp - b.perp ||
      a.id.localeCompare(b.id),
  );
  return matches.map((entry) => entry.id);
}
