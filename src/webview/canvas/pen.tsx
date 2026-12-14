import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useReactFlow } from '@xyflow/react';
import type { ObjectVisual, Position } from '../../board/model';
import { drawingVisual } from '../../board/rendering/drawing';

export function DrawingArtwork({ visual }: { visual: ObjectVisual }) {
  const drawing = visual.drawing!;
  return (
    <svg
      className="drawing-artwork"
      width="100%"
      height="100%"
      viewBox={`0 0 ${visual.width} ${visual.height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polyline
        points={drawing.points
          .map((p) => `${p.x * visual.width},${p.y * visual.height}`)
          .join(' ')}
        fill="none"
        stroke={visual.fill}
        strokeWidth={drawing.strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PenOverlay({
  colour,
  strokeWidth,
  revision,
  complete,
}: {
  colour: string;
  strokeWidth: number;
  revision(): number;
  complete(visual: ObjectVisual, revision: number): void;
}) {
  const flow = useReactFlow();
  const overlay = useRef<SVGSVGElement>(null);
  const stroke = useRef<
    { pointer: number; revision: number; points: Position[] } | undefined
  >(undefined);
  const [points, setPoints] = useState<Position[]>([]);
  const cancel = () => {
    stroke.current = undefined;
    setPoints([]);
  };
  useEffect(() => {
    const blur = () => {
      stroke.current = undefined;
      setPoints([]);
    };
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, []);
  const append = (event: PointerEvent<SVGSVGElement>) => {
    const current = stroke.current;
    if (
      !current ||
      current.pointer !== event.pointerId ||
      current.points.length >= 10000
    )
      return;
    const point = flow.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    const last = current.points[current.points.length - 1];
    if (Math.hypot(point.x - last.x, point.y - last.y) < 1 / flow.getZoom())
      return;
    current.points.push(point);
    setPoints([...current.points]);
  };
  const bounds = overlay.current?.getBoundingClientRect();
  return (
    <svg
      ref={overlay}
      className="pen-overlay"
      aria-label="Pen drawing area"
      onPointerDown={(event) => {
        if (event.button !== 0 || stroke.current) return;
        event.preventDefault();
        event.stopPropagation();
        (event.currentTarget.parentElement as HTMLElement).focus({
          preventScroll: true,
        });
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = flow.screenToFlowPosition({
          x: event.clientX,
          y: event.clientY,
        });
        stroke.current = {
          pointer: event.pointerId,
          revision: revision(),
          points: [point],
        };
        setPoints([point]);
      }}
      onPointerMove={append}
      onPointerUp={(event) => {
        append(event);
        const current = stroke.current;
        if (!current || current.pointer !== event.pointerId) return;
        cancel();
        if (current.points.length >= 2)
          complete(
            drawingVisual(current.points, colour, strokeWidth),
            current.revision,
          );
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
    >
      <polyline
        points={points
          .map((point) => {
            const screen = flow.flowToScreenPosition(point);
            return `${screen.x - (bounds?.left ?? 0)},${screen.y - (bounds?.top ?? 0)}`;
          })
          .join(' ')}
        fill="none"
        stroke={colour}
        strokeWidth={strokeWidth * flow.getZoom()}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
