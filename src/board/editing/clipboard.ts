import {
  allObjects,
  invariant,
  selectionIds,
  validateBoard,
  type Board,
  type CanvasObject,
  type Position,
} from '../model';
import { resolveGroupTypes } from '../legend/templates';
import { resolveVisual, type TypeCatalog } from '../legend/types';

/** Exact selected content; context-only crossing relationships are deliberately excluded. */
export function copySelection(
  board: Board,
  catalog: TypeCatalog,
  ids: string[],
): Board {
  board = resolveGroupTypes(board);
  const objects = allObjects(board);
  const known = new Set([...objects, ...board.edges].map((item) => item.id));
  invariant(
    ids.every((id) => known.has(id)),
    'Selected objects no longer exist.',
  );
  const included = new Set(
    ids.length ? selectionIds(board, ids) : objects.map((node) => node.id),
  );
  for (const edge of board.edges)
    if (included.has(edge.id)) {
      included.add(edge.source);
      included.add(edge.target);
    }
  for (const id of selectionIds(board, [...included])) included.add(id);
  const snapshot = structuredClone(board);
  const roots = (nodes: CanvasObject[]): CanvasObject[] =>
    nodes.flatMap((node) => {
      const entries = roots(node.entries ?? []);
      if (!included.has(node.id)) return entries;
      if (node.entries) node.entries = entries;
      return [node];
    });
  snapshot.nodes = roots(snapshot.nodes);
  snapshot.edges = snapshot.edges.filter(
    (edge) => included.has(edge.source) && included.has(edge.target),
  );
  snapshot.layout = {
    objects: Object.fromEntries(
      allObjects(snapshot).map((node) => [
        node.id,
        structuredClone(board.layout.objects[node.id]),
      ]),
    ),
    connectors: Object.fromEntries(
      snapshot.edges.map((edge) => [
        edge.id,
        structuredClone(board.layout.connectors[edge.id]),
      ]),
    ),
  };
  snapshot.legend = structuredClone(catalog);
  return snapshot;
}

/** Paste without reconciling ownership against unrelated frames or changing the target catalog. */
export function pasteSelection(
  current: Board,
  catalog: TypeCatalog,
  snapshot: Board,
  offset: Position,
  uuid: () => string,
): { board: Board; ids: string[] } {
  const board = structuredClone(current);
  const copy = structuredClone(snapshot);
  const objects = allObjects(copy);
  const idMap = new Map(
    [...objects, ...copy.edges].map((item) => [item.id, uuid()]),
  );
  const groups = new Map<string, string>();
  for (const node of objects) {
    const oldId = node.id;
    const visual = copy.layout.objects[oldId];
    const type = copy.legend?.types.find((type) => type.id === node.typeId);
    const targetType = catalog.types.find((type) => type.id === node.typeId);
    if (
      node.typeId &&
      (!type ||
        JSON.stringify(type) !== JSON.stringify(targetType) ||
        board.schemaVersion !== 3)
    ) {
      copy.layout.objects[oldId] = resolveVisual(node, visual, copy.legend!);
      node.objectType ??= type?.name ?? node.typeId;
      delete node.typeId;
    }
    const template = copy.templates?.find(
      (type) => type.id === node.templateId,
    );
    const targetTemplate = board.templates?.find(
      (type) => type.id === node.templateId,
    );
    if (
      node.templateId &&
      (!template || JSON.stringify(template) !== JSON.stringify(targetTemplate))
    ) {
      if (visual.icon == null && template?.icon?.trim())
        visual.icon = template.icon;
      delete node.templateId;
    }
    node.id = idMap.get(oldId)!;
    if (node.groupId) {
      if (!groups.has(node.groupId)) groups.set(node.groupId, uuid());
      node.groupId = groups.get(node.groupId)!;
    }
    board.layout.objects[node.id] = {
      ...copy.layout.objects[oldId],
      x: visual.x + offset.x,
      y: visual.y + offset.y,
    };
  }
  board.nodes.push(...copy.nodes);
  for (const edge of copy.edges) {
    const visual = copy.layout.connectors[edge.id];
    edge.id = idMap.get(edge.id)!;
    edge.source = idMap.get(edge.source)!;
    edge.target = idMap.get(edge.target)!;
    board.edges.push(edge);
    board.layout.connectors[edge.id] = {
      ...visual,
      ...(visual.bendPoints
        ? {
            bendPoints: visual.bendPoints.map((point) => ({
              ...point,
              x: point.x + offset.x,
              y: point.y + offset.y,
            })),
          }
        : {}),
    };
  }
  validateBoard(board);
  return { board, ids: [...idMap.values()] };
}

export function selectionCenter(board: Board): Position {
  const visuals = allObjects(board).map(
    (node) => board.layout.objects[node.id],
  );
  invariant(visuals.length, 'There are no objects to paste.');
  const left = Math.min(...visuals.map((v) => v.x));
  const top = Math.min(...visuals.map((v) => v.y));
  return {
    x: (left + Math.max(...visuals.map((v) => v.x + v.width))) / 2,
    y: (top + Math.max(...visuals.map((v) => v.y + v.height))) / 2,
  };
}
