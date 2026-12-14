import { allObjects, hugsSide, type Board, type CanvasObject } from '../model';

/** Reflow original touching siblings by the displacement of each resized edge.
 * Read adjacency before moving anything, so growth and shrinkage use the same
 * sequence. Explicitly positioned objects and ownership boundaries stop reflow.
 */
export function respaceHuggingObjects(
  board: Pick<Board, 'nodes' | 'layout'>,
  previous: Pick<Board, 'nodes' | 'layout'>,
  positioned: ReadonlySet<string> = new Set(),
): void {
  const present = new Set(allObjects(board).map((node) => node.id));
  const visit = (siblings: CanvasObject[]): void => {
    for (const node of siblings) {
      if (!present.has(node.id)) continue;
      if (node.entries) visit(node.entries);
      if (node.kind !== 'group' || positioned.has(node.id)) continue;
      const before = previous.layout.objects[node.id];
      const frame = board.layout.objects[node.id];
      // Explicit frame resizing leaves its contents alone. Derived frame growth
      // participates in the outer sibling sequence after its contents reflow.
      if (frame.width !== before.width || frame.height !== before.height)
        continue;
      const children = (node.entries ?? [])
        .filter((child) => present.has(child.id))
        .map((child) => board.layout.objects[child.id]);
      if (!children.length) continue;
      const changed = (node.entries ?? []).some((child) => {
        const old = previous.layout.objects[child.id];
        const next = board.layout.objects[child.id];
        return next && (old.width !== next.width || old.height !== next.height);
      });
      if (!changed) continue;
      const right = Math.max(
        frame.x + frame.width,
        ...children.map((v) =>
          v.x + v.width > frame.x + frame.width
            ? v.x + v.width + 20
            : frame.x + frame.width,
        ),
      );
      const bottom = Math.max(
        frame.y + frame.height,
        ...children.map((v) =>
          v.y + v.height > frame.y + frame.height
            ? v.y + v.height + 20
            : frame.y + frame.height,
        ),
      );
      frame.x = Math.min(
        frame.x,
        ...children.map((v) => (v.x < frame.x ? v.x - 20 : frame.x)),
      );
      frame.y = Math.min(
        frame.y,
        ...children.map((v) => (v.y < frame.y ? v.y - 20 : frame.y)),
      );
      frame.width = right - frame.x;
      frame.height = bottom - frame.y;
    }
    const candidates = siblings.filter(
      (node) =>
        present.has(node.id) && !previous.layout.objects[node.id].drawing,
    );
    // Capture edge deltas before any sibling translations; otherwise an upstream
    // resize would be counted again when visiting the next resized object.
    const resized = candidates.flatMap((node) => {
      const before = previous.layout.objects[node.id];
      const after = board.layout.objects[node.id];
      return (['x', 'y'] as const).flatMap((axis) => {
        const size = axis === 'x' ? 'width' : 'height';
        if (before[size] === after[size]) return [];
        return [
          {
            node,
            axis,
            side: axis === 'x' ? ('left' as const) : ('top' as const),
            delta: after[axis] - before[axis],
          },
          {
            node,
            axis,
            side: axis === 'x' ? ('right' as const) : ('bottom' as const),
            delta: after[axis] + after[size] - before[axis] - before[size],
          },
        ];
      });
    });
    for (const { node, axis, side, delta } of resized) {
      if (!delta) continue;
      const found = new Set([node.id]);
      const pending = [node];
      for (const source of pending)
        for (const target of candidates) {
          if (
            found.has(target.id) ||
            positioned.has(target.id) ||
            !hugsSide(
              previous.layout.objects[source.id],
              previous.layout.objects[target.id],
              side,
            )
          )
            continue;
          found.add(target.id);
          pending.push(target);
        }
      for (const target of pending.slice(1))
        for (const child of [
          target,
          ...allObjects({ nodes: target.entries ?? [] }),
        ])
          if (present.has(child.id))
            board.layout.objects[child.id][axis] += delta;
    }
  };
  visit(previous.nodes);
}

/** Refresh routes after any size edit or implicit sibling translation. */
export function refreshGeometryRoutes(
  board: Pick<Board, 'edges' | 'layout'>,
  previous: Pick<Board, 'layout'>,
  positioned: ReadonlySet<string> = new Set(),
): void {
  // Generated geometry is only valid for the endpoint bounds it was calculated for.
  for (const edge of board.edges) {
    const visual = board.layout.connectors[edge.id];
    if (visual.bendOrigin !== 'automatic') continue;
    const changed = [edge.source, edge.target].some((id) => {
      const before = previous.layout.objects[id],
        after = board.layout.objects[id];
      return (
        before &&
        after &&
        (before.x !== after.x ||
          before.y !== after.y ||
          before.width !== after.width ||
          before.height !== after.height)
      );
    });
    if (changed) {
      delete visual.bendPoints;
      delete visual.bendOrigin;
    }
  }
  // Explicit route previews already include movement.
  for (const edge of board.edges) {
    const visual = board.layout.connectors[edge.id];
    if (!visual.bendPoints || positioned.has(edge.id)) continue;
    const source = board.layout.objects[edge.source],
      target = board.layout.objects[edge.target];
    const oldSource = previous.layout.objects[edge.source],
      oldTarget = previous.layout.objects[edge.target];
    if (!oldSource || !oldTarget) continue;
    const dx = source.x - oldSource.x,
      dy = source.y - oldSource.y;
    if (
      (dx || dy) &&
      Math.abs(target.x - oldTarget.x - dx) < 1e-6 &&
      Math.abs(target.y - oldTarget.y - dy) < 1e-6 &&
      source.width === oldSource.width &&
      source.height === oldSource.height &&
      target.width === oldTarget.width &&
      target.height === oldTarget.height
    )
      visual.bendPoints = visual.bendPoints.map((point) => ({
        ...point,
        x: point.x + dx,
        y: point.y + dy,
      }));
  }
}
