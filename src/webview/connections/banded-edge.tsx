import { SpatialIndex, type Bounds2D } from '../canvas/spatial-index';
import { distanceToPolyline } from './path-points';
import { useVisible } from '../canvas/visibility';
import { routeIntersectsBox } from '../../board/layout/routing';
import { connectionLabelRegistry } from './connection-labels';
import { createDisplayGeometryCache } from './display-geometry';
import { BaseEdge, useStoreApi, type BaseEdgeProps } from '@xyflow/react';
import {
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import { ConnectionBundlingContext } from '../settings/ui-settings';
import {
  connectionBands,
  connectionWidth,
  type ConnectionBand,
} from './connection-bands';
import {
  connectionArrows,
  trimArrowShaft,
  type ArrowEnds,
  type ArrowInsets,
  type ConnectionArrow,
} from './connection-arrows';
import type { Position, ConnectorMarker } from '../../board/model';
import { roundedConnectionPaths } from './rounded-connection';

type BandOptions = ArrowEnds & { cap: number };

export type EdgeBundleSnapshot = {
  band?: ConnectionBand;
  arrow?: Partial<Record<'start' | 'end', ConnectionArrow>>;
  inset?: ArrowInsets;
  painted?: string;
  full?: string;
};

const emptyEdgeSnapshot: EdgeBundleSnapshot = Object.freeze({});
const noopSubscribe = () => () => {};
const getEmptyEdgeSnapshot = () => emptyEdgeSnapshot;
const hitPad = (connectionWidth + 8) / 2 + 2;
const overlapMargin = 1;

function pointsBounds(points: readonly Position[], pad = 0): Bounds2D {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    left: minX - pad,
    top: minY - pad,
    right: maxX + pad,
    bottom: maxY + pad,
  };
}

function boxesOverlap(a: Bounds2D, b: Bounds2D): boolean {
  return (
    a.right >= b.left &&
    a.left <= b.right &&
    a.bottom >= b.top &&
    a.top <= b.bottom
  );
}

function equalPoints(
  a: readonly Position[] | undefined,
  b: readonly Position[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++)
    if (a[i].x !== b[i].x || a[i].y !== b[i].y) return false;
  return true;
}

function equalOptions(
  a: BandOptions | undefined,
  b: BandOptions | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.start === b.start &&
    a.end === b.end &&
    a.startType === b.startType &&
    a.endType === b.endType &&
    a.colour === b.colour &&
    a.strokeWidth === b.strokeWidth &&
    a.cap === b.cap
  );
}

function equalArrow(
  a: ConnectionArrow | undefined,
  b: ConnectionArrow | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.kind !== b.kind ||
    a.width !== b.width ||
    a.length !== b.length ||
    a.offset !== b.offset ||
    a.colours.length !== b.colours.length
  )
    return false;
  for (let i = 0; i < a.colours.length; i++)
    if (a.colours[i] !== b.colours[i]) return false;
  return true;
}

function equalEdgeSnapshot(a: EdgeBundleSnapshot, b: EdgeBundleSnapshot) {
  if (a === b) return true;
  if (a.painted !== b.painted || a.full !== b.full) return false;
  if (a.inset?.start !== b.inset?.start || a.inset?.end !== b.inset?.end)
    return false;
  if (a.band?.bundled !== b.band?.bundled) return false;
  if (!equalPoints(a.band?.points, b.band?.points)) return false;
  if (
    !equalArrow(a.arrow?.start, b.arrow?.start) ||
    !equalArrow(a.arrow?.end, b.arrow?.end)
  )
    return false;
  return true;
}

