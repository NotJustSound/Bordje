import { useVisible, overlaps } from '../canvas/visibility';
import { EdgeLabelRenderer } from '../canvas/portal-roots';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { EdgeText, useReactFlow, useStoreApi } from '@xyflow/react';
import { connectionLabelRegistry } from './connection-labels';
import type { ConnectorVisual, Position } from '../../board/model';

export function routeLabelPoint(route: Position[], fraction: number): Position {
  const lengths = route
    .slice(1)
    .map((p, i) => Math.hypot(p.x - route[i].x, p.y - route[i].y));
  let remaining = fraction * lengths.reduce((sum, length) => sum + length, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (remaining <= lengths[i] && lengths[i] > 0) {
      const t = remaining / lengths[i];
      return {
        x: route[i].x + t * (route[i + 1].x - route[i].x),
        y: route[i].y + t * (route[i + 1].y - route[i].y),
      };
    }
    remaining -= lengths[i];
  }
  return route.at(-1) ?? { x: 0, y: 0 };
}

function nearestFraction(route: Position[], point: Position): number {
  let distance = Infinity,
    best = 0,
    traversed = 0;
  const total = route
    .slice(1)
    .reduce(
      (sum, p, i) => sum + Math.hypot(p.x - route[i].x, p.y - route[i].y),
      0,
    );
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1],
      b = route[i];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    const t = Math.max(
      0,
      Math.min(
        1,
        ((point.x - a.x) * dx + (point.y - a.y) * dy) / (length * length),
      ),
    );
    const candidate = Math.hypot(
      point.x - a.x - t * dx,
      point.y - a.y - t * dy,
    );
    if (candidate < distance) {
      distance = candidate;
      best = (traversed + t * length) / total;
    }
    traversed += length;
  }
  return best;
}

