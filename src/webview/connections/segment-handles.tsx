import type { PointerEvent } from 'react';
import { useReactFlow } from '@xyflow/react';
import type { Position } from '../../board/model';

export function SegmentHandles({
  points,
  begin,
  move,
  complete,
  cancel,
  reset,
}: {
  points: Position[];
  begin(index: number, point: Position): void;
  move(point: Position): void;
  complete(): void;
  cancel(): void;
  reset(): void;
}) {
  const flow = useReactFlow();
  const position = (event: PointerEvent) =>
    flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
  const zoom = flow.getZoom();
  return (
    <g
      className="connector-segment-handles nodrag nopan"
      style={{ pointerEvents: 'all' }}
    >
      {points.slice(1, -2).map((a, offset) => {
        const index = offset + 1,
          b = points[index + 1];
        const horizontal = a.y === b.y;
        if (Math.hypot(b.x - a.x, b.y - a.y) < 12 / zoom) return null;
        const x = (a.x + b.x) / 2,
          y = (a.y + b.y) / 2;
        return (
          <g
            key={index}
            role="button"
            aria-label={`Move ${horizontal ? 'horizontal' : 'vertical'} connector segment`}
            style={{ cursor: horizontal ? 'ns-resize' : 'ew-resize' }}
            onDoubleClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              cancel();
              reset();
            }}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              begin(index, position(event));
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.stopPropagation();
                move(position(event));
              }
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.stopPropagation();
                move(position(event));
                complete();
                event.currentTarget.releasePointerCapture(event.pointerId);
              }
            }}
            onPointerCancel={cancel}
            onLostPointerCapture={cancel}
          >
            <rect
              x={x - (horizontal ? 18 : 10) / zoom}
              y={y - (horizontal ? 10 : 18) / zoom}
              width={(horizontal ? 36 : 20) / zoom}
              height={(horizontal ? 20 : 36) / zoom}
              fill="transparent"
            />
            <rect
              x={x - (horizontal ? 14 : 4) / zoom}
              y={y - (horizontal ? 4 : 14) / zoom}
              width={(horizontal ? 28 : 8) / zoom}
              height={(horizontal ? 8 : 28) / zoom}
              rx={4 / zoom}
              fill="#149dff"
              pointerEvents="none"
            />
          </g>
        );
      })}
    </g>
  );
}
