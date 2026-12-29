/** Geometry used only by the display bundler, independent of saved routing. */
export type LaneSegment = {
  id: string;
  a: { x: number; y: number };
  b: { x: number; y: number };
  ux: number;
  uy: number;
  line: number;
  low: number;
  high: number;
};
const epsilon = 1e-6;
const penalties = { crossing: 100, spacingChange: 12, gap: 6 };

type Run<T> = {
  members: T[];
  references: T[];
  offsets: Map<T, number>;
  partial: boolean;
  span: number;
  bends: Bend<T>[];
  preferences: { a: T; b: T; order: number }[];
  shift?: number;
};
type Bend<T> = {
  first: Run<T>;
  second: Run<T>;
  members: { from: T; to: T }[];
  sign: number;
};

export const overlappingLanes = (a: LaneSegment, b: LaneSegment) =>
  a.id !== b.id &&
  Math.abs(a.ux - b.ux) < epsilon &&
  Math.abs(a.uy - b.uy) < epsilon &&
  Math.abs(a.line - b.line) < epsilon &&
  Math.min(a.high, b.high) - Math.max(a.low, b.low) > epsilon;

function reserve<T extends LaneSegment>(run: Run<T>, width: number) {
  const slots = new Map<T, number>();
  for (let i = 0; i < run.members.length; i++) {
    const member = run.members[i];
    let slot = 0;
    for (let j = 0; j < i; j++) {
      const previous = run.members[j];
      // All members in a run are already collinear on the same line.
      if (
        member.id !== previous.id &&
        Math.min(member.high, previous.high) -
          Math.max(member.low, previous.low) >
          epsilon
      )
        slot = Math.max(slot, slots.get(previous)! + width);
    }
    slots.set(member, slot);
  }
  // Keep the longest continuing lanes centred; disjoint branches reuse slots.
  const references = run.references.map((member) => slots.get(member)!);
  const origin = (Math.min(...references) + Math.max(...references)) / 2;
  return new Map([...slots].map(([member, slot]) => [member, slot - origin]));
}

/** Weighted penalties, in lane-width units. Crossings dominate cosmetic gaps,
 * but every incident bend participates, including later turns and cycles. */
function runPenalty<T>(run: Run<T>) {
  let cost = 0;
  for (const { a, b, order } of run.preferences)
    if ((run.offsets.get(a)! - run.offsets.get(b)!) * order < 0)
      cost += penalties.crossing;
  return cost;
}
function bendPenalty<T>(bend: Bend<T>, width: number) {
  const offsets = bend.members.map(({ from, to }) => ({
    first: bend.first.offsets.get(from)! / width,
    second: (bend.second.offsets.get(to)! * bend.sign) / width,
  }));
  let cost = 0;
  for (let i = 0; i < offsets.length; i++) {
    for (let j = 0; j < i; j++) {
      const first = offsets[i].first - offsets[j].first;
      const second = offsets[i].second - offsets[j].second;
      if (first * second < 0) cost += penalties.crossing;
      cost +=
        penalties.spacingChange * Math.abs(Math.abs(first) - Math.abs(second));
    }
  }
  // Reward the whole turning group being contiguous on BOTH legs. Looking only
  // at pair order misses an unrelated line sitting between shared neighbours.
  for (const side of ['first', 'second'] as const) {
    const values = offsets.map((offset) => offset[side]);
    cost +=
      penalties.gap *
      (Math.max(...values) - Math.min(...values) - (values.length - 1));
  }
  return cost;
}