export function ConnectionLabel({
  id,
  label,
  zIndex,
  color,
  x,
  y,
  route,
  disabled,
  visual,
  revision,
  commit,
  contextMenu,
}: {
  id: string;
  label: ReactNode;
  zIndex?: number;
  color: string;
  x: number;
  y: number;
  route: Position[];
  disabled: boolean;
  visual?: ConnectorVisual;
  revision(): number;
  commit(changes: Partial<ConnectorVisual>, revision: number): void;
  contextMenu(x: number, y: number): void;
}) {
  const flow = useReactFlow();
  const store = useStoreApi();
  const registry = connectionLabelRegistry(store.getState);
  const subscribeDisplay = useCallback(
    (listener: () => void) => registry.subscribeEdge(id, listener),
    [registry, id],
  );
  const getDisplaySnapshot = useCallback(
    () => registry.snapshotEdge(id),
    [registry, id],
  );
  const display = useSyncExternalStore(subscribeDisplay, getDisplaySnapshot);
  const element = useRef<SVGGElement>(null);
  const [size, setSize] = useState({
    width: 0,
    height: 0,
    label: undefined as ReactNode,
  });
  useLayoutEffect(() => {
    const text = element.current?.querySelector('text');
    if (!text) return;
    const box = text.getBBox();
    setSize({ label, width: box.width + 12, height: box.height + 8 });
  }, [label]);
  const [draft, setDraft] = useState<{ position: number; offset: Position }>();
  const gesture = useRef<{
    start: Position;
    origin: Position;
    route: Position[];
    revision: number;
    position?: number;
    offset?: Position;
  }>(undefined);
  const cancel = () => {
    gesture.current = undefined;
    setDraft(undefined);
  };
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
  }, []);
  useEffect(cancel, [visual, disabled]);
  const anchor =
    draft === undefined ? { x, y } : routeLabelPoint(route, draft.position);
  const offset = draft?.offset ?? visual?.labelOffset ?? { x: 0, y: 0 };
  const detached = Math.hypot(offset.x, offset.y) > 0;
  const vertical = visual?.labelOrientation === 'vertical';
  useLayoutEffect(
    () =>
      registry.label(id, {
        text: String(label),
        point: { x: anchor.x + offset.x, y: anchor.y + offset.y },
        width: vertical ? size.height : size.width,
        height: vertical ? size.width : size.height,
        detached,
        anchor: { x: anchor.x, y: anchor.y },
        vertical,
      }),
    [
      registry,
      id,
      label,
      anchor.x,
      anchor.y,
      offset.x,
      offset.y,
      size,
      detached,
      vertical,
    ],
  );
  const point = display?.point ?? {
    x: anchor.x + offset.x,
    y: anchor.y + offset.y,
  };
  const origin = display?.origin ?? anchor;
  const visible = useVisible(
    id,
    (view) =>
      !display ||
      size.label !== label ||
      !!gesture.current ||
      overlaps(
        view,
        point.x - display.width / 2,
        point.y - display.height / 2,
        display.width,
        display.height,
      ) ||
      (detached && overlaps(view, origin.x, origin.y, 0, 0)),
  );
  if (!visible) return null;
  return (
    <EdgeLabelRenderer>
      <svg
        className="connection-label-layer"
        data-connection-id={id}
        style={{ zIndex }}
      >
        {detached && (
          <circle
            className="connection-label-origin"
            cx={display?.origin?.x ?? anchor.x}
            cy={display?.origin?.y ?? anchor.y}
            r={3}
            fill={color}
            pointerEvents="none"
          />
        )}
        <g
          ref={element}
          transform={vertical ? `rotate(-90 ${point.x} ${point.y})` : undefined}
          className="connection-label nodrag nopan"
          visibility={display && display.owner !== id ? 'hidden' : undefined}
          data-label-members={display?.members.join(' ')}
          style={{
            pointerEvents: display && display.owner !== id ? 'none' : 'all',
            cursor: disabled ? undefined : 'grab',
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!disabled) contextMenu(event.clientX, event.clientY);
          }}
          onPointerDown={(event) => {
            if (disabled || event.button !== 0) return;
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            gesture.current = {
              start: { x: event.clientX, y: event.clientY },
              origin: point,
              route,
              revision: revision(),
            };
          }}
          onPointerMove={(event) => {
            const current = gesture.current;
            if (!current) return;
            if (
              Math.hypot(
                event.clientX - current.start.x,
                event.clientY - current.start.y,
              ) < 3 &&
              current.position === undefined
            )
              return;
            event.stopPropagation();
            const start = flow.screenToFlowPosition(current.start);
            const now = flow.screenToFlowPosition({
              x: event.clientX,
              y: event.clientY,
            });
            const desired = {
              x: current.origin.x + now.x - start.x,
              y: current.origin.y + now.y - start.y,
            };
            current.position = nearestFraction(current.route, desired);
            const projected = routeLabelPoint(current.route, current.position);
            // A small snap zone makes it easy to return a label to its line.
            current.offset =
              Math.hypot(desired.x - projected.x, desired.y - projected.y) <= 8
                ? { x: 0, y: 0 }
                : { x: desired.x - projected.x, y: desired.y - projected.y };
            setDraft({ position: current.position, offset: current.offset });
          }}
          onPointerUp={(event) => {
            const current = gesture.current;
            cancel();
            if (current?.position !== undefined) {
              event.stopPropagation();
              commit(
                {
                  labelPosition: current.position,
                  labelOffset: current.offset,
                },
                current.revision,
              );
            }
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
        >
          <EdgeText
            // EdgeText sets its own visibility after measurement; keep shared
            // duplicates hidden at that level as well as the interaction group.
            visibility={display && display.owner !== id ? 'hidden' : undefined}
            style={{
              pointerEvents: display && display.owner !== id ? 'none' : 'all',
            }}
            label={label}
            x={point.x}
            y={point.y}
            labelBgPadding={[6, 4]}
            labelBgStyle={{ fill: 'transparent' }}
            labelBgBorderRadius={3}
          />
        </g>
      </svg>
    </EdgeLabelRenderer>
  );
}
