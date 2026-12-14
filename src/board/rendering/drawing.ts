import { defaultVisual, type ObjectVisual, type Position } from '../model';

/** Keep stroke geometry local so ordinary object transforms also transform drawings. */
export function drawingVisual(
  points: Position[],
  colour: string,
  strokeWidth: number,
): ObjectVisual {
  const xs = points.map((point) => point.x),
    ys = points.map((point) => point.y);
  const minX = Math.min(...xs),
    minY = Math.min(...ys);
  const width = Math.max(40, Math.max(...xs) - minX + strokeWidth);
  const height = Math.max(40, Math.max(...ys) - minY + strokeWidth);
  const x = minX - strokeWidth / 2,
    y = minY - strokeWidth / 2;
  return {
    ...defaultVisual({ x, y }, 'text'),
    width,
    height,
    fill: colour,
    drawing: {
      strokeWidth,
      points: points.map((point) => ({
        x: (point.x - x) / width,
        y: (point.y - y) / height,
      })),
    },
  };
}