function improveOrders<T extends LaneSegment>(
  runs: Run<T>[],
  width: number,
  preference: (a: T, b: T) => number,
) {
  // Bound work during live dragging. Small connected bundles get several sweeps;
  // huge components retain a valid deterministic ordering if the budget runs out.
  let budget = 2_000_000;
  const pending = new Set(runs);
  for (const root of runs) {
    if (!pending.delete(root) || !root.bends.length) continue;
    const component = [root];
    const bends = new Set<Bend<T>>();
    for (let i = 0; i < component.length; i++) {
      for (const bend of component[i].bends) {
        bends.add(bend);
        const next = bend.first === component[i] ? bend.second : bend.first;
        if (pending.delete(next)) component.push(next);
      }
    }
    // Skip mega-corridors where pairwise preferences alone exceed the search budget.
    const pairEstimate = component.reduce(
      (n, run) => n + (run.members.length * (run.members.length - 1)) / 2,
      0,
    );
    if (pairEstimate > 20_000) continue;
    for (const run of component) {
      const { members } = run;
      for (let i = 0; i < members.length; i++) {
        for (let j = 0; j < i; j++) {
          const a = members[i],
            b = members[j];
          if (!overlappingLanes(a, b)) continue;
          const order = preference(a, b);
          if (order) run.preferences.push({ a, b, order });
        }
      }
    }
    const effort =
      component.reduce((n, run) => n + run.preferences.length, 1) +
      [...bends].reduce((n, bend) => n + bend.members.length ** 2, 0);
    const score = () =>
      component.reduce((n, run) => n + runPenalty(run), 0) +
      [...bends].reduce((n, bend) => n + bendPenalty(bend, width), 0);
    let best = score();
    if (best <= epsilon) continue;
    search: for (let pass = 0; pass < 6 && budget >= effort; pass++) {
      let improved = false;
      for (const run of component) {
        // Insertion can collect a whole turning group, unlike adjacent swaps
        // which may have to pass through an equally scored intermediate state.
        for (let from = 0; from < run.members.length; from++) {
          for (let to = 0; to < run.members.length; to++) {
            if (from === to || budget < effort) continue;
            const original = new Map<
              Run<T>,
              { members: T[]; offsets: Map<T, number> }
            >();
            const setOrder = (target: Run<T>, members: T[]) => {
              if (!original.has(target))
                original.set(target, {
                  members: target.members,
                  offsets: target.offsets,
                });
              target.members = members;
              target.offsets = reserve(target, width);
            };
            const restore = () => {
              for (const [target, state] of original)
                Object.assign(target, state);
            };
            const members = [...run.members];
            members.splice(to, 0, members.splice(from, 1)[0]);
            setOrder(run, members);
            budget -= effort;
            let next = score();
            if (next >= best - epsilon && budget >= effort) {
              // Also try carrying the proposal around connected bends. This can
              // improve two turns together without temporarily introducing a
              // crossing at the boundary of a single-section change.
              const visited = new Set([run]);
              const queue = [run];
              for (let i = 0; i < queue.length; i++) {
                const source = queue[i];
                for (const bend of source.bends) {
                  const forward = bend.first === source;
                  const target = forward ? bend.second : bend.first;
                  if (visited.has(target)) continue;
                  visited.add(target);
                  const peers = new Map(
                    bend.members.map(({ from, to }) =>
                      forward ? [from, to] : [to, from],
                    ),
                  );
                  const ordered = source.members
                    .filter((member) => peers.has(member))
                    .map((member) => peers.get(member)!);
                  if (bend.sign < 0) ordered.reverse();
                  const shared = new Set(ordered);
                  let index = 0;
                  setOrder(
                    target,
                    target.members.map((member) =>
                      shared.has(member) ? ordered[index++] : member,
                    ),
                  );
                  queue.push(target);
                }
              }
              budget -= effort;
              next = score();
            }
            if (next < best - epsilon) {
              best = next;
              improved = true;
              if (best <= epsilon) break search;
            } else restore();
          }
        }
      }
      if (!improved) break;
    }
  }
}

/** Reserve lanes for whole straight segments, then coordinate their order across
 * shared bends. Keep stable-ID tie breakers separate from scored geometric
 * preferences so arbitrary IDs cannot outweigh a clearer shared path. */