function computeBundleSubset(
  routes: ReadonlyMap<string, Position[]>,
  options: ReadonlyMap<string, BandOptions>,
) {
  const bands = connectionBands(routes);
  const arrows = connectionArrows(routes, bands, options);
  const shafts = new Map<string, ConnectionBand>();
  for (const [id, band] of bands) {
    const inset = arrows.insets.get(id);
    const cap = options.get(id)?.cap ?? 0;
    if (!inset || (!inset.start && !inset.end)) {
      shafts.set(id, band);
      continue;
    }
    const points = trimArrowShaft(band.points, {
      start: inset.start ? inset.start + cap : undefined,
      end: inset.end ? inset.end + cap : undefined,
    });
    // Trimming keeps interior vertices; restore their identity for corner metadata.
    const pointByCoord = new Map<string, Position>();
    for (let i = 0; i < band.points.length; i++) {
      const original = band.points[i];
      const key = `${original.x},${original.y}`;
      if (!pointByCoord.has(key)) pointByCoord.set(key, original);
    }
    const retained = points.map(
      (point) => pointByCoord.get(`${point.x},${point.y}`) ?? point,
    );
    shafts.set(id, { ...band, points: retained });
  }
  return {
    bands,
    arrows: arrows.arrows,
    insets: arrows.insets,
    painted: roundedConnectionPaths(shafts),
    full: roundedConnectionPaths(bands),
  };
}

