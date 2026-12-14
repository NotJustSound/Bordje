import { ViewportPortal } from '../canvas/portal-roots';
import { pathPoints } from './path-points';
import { BandedEdge } from './banded-edge';
import { ConnectionBundlingContext } from '../settings/ui-settings';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getSmoothStepPath,
  getStraightPath,
  useInternalNode,
  useReactFlow,
  useStore,
  type EdgeProps,
} from '@xyflow/react';
import { sides, type Side } from '../../board/model';
import {
  alignParallelRoutes,
  alignedSegments,
  compactRoute,
  closeFacingRoute,
  connectorGap as relationshipGap,
  customRoute,
  reconnectRoute,
  moveSegment,
  moveSegments,
  snapConnectionSegment,
} from '../../board/layout/routing';
import { ConnectionLabel, routeLabelPoint } from './connection-label';
import { ConnectionTextEditor } from './connection-text-editor';
import { EndpointHandles } from './endpoint-handles';
import { SegmentHandles } from './segment-handles';
import type { ConnectorEdge } from '../canvas/graph';
import { gridSize } from '../canvas/snapping';
import { useThemeColours } from '../controls/theme-colours';
import { ActionsContext } from '../canvas/canvas-actions';
import {
  positions,
  sidePoint,
  edgeAttachment,
  polyline,
} from './connection-geometry';

// Each connector consumes the same routing pass for a given graph snapshot.
const sharedLaneCache = new WeakMap<
  object,
  WeakMap<object, Map<string, { x: number; y: number }[]>>
>();
// Rendered paths include automatic shared lanes, saved bends, loops and straight
// connections. Hidden/unmounted relationships leave the registry.
export const renderedConnectionRoutes = new Map<
  string,
  { x: number; y: number }[]
