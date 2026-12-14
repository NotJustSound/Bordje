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
