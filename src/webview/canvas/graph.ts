import { groupPaintColours } from '../../board/rendering/group-paint';
import { fallbackColour, outlineColour } from '../../board/rendering/colours';
import {
  groupTypeDefinition,
  resolveGroupTypes,
} from '../../board/legend/templates';
import { MarkerType, type Edge, type Node } from '@xyflow/react';
import {
  allObjects,
  orderedObjects,
  hasRenderingOrder,
  type Board,
  type CanvasObject,
  type ConnectorVisual,
  type ObjectVisual,
} from '../../board/model';
import {
  emptyCatalog,
  resolveVisual,
  type TypeCatalog,
  type ObjectType,
} from '../../board/legend/types';
export type ObjectData = {
  definition?: ObjectType;
  missingType: boolean;
  object: CanvasObject;
  visual: ObjectVisual;
  missing: boolean;
};
export type ObjectNode = Node<ObjectData, 'object'>;
export type ConnectorEdge = Edge<
  {
    visual: ConnectorVisual;
    offset: number;
    sourceBounds: ObjectVisual;
    autoOutlineSource?: ObjectVisual;
    labelZIndex?: number;
  },
  'connector'
>;
/** Persisted data deliberately contains no renderer state. */
export function graph(
  board: Board,
  missing: string[],
  catalog: TypeCatalog = emptyCatalog(),
  resolveColour: (value: string) => string = fallbackColour,
): { nodes: ObjectNode[]; edges: ConnectorEdge[] } {
  board = resolveGroupTypes(board);
  const pairs = new Map<string, number>();
  const objects = allObjects(board);
  const objectsById = new Map(objects.map((object) => [object.id, object]));
  const missingIds = new Set(missing);
  const typesById = new Map(catalog.types.map((type) => [type.id, type]));
  const templatesById = new Map(
    board.templates?.map((template) => [template.id, template]),
  );
  const visuals = new Map<string, ObjectVisual>();
  const visualFor = (object: CanvasObject): ObjectVisual => {
    const cached = visuals.get(object.id);
    if (cached) return cached;
    const visual = resolveVisual(
      object,
      board.layout.objects[object.id],
      catalog,
    );
    visuals.set(object.id, visual);
    return visual;
  };
  const explicitOrder = hasRenderingOrder(board);
  const ordered = orderedObjects(board);
  const groupCount = ordered.filter((object) => !!object.kind).length;
  const ranks = new Map(
    ordered.map((object, index) => [object.id, index - groupCount + 1]),
  );
  return {
    nodes: objects.map((object) => {
      const visual = visualFor(object);
      const template = object.templateId
        ? templatesById.get(object.templateId)
        : undefined;
      const definition = template
        ? groupTypeDefinition(template)
        : object.typeId
          ? typesById.get(object.typeId)
          : undefined;
      return {
        id: object.id,
        type: 'object',
        // Saved ranks describe the resting order; selection elevation is temporary.
        // Frames remain behind their entries.
        zIndex: explicitOrder
          ? object.kind
            ? ranks.get(object.id)! - 1
            : ranks.get(object.id)
          : object.kind
            ? -1001
            : 0,
        position: { x: visual.x, y: visual.y },
        style: { width: visual.width, height: visual.height },
        data: {
          object,
          visual,
          definition,
          missingType: !!object.typeId && !definition,
          missing: missingIds.has(object.id),
        },
      };
    }),
    edges: board.edges.map((edge) => {
      const visual = board.layout.connectors[edge.id];
      const sourceVisual = visualFor(objectsById.get(edge.source)!);
      const colourObject =
        visual.colourMode === 'target'
          ? visualFor(objectsById.get(edge.target)!)
          : sourceVisual;
      const followsObject =
        visual.colourMode === 'source' ||
        visual.colourMode === 'target' ||
        !visual.color;
      const autoOutlineSource =
        followsObject &&
        colourObject.shape === 'group' &&
        colourObject.groupAutoColour === 'outline'
          ? colourObject
          : undefined;
      let color = visual.color;
      if (autoOutlineSource)
        color = groupPaintColours(autoOutlineSource, resolveColour).outline;
      else if (followsObject)
        color =
          colourObject.shape === 'group'
            ? (colourObject.groupOutlineColour ?? colourObject.fill)
            : outlineColour(colourObject);
      const effectiveVisual = { ...visual, color };
      const key = `${edge.source}:${edge.target}:${visual.sourceSide}:${visual.targetSide}`;
      const offset = pairs.get(key) ?? 0;
      pairs.set(key, offset + 1);
      return {
        id: edge.id,
        type: 'connector',
        source: edge.source,
        target: edge.target,
        sourceHandle: visual.sourceSide,
        targetHandle: visual.targetSide,
        label: edge.label,
        data: {
          visual: effectiveVisual,
          offset: edge.source === edge.target ? offset : 0,
          sourceBounds: sourceVisual,
          ...(autoOutlineSource && { autoOutlineSource }),
        },
        markerStart:
          edge.direction === 'both'
            ? {
                type: MarkerType.ArrowClosed,
                color: resolveColour(effectiveVisual.color!),
              }
            : undefined,
        markerEnd:
          edge.direction !== 'none'
            ? {
                type: MarkerType.ArrowClosed,
                color: resolveColour(effectiveVisual.color!),
              }
            : undefined,
        ariaLabel: `Relationship ${edge.label || 'unlabeled'}`,
      };
    }),
  };
}

/** Temporary renderer ranks; selection never changes the saved stacking order. */
export function elevateSelection(nodes: ObjectNode[], edges: ConnectorEdge[]) {
  let min = 0,
    max = 0;
  for (const node of nodes) {
    min = Math.min(min, node.zIndex ?? 0);
    max = Math.max(max, node.zIndex ?? 0);
  }
  const offset = max - min + 1;
  const elevated = new Set<string>();
  for (const node of nodes) {
    if (!node.selected) continue;
    elevated.add(node.id);
    // Raised frames must keep their contents visible above their background.
    for (const child of allObjects({ nodes: node.data.object.entries ?? [] }))
      elevated.add(child.id);
  }
  return {
    // Leave integer slots between object ranks for foreground labels.
    nodes: nodes.map((node) => ({
      ...node,
      zIndex: ((node.zIndex ?? 0) + (elevated.has(node.id) ? offset : 0)) * 2,
    })),
    edges: edges.map((edge) => ({
      ...edge,
      ...(edge.selected ? { zIndex: (max + offset + 1) * 2 } : {}),
      data: {
        ...edge.data!,
        labelZIndex: edge.selected ? (max + offset + 1) * 2 + 1 : max * 2 + 1,
      },
    })),
  };
}
