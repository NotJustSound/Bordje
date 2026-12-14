import { type CanvasObject, type Board, allObjects } from './document';

/** Keep explicit Group ownership and reconcile moved objects against enclosing frames. */
export function nestObjects(
  board: Board,
  previous: Board,
  idMap?: Record<string, string>,
  reconcile = true,
  released = new Set<string>(),
  moved = new Set<string>(),
  resized = new Set<string>(),
  textResized = new Set<string>(),
): void {
  const flat = board.nodes;
  const groups = flat.filter((node) => node.kind === 'group');
  const parents = new Map<string, string>();
  for (const group of allObjects(previous))
    if (group.kind === 'group')
      for (const entry of group.entries ?? []) {
        parents.set(entry.id, group.id);
        if (idMap?.[entry.id] && idMap[group.id])
          parents.set(idMap[entry.id], idMap[group.id]);
      }
  for (const group of groups)
    for (const entry of group.entries ?? []) parents.set(entry.id, group.id);
  const byId = new Map(flat.map((node) => [node.id, node]));
  // Ungrouping a nested frame promotes its children to the surviving ancestor.
  for (const node of flat) {
    let parent = parents.get(node.id);
    const seen = new Set<string>();
    while (parent && !byId.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = parents.get(parent);
    }
    if (parent && byId.has(parent)) parents.set(node.id, parent);
    else parents.delete(node.id);
  }
  const ancestor = (child: string, parent: string): boolean => {
    const seen = new Set<string>();
    for (
      let id: string | undefined = parent;
      id && !seen.has(id);
      id = parents.get(id)
    ) {
      if (id === child) return true;
      seen.add(id);
    }
    return false;
  };
  for (const node of flat) {
    if (released.has(node.id)) {
      parents.delete(node.id);
      continue;
    }
    if (
      !moved.has(node.id) &&
      byId.get(parents.get(node.id) ?? '')?.kind === 'group'
    )
      continue;
    parents.delete(node.id);
    if (!reconcile) continue;
    const v = board.layout.objects[node.id];
    const target = groups
      .filter((g) => {
        if (g.id === node.id || ancestor(node.id, g.id)) return false;
        const b = board.layout.objects[g.id];
        return (
          v.x >= b.x &&
          v.y >= b.y &&
          v.x + v.width <= b.x + b.width &&
          v.y + v.height <= b.y + b.height
        );
      })
      .sort((a, b) => {
        const av = board.layout.objects[a.id],
          bv = board.layout.objects[b.id];
        return av.width * av.height - bv.width * bv.height;
      })[0];
    if (target) parents.set(node.id, target.id);
  }
  for (const group of groups) group.entries = [];
  for (const node of flat) {
    const parent = byId.get(parents.get(node.id) ?? '');
    if (parent?.kind === 'group') parent.entries!.push(node);
  }
  // Individual edits keep the surrounding frames fitted to their contents.
  const fit = (group: CanvasObject): void => {
    if (
      (!reconcile &&
        !allObjects({ nodes: group.entries ?? [] }).some((item) =>
          textResized.has(item.id),
        )) ||
      resized.has(group.id)
    )
      return;
    for (const entry of group.entries ?? [])
      if (entry.kind === 'group') fit(entry);
    if (!group.entries?.length) return;
    const v = board.layout.objects[group.id];
    const children = group.entries.map((n) => board.layout.objects[n.id]);
    const right = Math.max(
      v.x + v.width,
      ...children.map((c) =>
        c.x + c.width > v.x + v.width ? c.x + c.width + 20 : v.x + v.width,
      ),
    );
    const bottom = Math.max(
      v.y + v.height,
      ...children.map((c) =>
        c.y + c.height > v.y + v.height ? c.y + c.height + 20 : v.y + v.height,
      ),
    );
    v.x = Math.min(v.x, ...children.map((c) => (c.x < v.x ? c.x - 20 : v.x)));
    v.y = Math.min(v.y, ...children.map((c) => (c.y < v.y ? c.y - 20 : v.y)));
    v.width = right - v.x;
    v.height = bottom - v.y;
  };
  for (const group of groups.filter((g) => !parents.has(g.id))) fit(group);
  board.nodes = flat.filter((node) => !parents.has(node.id));
}
