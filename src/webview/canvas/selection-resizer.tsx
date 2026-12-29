import { useRef, type PointerEvent } from 'react';
import { useReactFlow, useViewport } from '@xyflow/react';
import {
  buildSnapIndex,
  snapResize,
  snapResizeIndexed,
  type ResizeParams,
  type SnapIndex,
  type SnapRect,
} from './snapping';

export type ResizeObject = SnapRect;
const handles = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];
const names = [
  'top left',
  'top',
  'top right',
  'left',
  'right',
  'bottom left',
  'bottom',
  'bottom right',
];

export function SelectionResizer({
  selected,
  grid,
  objects,
  targets,
  snapIndex,
  excludedIds,
  start,
  preview,
  finish,
  cancel,
}: {
  grid: number | false;
  selected: SnapRect[];
  objects: ResizeObject[];
  targets?: SnapRect[];
  snapIndex?: SnapIndex;
  excludedIds?: ReadonlySet<string>;
  start(): void;
  preview(
    items: SnapRect[],
    guides: ReturnType<typeof snapResize>['guides'],
  ): void;
  finish(items: SnapRect[]): void;
  cancel(): void;
}) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  const bounds = {
    x: Math.min(...selected.map((n) => n.x)),
    y: Math.min(...selected.map((n) => n.y)),
    width: 0,
    height: 0,
  };
  bounds.width = Math.max(...selected.map((n) => n.x + n.width)) - bounds.x;
  bounds.height = Math.max(...selected.map((n) => n.y + n.height)) - bounds.y;
  const active = useRef<
    | {
        pointerId: number;
        origin: { x: number; y: number };
        bounds: ResizeParams;
        objects: ResizeObject[];
        snapIndex: SnapIndex;
        excludedIds?: ReadonlySet<string>;
        direction: number[];
        items: SnapRect[];
      }
    | undefined
  >(undefined);
  const update = (event: PointerEvent) => {
    const gesture = active.current;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const point = flow.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    const rect = { ...gesture.bounds };
    const minimum = { width: 40, height: 40 };
    for (const axis of ['x', 'y'] as const) {
      const direction = gesture.direction[axis === 'x' ? 0 : 1];
      if (!direction) continue;
      const size = axis === 'x' ? 'width' : 'height';
      const minimumScale = Math.max(
        ...gesture.objects.map((n) => 40 / n[size]),
        40 / gesture.bounds[size],
      );
      minimum[size] = gesture.bounds[size] * minimumScale;
      rect[size] = Math.max(
        minimum[size],
        gesture.bounds[size] + direction * (point[axis] - gesture.origin[axis]),
      );
      if (direction < 0)
        rect[axis] = gesture.bounds[axis] + gesture.bounds[size] - rect[size];
    }
    const snapped = snapResizeIndexed(
      rect,
      gesture.direction,
      gesture.snapIndex,
      flow.getZoom(),
      grid,
      minimum,
      gesture.excludedIds,
    );
    const next = snapped.geometry;
    const sx = next.width / gesture.bounds.width;
    const sy = next.height / gesture.bounds.height;
    gesture.items = gesture.objects.map((n) => {
      return {
        id: n.id,
        x: next.x + (n.x - gesture.bounds.x) * sx,
        y: next.y + (n.y - gesture.bounds.y) * sy,
        width: n.width * sx,
        height: n.height * sy,
      };
    });
    preview(gesture.items, snapped.guides);
  };
  return (
    <div
      className="selection-resizer"
      style={{
        left: bounds.x,
        top: bounds.y,
        width: bounds.width,
        height: bounds.height,
      }}
    >
      {handles.map((direction, index) => (
        <div
          key={names[index]}
          aria-label={`Resize selection ${names[index]}`}
          className={`selection-resize-handle nodrag nopan ${names[index]}`}
          style={{
            width: 9 / zoom,
            height: 9 / zoom,
            borderWidth: 1 / zoom,
            left: `${(direction[0] + 1) * 50}%`,
            top: `${(direction[1] + 1) * 50}%`,
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            active.current = {
              pointerId: event.pointerId,
              origin: flow.screenToFlowPosition({
                x: event.clientX,
                y: event.clientY,
              }),
              bounds,
              objects,
              snapIndex: snapIndex ?? buildSnapIndex(targets ?? []),
              excludedIds,
              direction,
              items: objects.map(({ id, x, y, width, height }) => ({
                id,
                x,
                y,
                width,
                height,
              })),
            };
            start();
          }}
          onPointerMove={update}
          onPointerUp={(event) => {
            if (active.current?.pointerId !== event.pointerId) return;
            update(event);
            const items = active.current.items;
            active.current = undefined;
            event.currentTarget.releasePointerCapture(event.pointerId);
            finish(items);
          }}
          onLostPointerCapture={() => {
            if (!active.current) return;
            active.current = undefined;
            cancel();
          }}
          onPointerCancel={() => {
            if (!active.current) return;
            active.current = undefined;
            cancel();
          }}
        />
      ))}
    </div>
  );
}
