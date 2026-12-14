import { allObjects, type Board, type Position } from '../../board/model';
import {
  compactRoute,
  alignedSegments,
  reconnectRoute,
  type MovingRoute,
} from '../../board/layout/routing';
import type { ObjectNode, ConnectorEdge } from '../canvas/graph';

export function prepareMovingRoutes(
  moved: ObjectNode[],
  edges: ConnectorEdge[],
  renderedConnectionRoutes: ReadonlyMap<string, Position[]>,
) {
  const movingIds = new Set(
    moved.flatMap((node) => [
      node.id,
      ...allObjects({ nodes: node.data.object.entries ?? [] }).map(
        (entry) => entry.id,
      ),
    ]),
  );
  // Include automatic lanes as alignment references for manual routes.
  // Generated routes are invalidated as soon as their endpoints move.
  const routes = [...renderedConnectionRoutes]
    .filter(([id]) =>
      edges.some(
        (edge) =>
          edge.id === id &&
          !edge.hidden &&
          edge.data?.visual.routing === 'elbow' &&
          edge.data.visual.bendOrigin !== 'automatic',
      ),
    )
    .map(([id, points]) => [id, compactRoute(points)] as const);
  // Internal connections travel with the selection, including standalone
  // manual routes and self-loops that do not belong to a shared bundle.
  const movingTogether = new Set(
    edges
      .filter(
        (edge) => movingIds.has(edge.source) && movingIds.has(edge.target),
      )
      .map((edge) => edge.id),
  );
  const bundled = routes.filter(([id, route]) =>
    route
      .slice(1, -2)
      .some((_, offset) =>
        routes.some(
          ([peerId, peer]) =>
            peerId !== id && alignedSegments(peer, route, offset + 1).length,
        ),
      ),
  );
  const affected = new Set(
    edges
      .filter(
        (edge) => movingIds.has(edge.source) || movingIds.has(edge.target),
      )
      .map((edge) => edge.id),
  );
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const [id, route] of bundled) {
      if (affected.has(id)) continue;
      if (
        bundled.some(
          ([peerId, peer]) =>
            affected.has(peerId) &&
            route
              .slice(1, -2)
              .some(
                (_, index) => alignedSegments(peer, route, index + 1).length,
              ),
        )
      ) {
        affected.add(id);
        expanded = true;
      }
    }
  }
  const keepTerminalLane = (
    id: string,
    route: { x: number; y: number }[],
    index: number,
  ) =>
    routes.some(([peerId, peer]) => {
      if (peerId === id) return false;
      const edge = edges.find((edge) => edge.id === peerId)!;
      return alignedSegments(peer, route, index).some(
        (segment) =>
          // Only terminal sections travelling with this selection can move
          // together. Shared interior lanes and stationary branches stay put.
          (segment !== 1 && segment !== peer.length - 3) ||
          (segment === 1 && !movingIds.has(edge.source)) ||
          (segment === peer.length - 3 && !movingIds.has(edge.target)),
      );
    });
  const pinnedRoutes = new Map(
    routes
      .filter(
        ([id]) =>
          // Only manual bend edits pin a route. Object movement must never
          // turn an untouched connection into a saved custom route.
          edges.some(
            (edge) =>
              edge.id === id && edge.data?.visual.bendPoints !== undefined,
          ) &&
          (movingTogether.has(id) ||
            (affected.has(id) && bundled.some(([peerId]) => peerId === id))),
      )
      .map(([id, route]): [string, MovingRoute] => [
        id,
        {
          points: route,
          translateWithEndpoints: movingTogether.has(id),
          keepSourceLane: keepTerminalLane(id, route, 1),
          keepTargetLane: keepTerminalLane(id, route, route.length - 3),
        },
      ]),
  );
  return { movingIds, pinnedRoutes };
}

export function movedGeometry(
  board: Board,
  moved: ObjectNode[],
  pinnedRoutes: ReadonlyMap<string, MovingRoute>,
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
  for (const object of allObjects(board)) {
    const delta = movement.get(object.id);
    if (delta)
      for (const entry of allObjects({ nodes: object.entries ?? [] }))
        if (!movement.has(entry.id)) movement.set(entry.id, delta);
  }
  const connectorPositions = [...pinnedRoutes].map(([id, route]) => {
    const edge = board.edges.find((edge) => edge.id === id)!;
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
