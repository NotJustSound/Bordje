import { IntervalIndex } from './spatial-index';

export const gridSize = 20;
const alignmentDistance = 6;

export interface SnapRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  kind?: string;
}
export interface AlignmentGuide {
  axis: 'x' | 'y';
  position: number;
  from: number;
  to: number;
  /** Edge-to-edge gap along axis; ordinary guides run across axis. */
  distance?: number;
}

export interface ResizeParams {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ResizeSnapResult {
  geometry: ResizeParams;
  guides: AlignmentGuide[];
}

interface OrderedSnapRect {
  rect: SnapRect;
  order: number;
}

interface SnapScalarEntry {
  value: number;
  order: number;
  rect: SnapRect;
}

interface SnapAnchorEntry {
  value: number;
  order: number;
  kind: 0 | 1 | 2;
  rect: SnapRect;
}

export interface SnapIndex {
  readonly count: number;
  readonly estimatedBytes: number;
  readonly centres: {
    readonly x: readonly SnapScalarEntry[];
    readonly y: readonly SnapScalarEntry[];
  };
  readonly anchors: {
    readonly x: readonly SnapAnchorEntry[];
    readonly y: readonly SnapAnchorEntry[];
  };
  readonly sizes: {
    readonly x: readonly SnapScalarEntry[];
    readonly y: readonly SnapScalarEntry[];
  };
  readonly crossIntervals: {
    readonly x: IntervalIndex<OrderedSnapRect>;
    readonly y: IntervalIndex<OrderedSnapRect>;
  };
}

function compareScalar(a: SnapScalarEntry, b: SnapScalarEntry) {
  return a.value - b.value || a.order - b.order;
}

function compareAnchor(a: SnapAnchorEntry, b: SnapAnchorEntry) {
  return a.value - b.value || a.order - b.order || a.kind - b.kind;
}

function lowerBoundValue(
  entries: readonly { value: number }[],
  target: number,
): number {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (entries[mid].value < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function rangeEpsilon(value: number, tolerance: number): number {
  return Math.max(1e-9, Math.max(Math.abs(value), Math.abs(tolerance)) * 1e-12);
}

/** Build axis-sorted anchor/size arrays and cross-axis interval trees. */
export function buildSnapIndex(objects: readonly SnapRect[]): SnapIndex {
  const count = objects.length;
  const centresX = new Array<SnapScalarEntry>(count);
  const centresY = new Array<SnapScalarEntry>(count);
  const sizesX = new Array<SnapScalarEntry>(count);
  const sizesY = new Array<SnapScalarEntry>(count);
  const anchorsX = new Array<SnapAnchorEntry>(count * 3);
  const anchorsY = new Array<SnapAnchorEntry>(count * 3);
  const crossX: { item: OrderedSnapRect; start: number; end: number }[] = [];
  const crossY: { item: OrderedSnapRect; start: number; end: number }[] = [];

  for (let order = 0; order < count; order++) {
    const rect = objects[order];
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    centresX[order] = { value: cx, order, rect };
    centresY[order] = { value: cy, order, rect };
    sizesX[order] = { value: rect.width, order, rect };
    sizesY[order] = { value: rect.height, order, rect };

    const base = order * 3;
    anchorsX[base] = { value: rect.x, order, kind: 0, rect };
    anchorsX[base + 1] = { value: cx, order, kind: 1, rect };
    anchorsX[base + 2] = { value: rect.x + rect.width, order, kind: 2, rect };
    anchorsY[base] = { value: rect.y, order, kind: 0, rect };
    anchorsY[base + 1] = { value: cy, order, kind: 1, rect };
    anchorsY[base + 2] = { value: rect.y + rect.height, order, kind: 2, rect };

    if (rect.kind !== 'group') {
      const ordered: OrderedSnapRect = { rect, order };
      crossX.push({ item: ordered, start: rect.y, end: rect.y + rect.height });
      crossY.push({ item: ordered, start: rect.x, end: rect.x + rect.width });
    }
  }

  centresX.sort(compareScalar);
  centresY.sort(compareScalar);
  sizesX.sort(compareScalar);
  sizesY.sort(compareScalar);
  anchorsX.sort(compareAnchor);
  anchorsY.sort(compareAnchor);

  const crossIntervalsX = new IntervalIndex(crossX);
  const crossIntervalsY = new IntervalIndex(crossY);
  const estimatedBytes =
    count * (4 * 32 + 6 * 40) +
    crossIntervalsX.estimatedBytes +
    crossIntervalsY.estimatedBytes +
    256;

  return {
    count,
    estimatedBytes,
    centres: { x: centresX, y: centresY },
    anchors: { x: anchorsX, y: anchorsY },
    sizes: { x: sizesX, y: sizesY },
    crossIntervals: { x: crossIntervalsX, y: crossIntervalsY },
  };
}

function appendEqualSpacingGuidesForRow(
  guides: AlignmentGuide[],
  axis: 'x' | 'y',
  row: SnapRect[],
  moving: SnapRect,
): void {
  const size = axis === 'x' ? 'width' : 'height';
  const cross = axis === 'x' ? 'y' : 'x';
  const crossSize = axis === 'x' ? 'height' : 'width';
  const index = row.indexOf(moving);
  for (let i = Math.max(0, index - 2); i <= index && i + 2 < row.length; i++) {
    const [a, b, c] = row.slice(i, i + 3);
    const start = Math.max(a[cross], b[cross], c[cross]);
    const end = Math.min(
      a[cross] + a[crossSize],
      b[cross] + b[crossSize],
      c[cross] + c[crossSize],
    );
    const gap = b[axis] - a[axis] - a[size];
    const nextGap = c[axis] - b[axis] - b[size];
    // Measure visible neighbouring edges, never overlaps or unrelated rows.
    if (end <= start || gap <= 0 || Math.abs(gap - nextGap) > 0.001) continue;
    for (const [left, right] of [
      [a, b],
      [b, c],
    ]) {
      const guide: AlignmentGuide = {
        axis,
        position: (start + end) / 2,
        from: left[axis] + left[size],
        to: right[axis],
        distance: gap,
      };
      if (
        !guides.some(
          (existing) =>
            existing.axis === guide.axis &&
            existing.from === guide.from &&
            existing.to === guide.to &&
            existing.position === guide.position,
        )
      )
        guides.push(guide);
    }
  }
}

/** Snap a selection as one rectangle using prebuilt axis/interval indexes. */
export function snapDragIndexed(
  moving: SnapRect[],
  index: SnapIndex,
  zoom: number,
  spacing: number | false = gridSize,
  excludeIds?: ReadonlySet<string>,
): { offset: { x: number; y: number }; guides: AlignmentGuide[] } {
  if (!moving.length) return { offset: { x: 0, y: 0 }, guides: [] };
  const bounds = {
    x: Math.min(...moving.map((r) => r.x)),
    y: Math.min(...moving.map((r) => r.y)),
    right: Math.max(...moving.map((r) => r.x + r.width)),
    bottom: Math.max(...moving.map((r) => r.y + r.height)),
  };
  const movingIds = new Set(moving.map((r) => r.id));
  const isExcluded = (id: string) =>
    movingIds.has(id) || (excludeIds !== undefined && excludeIds.has(id));

  const offset = {
    x:
      spacing === false
        ? 0
        : Math.round(bounds.x / spacing) * spacing - bounds.x,
    y:
      spacing === false
        ? 0
        : Math.round(bounds.y / spacing) * spacing - bounds.y,
  };
  const matches: Partial<
    Record<'x' | 'y', { target: SnapRect; position: number }>
  > = {};
  const initialDistance = alignmentDistance / zoom;

  for (const axis of ['x', 'y'] as const) {
    const end = axis === 'x' ? bounds.right : bounds.bottom;
    const anchors = [bounds[axis], (bounds[axis] + end) / 2, end] as const;

    // Prefer centre-to-centre alignment; break exact ties by higher order.
    let bestDistance = initialDistance;
    let bestOrder = -1;
    let bestCentre: { target: SnapRect; position: number } | undefined;
    const centreEntries = index.centres[axis];
    const centreEps = rangeEpsilon(anchors[1], bestDistance);
    for (
      let i = lowerBoundValue(
        centreEntries,
        anchors[1] - bestDistance - centreEps,
      );
      i < centreEntries.length;
      i++
    ) {
      const entry = centreEntries[i];
      if (entry.value > anchors[1] + bestDistance + centreEps) break;
      if (isExcluded(entry.rect.id)) continue;
      const delta = entry.value - anchors[1];
      const absDelta = Math.abs(delta);
      if (
        absDelta < bestDistance ||
        (absDelta === bestDistance && entry.order > bestOrder)
      ) {
        bestDistance = absDelta;
        bestOrder = entry.order;
        offset[axis] = delta;
        bestCentre = { target: entry.rect, position: entry.value };
      }
    }
    if (bestCentre) {
      matches[axis] = bestCentre;
      continue;
    }

    // Edge/centre alignment fallback; break ties by higher (order, kind, anchorIdx).
    const anchorEntries = index.anchors[axis];
    let bestKind = -1;
    let bestAnchorIdx = -1;
    let bestMatch: { target: SnapRect; position: number } | undefined;
    for (let anchorIdx = 0; anchorIdx < 3; anchorIdx++) {
      const anchor = anchors[anchorIdx];
      const eps = rangeEpsilon(anchor, bestDistance);
      const upper = anchor + bestDistance + eps;
      for (
        let i = lowerBoundValue(anchorEntries, anchor - bestDistance - eps);
        i < anchorEntries.length;
        i++
      ) {
        const entry = anchorEntries[i];
        if (entry.value > upper) break;
        if (isExcluded(entry.rect.id)) continue;
        const delta = entry.value - anchor;
        const absDelta = Math.abs(delta);
        if (absDelta > bestDistance) continue;
        if (
          absDelta < bestDistance ||
          entry.order > bestOrder ||
          (entry.order === bestOrder &&
            (entry.kind > bestKind ||
              (entry.kind === bestKind && anchorIdx > bestAnchorIdx)))
        ) {
          bestDistance = absDelta;
          bestOrder = entry.order;
          bestKind = entry.kind;
          bestAnchorIdx = anchorIdx;
          offset[axis] = delta;
          bestMatch = { target: entry.rect, position: entry.value };
        }
      }
    }
    if (bestMatch) matches[axis] = bestMatch;
  }

  const guides: AlignmentGuide[] = [];
  for (const axis of ['x', 'y'] as const) {
    const match = matches[axis];
    if (!match) continue;
    const cross = axis === 'x' ? 'y' : 'x';
    const size = axis === 'x' ? 'height' : 'width';
    const end = axis === 'x' ? bounds.bottom : bounds.right;
    guides.push({
      axis,
      position: match.position,
      from: Math.min(bounds[cross] + offset[cross], match.target[cross]),
      to: Math.max(
        end + offset[cross],
        match.target[cross] + match.target[size],
      ),
    });
  }

  const snapped: SnapRect = {
    id: '',
    x: bounds.x + offset.x,
    y: bounds.y + offset.y,
    width: bounds.right - bounds.x,
    height: bounds.bottom - bounds.y,
  };
  for (const axis of ['x', 'y'] as const) {
    const cross = axis === 'x' ? 'y' : 'x';
    const crossSize = axis === 'x' ? 'height' : 'width';
    const candidates: OrderedSnapRect[] = [{ rect: snapped, order: -1 }];
    index.crossIntervals[axis].queryOpenOverlap(
      snapped[cross],
      snapped[cross] + snapped[crossSize],
      (entry) => {
        if (!isExcluded(entry.rect.id)) candidates.push(entry);
      },
    );
    if (candidates.length < 3) continue;
    candidates.sort((a, b) => a.rect[axis] - b.rect[axis] || a.order - b.order);
    appendEqualSpacingGuidesForRow(
      guides,
      axis,
      candidates.map((entry) => entry.rect),
      snapped,
    );
  }
  return { offset, guides };
}

/** Snap the active resize edge using prebuilt axis-sorted size/anchor indexes. */
export function snapResizeIndexed(
  rect: ResizeParams,
  direction: number[],
  index: SnapIndex,
  zoom: number,
  spacing: number | false = gridSize,
  minimum: { width: number; height: number } = { width: 40, height: 40 },
  excludeIds?: ReadonlySet<string>,
): ResizeSnapResult {
  const geometry = { ...rect };
  const guides: AlignmentGuide[] = [];
  const tolerance = alignmentDistance / zoom;

  for (const axis of ['x', 'y'] as const) {
    const dirIndex = axis === 'x' ? 0 : 1;
    if (!direction[dirIndex]) continue;
    const sizeKey = axis === 'x' ? 'width' : 'height';
    const cross = axis === 'x' ? 'y' : 'x';
    const crossSize = axis === 'x' ? 'height' : 'width';
    const size = rect[sizeKey];
    const sign = direction[dirIndex] > 0 ? 1 : -1;
    const fixed = sign > 0 ? rect[axis] : rect[axis] + size;
    const edge = sign > 0 ? rect[axis] + size : rect[axis];
    const snappedEdge =
      spacing === false ? edge : Math.round(edge / spacing) * spacing;
    const minimumSize = minimum[sizeKey];

    let best:
      | {
          size: number;
          distance: number;
          position: number;
          target: SnapRect;
          guide: boolean;
          order: number;
          kind: number;
        }
      | undefined;
    const consider = (
      candidateSize: number,
      position: number,
      target: SnapRect,
      guide: boolean,
      order: number,
      kind: number,
    ) => {
      if (candidateSize < minimumSize) return;
      const distance = Math.abs(candidateSize - size);
      if (distance > tolerance) return;
      if (
        !best ||
        distance < best.distance ||
        (distance === best.distance &&
          (guide !== best.guide
            ? guide
            : order < best.order || (order === best.order && kind < best.kind)))
      )
        best = {
          size: candidateSize,
          distance,
          position,
          target,
          guide,
          order,
          kind,
        };
    };

    const minAllowed = Math.max(minimumSize, size - tolerance);
    const maxAllowed = size + tolerance;

    const sizeEntries = index.sizes[axis];
    const sizeEps = rangeEpsilon(size, tolerance);
    for (
      let i = lowerBoundValue(sizeEntries, minAllowed - sizeEps);
      i < sizeEntries.length;
      i++
    ) {
      const entry = sizeEntries[i];
      if (entry.value > maxAllowed + sizeEps) break;
      if (excludeIds?.has(entry.rect.id)) continue;
      consider(
        entry.value,
        sign > 0 ? fixed + entry.value : fixed - entry.value,
        entry.rect,
        false,
        entry.order,
        -1,
      );
    }

    const anchorEntries = index.anchors[axis];
    const loPos = sign > 0 ? fixed + minAllowed : fixed - maxAllowed;
    const hiPos = sign > 0 ? fixed + maxAllowed : fixed - minAllowed;
    const posEps = rangeEpsilon(
      Math.max(Math.abs(loPos), Math.abs(hiPos)),
      tolerance,
    );
    for (
      let i = lowerBoundValue(anchorEntries, loPos - posEps);
      i < anchorEntries.length;
      i++
    ) {
      const entry = anchorEntries[i];
      if (entry.value > hiPos + posEps) break;
      if (excludeIds?.has(entry.rect.id)) continue;
      const candidateSize =
        sign > 0 ? entry.value - fixed : fixed - entry.value;
      consider(
        candidateSize,
        entry.value,
        entry.rect,
        true,
        entry.order,
        entry.kind,
      );
    }

    const candidate = sign > 0 ? snappedEdge - fixed : fixed - snappedEdge;
    // Keep the opposite edge fixed and never cross the minimum object size.
    geometry[sizeKey] =
      spacing === false
        ? size
        : candidate >= minimumSize
          ? candidate
          : sign > 0
            ? Math.ceil((fixed + minimumSize) / spacing) * spacing - fixed
            : fixed - Math.floor((fixed - minimumSize) / spacing) * spacing;
    if (best) {
      geometry[sizeKey] = best.size;
      geometry[axis] = sign > 0 ? fixed : fixed - best.size;
      if (best.guide)
        guides.push({
          axis,
          position: best.position,
          from: Math.min(geometry[cross], best.target[cross]),
          to: Math.max(
            geometry[cross] + geometry[crossSize],
            best.target[cross] + best.target[crossSize],
          ),
        });
    } else {
      geometry[axis] = sign > 0 ? fixed : fixed - geometry[sizeKey];
    }
  }
  return { geometry, guides };
}

/** Snap a selection as one rectangle so its internal spacing never changes. */
export function snapDrag(
  moving: SnapRect[],
  objects: SnapRect[],
  zoom: number,
  spacing: number | false = gridSize,
): { offset: { x: number; y: number }; guides: AlignmentGuide[] } {
  if (!moving.length) return { offset: { x: 0, y: 0 }, guides: [] };
  const bounds = {
    x: Math.min(...moving.map((r) => r.x)),
    y: Math.min(...moving.map((r) => r.y)),
    right: Math.max(...moving.map((r) => r.x + r.width)),
    bottom: Math.max(...moving.map((r) => r.y + r.height)),
  };
  const ids = new Set(moving.map((r) => r.id));
  const targets = objects.filter((r) => !ids.has(r.id));
  const offset = {
    x:
      spacing === false
        ? 0
        : Math.round(bounds.x / spacing) * spacing - bounds.x,
    y:
      spacing === false
        ? 0
        : Math.round(bounds.y / spacing) * spacing - bounds.y,
  };
  const matches: Partial<
    Record<'x' | 'y', { target: SnapRect; position: number }>
  > = {};
  for (const axis of ['x', 'y'] as const) {
    const end = axis === 'x' ? bounds.right : bounds.bottom;
    const anchors = [bounds[axis], (bounds[axis] + end) / 2, end];
    let distance = alignmentDistance / zoom;
    // Prefer centre-to-centre alignment even when an edge is closer.
    for (const target of targets) {
      const size = axis === 'x' ? target.width : target.height;
      const position = target[axis] + size / 2;
      const delta = position - anchors[1];
      if (Math.abs(delta) <= distance) {
        distance = Math.abs(delta);
        offset[axis] = delta;
        matches[axis] = { target, position };
      }
    }
    if (matches[axis]) continue;
    for (const target of targets) {
      const size = axis === 'x' ? target.width : target.height;
      for (const position of [
        target[axis],
        target[axis] + size / 2,
        target[axis] + size,
      ]) {
        for (const anchor of anchors) {
          const delta = position - anchor;
          if (Math.abs(delta) <= distance) {
            distance = Math.abs(delta);
            offset[axis] = delta;
            matches[axis] = { target, position };
          }
        }
      }
    }
  }
  const guides: AlignmentGuide[] = [];
  for (const axis of ['x', 'y'] as const) {
    const match = matches[axis];
    if (!match) continue;
    const cross = axis === 'x' ? 'y' : 'x';
    const size = axis === 'x' ? 'height' : 'width';
    const end = axis === 'x' ? bounds.bottom : bounds.right;
    guides.push({
      axis,
      position: match.position,
      from: Math.min(bounds[cross] + offset[cross], match.target[cross]),
      to: Math.max(
        end + offset[cross],
        match.target[cross] + match.target[size],
      ),
    });
  }
  const snapped: SnapRect = {
    id: '',
    x: bounds.x + offset.x,
    y: bounds.y + offset.y,
    width: bounds.right - bounds.x,
    height: bounds.bottom - bounds.y,
  };
  guides.push(...equalSpacingGuides(snapped, targets));
  return { offset, guides };
}

/** Compare adjacent objects in the moving selection's row or column. */
function equalSpacingGuides(
  moving: SnapRect,
  targets: SnapRect[],
): AlignmentGuide[] {
  const guides: AlignmentGuide[] = [];
  for (const axis of ['x', 'y'] as const) {
    const size = axis === 'x' ? 'width' : 'height';
    const cross = axis === 'x' ? 'y' : 'x';
    const crossSize = axis === 'x' ? 'height' : 'width';
    const row = [
      moving,
      ...targets.filter(
        (target) =>
          target.kind !== 'group' &&
          Math.min(
            moving[cross] + moving[crossSize],
            target[cross] + target[crossSize],
          ) > Math.max(moving[cross], target[cross]),
      ),
    ].sort((a, b) => a[axis] - b[axis]);
    const index = row.indexOf(moving);
    for (
      let i = Math.max(0, index - 2);
      i <= index && i + 2 < row.length;
      i++
    ) {
      const [a, b, c] = row.slice(i, i + 3);
      const start = Math.max(a[cross], b[cross], c[cross]);
      const end = Math.min(
        a[cross] + a[crossSize],
        b[cross] + b[crossSize],
        c[cross] + c[crossSize],
      );
      const gap = b[axis] - a[axis] - a[size];
      const nextGap = c[axis] - b[axis] - b[size];
      // Measure visible neighbouring edges, never overlaps or unrelated rows.
      if (end <= start || gap <= 0 || Math.abs(gap - nextGap) > 0.001) continue;
      for (const [left, right] of [
        [a, b],
        [b, c],
      ]) {
        const guide: AlignmentGuide = {
          axis,
          position: (start + end) / 2,
          from: left[axis] + left[size],
          to: right[axis],
          distance: gap,
        };
        if (
          !guides.some(
            (existing) =>
              existing.axis === guide.axis &&
              existing.from === guide.from &&
              existing.to === guide.to &&
              existing.position === guide.position,
          )
        )
          guides.push(guide);
      }
    }
  }
  return guides;
}

/** Snap the active resize edge to the grid, matching sizes, and object axes. */
export function snapResize(
  rect: ResizeParams,
  direction: number[],
  objects: SnapRect[],
  zoom: number,
  spacing: number | false = gridSize,
  minimum: { width: number; height: number } = { width: 40, height: 40 },
): ResizeSnapResult {
  const geometry = { ...rect };
  const guides: AlignmentGuide[] = [];
  const tolerance = alignmentDistance / zoom;

  for (const axis of ['x', 'y'] as const) {
    const index = axis === 'x' ? 0 : 1;
    if (!direction[index]) continue;
    const sizeKey = axis === 'x' ? 'width' : 'height';
    const cross = axis === 'x' ? 'y' : 'x';
    const crossSize = axis === 'x' ? 'height' : 'width';
    const size = rect[sizeKey];
    const sign = direction[index] > 0 ? 1 : -1;
    const fixed = sign > 0 ? rect[axis] : rect[axis] + size;
    const edge = sign > 0 ? rect[axis] + size : rect[axis];
    const snappedEdge =
      spacing === false ? edge : Math.round(edge / spacing) * spacing;
    const minimumSize = minimum[sizeKey];
    let best:
      | {
          size: number;
          distance: number;
          position: number;
          target: SnapRect;
          guide: boolean;
        }
      | undefined;
    const consider = (
      candidateSize: number,
      position: number,
      target: SnapRect,
      guide: boolean,
    ) => {
      if (candidateSize < minimumSize) return;
      const distance = Math.abs(candidateSize - size);
      if (
        distance <= tolerance &&
        (!best ||
          distance < best.distance ||
          (distance === best.distance && guide && !best.guide))
      )
        best = { size: candidateSize, distance, position, target, guide };
    };

    for (const target of objects) {
      const targetSize = target[sizeKey];
      // Equal dimensions are useful even when the objects are not adjacent.
      consider(
        targetSize,
        sign > 0 ? fixed + targetSize : fixed - targetSize,
        target,
        false,
      );
      const targetEnd = target[axis] + targetSize;
      for (const position of [
        target[axis],
        target[axis] + targetSize / 2,
        targetEnd,
      ]) {
        const candidateSize = sign > 0 ? position - fixed : fixed - position;
        consider(candidateSize, position, target, true);
      }
    }

    const candidate = sign > 0 ? snappedEdge - fixed : fixed - snappedEdge;
    // Keep the opposite edge fixed and never cross the minimum object size.
    geometry[sizeKey] =
      spacing === false
        ? size
        : candidate >= minimumSize
          ? candidate
          : sign > 0
            ? Math.ceil((fixed + minimumSize) / spacing) * spacing - fixed
            : fixed - Math.floor((fixed - minimumSize) / spacing) * spacing;
    if (best) {
      geometry[sizeKey] = best.size;
      geometry[axis] = sign > 0 ? fixed : fixed - best.size;
      if (best.guide)
        guides.push({
          axis,
          position: best.position,
          from: Math.min(geometry[cross], best.target[cross]),
          to: Math.max(
            geometry[cross] + geometry[crossSize],
            best.target[cross] + best.target[crossSize],
          ),
        });
    } else {
      geometry[axis] = sign > 0 ? fixed : fixed - geometry[sizeKey];
    }
  }
  return { geometry, guides };
}
