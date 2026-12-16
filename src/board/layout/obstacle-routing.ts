/** Bounded orthogonal routing for explicit AI relationships; no renderer or ELK. */
import {
  allObjects,
  invariant,
  type Board,
  type ConnectorVisual,
  type Position,
  type Side,
} from '../model';
import { oppositeSide, rankedConnectionSides } from './placement';
import {
  closeFacingRoute,
  compactRoute,
  connectorGap,
  customRoute,
  stub,
} from './routing';

const clearance = 12;
const turnCost = 20;
const searchLimit = 60_000;
interface Obstacle {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
}
const isHorizontal = (side: Side) => side === 'left' || side === 'right';
const distance = (a: Position, b: Position) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const outward = (a: Position, b: Position, side: Side) =>
  side === 'left'
    ? a.x - b.x
    : side === 'right'
      ? b.x - a.x
      : side === 'top'
        ? a.y - b.y
        : b.y - a.y;

/** Boundary contact is safe: obstacles already include corner/line clearance. */
function blocked(a: Position, b: Position, obstacles: Obstacle[]): boolean {
  return obstacles.some((r) =>
    a.y === b.y
      ? a.y > r.top &&
        a.y < r.bottom &&
        Math.max(Math.min(a.x, b.x), r.left) <
          Math.min(Math.max(a.x, b.x), r.right)
      : a.x > r.left &&
        a.x < r.right &&
        Math.max(Math.min(a.y, b.y), r.top) <
          Math.min(Math.max(a.y, b.y), r.bottom),
  );
}

interface Step {
  state: number;
  cost: number;
  priority: number;
}
/** A small stable binary heap keeps large-board searches bounded and responsive. */
class Frontier {
  private items: Step[] = [];
  private before(a: Step, b: Step) {
    return (
      a.priority < b.priority ||
      (a.priority === b.priority && a.state < b.state)
    );
  }
  push(value: Step) {
    const items = this.items;
    let index = items.length;
    items.push(value);
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.before(value, items[parent])) break;
      items[index] = items[parent];
      index = parent;
    }
    items[index] = value;
  }
  pop(): Step | undefined {
    const items = this.items;
    const first = items[0],
      last = items.pop();
    if (!items.length || !last) return first;
    let index = 0;
    while (index * 2 + 1 < items.length) {
      let child = index * 2 + 1;
      if (
        child + 1 < items.length &&
        this.before(items[child + 1], items[child])
      )
        child++;
      if (!this.before(items[child], last)) break;
      items[index] = items[child];
      index = child;
    }
    items[index] = last;
    return first;
  }
}

function findPath(
  start: Position,
  end: Position,
  sourceSide: Side,
  targetSide: Side,
  obstacles: Obstacle[],
  budget: { remaining: number },
): Position[] | undefined {
  const coordinates = (axis: 'x' | 'y') =>
    [
      ...new Set([
        start[axis],
        end[axis],
        ...obstacles.flatMap((r) =>
          axis === 'x' ? [r.left, r.right] : [r.top, r.bottom],
        ),
      ]),
    ].sort((a, b) => a - b);
  const xs = coordinates('x'),
    ys = coordinates('y');
  const point = (node: number): Position => ({
    x: xs[node % xs.length],
    y: ys[Math.floor(node / xs.length)],
  });
  const node = (p: Position) => ys.indexOf(p.y) * xs.length + xs.indexOf(p.x);
  const first = node(start) * 2 + (isHorizontal(sourceSide) ? 0 : 1);
  const goal = node(end);
  const costs = new Map([[first, 0]]),
    previous = new Map<number, number>();
  const frontier = new Frontier();
  frontier.push({ state: first, cost: 0, priority: distance(start, end) });
  for (let current = frontier.pop(); current; current = frontier.pop()) {
    if (current.cost !== costs.get(current.state)) continue;
    if (budget.remaining-- <= 0) return undefined;
    const currentNode = Math.floor(current.state / 2),
      a = point(currentNode);
    if (currentNode === goal) {
      const path = [a];
      for (let state = current.state; previous.has(state);) {
        state = previous.get(state)!;
        path.push(point(Math.floor(state / 2)));
      }
      return path.reverse();
    }
    const x = currentNode % xs.length,
      y = Math.floor(currentNode / xs.length);
    const neighbours = [
      ...(x > 0 ? [currentNode - 1] : []),
      ...(x + 1 < xs.length ? [currentNode + 1] : []),
      ...(y > 0 ? [currentNode - xs.length] : []),
      ...(y + 1 < ys.length ? [currentNode + xs.length] : []),
    ];
    for (const next of neighbours) {
      const b = point(next);
      if (
        (currentNode === Math.floor(first / 2) &&
          outward(a, b, sourceSide) < 0) ||
        (next === goal && outward(a, b, targetSide) > 0) ||
        blocked(a, b, obstacles)
      )
        continue;
      const axis = a.y === b.y ? 0 : 1,
        state = next * 2 + axis;
      const cost =
        current.cost +
        distance(a, b) +
        (axis === current.state % 2 ? 0 : turnCost);
      if (cost >= (costs.get(state) ?? Infinity)) continue;
      costs.set(state, cost);
      previous.set(state, current.state);
      frontier.push({ state, cost, priority: cost + distance(b, end) });
    }
  }
  return undefined;
}

