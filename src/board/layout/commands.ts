/** Automatic presentation edits; independent of VS Code and React Flow. */
import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled';
import { huggingArrangements } from './hugging';
import {
  allObjects,
  invariant,
  selectionIds,
  type Board,
  type CanvasObject,
  type Side,
} from '../model';

export type LayoutDirection = 'right' | 'down';
export interface LayoutRequest {
  direction: LayoutDirection;
  /** Empty means the whole board. Groups include their contents. */
  ids: string[];
}

/** Arrange rigid hugging/linked clusters and group frames as atomic boxes.
 * Cross-cluster relationships influence ordering through their proxy boxes.
 * Partial entry selections must fit their unchanged enclosing group.
 */
export async function cleanLayout(
  current: Board,
  request: LayoutRequest,
): Promise<Board> {
  invariant(
    request.direction === 'right' || request.direction === 'down',
    'Choose right or down for layout direction.',
  );
  const objects = allObjects(current);
  invariant(
    request.ids.every((id) => objects.some((node) => node.id === id)),
    'Layout selection references an unknown object.',
  );
  let selected = new Set(
    request.ids.length
      ? selectionIds(current, request.ids)
      : objects.map((n) => n.id),
  );
  if (!selected.size) return structuredClone(current);
  const next = structuredClone(current);
  const owners = new Map<string, string>();
  for (const group of objects)
    for (const entry of group.entries ?? []) owners.set(entry.id, group.id);
  // Hugging never creates membership. Only siblings share a cleanup unit, so
  // touching objects across separate frames cannot pull those frames apart.
  const hugging = huggingArrangements(current).flatMap((arrangement) => {
    const paths =
      'rows' in arrangement ? arrangement.rows : [arrangement.members];
    const links: [string, string][] = [];
    for (const path of paths)
      for (let i = 1; i < path.length; i++) links.push([path[i - 1], path[i]]);
    if ('rows' in arrangement)
      for (let i = 1; i < paths.length; i++)
        for (let j = 0; j < paths[i].length; j++)
          links.push([paths[i - 1][j], paths[i][j]]);
    return links.filter(([a, b]) => owners.get(a) === owners.get(b));
  });
  // Selection cleanup includes the complete touching cluster, just as it already
  // includes explicit linked groups and selected frames' descendants.
  let size: number;
  do {
    size = selected.size;
    for (const [a, b] of hugging)
      if (selected.has(a) || selected.has(b)) {
        selected.add(a);
        selected.add(b);
      }
    selected = new Set(selectionIds(current, [...selected]));
  } while (selected.size !== size);
  const elk = new ELK();
  const sourceSide: Side = request.direction === 'right' ? 'right' : 'bottom';
  const targetSide: Side = request.direction === 'right' ? 'left' : 'top';
  const routed = new Set<string>();

  const arrange = async (
    nodes: CanvasObject[],
    x: number,
    y: number,
  ): Promise<{ width: number; height: number }> => {
    if (!nodes.length) return { width: 0, height: 0 };
    const ids = new Set(nodes.map((n) => n.id));
    const representatives = new Map(nodes.map((node) => [node.id, node.id]));
    const representative = (id: string): string => {
      const parent = representatives.get(id)!;
      if (parent === id) return id;
      const root = representative(parent);
      representatives.set(id, root);
      return root;
    };
    const join = (a: string, b: string) => {
      if (ids.has(a) && ids.has(b))
        representatives.set(representative(b), representative(a));
    };
    for (const [a, b] of hugging) join(a, b);
    const linked = new Map<string, string>();
    for (const node of nodes)
      if (node.groupId) {
        const first = linked.get(node.groupId);
        if (first) join(first, node.id);
        else linked.set(node.groupId, node.id);
      }
    const members = new Map<string, CanvasObject[]>();
    for (const node of nodes) {
      const id = representative(node.id);
      members.set(id, [...(members.get(id) ?? []), node]);
    }
    const units = [...members].map(([id, nodes]) => {
      const visuals = nodes.map((node) => next.layout.objects[node.id]);
      const left = Math.min(...visuals.map((v) => v.x));
      const top = Math.min(...visuals.map((v) => v.y));
      return {
        id,
        nodes,
        x: left,
        y: top,
        width: Math.max(...visuals.map((v) => v.x + v.width)) - left,
        height: Math.max(...visuals.map((v) => v.y + v.height)) - top,
      };
    });
    const endpoint = (id: string): string => {
      while (!ids.has(id) && owners.has(id)) id = owners.get(id)!;
      return ids.has(id) ? representative(id) : id;
    };
    const edges = current.edges.filter(
      (edge) =>
        ids.has(endpoint(edge.source)) &&
        ids.has(endpoint(edge.target)) &&
        (endpoint(edge.source) !== endpoint(edge.target) ||
          (edge.source === edge.target &&
            ids.has(edge.source) &&
            units.find((unit) => unit.id === endpoint(edge.source))?.nodes
              .length === 1 &&
            !nodes.find((node) => node.id === edge.source)?.kind)),
    );
    const graph: ElkNode = {
      id: 'layout-root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': request.direction.toUpperCase(),
        'elk.edgeRouting': 'ORTHOGONAL',
        'elk.spacing.nodeNode': '60',
        'elk.layered.spacing.nodeNodeBetweenLayers': '120',
        'elk.spacing.componentComponent': '100',
        'elk.layered.spacing.edgeNodeBetweenLayers': '40',
        'elk.layered.spacing.edgeEdgeBetweenLayers': '20',
        'elk.padding': '[top=0,left=0,bottom=0,right=0]',
        'elk.randomSeed': '1',
      },
      children: units.map(({ id, width, height }) => {
        const port = (side: Side) => ({
          id: `${id}:${side}`,
          x: side === 'right' ? width : side === 'left' ? 0 : width / 2,
          y: side === 'bottom' ? height : side === 'top' ? 0 : height / 2,
          width: 0,
          height: 0,
          layoutOptions: {
            'elk.port.side':
              side === 'right'
                ? 'EAST'
                : side === 'left'
                  ? 'WEST'
                  : side === 'bottom'
                    ? 'SOUTH'
                    : 'NORTH',
          },
        });
        return {
          id,
          width,
          height,
          layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
          ports: [port(sourceSide), port(targetSide)],
        };
      }),
      edges: edges.map((edge) => ({
        id: edge.id,
        sources: [`${endpoint(edge.source)}:${sourceSide}`],
        targets: [`${endpoint(edge.target)}:${targetSide}`],
        ...(edge.label
          ? {
              labels: [
                {
                  text: edge.label,
                  width: Math.min(600, edge.label.length * 8 + 16),
                  height: 24,
                },
              ],
            }
          : {}),
      })),
    };
    const result = await elk.layout(graph);
    for (const child of result.children ?? []) {
      const unit = units.find((unit) => unit.id === child.id)!;
      const dx = x + child.x! - unit.x,
        dy = y + child.y! - unit.y;
      // Move every cluster member and frame descendant by exactly one delta.
      const carried = allObjects({ nodes: unit.nodes });
      for (const entry of carried) {
        next.layout.objects[entry.id].x += dx;
        next.layout.objects[entry.id].y += dy;
      }
      const descendants = new Set(carried.map((n) => n.id));
      const rigid = unit.nodes.length > 1 || unit.nodes[0].kind === 'group';
      for (const edge of next.edges)
        if (
          (rigid || routed.has(edge.id)) &&
          descendants.has(edge.source) &&
          descendants.has(edge.target)
        ) {
          next.layout.connectors[edge.id].bendPoints = next.layout.connectors[
            edge.id
          ].bendPoints?.map((point) => ({ x: point.x + dx, y: point.y + dy }));
          routed.add(edge.id);
        }
    }
    for (const edge of result.edges ?? []) {
      const original = current.edges.find((item) => item.id === edge.id)!;
      // Proxy routes terminate at cluster boxes, not at their actual members.
      if (
        endpoint(original.source) !== original.source ||
        endpoint(original.target) !== original.target ||
        units.some(
          (unit) =>
            unit.nodes.length > 1 &&
            (unit.id === endpoint(original.source) ||
              unit.id === endpoint(original.target)),
        )
      )
        continue;
      const section = edge.sections?.[0];
      if (!section) continue;
      const visual = next.layout.connectors[edge.id];
      visual.routing = 'elbow';
      visual.sourceSide = sourceSide;
      visual.targetSide = targetSide;
      visual.bendOrigin = 'automatic';
      visual.bendPoints = (section.bendPoints ?? []).map((point) => ({
        x: x + point.x,
        y: y + point.y,
      }));
      routed.add(edge.id);
    }
    return { width: result.width ?? 0, height: result.height ?? 0 };
  };

  for (const group of allObjects(next)
    .filter((n) => n.kind)
    .reverse()) {
    let ancestor: string | undefined = group.id;
    let rigid = false;
    while (ancestor) {
      if (
        selected.has(ancestor) &&
        objects.find((node) => node.id === ancestor)?.kind === 'group'
      ) {
        rigid = true;
        break;
      }
      ancestor = owners.get(ancestor);
    }
    if (rigid) continue;
    const entries = (group.entries ?? []).filter((entry) =>
      selected.has(entry.id),
    );
    if (!entries.length) continue;
    const visual = next.layout.objects[group.id];
    const padding = 40;
    const bounds = await arrange(
      entries,
      visual.x + padding,
      visual.y + padding,
    );
    invariant(
      bounds.width + padding * 2 <= visual.width &&
        bounds.height + padding * 2 <= visual.height,
      'This selection does not fit inside its group. Select the group too, or enlarge it before cleaning.',
    );
    const untouched = (group.entries ?? []).filter(
      (entry) => !selected.has(entry.id),
    );
    invariant(
      !entries.some((entry) =>
        untouched.some((other) => {
          const a = next.layout.objects[entry.id],
            b = next.layout.objects[other.id];
          return (
            a.x < b.x + b.width &&
            a.x + a.width > b.x &&
            a.y < b.y + b.height &&
            a.y + a.height > b.y
          );
        }),
      ),
      'This layout would overlap unselected group contents. Select the group too.',
    );
  }
  const roots = next.nodes.filter((node) => selected.has(node.id));
  const anchor = {
    x: Math.min(...roots.map((node) => current.layout.objects[node.id].x)),
    y: Math.min(...roots.map((node) => current.layout.objects[node.id].y)),
  };
  // Internal routes must translate along with their enclosing frame.
  await arrange(roots, anchor.x, anchor.y);
  const untouchedRoots = next.nodes.filter((node) => !selected.has(node.id));
  const overlapsUntouched = roots.some((node) =>
    untouchedRoots.some((other) => {
      const a = next.layout.objects[node.id],
        b = next.layout.objects[other.id];
      return (
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y
      );
    }),
  );
  if (overlapsUntouched) {
    const below =
      Math.max(
        ...untouchedRoots.map((node) => {
          const visual = next.layout.objects[node.id];
          return visual.y + visual.height;
        }),
      ) + 60;
    await arrange(roots, anchor.x, below);
  }
  for (const edge of next.edges) {
    const visual = next.layout.connectors[edge.id];
    if (
      !routed.has(edge.id) &&
      (selected.has(edge.source) || selected.has(edge.target))
    ) {
      delete visual.bendPoints;
      delete visual.bendOrigin;
      visual.routing = 'elbow';
      visual.sourceSide = sourceSide;
      visual.targetSide = targetSide;
    }
  }
  return next;
}
