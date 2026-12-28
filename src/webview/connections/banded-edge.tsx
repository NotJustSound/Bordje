import { useVisible } from '../canvas/visibility';
import { routeIntersectsBox } from '../../board/layout/routing';
import { connectionLabelRegistry } from './connection-labels';
import { createDisplayGeometryCache } from './display-geometry';
import { BaseEdge, useStoreApi, type BaseEdgeProps } from '@xyflow/react';
import {
  useContext,
  useId,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import { ConnectionBundlingContext } from '../settings/ui-settings';
import { connectionBands, connectionWidth } from './connection-bands';
import {
  connectionArrows,
  trimArrowShaft,
  type ArrowEnds,
  type ConnectionArrow,
} from './connection-arrows';
import type { Position, ConnectorMarker } from '../../board/model';
import { roundedConnectionPaths } from './rounded-connection';

function createRegistry() {
  const routes = new Map<string, Position[]>();
  const options = new Map<string, ArrowEnds & { cap: number }>();
  const listeners = new Set<() => void>();
  const compute = () => {
    const bands = connectionBands(routes);
    const arrows = connectionArrows(routes, bands, options);
    const shafts = new Map(
      [...bands].map(([id, band]) => {
        const inset = arrows.insets.get(id);
        const cap = options.get(id)?.cap ?? 0;
        const points = inset
          ? trimArrowShaft(band.points, {
              start: inset.start ? inset.start + cap : undefined,
              end: inset.end ? inset.end + cap : undefined,
            })
          : band.points;
        // Trimming keeps interior vertices; restore their identity for corner metadata.
        const retained = points.map(
          (point) =>
            band.points.find(
              (original) => original.x === point.x && original.y === point.y,
            ) ?? point,
        );
        return [id, { ...band, points: retained }] as const;
      }),
    );
    return {
      bands,
      ...arrows,
      painted: roundedConnectionPaths(shafts),
      full: roundedConnectionPaths(bands),
    };
  };
  let snapshot = compute();
  let queued = false;
  const publish = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      snapshot = compute();
      for (const listener of listeners) listener();
    });
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => snapshot,
    register: (
      id: string,
      points: Position[],
      ends: ArrowEnds & { cap: number },
    ) => {
      options.set(id, ends);
      routes.set(
        id,
        points.map((point) => ({ ...point })),
      );
      publish();
      return () => {
        routes.delete(id);
        options.delete(id);
        publish();
      };
    },
  };
}
const registries = new WeakMap<object, ReturnType<typeof createRegistry>>();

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