export function createBandRegistry() {
  const routes = new Map<string, Position[]>();
  const options = new Map<string, BandOptions>();
  const routeBounds = new Map<string, Bounds2D>();
  const edgeSnapshots = new Map<string, EdgeBundleSnapshot>();
  const edgeListeners = new Map<string, Set<() => void>>();
  const dirtyIds = new Set<string>();
  const dirtyOldBounds: Bounds2D[] = [];
  let initialized = false;
  let queued = false;

  // Picking index and hover state (shared per canvas, zero querySelectorAll).
  const interactionPaths = new Map<
    string,
    { el: SVGPathElement; points: Position[]; bundled: boolean }
  >();
  let pickingIndex: SpatialIndex<string> | null = null;
  let hoveredEdge: Element | null = null;

  const notifyEdge = (id: string) => {
    const listeners = edgeListeners.get(id);
    if (listeners) for (const listener of listeners) listener();
  };

  const applySubset = (
    targetIds: Iterable<string>,
    subset: ReturnType<typeof computeBundleSubset>,
  ) => {
    const changed: string[] = [];
    for (const id of targetIds) {
      const prev = edgeSnapshots.get(id) ?? emptyEdgeSnapshot;
      if (!routes.has(id)) {
        if (edgeSnapshots.delete(id)) changed.push(id);
        continue;
      }
      const next: EdgeBundleSnapshot = {
        band: subset.bands.get(id),
        arrow: subset.arrows.get(id),
        inset: subset.insets.get(id),
        painted: subset.painted.get(id),
        full: subset.full.get(id),
      };
      if (equalEdgeSnapshot(prev, next)) continue;
      edgeSnapshots.set(id, next);
      changed.push(id);
    }
    for (let i = 0; i < changed.length; i++) notifyEdge(changed[i]);
  };

  const flush = () => {
    queued = false;
    if (!dirtyIds.size && !dirtyOldBounds.length && initialized) return;
    const total = routes.size;
    const useFull = !initialized || total === 0 || dirtyIds.size > total / 4;
    let affected: Set<string> | null = null;
    if (!useFull) {
      const seedBoxes: Bounds2D[] = [];
      affected = new Set<string>();
      for (const id of dirtyIds) {
        affected.add(id);
        const box = routeBounds.get(id);
        if (box) seedBoxes.push(box);
      }
      for (let i = 0; i < dirtyOldBounds.length; i++)
        seedBoxes.push(dirtyOldBounds[i]);
      const queue = seedBoxes.slice();
      for (let i = 0; i < queue.length; i++) {
        const box = queue[i];
        for (const [otherId, otherBox] of routeBounds) {
          if (affected.has(otherId)) continue;
          if (boxesOverlap(box, otherBox)) {
            affected.add(otherId);
            queue.push(otherBox);
            if (affected.size > total / 4) {
              affected = null;
              break;
            }
          }
        }
        if (!affected) break;
      }
    }
    dirtyIds.clear();
    dirtyOldBounds.length = 0;
    if (!affected) {
      const allIds = new Set<string>([
        ...edgeSnapshots.keys(),
        ...routes.keys(),
      ]);
      const subset = computeBundleSubset(routes, options);
      initialized = true;
      applySubset(allIds, subset);
      return;
    }
    const subRoutes = new Map<string, Position[]>();
    const subOptions = new Map<string, BandOptions>();
    for (const id of affected) {
      const route = routes.get(id);
      const option = options.get(id);
      if (route && option) {
        subRoutes.set(id, route);
        subOptions.set(id, option);
      }
    }
    const subset = computeBundleSubset(subRoutes, subOptions);
    applySubset(affected, subset);
  };

  const publish = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(flush);
  };

  const getPickingIndex = () => {
    if (!pickingIndex) {
      const entries = [];
      for (const [id, entry] of interactionPaths) {
        if (!entry.bundled || entry.points.length === 0) continue;
        const b = pointsBounds(entry.points, hitPad);
        entries.push({
          item: id,
          minX: b.left,
          minY: b.top,
          maxX: b.right,
          maxY: b.bottom,
        });
      }
      pickingIndex = new SpatialIndex(entries);
    }
    return pickingIndex;
  };

  return {
    flushSync: flush,
    subscribeEdge: (id: string, listener: () => void) => {
      let set = edgeListeners.get(id);
      if (!set) {
        set = new Set();
        edgeListeners.set(id, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) edgeListeners.delete(id);
      };
    },
    snapshotEdge: (id: string): EdgeBundleSnapshot =>
      edgeSnapshots.get(id) ?? emptyEdgeSnapshot,
    register: (id: string, points: Position[], ends: BandOptions) => {
      const prevRoute = routes.get(id);
      const prevOptions = options.get(id);
      if (!equalPoints(prevRoute, points) || !equalOptions(prevOptions, ends)) {
        const oldBox = routeBounds.get(id);
        if (oldBox) dirtyOldBounds.push(oldBox);
        options.set(id, ends);
        const copied = points.map((point) => ({ x: point.x, y: point.y }));
        routes.set(id, copied);
        routeBounds.set(id, pointsBounds(copied, overlapMargin));
        dirtyIds.add(id);
        publish();
      }
      return () => {
        const oldBox = routeBounds.get(id);
        if (oldBox) dirtyOldBounds.push(oldBox);
        routes.delete(id);
        options.delete(id);
        routeBounds.delete(id);
        dirtyIds.add(id);
        publish();
      };
    },
    registerInteractionPath: (
      id: string,
      el: SVGPathElement | null,
      points: Position[],
      bundled: boolean,
    ) => {
      if (!el) {
        if (interactionPaths.delete(id)) pickingIndex = null;
        return;
      }
      const prev = interactionPaths.get(id);
      if (
        prev &&
        prev.el === el &&
        prev.points === points &&
        prev.bundled === bundled
      )
        return;
      interactionPaths.set(id, { el, points, bundled });
      if (prev?.bundled || bundled) pickingIndex = null;
    },
    closestInteractionPath: (
      currentId: string,
      current: SVGPathElement,
      x: number,
      y: number,
    ): SVGPathElement => {
      const matrix = current.getScreenCTM();
      if (!matrix) return current;
      const point = new DOMPoint(x, y).matrixTransform(matrix.inverse());
      const index = getPickingIndex();
      const candidates = index.queryPoint(point.x, point.y);
      if (!candidates.includes(currentId)) candidates.push(currentId);
      const ownerSvg = current.ownerSVGElement;
      let closest = current;
      let distance = Infinity;
      for (let i = 0; i < candidates.length; i++) {
        const entry = interactionPaths.get(candidates[i]);
        if (!entry) continue;
        let local = point;
        if (entry.el.ownerSVGElement !== ownerSvg) {
          const otherMatrix = entry.el.getScreenCTM();
          if (!otherMatrix) continue;
          local = new DOMPoint(x, y).matrixTransform(otherMatrix.inverse());
        }
        if (!entry.el.isPointInStroke(local)) continue;
        const d = distanceToPolyline(entry.points, local.x, local.y);
        if (d < distance) {
          closest = entry.el;
          distance = d;
        }
      }
      return closest;
    },
    setHoveredEdge: (edge: Element | null) => {
      if (hoveredEdge === edge) return;
      hoveredEdge?.classList.remove('connection-hovered');
      hoveredEdge = edge;
      hoveredEdge?.classList.add('connection-hovered');
    },
  };
}
const registries = new WeakMap<object, ReturnType<typeof createBandRegistry>>();

