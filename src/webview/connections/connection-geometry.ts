import { Position } from '@xyflow/react';
import type { Side } from '../../board/model';
import { connectorGap as relationshipGap } from '../../board/layout/routing';

export const positions = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
};
const relationshipHandleOffset = 24;
export function sidePoint(
  position: { x: number; y: number },
  width: number,
  height: number,
  side: Side,
) {
  return {
    x:
      position.x + (side === 'left' ? 0 : side === 'right' ? width : width / 2),
    y:
      position.y +
      (side === 'top' ? 0 : side === 'bottom' ? height : height / 2),
  };
}
export function edgeAttachment(
  side: Side,
  x: number,
  y: number,
  // React Flow attaches at the outer edge of the 24 px handle hit area.
  handleOffset = relationshipHandleOffset + 12,
) {
  const inset = handleOffset - relationshipGap;
  return {
    x: x - (side === 'right' ? inset : side === 'left' ? -inset : 0),
    y: y - (side === 'bottom' ? inset : side === 'top' ? -inset : 0),
  };
}
/** Put labels on the longest segment of an orthogonal route. */
export function polyline(
  points: { x: number; y: number }[],
): [string, number, number] {
  let longest = -1,
    x = 0,
    y = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length > longest) {
      longest = length;
      x = (a.x + b.x) / 2;
      y = (a.y + b.y) / 2;
    }
  }
  return [
    points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' '),
    x,
    y,
  ];
}
