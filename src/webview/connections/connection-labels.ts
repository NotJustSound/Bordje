import type { Position } from '../../board/model';

type Route = { original: Position[]; display: Position[]; bundled: boolean };
type Label = {
  text: string;
  point: Position;
  width: number;
  height: number;
  detached?: boolean;
  anchor?: Position;
  vertical?: boolean;
};
export type LabelDisplay = Label & {
  origin?: Position;
  owner: string;
  members: string[];
  gapWidth: number;
  gapHeight: number;
};

/** Project onto a straight run, retaining its direction for bundle ownership. */
function project(points: Position[], point: Position) {
  let best = { point, distance: Infinity, ux: 0, uy: 0 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    const t = Math.max(
      0,
      Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length ** 2),
    );
    const candidate = { x: a.x + t * dx, y: a.y + t * dy };
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
    if (distance < best.distance)
      best = { point: candidate, distance, ux: dx / length, uy: dy / length };
  }
  return best;
}

const lineBucketSize = 0.5;
const epsilon = 1e-6;

function canonicalLineBucket(point: Position, ux: number, uy: number) {
  const sign = ux < -epsilon || (Math.abs(ux) <= epsilon && uy < 0) ? -1 : 1;
  const cx = ux * sign;
  const cy = uy * sign;
  const perp = -point.x * cy + point.y * cx;
  return {
    prefix: `${Math.round(cx * 1000)},${Math.round(cy * 1000)}`,
    bucket: Math.floor(perp / lineBucketSize),
  };
}

function equalLabelDisplay(
  a: LabelDisplay | undefined,
  b: LabelDisplay | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.text !== b.text ||
    a.owner !== b.owner ||
    a.point.x !== b.point.x ||
    a.point.y !== b.point.y ||
    a.origin?.x !== b.origin?.x ||
    a.origin?.y !== b.origin?.y ||
    a.width !== b.width ||
    a.height !== b.height ||
    a.gapWidth !== b.gapWidth ||
    a.gapHeight !== b.gapHeight ||
    a.detached !== b.detached ||
    a.vertical !== b.vertical ||
    a.members.length !== b.members.length
  )
    return false;
  for (let i = 0; i < a.members.length; i++)
    if (a.members[i] !== b.members[i]) return false;
  return true;
}

type PlacedSegmentEntry = {
  display: LabelDisplay;
  min: number;
  max: number;
};

