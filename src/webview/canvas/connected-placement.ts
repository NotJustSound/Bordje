import type { Side } from '../../board/model';

type Point = { x: number; y: number };

/** Find an exact free position, alternating across the connection's cross axis. */
export function adjacentPosition(
  visual: Point & { width: number; height: number },
  side: Side,
  occupied: readonly Point[] = [],
): Point {
  const horizontal = side === 'left' || side === 'right';
  const origin = {
    x:
      visual.x +
      (side === 'left'
        ? -visual.width - 120
        : side === 'right'
          ? visual.width + 120
          : 0),
    y:
      visual.y +
      (side === 'top'
        ? -visual.height - 120
        : side === 'bottom'
          ? visual.height + 120
          : 0),
  };
  const axis = horizontal ? 'y' : 'x';
  const step = 1.5 * (horizontal ? visual.height : visual.width);
  const positions = new Set(occupied.map(({ x, y }) => `${x},${y}`));
  let position = origin;
  for (
    let attempt = 1;
    positions.has(`${position.x},${position.y}`);
    attempt++
  ) {
    const offset = Math.ceil(attempt / 2) * (attempt % 2 ? 1 : -1);
    position = { ...origin, [axis]: origin[axis] + offset * step };
  }
  return position;
}
