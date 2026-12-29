import {
  allObjects,
  type Board,
  type Connector,
  type Position,
} from '../../board/model';
import {
  compactRoute,
  alignedSegments,
  reconnectRoute,
  type MovingRoute,
} from '../../board/layout/routing';
import type { CanvasIndex } from '../canvas/canvas-index';
import type { ObjectNode, ConnectorEdge } from '../canvas/graph';

const BUCKET_SCALE = 100; // 0.01 board units matching alignedSegments tolerance

function addToBucket(
  buckets: Map<number, string[]>,
  bucket: number,
  id: string,
): void {
  let list = buckets.get(bucket);
  if (!list) {
    list = [];
    buckets.set(bucket, list);
  }
  if (list[list.length - 1] !== id) list.push(id);
}

function addSegmentBuckets(
  xBuckets: Map<number, string[]>,
  yBuckets: Map<number, string[]>,
  id: string,
  a: Position,
  b: Position,
): void {
  if (a.x === b.x && a.y === b.y) return;
  const dx = Math.abs(a.x - b.x);
  if (dx < 0.02) {
    const start = Math.floor(Math.min(a.x, b.x) * BUCKET_SCALE);
    const end = Math.floor(Math.max(a.x, b.x) * BUCKET_SCALE);
    for (let k = start; k <= end; k++) addToBucket(xBuckets, k, id);
  }
  const dy = Math.abs(a.y - b.y);
  if (dy < 0.02) {
    const start = Math.floor(Math.min(a.y, b.y) * BUCKET_SCALE);
    const end = Math.floor(Math.max(a.y, b.y) * BUCKET_SCALE);
    for (let k = start; k <= end; k++) addToBucket(yBuckets, k, id);
  }
}

function collectBucketCandidates(
  buckets: Map<number, string[]>,
  coordinate: number,
  out: Set<string>,
): void {
  const center = Math.floor(coordinate * BUCKET_SCALE);
  for (let k = center - 1; k <= center + 1; k++) {
    const list = buckets.get(k);
    if (!list) continue;
    for (let i = 0; i < list.length; i++) out.add(list[i]);
  }
}

/** Zero-allocation check matching `alignedSegments(peer, reference, segIdx).length > 0`. */
function hasAlignedSegment(
  peer: Position[],
  coord: number,
  axis: 'x' | 'y',
  along: 'x' | 'y',
): boolean {
  for (let i = 1; i < peer.length - 2; i++) {
    const p = peer[i];
    const q = peer[i + 1];
    if (
      Math.abs(p[axis] - coord) < 0.01 &&
      Math.abs(q[axis] - coord) < 0.01 &&
      p[along] !== q[along]
    )
      return true;
  }
  return false;
}