export function connectionLabelDisplays(
  routes: ReadonlyMap<string, Route>,
  labels: ReadonlyMap<string, Label>,
) {
  const result = new Map<string, LabelDisplay>();
  if (labels.size === 0) return result;
  const ownById = new Map<string, ReturnType<typeof project>>();
  const bundledByTextLine = new Map<string, string[]>();
  const sortedEntries = [...labels].sort(([a], [b]) => a.localeCompare(b));
  for (const [id, label] of sortedEntries) {
    if (label.detached) continue;
    const route = routes.get(id);
    const own = project(route?.original ?? [], label.point);
    ownById.set(id, own);
    if (route?.bundled && (own.ux !== 0 || own.uy !== 0)) {
      const { prefix, bucket } = canonicalLineBucket(own.point, own.ux, own.uy);
      const key = `${label.text}\0${label.vertical ? 1 : 0}\0${prefix}:${bucket}`;
      const list = bundledByTextLine.get(key);
      if (list) list.push(id);
      else bundledByTextLine.set(key, [id]);
    }
  }
  // Spatial buckets of already-placed bundled owner routes for fast collision
  // queries covering both collinear AND perpendicular crossing routes.
  const placedHorizontal = new Map<number, PlacedSegmentEntry[]>();
  const placedVertical = new Map<number, PlacedSegmentEntry[]>();
  const placedOther = new Set<LabelDisplay>();
  const indexPlaced = (display: LabelDisplay, route: Route | undefined) => {
    if (display.detached || !route?.bundled) return;
    const pts = route.original;
    let indexed = false;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1],
        b = pts[i];
      if (Math.abs(a.y - b.y) < 1e-3) {
        const bucket = Math.floor(a.y / lineBucketSize);
        const entry: PlacedSegmentEntry = {
          display,
          min: Math.min(a.x, b.x) - 0.05,
          max: Math.max(a.x, b.x) + 0.05,
        };
        const list = placedHorizontal.get(bucket);
        if (list) list.push(entry);
        else placedHorizontal.set(bucket, [entry]);
        indexed = true;
      } else if (Math.abs(a.x - b.x) < 1e-3) {
        const bucket = Math.floor(a.x / lineBucketSize);
        const entry: PlacedSegmentEntry = {
          display,
          min: Math.min(a.y, b.y) - 0.05,
          max: Math.max(a.y, b.y) + 0.05,
        };
        const list = placedVertical.get(bucket);
        if (list) list.push(entry);
        else placedVertical.set(bucket, [entry]);
        indexed = true;
      } else {
        placedOther.add(display);
        indexed = true;
      }
    }
    if (!indexed) placedOther.add(display);
  };
  const candidatesAtPoint = (point: Position): LabelDisplay[] => {
    const seen = new Set<LabelDisplay>();
    const out: LabelDisplay[] = [];
    const add = (display: LabelDisplay) => {
      if (seen.has(display)) return;
      seen.add(display);
      out.push(display);
    };
    const hy = Math.floor(point.y / lineBucketSize);
    for (let offset = -1; offset <= 1; offset++) {
      const list = placedHorizontal.get(hy + offset);
      if (!list) continue;
      for (const entry of list)
        if (point.x >= entry.min && point.x <= entry.max) add(entry.display);
    }
    const vx = Math.floor(point.x / lineBucketSize);
    for (let offset = -1; offset <= 1; offset++) {
      const list = placedVertical.get(vx + offset);
      if (!list) continue;
      for (const entry of list)
        if (point.y >= entry.min && point.y <= entry.max) add(entry.display);
    }
    for (const display of placedOther) add(display);
    return out;
  };
  for (const [id, label] of sortedEntries) {
    if (result.has(id)) continue;
    if (label.detached) {
      result.set(id, {
        ...label,
        origin: project(
          routes.get(id)?.display ?? [],
          label.anchor ?? label.point,
        ).point,
        owner: id,
        members: [id],
        gapWidth: 0,
        gapHeight: 0,
      });
      continue;
    }
    const route = routes.get(id);
    const own = ownById.get(id)!;
    const members = [id];
    if (route?.bundled && (own.ux !== 0 || own.uy !== 0)) {
      const { prefix, bucket } = canonicalLineBucket(own.point, own.ux, own.uy);
      const base = `${label.text}\0${label.vertical ? 1 : 0}\0${prefix}:`;
      for (let offset = -1; offset <= 1; offset++) {
        const candidates = bundledByTextLine.get(`${base}${bucket + offset}`);
        if (!candidates) continue;
        for (const otherId of candidates) {
          if (otherId === id || result.has(otherId)) continue;
          const other = labels.get(otherId)!;
          const otherRoute = routes.get(otherId)!;
          const atOwn = project(otherRoute.original, own.point);
          const atOther = project(route.original, other.point);
          // Both anchors must belong to the same shared straight run. Crossing
          // connectors and labels on separate branches must never share ownership.
          if (
            atOwn.distance < 0.02 &&
            atOther.distance < 0.02 &&
            Math.abs(own.ux * atOwn.uy - own.uy * atOwn.ux) < 1e-6 &&
            Math.abs(own.ux * atOther.uy - own.uy * atOther.ux) < 1e-6
          )
            members.push(otherId);
        }
      }
    }
    const points = members.map(
      (member) => project(routes.get(member)?.display ?? [], own.point).point,
    );
    const display: LabelDisplay = {
      ...label,
      point: {
        x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
        y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
      },
      gapWidth:
        label.width +
        Math.max(...points.map((p) => p.x)) -
        Math.min(...points.map((p) => p.x)),
      gapHeight:
        label.height +
        Math.max(...points.map((p) => p.y)) -
        Math.min(...points.map((p) => p.y)),
      owner: id,
      members,
    };
    // Different names in the same bundle need separate readable positions.
    // Move only along the shared run and keep all positions display-only.
    const occupied = route?.bundled
      ? candidatesAtPoint(own.point).filter((previous) => {
          const previousRoute = routes.get(previous.owner);
          return (
            !!previousRoute &&
            project(previousRoute.original, own.point).distance < 0.02
          );
        })
      : [];
    const overlaps = (point: Position) =>
      occupied.some(
        (previous) =>
          Math.abs(point.x - previous.point.x) <
            (label.width + previous.width) / 2 + 4 &&
          Math.abs(point.y - previous.point.y) <
            (label.height + previous.height) / 2 + 4,
      );
    const origin = display.point;
    for (let step = 1; overlaps(display.point) && step <= 40; step++) {
      const distance =
        Math.ceil(step / 2) *
        (step % 2 ? 1 : -1) *
        (Math.abs(own.ux) * (label.width + 8) +
          Math.abs(own.uy) * (label.height + 8));
      const point = {
        x: origin.x + own.ux * distance,
        y: origin.y + own.uy * distance,
      };
      if (
        members.every(
          (member) =>
            project(routes.get(member)!.original, {
              x: own.point.x + own.ux * distance,
              y: own.point.y + own.uy * distance,
            }).distance < 0.02,
        ) &&
        !overlaps(point)
      )
        display.point = point;
    }
    for (const member of members) result.set(member, display);
    indexPlaced(display, route);
  }
  return result;
}