/** Keep clear facing elbows automatic. Save bends for detours and other port geometries. */
export function routeAiConnection(
  board: Board,
  source: string,
  target: string,
  requested: Partial<Pick<ConnectorVisual, 'sourceSide' | 'targetSide'>> = {},
): Pick<
  ConnectorVisual,
  'routing' | 'sourceSide' | 'targetSide' | 'bendPoints'
> {
  const objects = allObjects(board);
  const parents = new Map(
    objects.flatMap((n) => (n.entries ?? []).map((e) => [e.id, n.id] as const)),
  );
  const owners = new Set<string>();
  for (const id of [source, target])
    for (let owner = parents.get(id); owner; owner = parents.get(owner))
      owners.add(owner);
  const obstacles = objects
    .filter(
      (n) =>
        n.kind !== 'group' &&
        !owners.has(n.id) &&
        !board.layout.objects[n.id].drawing,
    )
    .map((n) => {
      const r = board.layout.objects[n.id];
      return {
        id: n.id,
        left: r.x - clearance,
        top: r.y - clearance,
        right: r.x + r.width + clearance,
        bottom: r.y + r.height + clearance,
      };
    });
  const attachment = (id: string, side: Side): Position => {
    const r = board.layout.objects[id];
    return {
      x:
        r.x +
        (side === 'left'
          ? -connectorGap
          : side === 'right'
            ? r.width + connectorGap
            : r.width / 2),
      y:
        r.y +
        (side === 'top'
          ? -connectorGap
          : side === 'bottom'
            ? r.height + connectorGap
            : r.height / 2),
    };
  };
  // Rank every fallback geometrically; enum order can select a backwards exit.
  const choices = rankedConnectionSides(board, source, target).filter(
    (ports) =>
      (!requested.sourceSide || ports.sourceSide === requested.sourceSide) &&
      (!requested.targetSide || ports.targetSide === requested.targetSide),
  );
  const budget = { remaining: searchLimit };
  for (const { sourceSide, targetSide } of choices) {
    const a = attachment(source, sourceSide),
      b = attachment(target, targetSide);
    const clearEnds = (start: Position, end: Position) =>
      !blocked(
        a,
        start,
        obstacles.filter((r) => r.id !== source),
      ) &&
      !blocked(
        b,
        end,
        obstacles.filter((r) => r.id !== target),
      );
    // Fixed stubs overlap in a narrow gap. Check the same shortened approach
    // as the canvas before testing whether full-length stubs would fit.
    const close = closeFacingRoute(a, b, sourceSide, targetSide);
    if (
      close &&
      clearEnds(close[1], close[2]) &&
      !blocked(close[1], close[2], obstacles)
    )
      return { routing: 'elbow', sourceSide, targetSide };

    const start = stub(a, sourceSide),
      end = stub(b, targetSide);
    if (!clearEnds(start, end)) continue;
    const direct = customRoute(a, b, sourceSide, targetSide, []);
    const clear =
      outward(start, direct[2], sourceSide) >= 0 &&
      outward(end, direct[direct.length - 3], targetSide) >= 0 &&
      direct
        .slice(2, -1)
        .every((p, i) => !blocked(direct[i + 1], p, obstacles));
    if (clear && oppositeSide(sourceSide) === targetSide)
      return { routing: 'elbow', sourceSide, targetSide };

    let path: Position[] | undefined = direct;
    if (!clear) {
      const middle = findPath(
        start,
        end,
        sourceSide,
        targetSide,
        obstacles,
        budget,
      );
      path = middle ? compactRoute([a, ...middle, b]) : undefined;
    }
    if (path && path.length <= 260)
      return {
        routing: 'elbow',
        sourceSide,
        targetSide,
        bendPoints: path.slice(2, -2),
      };
    if (budget.remaining <= 0) break;
  }
  invariant(
    false,
    'No clear connector route was found within the search limit; move obstructing objects or leave more space.',
  );
}