>();
export function Relationship(props: EdgeProps<ConnectorEdge>) {
  const { resolve: resolveColour } = useThemeColours();
  const flow = useReactFlow();
  const labelZIndex = props.data?.labelZIndex;
  const actions = useContext(ActionsContext);
  const [endpointPreview, setEndpointPreview] = useState<string>();
  const [draft, setDraft] = useState<{ x: number; y: number }[]>();
  const [alignmentGuide, setAlignmentGuide] =
    useState<[{ x: number; y: number }, { x: number; y: number }]>();
  const gesture = useRef<{
    members: {
      id: string;
      points: { x: number; y: number }[];
      indices: number[];
    }[];
    peers: { x: number; y: number }[][];
    index: number;
    start: { x: number; y: number };
    points: { x: number; y: number }[];
    revision: number;
    previews?: Map<string, { x: number; y: number }[]>;
    moved?: { x: number; y: number }[];
    handles?: { x: number; y: number }[];
  }>(undefined);
  const cancel = useCallback(() => {
    if (gesture.current) actions.previewRoutes(new Map());
    gesture.current = undefined;
    setDraft(undefined);
    setAlignmentGuide(undefined);
  }, [actions.previewRoutes]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && gesture.current) {
        event.stopPropagation();
        cancel();
      }
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', cancel);
    };
  }, [cancel]);
  useEffect(() => {
    cancel();
  }, [props.data?.visual, props.selected, actions.disabled, cancel]);
  const sourceNode = useInternalNode(props.source);
  const nodeLookup = useStore((state) => state.nodeLookup);
  const edges = useStore((state) => state.edges);
  const routingNodes = useStore((state) => state.nodes);
  const bundleConnections = useContext(ConnectionBundlingContext);
  const sharedRoutes = useMemo(() => {
    if (!bundleConnections)
      return new Map<string, { x: number; y: number }[]>();
    let snapshots = sharedLaneCache.get(edges);
    if (!snapshots) {
      snapshots = new WeakMap();
      sharedLaneCache.set(edges, snapshots);
    }
    const cached = snapshots.get(routingNodes);
    if (cached) return cached;
    const routes = edges.flatMap((edge) => {
      const data = edge.data as ConnectorEdge['data'];
      if (
        edge.hidden ||
        edge.source === edge.target ||
        data?.visual.routing !== 'elbow' ||
        data.visual.bendPoints
      )
        return [];
      const source = nodeLookup.get(edge.source),
        target = nodeLookup.get(edge.target);
      if (!source || !target) return [];
      const attachment = (node: typeof source, side: Side) => {
        const point = sidePoint(
          node.internals.positionAbsolute,
          node.measured.width ?? Number(node.style?.width ?? 0),
          node.measured.height ?? Number(node.style?.height ?? 0),
          side,
        );
        return {
          x:
            point.x +
            (side === 'right'
              ? relationshipGap
              : side === 'left'
                ? -relationshipGap
                : 0),
          y:
            point.y +
            (side === 'bottom'
              ? relationshipGap
              : side === 'top'
                ? -relationshipGap
                : 0),
        };
      };
      const a = attachment(source, data.visual.sourceSide),
        b = attachment(target, data.visual.targetSide);
      if (
        closeFacingRoute(a, b, data.visual.sourceSide, data.visual.targetSide)
      )
        return [];
      // Duplicate relationships retain their deliberately separated lanes.
      if (data.offset) return [];
      const [path] = getSmoothStepPath({
        sourceX: a.x,
        sourceY: a.y,
        targetX: b.x,
        targetY: b.y,
        sourcePosition: positions[data.visual.sourceSide],
        targetPosition: positions[data.visual.targetSide],
        borderRadius: 0,
        offset: 30,
      });
      const bends = pathPoints(path);
      return [
        {
          id: edge.id,
          points: customRoute(
            a,
            b,
            data.visual.sourceSide,
            data.visual.targetSide,
            bends.slice(1, -1),
          ),
        },
      ];
    });
    const aligned = alignParallelRoutes(routes, gridSize);
    // Keep the original path (including its label placement) when no lane moved.
    for (const route of routes) {
      if (
        JSON.stringify(aligned.get(route.id)) === JSON.stringify(route.points)
      )
        aligned.delete(route.id);
    }
    snapshots.set(routingNodes, aligned);
    return aligned;
  }, [edges, nodeLookup, routingNodes, bundleConnections]);
  const sourceSide = props.data?.visual.sourceSide ?? 'right';
  const targetSide = props.data?.visual.targetSide ?? 'left';
  const sourceAttachment = edgeAttachment(
    sourceSide,
    props.sourceX,
    props.sourceY,
  );
  const targetAttachment = edgeAttachment(
    targetSide,
    props.targetX,
    props.targetY,
  );
  const edgeProps = {
    ...props,
    sourceX: sourceAttachment.x,
    sourceY: sourceAttachment.y,
    targetX: targetAttachment.x,
    targetY: targetAttachment.y,
  };
  let [path, x, y] =
    props.data?.visual.routing === 'straight'
      ? getStraightPath(edgeProps)
      : getSmoothStepPath({
          ...edgeProps,
          borderRadius: 0,
          offset: 30 + (props.data?.offset ?? 0) * 20,
        });
  if (props.data && props.source === props.target) {
    // Route around the outside of the object, including bottom/same-side loops.
    const bounds = {
      ...props.data.sourceBounds,
      ...sourceNode?.internals.positionAbsolute,
      width: sourceNode?.measured.width ?? props.data.sourceBounds.width,
      height: sourceNode?.measured.height ?? props.data.sourceBounds.height,
    };
    const margin = 35 + props.data.offset * 24;
    const left = bounds.x - margin,
      right = bounds.x + bounds.width + margin;
    const top = bounds.y - margin,
      bottom = bounds.y + bounds.height + margin;
    const corners = [
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
      { x: left, y: top },
    ];
    const outside = (side: Side, px: number, py: number) => ({
      x: side === 'left' ? left : side === 'right' ? right : px,
      y: side === 'top' ? top : side === 'bottom' ? bottom : py,
    });
    const sourceSide = props.data.visual.sourceSide,
      targetSide = props.data.visual.targetSide;
    const points = [
      { x: sourceAttachment.x, y: sourceAttachment.y },
      outside(sourceSide, sourceAttachment.x, sourceAttachment.y),
    ];
    let sideIndex = sides.indexOf(sourceSide);
    const targetIndex = sides.indexOf(targetSide);
    do {
      points.push(corners[sideIndex]);
      sideIndex = (sideIndex + 1) % 4;
    } while (sideIndex !== targetIndex);
    points.push(outside(targetSide, targetAttachment.x, targetAttachment.y), {
      x: targetAttachment.x,
      y: targetAttachment.y,
    });
    [path, x, y] = polyline(points);
  } else if (props.data?.offset) {
    const offset = props.data.offset * 28;
    if (props.data.visual.routing === 'straight') {
      const dx = targetAttachment.x - sourceAttachment.x,
        dy = targetAttachment.y - sourceAttachment.y;
      const length = Math.hypot(dx, dy) || 1;
      x -= (dy / length) * offset;
      y += (dx / length) * offset;
      path = `M ${sourceAttachment.x} ${sourceAttachment.y} L ${x} ${y} L ${targetAttachment.x} ${targetAttachment.y}`;
    } else {
      const outward = (side: Side, px: number, py: number) => ({
        x: px + (side === 'left' ? -30 : side === 'right' ? 30 : 0),
        y: py + (side === 'top' ? -30 : side === 'bottom' ? 30 : 0),
      });
      const a = outward(
        props.data.visual.sourceSide,
        sourceAttachment.x,
        sourceAttachment.y,
      );
      const b = outward(
        props.data.visual.targetSide,
        targetAttachment.x,
        targetAttachment.y,
      );
      const horizontal = ['left', 'right'].includes(
        props.data.visual.sourceSide,
      );
      const lane = horizontal
        ? Math.min(a.y, b.y) - offset
        : Math.min(a.x, b.x) - offset;
      [path, x, y] = polyline([
        { x: sourceAttachment.x, y: sourceAttachment.y },
        a,
        horizontal ? { x: a.x, y: lane } : { x: lane, y: a.y },
        horizontal ? { x: b.x, y: lane } : { x: lane, y: b.y },
        b,
        { x: targetAttachment.x, y: targetAttachment.y },
      ]);
    }
  }
  let points: { x: number; y: number }[] = [];
  if (props.data?.visual.routing === 'elbow') {
    // Smooth-step paths with zero radius contain only straight M/L segments
    // and degenerate Q commands at corners. Read their M/L endpoints.
    const automatic = pathPoints(path);
    const moving = actions.movingRoutes.get(props.id);
    const closeRoute =
      !props.data.offset && !props.data.visual.bendPoints
        ? closeFacingRoute(
            sourceAttachment,
            targetAttachment,
            sourceSide,
            targetSide,
          )
        : undefined;
    points =
      actions.routeDrafts.get(props.id) ??
      draft ??
      (moving
        ? reconnectRoute(
            moving,
            sourceAttachment,
            targetAttachment,
            sourceSide,
            targetSide,
          )
        : undefined) ??
      sharedRoutes.get(props.id) ??
      closeRoute ??
      customRoute(
        sourceAttachment,
        targetAttachment,
        sourceSide,
        targetSide,
        props.data.visual.bendPoints ?? automatic.slice(1, -1),
      );
    if (
      actions.routeDrafts.has(props.id) ||
      moving ||
      draft ||
      props.data.visual.bendPoints ||
      sharedRoutes.has(props.id) ||
      closeRoute
    )
      [path, x, y] = polyline(points);
  }
  const routeDraft = actions.routeDrafts.get(props.id);
  if (routeDraft) {
    points = routeDraft;
    [path, x, y] = polyline(routeDraft);
  }
  if (endpointPreview) {
    path = endpointPreview;
    points = [];
  }
  const labelRoute = pathPoints(path);
  if (endpointPreview || props.data?.visual.labelPosition !== undefined) {
    const point = routeLabelPoint(
      labelRoute,
      props.data?.visual.labelPosition ?? 0.5,
    );
    x = point.x;
    y = point.y;
  }
  useEffect(() => {
    const route = pathPoints(path);
    renderedConnectionRoutes.set(props.id, route);
    return () => {
      renderedConnectionRoutes.delete(props.id);
    };
  }, [props.id, path]);
  return (
    <>
      {alignmentGuide && (
        <line
          className="connector-alignment-guide"
          x1={alignmentGuide[0].x}
          y1={alignmentGuide[0].y}
          x2={alignmentGuide[1].x}
          y2={alignmentGuide[1].y}
          stroke="var(--vscode-focusBorder, #6cbcff)"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
      )}
      <BandedEdge
        id={props.id}
        path={path}
        style={{
          strokeWidth: props.data?.visual.strokeWidth ?? 2,
          stroke: resolveColour(props.data?.visual.color ?? '#b8c5d8'),
          strokeDasharray:
            props.data?.visual.lineStyle === 'striped'
              ? '8 4'
              : props.data?.visual.lineStyle === 'dotted'
                ? '1 5'
                : undefined,
          strokeLinecap:
            props.data?.visual.lineStyle === 'dotted' ? 'round' : undefined,
        }}
        markerStart={props.markerStart}
        markerEnd={props.markerEnd}
        startType={props.data?.visual.startMarker}
        endType={props.data?.visual.endMarker}
      />
      {actions.editing === props.id && (
        <ConnectionTextEditor
          id={props.id}
          text={String(props.label ?? '')}
          x={x}
          y={y}
          visual={props.data?.visual}
          zIndex={labelZIndex}
          revision={actions.revision}
          commit={(label, revision) =>
            actions.operate(
              { type: 'updateConnector', id: props.id, changes: { label } },
              revision,
            )
          }
          finish={() => actions.edit()}
        />
      )}
      <ViewportPortal>
        <svg
          className="connector-controls-layer"
          data-connection-controls={props.id}
        >
          {props.selected && !actions.disabled && !actions.editing && (
            <EndpointHandles
              source={sourceAttachment}
              target={targetAttachment}
              sourceSide={sourceSide}
              targetSide={targetSide}
              visual={props.data!.visual}
              preview={setEndpointPreview}
              previewPeerRoutes={actions.previewRoutes}
              revision={actions.revision}
              previewPeers={(end, point, side) => {
                const endpoint =
                  end === 'source' ? sourceAttachment : targetAttachment;
                const routes = new Map<string, { x: number; y: number }[]>();
                for (const edge of flow.getEdges()) {
                  if (!edge.selected || edge.hidden || edge.id === props.id)
                    continue;
                  const route = renderedConnectionRoutes.get(edge.id);
                  const attached =
                    route?.[end === 'source' ? 0 : route.length - 1];
                  if (
                    !route ||
                    !attached ||
                    attached.x !== endpoint.x ||
                    attached.y !== endpoint.y
                  )
                    continue;
                  const data = edge.data as ConnectorEdge['data'];
                  if (!data?.visual) continue;
                  const source = end === 'source' ? point : route[0];
                  const target =
                    end === 'target' ? point : route[route.length - 1];
                  routes.set(
                    edge.id,
                    reconnectRoute(
                      {
                        points: route,
                        keepSourceLane: false,
                        keepTargetLane: false,
                      },
                      source,
                      target,
                      end === 'source' && side ? side : data.visual.sourceSide,
                      end === 'target' && side ? side : data.visual.targetSide,
                    ),
                  );
                }
                actions.previewRoutes(routes);
              }}
              commit={(end, objectId, side, revision) => {
                const endpoint =
                  end === 'source' ? sourceAttachment : targetAttachment;
                const items = flow
                  .getEdges()
                  .filter((edge) => edge.selected && !edge.hidden)
                  .flatMap((edge) => {
                    const route = renderedConnectionRoutes.get(edge.id);
                    const point =
                      route?.[end === 'source' ? 0 : route.length - 1];
                    if (
                      edge.id !== props.id &&
                      (!point ||
                        point.x !== endpoint.x ||
                        point.y !== endpoint.y)
                    )
                      return [];
                    const data = edge.data as ConnectorEdge['data'];
                    if (
                      edge[end] === objectId &&
                      (end === 'source'
                        ? data?.visual.sourceSide
                        : data?.visual.targetSide) === side
                    )
                      return [];
                    return [{ id: edge.id, end, objectId, side }];
                  });
                if (!items.length) return;
                actions.operate(
                  {
                    type: 'reconnectConnectors',
                    items,
                  },
                  revision,
                );
              }}
            />
          )}
          {props.selected &&
            !actions.disabled &&
            !actions.editing &&
            points.length >= 4 && (
              <SegmentHandles
                points={
                  gesture.current?.handles ?? gesture.current?.points ?? points
                }
                begin={(index, start) => {
                  const selected = new Set(
                    flow
                      .getEdges()
                      .filter(
                        (edge) =>
                          edge.selected &&
                          !edge.hidden &&
                          (edge.data as ConnectorEdge['data'])?.visual
                            .routing === 'elbow',
                      )
                      .map((edge) => edge.id),
                  );
                  const members = [...renderedConnectionRoutes]
                    .filter(([id]) => selected.has(id) && id !== props.id)
                    .flatMap(([id, route]) => {
                      const indices = alignedSegments(route, points, index);
                      return indices.length
                        ? [{ id, points: route, indices }]
                        : [];
                    });
                  gesture.current = {
                    members,
                    peers: [...renderedConnectionRoutes]
                      .filter(
                        ([id]) =>
                          id !== props.id &&
                          !members.some((member) => member.id === id),
                      )
                      .map(([, route]) => route),
                    index,
                    start,
                    points,
                    revision: actions.revision(),
                  };
                }}
                move={(point) => {
                  const current = gesture.current;
                  if (!current) return;
                  const horizontal =
                    current.points[current.index].y ===
                    current.points[current.index + 1].y;
                  const snapped = snapConnectionSegment(
                    current.points,
                    current.index,
                    horizontal
                      ? point.y - current.start.y
                      : point.x - current.start.x,
                    6 / flow.getZoom(),
                    current.peers,
                  );
                  const delta = snapped.delta;
                  setAlignmentGuide(snapped.guide);
                  current.handles = current.points.map((p) => ({ ...p }));
                  const axis = horizontal ? 'y' : 'x';
                  current.handles[current.index][axis] += delta;
                  current.handles[current.index + 1][axis] += delta;
                  current.moved =
                    Math.abs(delta) < 0.01
                      ? undefined
                      : moveSegment(current.points, current.index, delta);
                  setDraft(current.moved);
                  current.previews = new Map(
                    current.moved
                      ? [
                          [props.id, current.moved],
                          ...current.members.map(
                            (member): [string, { x: number; y: number }[]] => {
                              return [
                                member.id,
                                moveSegments(
                                  member.points,
                                  member.indices,
                                  delta,
                                ),
                              ];
                            },
                          ),
                        ]
                      : [],
                  );
                  actions.previewRoutes(current.previews);
                }}
                complete={() => {
                  const current = gesture.current;
                  const previews = current?.previews ?? new Map();
                  cancel();
                  if (
                    !current?.moved ||
                    JSON.stringify(current.points) ===
                      JSON.stringify(current.moved)
                  )
                    return;
                  actions.operate(
                    {
                      type: 'setConnectorPositions',
                      items: [...previews].map(([id, route]) => ({
                        id,
                        bendPoints: compactRoute(route).slice(2, -2),
                      })),
                    },
                    current.revision,
                  );
                }}
                cancel={cancel}
                reset={() =>
                  actions.operate({
                    type: 'setConnectorPositions',
                    items: [{ id: props.id }],
                  })
                }
              />
            )}
        </svg>
      </ViewportPortal>
      {actions.editing !== props.id && props.label && (
        <ConnectionLabel
          id={props.id}
          label={props.label}
          zIndex={labelZIndex}
          color={resolveColour(props.data?.visual.color ?? '#b8c5d8')}
          x={x}
          y={y}
          route={labelRoute}
          contextMenu={(x, y) => actions.labelMenu(props.id, x, y)}
          disabled={actions.disabled}
          visual={props.data?.visual}
          revision={actions.revision}
          commit={(changes, revision) =>
            actions.operate(
              {
                type: 'updateConnectorVisual',
                id: props.id,
                changes,
              },
              revision,
            )
          }
        />
      )}
    </>
  );
}