function createRegistry() {
  const routes = new Map<string, Route>();
  const labels = new Map<string, Label>();
  const listeners = new Set<() => void>();
  const edgeListeners = new Map<string, Set<() => void>>();
  let snapshot = connectionLabelDisplays(routes, labels);
  let queued = false;
  const flush = () => {
    queued = false;
    const prev = snapshot;
    const next = connectionLabelDisplays(routes, labels);
    const changedIds: string[] = [];
    for (const [id, display] of next) {
      const old = prev.get(id);
      if (equalLabelDisplay(old, display)) {
        next.set(id, old!);
      } else {
        changedIds.push(id);
      }
    }
    for (const id of prev.keys()) {
      if (!next.has(id)) changedIds.push(id);
    }
    if (changedIds.length === 0) return;
    snapshot = next;
    for (const id of changedIds) {
      const set = edgeListeners.get(id);
      if (set) for (const listener of set) listener();
    }
    for (const listener of listeners) listener();
  };
  const publish = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(flush);
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => snapshot,
    subscribeEdge(id: string, listener: () => void) {
      let set = edgeListeners.get(id);
      if (!set) {
        set = new Set();
        edgeListeners.set(id, set);
      }
      set.add(listener);
      return () => {
        set.delete(listener);
        if (set.size === 0) edgeListeners.delete(id);
      };
    },
    snapshotEdge: (id: string) => snapshot.get(id),
    route(id: string, route: Route) {
      routes.set(id, route);
      if (labels.size > 0) publish();
      return () => {
        routes.delete(id);
        if (labels.size > 0) publish();
      };
    },
    label(id: string, label: Label) {
      labels.set(id, label);
      publish();
      return () => {
        labels.delete(id);
        publish();
      };
    },
  };
}
const registries = new WeakMap<object, ReturnType<typeof createRegistry>>();
export function connectionLabelRegistry(canvas: object) {
  let registry = registries.get(canvas);
  if (!registry) {
    registry = createRegistry();
    registries.set(canvas, registry);
  }
  return registry;
}