function ArrowMarker({ id, arrow }: { id: string; arrow: ConnectionArrow }) {
  return (
    <marker
      id={id}
      className="connection-arrow-marker"
      markerUnits="userSpaceOnUse"
      orient="auto-start-reverse"
      markerWidth={arrow.length}
      markerHeight={arrow.width}
      viewBox={`${-arrow.length} ${-arrow.width / 2} ${arrow.length} ${arrow.width}`}
      refX={0}
      refY={arrow.offset}
      overflow="visible"
    >
      <linearGradient id={`${id}-colours`} x1="0%" y1="0%" x2="0%" y2="100%">
        {arrow.colours.flatMap((colour, i) => [
          <stop
            key={`${i}-start`}
            offset={i / arrow.colours.length}
            stopColor={colour}
          />,
          <stop
            key={`${i}-end`}
            offset={(i + 1) / arrow.colours.length}
            stopColor={colour}
          />,
        ])}
      </linearGradient>
      <path
        data-marker-kind={arrow.kind ?? 'arrow'}
        d={
          arrow.kind?.startsWith('diamond')
            ? `M 0 0 L ${-arrow.length / 2} ${-arrow.width / 2} L ${-arrow.length} 0 L ${-arrow.length / 2} ${arrow.width / 2} Z`
            : `M 0 0 L ${-arrow.length} ${-arrow.width / 2} L ${-arrow.length} ${arrow.width / 2} Z`
        }
        fill={
          arrow.kind === 'triangle' || arrow.kind === 'diamond-open'
            ? 'var(--vscode-editor-background, #1e1e1e)'
            : `url(#${id}-colours)`
        }
        stroke={
          arrow.kind === 'triangle' || arrow.kind === 'diamond-open'
            ? `url(#${id}-colours)`
            : 'none'
        }
        strokeWidth={1.5}
      />
    </marker>
  );
}