export function prepareMovingRoutes(
  moved: ObjectNode[],
  edges: ConnectorEdge[],
  renderedConnectionRoutes: ReadonlyMap<string, Position[]>,
  index?: CanvasIndex,
) {
  const movingIds = new Set<string>();
  for (const node of moved) {
    movingIds.add(node.id);
    const descendants = index?.descendantsById.get(node.id);
    if (descendants) {
      for (const id of descendants) movingIds.add(id);
    } else {
      for (const entry of allObjects({ nodes: node.data.object.entries ?? [] }))
        movingIds.add(entry.id);
    }
  }

  const edgeById =
    index?.edgeById ?? new Map(edges.map((edge) => [edge.id, edge]));

  // Include automatic lanes as alignment references for manual routes.
  // Generated routes are invalidated as soon as their endpoints move.
  const routes: (readonly [string, Position[]])[] = [];
  const routeById = new Map<string, Position[]>();
  const xBuckets = new Map<number, string[]>();
  const yBuckets = new Map<number, string[]>();
  for (const [id, points] of renderedConnectionRoutes) {
    const edge = edgeById.get(id);
    if (
      !edge ||
      edge.hidden ||
      edge.data?.visual.routing !== 'elbow' ||
      edge.data.visual.bendOrigin === 'automatic'
    )
      continue;
    const compacted = compactRoute(points);
    routes.push([id, compacted]);
    routeById.set(id, compacted);
    for (let i = 1; i < compacted.length - 2; i++)
      addSegmentBuckets(xBuckets, yBuckets, id, compacted[i], compacted[i + 1]);
  }

  // Internal connections travel with the selection, including standalone
  // manual routes and self-loops that do not belong to a shared bundle.
  const movingTogether = new Set<string>();
  const affected = new Set<string>();
  const incident = index ? index.incidentEdges(movingIds) : edges;
  for (const edge of incident) {
    const srcMoving = movingIds.has(edge.source);
    const tgtMoving = movingIds.has(edge.target);
    if (srcMoving && tgtMoving) movingTogether.add(edge.id);
    if (srcMoving || tgtMoving) affected.add(edge.id);
  }

  // Focused BFS starting only from affected routes avoids O(k^2) pairwise
  // checks across unrelated dense shared lanes.
  const bundled = new Set<string>();
  const queue: string[] = [];
  for (const id of affected) {
    if (routeById.has(id)) queue.push(id);
  }
  const candidates = new Set<string>();
  while (queue.length > 0) {
    const currId = queue.pop()!;
    const curr = routeById.get(currId)!;
    for (let segIdx = 1; segIdx < curr.length - 2; segIdx++) {
      const a = curr[segIdx];
      const b = curr[segIdx + 1];
      if (a.x === b.x && a.y === b.y) continue;
      const orthogonal = a.y === b.y || a.x === b.x;
      const axis = a.y === b.y ? 'y' : 'x';
      const along = axis === 'x' ? 'y' : 'x';
      const buckets = axis === 'y' ? yBuckets : xBuckets;
      const coord = a[axis];
      candidates.clear();
      collectBucketCandidates(buckets, coord, candidates);
      for (const peerId of candidates) {
        if (peerId === currId) continue;
        // Skip already-known affected peers once current route is marked bundled.
        if (affected.has(peerId) && bundled.has(currId) && bundled.has(peerId))
          continue;
        const peer = routeById.get(peerId);
        if (!peer) continue;
        const aligned = orthogonal
          ? hasAlignedSegment(peer, coord, axis, along)
          : alignedSegments(peer, curr, segIdx).length > 0;
        if (!aligned) continue;
        bundled.add(currId);
        bundled.add(peerId);
        if (!affected.has(peerId)) {
          affected.add(peerId);
          queue.push(peerId);
        }
      }
    }
  }

  const keepTerminalLane = (id: string, route: Position[], idx: number) => {
    if (idx < 0 || idx + 1 >= route.length) return false;
    const a = route[idx];
    const b = route[idx + 1];
    if (a.x === b.x && a.y === b.y) return false;
    const buckets = a.y === b.y ? yBuckets : xBuckets;
    const coord = a.y === b.y ? a.y : a.x;
    const localCandidates = new Set<string>();
    collectBucketCandidates(buckets, coord, localCandidates);
    for (const peerId of localCandidates) {
      if (peerId === id) continue;
      const peer = routeById.get(peerId);
      const edge = edgeById.get(peerId);
      if (!peer || !edge) continue;
      if (
        alignedSegments(peer, route, idx).some(
          (segment) =>
            // Only terminal sections travelling with this selection can move
            // together. Shared interior lanes and stationary branches stay put.
            (segment !== 1 && segment !== peer.length - 3) ||
            (segment === 1 && !movingIds.has(edge.source)) ||
            (segment === peer.length - 3 && !movingIds.has(edge.target)),
        )
      )
        return true;
    }
    return false;
  };

  const pinnedRoutes = new Map<string, MovingRoute>();
  for (const [id, route] of routes) {
    const edge = edgeById.get(id);
    // Only manual bend edits pin a route. Object movement must never
    // turn an untouched connection into a saved custom route.
    if (edge?.data?.visual.bendPoints === undefined) continue;
    if (!movingTogether.has(id) && !(affected.has(id) && bundled.has(id)))
      continue;
    pinnedRoutes.set(id, {
      points: route,
      translateWithEndpoints: movingTogether.has(id),
      keepSourceLane: keepTerminalLane(id, route, 1),
      keepTargetLane: keepTerminalLane(id, route, route.length - 3),
    });
  }
  return { movingIds, pinnedRoutes };
}

export function movedGeometry(
  board: Board,
  moved: ObjectNode[],
  pinnedRoutes: ReadonlyMap<string, MovingRoute>,
  index?: CanvasIndex,
) {
  const items = moved
    .filter((n) => {
      const v = board.layout.objects[n.id];
      return v && (v.x !== n.position.x || v.y !== n.position.y);
    })
    .map((n) => ({ id: n.id, ...n.position }));
  const movement = new Map(
    items.map((item) => [
      item.id,
      {
        x: item.x - board.layout.objects[item.id].x,
        y: item.y - board.layout.objects[item.id].y,
      },
    ]),
  );
  if (index) {
    for (const [id, delta] of [...movement]) {
      const descendants = index.descendantsById.get(id);
      if (!descendants) continue;
      for (const entryId of descendants)
        if (!movement.has(entryId)) movement.set(entryId, delta);
    }
  } else {
    for (const object of allObjects(board)) {
      const delta = movement.get(object.id);
      if (delta)
        for (const entry of allObjects({ nodes: object.entries ?? [] }))
          if (!movement.has(entry.id)) movement.set(entry.id, delta);
    }
  }
  const connectorById: ReadonlyMap<string, Connector> =
    index?.connectorById ?? new Map(board.edges.map((edge) => [edge.id, edge]));
  const connectorPositions = [...pinnedRoutes].map(([id, route]) => {
    const edge = connectorById.get(id)!;
    const visual = board.layout.connectors[id];
    const sourceDelta = movement.get(edge.source),
      targetDelta = movement.get(edge.target);
    const source = route.points[0],
      target = route.points[route.points.length - 1];
    return {
      id,
      bendPoints: reconnectRoute(
        route,
        {
          x: source.x + (sourceDelta?.x ?? 0),
          y: source.y + (sourceDelta?.y ?? 0),
        },
        {
          x: target.x + (targetDelta?.x ?? 0),
          y: target.y + (targetDelta?.y ?? 0),
        },
        visual.sourceSide,
        visual.targetSide,
      ).slice(2, -2),
    };
  });
  return { items, connectorPositions };
}