export function connectionLaneOffsets<T extends LaneSegment>(
  segments: readonly T[],
  byId: ReadonlyMap<string, T[]>,
  compare: (a: T, b: T) => number,
  width: number,
  preference: (a: T, b: T) => number,
): Map<T, number> {
  const runs: Run<T>[] = [];
  const owners = new Map<T, Run<T>>();
  // Partition by direction, collinear line coordinate, and overlapping interval
  // so connected-component discovery avoids scanning unrelated segments.
  const angled = segments
    .map((segment) => ({ segment, angle: Math.atan2(segment.uy, segment.ux) }))
    .sort(
      (a, b) =>
        a.angle - b.angle ||
        a.segment.line - b.segment.line ||
        a.segment.low - b.segment.low,
    );
  const angleClusters: T[][] = [];
  for (let i = 0; i < angled.length; i++) {
    const entry = angled[i];
    if (i === 0 || entry.angle - angled[i - 1].angle > 1e-4)
      angleClusters.push([entry.segment]);
    else angleClusters[angleClusters.length - 1].push(entry.segment);
  }
  const intervalClusters: T[][] = [];
  for (const angleGroup of angleClusters) {
    if (angleGroup.length < 2) continue;
    angleGroup.sort((a, b) => a.line - b.line || a.low - b.low);
    let lineStart = 0;
    for (let i = 1; i <= angleGroup.length; i++) {
      if (
        i < angleGroup.length &&
        angleGroup[i].line - angleGroup[i - 1].line <= epsilon
      )
        continue;
      if (i - lineStart >= 2) {
        const lineGroup = angleGroup.slice(lineStart, i);
        lineGroup.sort((a, b) => a.low - b.low || a.high - b.high);
        let clusterStart = 0;
        let maxHigh = lineGroup[0].high;
        for (let j = 1; j <= lineGroup.length; j++) {
          if (j < lineGroup.length && lineGroup[j].low < maxHigh - epsilon) {
            if (lineGroup[j].high > maxHigh) maxHigh = lineGroup[j].high;
            continue;
          }
          if (j - clusterStart >= 2)
            intervalClusters.push(lineGroup.slice(clusterStart, j));
          if (j < lineGroup.length) {
            clusterStart = j;
            maxHigh = lineGroup[j].high;
          }
        }
      }
      lineStart = i;
    }
  }
  for (const cluster of intervalClusters) {
    const pending = new Set(cluster);
    for (const seed of cluster) {
      if (!pending.delete(seed)) continue;
      const members = [seed];
      for (let i = 0; i < members.length; i++) {
        for (const candidate of pending) {
          if (overlappingLanes(members[i], candidate)) {
            pending.delete(candidate);
            members.push(candidate);
          }
        }
      }
      if (members.length === 1) continue;
      members.sort((a, b) => a.id.localeCompare(b.id)).sort(compare);
      const anchor = [...members].sort(
        (a, b) =>
          b.high - b.low - (a.high - a.low) ||
          a.low - b.low ||
          a.id.localeCompare(b.id),
      )[0];
      const references = members.filter(
        (member) =>
          Math.abs(member.low - anchor.low) < epsilon &&
          Math.abs(member.high - anchor.high) < epsilon,
      );
      const run: Run<T> = {
        members,
        references,
        partial: references.length !== members.length,
        span: anchor.high - anchor.low,
        bends: [],
        preferences: [],
        offsets: new Map(),
      };
      run.offsets = reserve(run, width);
      runs.push(run);
      for (const member of members) owners.set(member, run);
    }
  }
  // Stable geometric root order preserves through references and makes the
  // result independent of document insertion order and connection direction.
  runs.sort(
    (a, b) =>
      Number(b.partial) - Number(a.partial) ||
      // At a split, anchor the shared trunk before either smaller branch.
      // Partial runs still take precedence to preserve continuing through lanes.
      b.members.length - a.members.length ||
      b.span - a.span ||
      Math.min(a.members[0].a.x, a.members[0].b.x) -
        Math.min(b.members[0].a.x, b.members[0].b.x) ||
      Math.min(a.members[0].a.y, a.members[0].b.y) -
        Math.min(b.members[0].a.y, b.members[0].b.y) ||
      a.members[0].ux - b.members[0].ux ||
      a.members[0].uy - b.members[0].uy ||
      a.members[0].id.localeCompare(b.members[0].id),
  );
  const indices = new Map(runs.map((run, i) => [run, i]));
  const direction = (segment: T) =>
    Math.sign(
      (segment.b.x - segment.a.x) * segment.ux +
        (segment.b.y - segment.a.y) * segment.uy,
    );
  const families = new Map<string, Bend<T>>();
  for (const own of byId.values()) {
    for (let i = 1; i < own.length; i++) {
      let from = own[i - 1],
        to = own[i];
      let first = owners.get(from),
        second = owners.get(to);
      if (!first || !second || first === second) continue;
      const point = from.b;
      let firstRay = -direction(from),
        secondRay = direction(to);
      if (indices.get(first)! > indices.get(second)!) {
        [first, second] = [second, first];
        [from, to] = [to, from];
        [firstRay, secondRay] = [secondRay, firstRay];
      }
      // Different turns at a four-way junction can share both straight runs.
      // Group by the actual rays, so left-to-up never couples to right-to-down.
      const key = `${indices.get(first)},${indices.get(second)},${point.x},${point.y},${firstRay},${secondRay}`;
      const bend = families.get(key) ?? {
        first,
        second,
        members: [],
        sign: direction(from) * direction(to),
      };
      bend.members.push({ from, to });
      families.set(key, bend);
    }
  }
  for (const [, bend] of [...families].sort(([a], [b]) => a.localeCompare(b))) {
    if (bend.members.length < 2) continue;
    // A repeated visit by one route is not a shared bend between connections.
    if (
      new Set(bend.members.map(({ from }) => from.id)).size !==
      bend.members.length
    )
      continue;
    bend.members.sort((a, b) => a.from.id.localeCompare(b.from.id));
    bend.first.bends.push(bend);
    bend.second.bends.push(bend);
  }
  for (const run of runs)
    run.bends.sort((a, b) => b.members.length - a.members.length);
  improveOrders(runs, width, preference);
  for (const root of runs) {
    if (root.shift !== undefined) continue;
    root.shift = 0;
    const queue = [root];
    for (let i = 0; i < queue.length; i++) {
      const run = queue[i];
      for (const bend of run.bends) {
        const forward = bend.first === run;
        const next = forward ? bend.second : bend.first;
        if (next.shift !== undefined) continue;
        const shifts = bend.members
          .map(({ from, to }) => {
            const a = forward ? from : to,
              b = forward ? to : from;
            return (
              (run.offsets.get(a)! + run.shift!) * bend.sign -
              next.offsets.get(b)!
            );
          })
          .sort((a, b) => a - b);
        // Median alignment minimizes total displacement when constraints conflict.
        next.shift = shifts[Math.floor(shifts.length / 2)];
        queue.push(next);
      }
    }
  }
  return new Map(
    runs.flatMap((run) =>
      [...run.offsets].map(
        ([segment, offset]) => [segment, offset + run.shift!] as const,
      ),
    ),
  );
}