/** Share a display pass per canvas, leaving routing/drag coordinates untouched. */
export function BandedEdge(
  props: BaseEdgeProps & {
    id: string;
    startType?: ConnectorMarker;
    endType?: ConnectorMarker;
  },
) {
  const [geometry] = useState(createDisplayGeometryCache);
  const ownPoints = geometry.points(props.path);
  const bundling = useContext(ConnectionBundlingContext);
  const width = Number(props.style?.strokeWidth ?? connectionWidth);
  // Explicitly thicker/thinner lines retain their width instead of becoming 2px bands.
  const enabled = bundling && width === connectionWidth;
  const customRendering =
    enabled ||
    props.startType !== undefined ||
    props.endType !== undefined ||
    width !== connectionWidth;
  const store = useStoreApi();
  const markerId = useId();
  const labels = connectionLabelRegistry(store.getState);
  const subscribeLabel = useCallback(
    (listener: () => void) => labels.subscribeEdge(props.id, listener),
    [labels, props.id],
  );
  const getLabelSnapshot = useCallback(
    () => labels.snapshotEdge(props.id),
    [labels, props.id],
  );
  const label = useSyncExternalStore(subscribeLabel, getLabelSnapshot);
  let registry = registries.get(store.getState);
  if (!registry) {
    registry = createBandRegistry();
    registries.set(store.getState, registry);
  }
  const subscribeBand = useCallback(
    (listener: () => void) =>
      enabled ? registry.subscribeEdge(props.id, listener) : noopSubscribe(),
    [registry, enabled, props.id],
  );
  const getBandSnapshot = useCallback(
    () => (enabled ? registry.snapshotEdge(props.id) : getEmptyEdgeSnapshot()),
    [registry, enabled, props.id],
  );
  const edgeBundle = useSyncExternalStore(subscribeBand, getBandSnapshot);
  const colour = props.style?.stroke ?? 'var(--vscode-foreground, #b8c5d8)';
  const start = props.startType
    ? props.startType !== 'none'
    : !!props.markerStart;
  const end = props.endType ? props.endType !== 'none' : !!props.markerEnd;
  useLayoutEffect(
    () =>
      enabled
        ? registry.register(props.id, ownPoints, {
            start,
            end,
            startType: props.startType,
            endType: props.endType,
            colour,
            cap:
              props.style?.strokeLinecap === 'round' ? connectionWidth / 2 : 0,
          })
        : undefined,
    [
      registry,
      enabled,
      props.id,
      ownPoints,
      props.markerStart,
      props.markerEnd,
      props.startType,
      props.endType,
      start,
      end,
      colour,
      props.style?.strokeLinecap,
    ],
  );
  const band = enabled ? edgeBundle.band : undefined;
  const bundled = band?.bundled ?? false;
  const standalone =
    !enabled && customRendering
      ? connectionArrows(
          new Map([[props.id, ownPoints]]),
          new Map([[props.id, { points: ownPoints, bundled: false }]]),
          new Map([
            [
              props.id,
              {
                start,
                end,
                startType: props.startType,
                endType: props.endType,
                colour,
                strokeWidth: width,
              },
            ],
          ]),
        )
      : undefined;
  const own = enabled ? edgeBundle.arrow : standalone?.arrows.get(props.id);
  const toPath = (points: Position[]) =>
    points
      .map((point, i) => `${i ? 'L' : 'M'} ${point.x} ${point.y}`)
      .join(' ');
  const fullPath = bundled ? toPath(band!.points) : props.path;
  const inset =
    (enabled ? edgeBundle.inset : standalone?.insets.get(props.id)) ?? {};
  // Round caps on dotted lines extend half a stroke beyond the path endpoint.
  const cap = props.style?.strokeLinecap === 'round' ? width / 2 : 0;
  const shaft =
    (band || standalone) && (inset.start || inset.end)
      ? toPath(
          trimArrowShaft(band?.points ?? ownPoints, {
            start: inset.start ? inset.start + cap : undefined,
            end: inset.end ? inset.end + cap : undefined,
          }),
        )
      : fullPath;
  const { paintedPath, roundedFullPath } = geometry.paths(
    shaft,
    fullPath,
    enabled ? edgeBundle.painted : undefined,
    enabled ? edgeBundle.full : undefined,
  );
  const displayPoints = band?.points ?? ownPoints;
  useLayoutEffect(
    () =>
      labels.route(props.id, {
        original: ownPoints,
        display: displayPoints,
        bundled,
      }),
    [labels, props.id, ownPoints, displayPoints, bundled],
  );
  const interactionRef = useRef<SVGPathElement | null>(null);
  useLayoutEffect(() => {
    registry.registerInteractionPath(
      props.id,
      interactionRef.current,
      displayPoints,
      bundled,
    );
  });
  useLayoutEffect(
    () => () => {
      registry.registerInteractionPath(props.id, null, [], false);
    },
    [registry, props.id],
  );
  // Register even when culled. Disappearing peers must never change bands,
  // arrow ownership, or the projected label positions.
  let rMinX = Infinity;
  let rMinY = Infinity;
  let rMaxX = -Infinity;
  let rMaxY = -Infinity;
  for (let i = 0; i < displayPoints.length; i++) {
    const p = displayPoints[i];
    if (p.x < rMinX) rMinX = p.x;
    if (p.x > rMaxX) rMaxX = p.x;
    if (p.y < rMinY) rMinY = p.y;
    if (p.y > rMaxY) rMaxY = p.y;
  }
  const visible = useVisible(props.id, (view) => {
    if (
      rMaxX < view.left ||
      rMinX > view.right ||
      rMaxY < view.top ||
      rMinY > view.bottom
    )
      return false;
    // Most overview paths start inside the view. Avoid clipping every segment.
    const startPt = displayPoints[0];
    return (
      (startPt &&
        startPt.x >= view.left &&
        startPt.x <= view.right &&
        startPt.y >= view.top &&
        startPt.y <= view.bottom) ||
      routeIntersectsBox(displayPoints, view)
    );
  });
  if (!visible) return null;
  const hasGap = !!label && label.gapWidth > 0 && label.gapHeight > 0;
  const gapX = hasGap ? label.point.x - label.gapWidth / 2 : 0;
  const gapY = hasGap ? label.point.y - label.gapHeight / 2 : 0;
  const gapCap =
    props.style?.strokeLinecap === 'round'
      ? (bundled ? connectionWidth : width) / 2
      : 0;
  const finalPaintedPath = hasGap
    ? geometry.clip(paintedPath, {
        left: gapX - gapCap,
        top: gapY - gapCap,
        right: gapX + label.gapWidth + gapCap,
        bottom: gapY + label.gapHeight + gapCap,
      })
    : paintedPath;
  const labelGapAttr = hasGap
    ? `${gapX} ${gapY} ${label.gapWidth} ${label.gapHeight}`
    : undefined;
  return (
    <>
      {(own?.start || own?.end) && (
        <defs>
          {own?.start && (
            <ArrowMarker id={`${markerId}-start`} arrow={own.start} />
          )}
          {own?.end && <ArrowMarker id={`${markerId}-end`} arrow={own.end} />}
        </defs>
      )}
      <BaseEdge
        {...props}
        markerStart={customRendering ? undefined : props.markerStart}
        markerEnd={customRendering ? undefined : props.markerEnd}
        data-routing-path={props.path}
        data-display-path={shaft}
        data-label-gap={labelGapAttr}
        path={finalPaintedPath}
        interactionWidth={0}
        style={
          {
            ...props.style,
            ...(bundled ? { strokeWidth: connectionWidth } : {}),
            '--connection-width': `${bundled ? connectionWidth : width}px`,
          } as CSSProperties
        }
      />
      <path
        ref={interactionRef}
        className="react-flow__edge-interaction"
        onClick={(event) => {
          if (!bundled || !event.nativeEvent.isTrusted) return;
          const current = event.currentTarget;
          const closest = registry.closestInteractionPath(
            props.id,
            current,
            event.clientX,
            event.clientY,
          );
          if (closest !== current) {
            event.stopPropagation();
            closest.dispatchEvent(
              new MouseEvent('click', {
                bubbles: true,
                clientX: event.clientX,
                clientY: event.clientY,
                ctrlKey: event.ctrlKey,
                metaKey: event.metaKey,
                shiftKey: event.shiftKey,
                altKey: event.altKey,
              }),
            );
          }
        }}
        onPointerMove={(event) => {
          const current = event.currentTarget;
          const closest = bundled
            ? registry.closestInteractionPath(
                props.id,
                current,
                event.clientX,
                event.clientY,
              )
            : current;
          registry.setHoveredEdge(closest.parentElement);
        }}
        onPointerLeave={() => {
          registry.setHoveredEdge(null);
        }}
        d={roundedFullPath}
        fill="none"
        stroke="#000"
        strokeOpacity={0}
        strokeWidth={
          bundled
            ? connectionWidth + 8
            : Math.max(width + 8, props.interactionWidth ?? 20)
        }
      />
      <path
        className="connection-arrow-path"
        d={roundedFullPath}
        fill="none"
        stroke="none"
        pointerEvents="none"
        markerStart={own?.start ? `url(#${markerId}-start)` : undefined}
        markerEnd={own?.end ? `url(#${markerId}-end)` : undefined}
      />
    </>
  );
}
