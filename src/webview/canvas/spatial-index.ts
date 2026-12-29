export interface Bounds2D {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SpatialEntry<T> {
  item: T;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const DEFAULT_NODE_SIZE = 16;

function compareByCenterX<T>(a: SpatialEntry<T>, b: SpatialEntry<T>) {
  return (
    a.minX + a.maxX - (b.minX + b.maxX) || a.minY + a.maxY - (b.minY + b.maxY)
  );
}

function compareByCenterY<T>(a: SpatialEntry<T>, b: SpatialEntry<T>) {
  return (
    a.minY + a.maxY - (b.minY + b.maxY) || a.minX + a.maxX - (b.minX + b.maxX)
  );
}

/**
 * Bulk-loaded packed 2D STR (Sort-Tile-Recursive) R-tree backed by typed arrays.
 * Pure data structure with no DOM, React, or VS Code dependencies.
 */
export class SpatialIndex<T> {
  readonly size: number;
  readonly rootBounds: Bounds2D | undefined;
  readonly estimatedBytes: number;

  private readonly boxes: Float64Array;
  private readonly items: T[];
  private readonly levelStarts: number[];
  private readonly nodeSize: number;
  private readonly rootIndex: number;
  private readonly topLevel: number;

  constructor(
    entries: readonly SpatialEntry<T>[],
    nodeSize = DEFAULT_NODE_SIZE,
  ) {
    const count = entries.length;
    this.size = count;
    this.nodeSize = Math.max(2, nodeSize);

    if (count === 0) {
      this.boxes = new Float64Array(0);
      this.items = [];
      this.levelStarts = [0];
      this.rootIndex = -1;
      this.topLevel = -1;
      this.rootBounds = undefined;
      this.estimatedBytes = 64;
      return;
    }

    // Copy and sort leaves using Sort-Tile-Recursive partitioning so nearby
    // items share parent nodes, even across negative or sparse coordinates.
    const sorted = entries.slice();
    if (count > this.nodeSize) {
      const leafGroups = Math.ceil(count / this.nodeSize);
      const slices = Math.ceil(Math.sqrt(leafGroups));
      const sliceCapacity = Math.ceil(leafGroups / slices) * this.nodeSize;
      sorted.sort(compareByCenterX);
      for (let start = 0; start < count; start += sliceCapacity) {
        const end = Math.min(count, start + sliceCapacity);
        const slice = sorted.slice(start, end).sort(compareByCenterY);
        for (let i = 0; i < slice.length; i++) sorted[start + i] = slice[i];
      }
    }

    // Precompute total node count across all levels.
    const levelStarts: number[] = [0];
    let levelCount = count;
    let totalNodes = count;
    while (levelCount > 1) {
      levelStarts.push(totalNodes);
      levelCount = Math.ceil(levelCount / this.nodeSize);
      totalNodes += levelCount;
    }
    levelStarts.push(totalNodes);

    const boxes = new Float64Array(totalNodes * 4);
    const items = new Array<T>(count);
    for (let i = 0; i < count; i++) {
      const entry = sorted[i];
      const offset = i * 4;
      boxes[offset] = entry.minX;
      boxes[offset + 1] = entry.minY;
      boxes[offset + 2] = entry.maxX;
      boxes[offset + 3] = entry.maxY;
      items[i] = entry.item;
    }

    // Build parent levels bottom-up.
    for (let level = 1; level < levelStarts.length - 1; level++) {
      const prevStart = levelStarts[level - 1];
      const prevEnd = levelStarts[level];
      const curStart = prevEnd;
      const curEnd = levelStarts[level + 1];
      for (let parent = curStart; parent < curEnd; parent++) {
        const firstChild = prevStart + (parent - curStart) * this.nodeSize;
        const lastChild = Math.min(prevEnd, firstChild + this.nodeSize);
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (let child = firstChild; child < lastChild; child++) {
          const co = child * 4;
          if (boxes[co] < minX) minX = boxes[co];
          if (boxes[co + 1] < minY) minY = boxes[co + 1];
          if (boxes[co + 2] > maxX) maxX = boxes[co + 2];
          if (boxes[co + 3] > maxY) maxY = boxes[co + 3];
        }
        const po = parent * 4;
        boxes[po] = minX;
        boxes[po + 1] = minY;
        boxes[po + 2] = maxX;
        boxes[po + 3] = maxY;
      }
    }

    this.boxes = boxes;
    this.items = items;
    this.levelStarts = levelStarts;
    this.rootIndex = totalNodes - 1;
    this.topLevel = levelStarts.length - 2;

    const ro = this.rootIndex * 4;
    this.rootBounds = {
      left: boxes[ro],
      top: boxes[ro + 1],
      right: boxes[ro + 2],
      bottom: boxes[ro + 3],
    };
    this.estimatedBytes =
      boxes.byteLength + levelStarts.length * 8 + count * 16 + 128;
  }

  /** O(1) check whether every indexed entry falls completely within `box`. */
  enclosesAll(box: Bounds2D): boolean {
    const root = this.rootBounds;
    if (!root) return true;
    return (
      root.left >= box.left &&
      root.right <= box.right &&
      root.top >= box.top &&
      root.bottom <= box.bottom
    );
  }

  /** Visit all items whose bounding box inclusively overlaps `box`. */
  forEachInBox(box: Bounds2D, visit: (item: T) => void): void {
    if (this.size === 0) return;
    const { boxes, items, levelStarts, nodeSize } = this;
    const { left, top, right, bottom } = box;
    const ro = this.rootIndex * 4;
    if (
      boxes[ro + 2] < left ||
      boxes[ro] > right ||
      boxes[ro + 3] < top ||
      boxes[ro + 1] > bottom
    )
      return;

    const nodeStack: number[] = [this.rootIndex];
    const levelStack: number[] = [this.topLevel];
    while (nodeStack.length > 0) {
      const node = nodeStack.pop()!;
      const level = levelStack.pop()!;
      if (level === 0) {
        visit(items[node]);
        continue;
      }
      const prevStart = levelStarts[level - 1];
      const prevEnd = levelStarts[level];
      const firstChild = prevStart + (node - prevEnd) * nodeSize;
      const lastChild = Math.min(prevEnd, firstChild + nodeSize);
      const childLevel = level - 1;
      for (let child = firstChild; child < lastChild; child++) {
        const co = child * 4;
        if (
          boxes[co + 2] >= left &&
          boxes[co] <= right &&
          boxes[co + 3] >= top &&
          boxes[co + 1] <= bottom
        ) {
          nodeStack.push(child);
          levelStack.push(childLevel);
        }
      }
    }
  }

  /** Return all items whose bounding box inclusively overlaps `box`. */
  queryBox(box: Bounds2D): T[] {
    const result: T[] = [];
    this.forEachInBox(box, (item) => result.push(item));
    return result;
  }

  /** Return all items whose bounding box contains `(x, y)` inclusively. */
  queryPoint(x: number, y: number): T[] {
    return this.queryBox({ left: x, top: y, right: x, bottom: y });
  }

  /** Return all items whose bounding box lies completely inside `box`. */
  queryEnclosed(box: Bounds2D): T[] {
    if (this.size === 0) return [];
    const { boxes, items, levelStarts, nodeSize } = this;
    const { left, top, right, bottom } = box;
    const ro = this.rootIndex * 4;
    if (
      boxes[ro + 2] < left ||
      boxes[ro] > right ||
      boxes[ro + 3] < top ||
      boxes[ro + 1] > bottom
    )
      return [];

    const result: T[] = [];
    const nodeStack: number[] = [this.rootIndex];
    const levelStack: number[] = [this.topLevel];
    while (nodeStack.length > 0) {
      const node = nodeStack.pop()!;
      const level = levelStack.pop()!;
      if (level === 0) {
        const o = node * 4;
        if (
          boxes[o] >= left &&
          boxes[o + 1] >= top &&
          boxes[o + 2] <= right &&
          boxes[o + 3] <= bottom
        )
          result.push(items[node]);
        continue;
      }
      const prevStart = levelStarts[level - 1];
      const prevEnd = levelStarts[level];
      const firstChild = prevStart + (node - prevEnd) * nodeSize;
      const lastChild = Math.min(prevEnd, firstChild + nodeSize);
      const childLevel = level - 1;
      for (let child = firstChild; child < lastChild; child++) {
        const co = child * 4;
        if (
          boxes[co + 2] >= left &&
          boxes[co] <= right &&
          boxes[co + 3] >= top &&
          boxes[co + 1] <= bottom
        ) {
          nodeStack.push(child);
          levelStack.push(childLevel);
        }
      }
    }
    return result;
  }
}

export interface IntervalEntry<T> {
  item: T;
  start: number;
  end: number;
}

/**
 * Static 1D segment tree over start-sorted intervals supporting exact open
 * overlap queries (`Math.min(aEnd, bEnd) > Math.max(aStart, bStart)`) in
 * O(log N + K).
 */
export class IntervalIndex<T> {
  readonly size: number;
  readonly estimatedBytes: number;

  private readonly starts: Float64Array;
  private readonly ends: Float64Array;
  private readonly treeMaxEnd: Float64Array;
  private readonly items: T[];
  private readonly leafCount: number;

  constructor(entries: readonly IntervalEntry<T>[]) {
    // Only strictly positive-length intervals can have open overlap.
    const valid = entries.filter((entry) => entry.end > entry.start);
    valid.sort((a, b) => a.start - b.start || a.end - b.end);

    const count = valid.length;
    this.size = count;
    if (count === 0) {
      this.starts = new Float64Array(0);
      this.ends = new Float64Array(0);
      this.treeMaxEnd = new Float64Array(0);
      this.items = [];
      this.leafCount = 0;
      this.estimatedBytes = 64;
      return;
    }

    let leafCount = 1;
    while (leafCount < count) leafCount <<= 1;

    const starts = new Float64Array(count);
    const ends = new Float64Array(count);
    const items = new Array<T>(count);
    const treeMaxEnd = new Float64Array(leafCount * 2);
    treeMaxEnd.fill(-Infinity);

    for (let i = 0; i < count; i++) {
      const entry = valid[i];
      starts[i] = entry.start;
      ends[i] = entry.end;
      items[i] = entry.item;
      treeMaxEnd[leafCount + i] = entry.end;
    }
    for (let i = leafCount - 1; i >= 1; i--) {
      const left = treeMaxEnd[i << 1];
      const right = treeMaxEnd[(i << 1) | 1];
      treeMaxEnd[i] = left > right ? left : right;
    }

    this.starts = starts;
    this.ends = ends;
    this.treeMaxEnd = treeMaxEnd;
    this.items = items;
    this.leafCount = leafCount;
    this.estimatedBytes =
      starts.byteLength +
      ends.byteLength +
      treeMaxEnd.byteLength +
      count * 16 +
      96;
  }

  /**
   * Visit all intervals strictly overlapping `(qStart, qEnd)`, i.e.
   * `Math.min(entry.end, qEnd) > Math.max(entry.start, qStart)`.
   */
  queryOpenOverlap(
    qStart: number,
    qEnd: number,
    visit: (item: T) => void,
  ): void {
    if (this.size === 0 || qStart >= qEnd) return;
    const { starts, ends, treeMaxEnd, items, leafCount } = this;

    // Upper bound on start index: only entries with starts[i] < qEnd qualify.
    let lo = 0;
    let hi = this.size;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] < qEnd) lo = mid + 1;
      else hi = mid;
    }
    const limit = lo;
    if (limit === 0 || treeMaxEnd[1] <= qStart) return;

    const nodeStack: number[] = [1];
    const startStack: number[] = [0];
    const endStack: number[] = [leafCount - 1];
    while (nodeStack.length > 0) {
      const node = nodeStack.pop()!;
      const segStart = startStack.pop()!;
      const segEnd = endStack.pop()!;
      if (segStart >= limit || treeMaxEnd[node] <= qStart) continue;
      if (segStart === segEnd) {
        if (ends[segStart] > qStart && starts[segStart] < qEnd)
          visit(items[segStart]);
        continue;
      }
      const mid = (segStart + segEnd) >> 1;
      const right = (node << 1) | 1;
      const left = node << 1;
      if (mid + 1 < limit && treeMaxEnd[right] > qStart) {
        nodeStack.push(right);
        startStack.push(mid + 1);
        endStack.push(segEnd);
      }
      if (treeMaxEnd[left] > qStart) {
        nodeStack.push(left);
        startStack.push(segStart);
        endStack.push(mid);
      }
    }
  }
}
