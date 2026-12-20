import { copySelection } from '../editing/clipboard';
import { defaultShapeSize } from '../rendering/shapes';
import { fitObjectText } from '../layout/auto-size';
import {
  allObjects,
  newObjectVisual,
  invariant,
  validateBoard,
  type Board,
  type CanvasObject,
} from '../model';
import type { TypeCatalog } from '../legend/types';

/** Move an explicit object selection to a separate board and preserve its boundary relationships. */
export function compactSelection(
  current: Board,
  catalog: TypeCatalog,
  ids: string[],
  file: string,
  name: string,
  uuid: () => string,
): { source: Board; destination: Board; linkId: string } {
  const known = new Set(allObjects(current).map((node) => node.id));
  invariant(
    ids.length > 0 && ids.every((id) => known.has(id)),
    'Select existing objects to compact.',
  );
  const destination = copySelection(current, catalog, ids);
  destination.schemaVersion = 3;
  destination.id = uuid();
  destination.name = name;
  delete destination.comment;
  const included = new Set(allObjects(destination).map((node) => node.id));
  const source = structuredClone(current);
  const linkId = uuid();
  const bounds = [...included].map((id) => current.layout.objects[id]);
  const left = Math.min(...bounds.map((v) => v.x));
  const right = Math.max(...bounds.map((v) => v.x + v.width));
  const top = Math.min(...bounds.map((v) => v.y));
  const bottom = Math.max(...bounds.map((v) => v.y + v.height));
  const link: CanvasObject = { id: linkId, text: name, file };
  // Replace selected siblings in their existing owner; a selection spanning owners stays at root.
  const roots = destination.nodes;
  const owners = roots.map(
    (node) =>
      allObjects(current).find((parent) =>
        parent.entries?.some((entry) => entry.id === node.id),
      )?.id,
  );
  const ownerId = owners.every((id) => id === owners[0])
    ? owners[0]
    : undefined;
  const remove = (nodes: CanvasObject[]): CanvasObject[] =>
    nodes
      .filter((node) => !included.has(node.id))
      .map((node) => {
        if (node.entries) node.entries = remove(node.entries);
        return node;
      });
  source.nodes = remove(source.nodes);
  const owner =
    ownerId && allObjects(source).find((node) => node.id === ownerId);
  (owner ? (owner.entries ??= []) : source.nodes).push(link);
  const defaults = defaultShapeSize('rounded');
  const width = Math.max(40, Math.min(defaults.width, right - left)),
    height = Math.max(40, Math.min(defaults.height, bottom - top));
  source.layout.objects[linkId] = {
    ...newObjectVisual(
      { x: (left + right - width) / 2, y: (top + bottom - height) / 2 },
      'rounded',
    ),
    width,
    height,
  };
  fitObjectText(link, source.layout.objects[linkId], catalog);
  for (const id of included) delete source.layout.objects[id];
  source.edges = source.edges.filter((edge) => {
    const movedSource = included.has(edge.source),
      movedTarget = included.has(edge.target);
    if (movedSource && movedTarget) {
      delete source.layout.connectors[edge.id];
      return false;
    }
    if (movedSource || movedTarget) {
      if (movedSource) edge.source = linkId;
      if (movedTarget) edge.target = linkId;
      delete source.layout.connectors[edge.id].bendPoints;
      delete source.layout.connectors[edge.id].bendOrigin;
    }
    return true;
  });
  validateBoard(source);
  validateBoard(destination);
  return { source, destination, linkId };
}
