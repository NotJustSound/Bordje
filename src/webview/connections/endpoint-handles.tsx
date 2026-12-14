import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getSmoothStepPath,
  getStraightPath,
  Position as FlowPosition,
  useReactFlow,
} from '@xyflow/react';
import type { ConnectorVisual, Position, Side } from '../../board/model';
import { closeFacingRoute } from '../../board/layout/routing';

const positions = {
  top: FlowPosition.Top,
  right: FlowPosition.Right,
  bottom: FlowPosition.Bottom,
  left: FlowPosition.Left,
};
type End = 'source' | 'target';
type Target = { id: string; side: Side; point: Position };

/** Hit-test rendered objects so zoom, frames, and stacking match the canvas. */
function targetAt(
  x: number,
  y: number,
  flow: ReturnType<typeof useReactFlow>,
): Target | undefined {
  const element = document
    .elementsFromPoint(x, y)
    .map((element) =>
      element.closest<HTMLElement>('.react-flow__node[data-id]'),
    )
    .find((element) => element !== null);
  if (!element) return;
  const bounds = element.getBoundingClientRect();
  const distances: [Side, number][] = [
    ['top', Math.abs(y - bounds.top)],
    ['right', Math.abs(x - bounds.right)],
    ['bottom', Math.abs(y - bounds.bottom)],
    ['left', Math.abs(x - bounds.left)],
  ];
  distances.sort((a, b) => a[1] - b[1]);
  const side = distances[0][0];
  const point = flow.screenToFlowPosition({
    x:
      side === 'left'
        ? bounds.left
        : side === 'right'
          ? bounds.right
          : bounds.left + bounds.width / 2,
    y:
      side === 'top'
        ? bounds.top
        : side === 'bottom'
          ? bounds.bottom
          : bounds.top + bounds.height / 2,
  });
  // Match the nine-unit gap used by the rendered connection ends.
  point.x += side === 'left' ? -9 : side === 'right' ? 9 : 0;
  point.y += side === 'top' ? -9 : side === 'bottom' ? 9 : 0;
  return { id: element.dataset.id!, side, point };
}

export function EndpointHandles({
  source,
  target,
  sourceSide,
  targetSide,
  visual,
  preview,
  previewPeerRoutes,
  revision,
  previewPeers,
  commit,
}: {
  source: Position;
  target: Position;
  sourceSide: Side;
  targetSide: Side;
  visual: ConnectorVisual;
  preview(path?: string): void;
  previewPeerRoutes(routes: Map<string, Position[]>): void;
  revision(): number;
  previewPeers(end: End, point: Position, side?: Side): void;
  commit(end: End, objectId: string, side: Side, revision: number): void;
}) {
  const flow = useReactFlow();
  const gesture = useRef<{ end: End; revision: number; target?: Target }>(
    undefined,
  );
  const [draft, setDraft] = useState<{ end: End; point: Position }>();
  const clearPreview = useCallback(() => {
    preview(undefined);
    previewPeerRoutes(new Map());
  }, [preview, previewPeerRoutes]);
  const cancel = useCallback(() => {
    gesture.current = undefined;
    setDraft(undefined);
    clearPreview();
  }, [clearPreview]);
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
      clearPreview();
    };
  }, [cancel, clearPreview]);
  useEffect(cancel, [visual, cancel]);
  const move = (x: number, y: number) => {
    const current = gesture.current;
    if (!current) return;
    current.target = targetAt(x, y, flow);
    const point = current.target?.point ?? flow.screenToFlowPosition({ x, y });
    previewPeers(current.end, point, current.target?.side);
    const a = current.end === 'source' ? point : source;
    const b = current.end === 'target' ? point : target;
    const side = current.target?.side;
    const options = { sourceX: a.x, sourceY: a.y, targetX: b.x, targetY: b.y };
    const closeRoute =
      visual.routing === 'elbow'
        ? closeFacingRoute(
            a,
            b,
            current.end === 'source' && side ? side : sourceSide,
            current.end === 'target' && side ? side : targetSide,
          )
        : undefined;
    const [path] =
      visual.routing === 'straight'
        ? getStraightPath(options)
        : getSmoothStepPath({
            ...options,
            sourcePosition:
              positions[current.end === 'source' && side ? side : sourceSide],
            targetPosition:
              positions[current.end === 'target' && side ? side : targetSide],
            borderRadius: 0,
            offset: 30,
          });
    setDraft({ end: current.end, point });
    preview(
      closeRoute
        ? closeRoute.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')
        : path,
    );
  };
  const zoom = flow.getZoom();
  return (
    <g
      className="connector-endpoint-handles nodrag nopan"
      style={{ pointerEvents: 'all' }}
    >
      {(['source', 'target'] as const).map((end) => {
        const point =
          draft?.end === end ? draft.point : end === 'source' ? source : target;
        return (
          <circle
            key={end}
            role="button"
            aria-label={`Move connector ${end} endpoint`}
            cx={point.x}
            cy={point.y}
            r={7 / zoom}
            fill="var(--vscode-editor-background, #fff)"
            stroke="#149dff"
            strokeWidth={2 / zoom}
            style={{ cursor: 'crosshair' }}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              gesture.current = { end, revision: revision() };
            }}
            onPointerMove={(event) => {
              if (!gesture.current) return;
              event.stopPropagation();
              move(event.clientX, event.clientY);
            }}
            onPointerUp={(event) => {
              if (!gesture.current) return;
              event.stopPropagation();
              move(event.clientX, event.clientY);
              const current = gesture.current;
              cancel();
              if (current?.target)
                commit(
                  current.end,
                  current.target.id,
                  current.target.side,
                  current.revision,
                );
              event.currentTarget.releasePointerCapture(event.pointerId);
            }}
            onPointerCancel={cancel}
            onLostPointerCapture={cancel}
          />
        );
      })}
    </g>
  );
}