function closestInteractionPath(current: SVGPathElement, x: number, y: number) {
  const canvas = current.closest('.react-flow');
  let closest = current;
  let distance = Infinity;
  for (const path of canvas?.querySelectorAll<SVGPathElement>(
    '.react-flow__edge-interaction',
  ) ?? []) {
    const matrix = path.getScreenCTM();
    if (!matrix) continue;
    const point = new DOMPoint(x, y).matrixTransform(matrix.inverse());
    if (!path.isPointInStroke(point)) continue;
    const length = path.getTotalLength();
    const steps = Math.max(1, Math.ceil(length / 4));
    for (let i = 0; i <= steps; i++) {
      const candidate = path.getPointAtLength((length * i) / steps);
      const d = Math.hypot(candidate.x - point.x, candidate.y - point.y);
      if (d < distance) {
        closest = path;
        distance = d;
      }
    }
  }
  return closest;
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
  const label = useSyncExternalStore(labels.subscribe, labels.snapshot).get(
    props.id,
  );
  let registry = registries.get(store.getState);
  if (!registry) {
    registry = createRegistry();
    registries.set(store.getState, registry);
  }
  const { bands, arrows, insets, painted, full } = useSyncExternalStore(
    registry.subscribe,
    registry.snapshot,
  );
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
  const band = enabled ? bands.get(props.id) : undefined;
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
  const own = enabled ? arrows.get(props.id) : standalone?.arrows.get(props.id);
  const toPath = (points: Position[]) =>
    points
      .map((point, i) => `${i ? 'L' : 'M'} ${point.x} ${point.y}`)
      .join(' ');
  const fullPath = bundled ? toPath(band!.points) : props.path;
  const inset =
    (enabled ? insets.get(props.id) : standalone?.insets.get(props.id)) ?? {};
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
    enabled ? painted.get(props.id) : undefined,
    enabled ? full.get(props.id) : undefined,
  );
  const displayPoints = band?.points ?? ownPoints;
  const displayKey = JSON.stringify(displayPoints);
  useLayoutEffect(
    () =>
      labels.route(props.id, {
        original: ownPoints.map((point) => ({ ...point })),
        display: JSON.parse(displayKey) as Position[],
        bundled,
      }),
    [labels, props.id, ownPoints, displayKey, bundled],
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
    const start = displayPoints[0];
    return (
      (start &&
        start.x >= view.left &&
        start.x <= view.right &&
        start.y >= view.top &&
        start.y <= view.bottom) ||
      routeIntersectsBox(displayPoints, view)
    );
  });
  if (!visible) return null;
  const maskBounds = {
    x: Math.min(...displayPoints.map((p) => p.x)) - (label?.gapWidth ?? 0) - 20,
    y:
      Math.min(...displayPoints.map((p) => p.y)) - (label?.gapHeight ?? 0) - 20,
    width:
      Math.max(...displayPoints.map((p) => p.x)) -
      Math.min(...displayPoints.map((p) => p.x)) +
      (label?.gapWidth ?? 0) * 2 +
      40,
    height:
      Math.max(...displayPoints.map((p) => p.y)) -
      Math.min(...displayPoints.map((p) => p.y)) +
      (label?.gapHeight ?? 0) * 2 +
      40,
  };
  return (
    <>
      <defs>
        {label && (
          <mask
            id={`${markerId}-label-gap`}
            maskUnits="userSpaceOnUse"
            {...maskBounds}
          >
            <rect {...maskBounds} fill="white" />
            <rect
              x={label.point.x - label.gapWidth / 2}
              y={label.point.y - label.gapHeight / 2}
              width={label.gapWidth}
              height={label.gapHeight}
              fill="black"
            />
          </mask>
        )}
        {own?.start && (
          <ArrowMarker id={`${markerId}-start`} arrow={own.start} />
        )}
        {own?.end && <ArrowMarker id={`${markerId}-end`} arrow={own.end} />}
      </defs>
      <BaseEdge
        {...props}
        markerStart={customRendering ? undefined : props.markerStart}
        markerEnd={customRendering ? undefined : props.markerEnd}
        data-routing-path={props.path}
        data-display-path={shaft}
        path={paintedPath}
        interactionWidth={0}
        mask={label ? `url(#${markerId}-label-gap)` : undefined}
        style={
          {
            ...props.style,
            ...(bundled ? { strokeWidth: connectionWidth } : {}),
            '--connection-width': `${bundled ? connectionWidth : width}px`,
          } as CSSProperties
        }
      />
      <path
        className="react-flow__edge-interaction"
        onClick={(event) => {
          if (!bundled || !event.nativeEvent.isTrusted) return;
          const current = event.currentTarget;
          const closest = closestInteractionPath(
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
          const canvas = current.closest('.react-flow');
          const closest = bundled
            ? closestInteractionPath(current, event.clientX, event.clientY)
            : current;
          canvas?.querySelectorAll('.connection-hovered').forEach((edge) => {
            if (edge !== closest.parentElement)
              edge.classList.remove('connection-hovered');
          });
          closest.parentElement?.classList.add('connection-hovered');
        }}
        onPointerLeave={(event) => {
          event.currentTarget
            .closest('.react-flow')
            ?.querySelectorAll('.connection-hovered')
            .forEach((edge) => edge.classList.remove('connection-hovered'));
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
