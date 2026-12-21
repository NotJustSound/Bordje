import { groupPaintColours } from '../../board/rendering/group-paint';
import { fallbackColour, outlineColour } from '../../board/rendering/colours';
import {
  groupTypeDefinition,
  resolveGroupTypes,
} from '../../board/legend/templates';
import { MarkerType, type Edge, type Node } from '@xyflow/react';
import {
  allObjects,
  equalJson,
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
  selectedByFrame?: boolean;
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
export interface GraphSnapshot {
  input: Board;
  catalog: TypeCatalog;
  missing: string[];
  resolveColour: (value: string) => string;
  board: Board;
  nodes: ObjectNode[];
  edges: ConnectorEdge[];
}

export function reuseArray<T>(previous: T[] | undefined, next: T[]) {
  return previous?.length === next.length &&
    next.every((item, i) => item === previous[i])
    ? previous
    : next;
}

/** Persisted data deliberately contains no renderer state. */
export function graph(
  board: Board,
  missing: string[],
  catalog: TypeCatalog = emptyCatalog(),
  resolveColour: (value: string) => string = fallbackColour,
  previous?: GraphSnapshot,
): GraphSnapshot {
  // State messages are cloned across hosts. Compare only graph inputs so a
  // rename or comment change can bypass template resolution and ranking.
  const input = board;
  if (
    previous &&
    previous.resolveColour === resolveColour &&
    equalJson(previous.input.nodes, board.nodes) &&
    equalJson(previous.input.edges, board.edges) &&
    equalJson(previous.input.layout, board.layout) &&
    equalJson(previous.input.templates, board.templates) &&
    equalJson(previous.catalog, catalog) &&
    equalJson(previous.missing, missing)
  ) {
    return {
      ...previous,
      board: {
        ...board,
        nodes: previous.board.nodes,
        edges: previous.board.edges,
        layout: previous.board.layout,
        templates: previous.board.templates,
      },
    };
  }
  board = resolveGroupTypes(board);
  const oldNodes = new Map(previous?.nodes.map((node) => [node.id, node]));
  const oldEdges = new Map(previous?.edges.map((edge) => [edge.id, edge]));
  const pairs = new Map<string, number>();
  const objects = allObjects(board);
  const missingIds = new Set(missing);
  const typesById = new Map(catalog.types.map((type) => [type.id, type]));
  const templatesById = new Map(
    board.templates?.map((template) => [template.id, template]),
  );
  const visuals = new Map<string, ObjectVisual>();
  const explicitOrder = hasRenderingOrder(board);
  const ordered = orderedObjects(board);
  const groupCount = ordered.filter((object) => !!object.kind).length;
  const ranks = new Map(
    ordered.map((object, index) => [object.id, index - groupCount + 1]),
  );
  const nodes = objects.map((object): ObjectNode => {
    const template = object.templateId
      ? templatesById.get(object.templateId)
      : undefined;
    const definition = template
      ? groupTypeDefinition(template)
      : object.typeId
        ? typesById.get(object.typeId)
        : undefined;
    const old = oldNodes.get(object.id);
    const layout = board.layout.objects[object.id];
    const sameType =
      old &&
      equalJson(old.data.definition, definition) &&
      old.data.object.typeId === object.typeId &&
      old.data.object.kind === object.kind;
    const visual =
      sameType && equalJson(previous?.board.layout.objects[object.id], layout)
        ? old.data.visual
        : resolveVisual(object, layout, catalog);
    visuals.set(object.id, visual);
    const zIndex = explicitOrder
      ? object.kind
        ? ranks.get(object.id)! - 1
        : ranks.get(object.id)
      : object.kind
        ? -1001
        : 0;
    const missing = missingIds.has(object.id);
    if (
      old &&
      old.data.visual === visual &&
      old.data.missing === missing &&
      equalJson(old.data.object, object)
    ) {
      return old.zIndex === zIndex ? old : { ...old, zIndex };
    }
    return {
      id: object.id,
      type: 'object',
      zIndex,
      position: { x: visual.x, y: visual.y },
      style: { width: visual.width, height: visual.height },
      data: {
        object,
        visual,
        definition,
        missingType: !!object.typeId && !definition,
        missing,
      },
    };
  });
  const edges = board.edges.map((edge): ConnectorEdge => {
    const visual = board.layout.connectors[edge.id];
    const sourceVisual = visuals.get(edge.source)!;
    const colourObject =
      visual.colourMode === 'target' ? visuals.get(edge.target)! : sourceVisual;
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
    let offset = 0;
    if (edge.source === edge.target) {
      const key =
        edge.source + ':' + visual.sourceSide + ':' + visual.targetSide;
      offset = pairs.get(key) ?? 0;
      pairs.set(key, offset + 1);
    }
    const old = oldEdges.get(edge.id);
    const markerColor =
      edge.direction === 'none' ? undefined : resolveColour(color!);
    const markerMatches = (
      marker: ConnectorEdge['markerEnd'],
      visible: boolean,
    ) =>
      visible
        ? typeof marker === 'object' && marker.color === markerColor
        : !marker;
    if (
      old?.data &&
      old.source === edge.source &&
      old.target === edge.target &&
      old.label === edge.label &&
      old.data.offset === offset &&
      old.data.sourceBounds === sourceVisual &&
      old.data.autoOutlineSource === autoOutlineSource &&
      old.data.visual.color === color &&
      equalJson(previous?.board.layout.connectors[edge.id], visual) &&
      markerMatches(old.markerStart, edge.direction === 'both') &&
      markerMatches(old.markerEnd, edge.direction !== 'none')
    )
      return old;
    const effectiveVisual = { ...visual, color };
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
        offset,
        sourceBounds: sourceVisual,
        ...(autoOutlineSource && { autoOutlineSource }),
      },
      markerStart:
        edge.direction === 'both'
          ? {
              type: MarkerType.ArrowClosed,
              color: markerColor,
            }
          : undefined,
      markerEnd:
        edge.direction !== 'none'
          ? {
              type: MarkerType.ArrowClosed,
              color: markerColor,
            }
          : undefined,
      ariaLabel: `Relationship ${edge.label || 'unlabeled'}`,
    };
  });
  return {
    input,
    catalog,
    missing,
    resolveColour,
    board,
    nodes: reuseArray(previous?.nodes, nodes),
    edges: reuseArray(previous?.edges, edges),
  };
}

// Renderer copies are valid while the input identity and computed rank match.
const raisedNodes = new WeakMap<ObjectNode, ObjectNode>();
const raisedEdges = new WeakMap<ConnectorEdge, ConnectorEdge>();

/** Temporary renderer ranks; selection never changes the saved stacking order. */
export function elevateSelection(nodes: ObjectNode[], edges: ConnectorEdge[]) {
  let min = 0,
    max = 0;
  for (const node of nodes) {
    min = Math.min(min, node.zIndex ?? 0);
    max = Math.max(max, node.zIndex ?? 0);
  }
  const offset = max - min + 1;
  const frameEntries = new Set<string>();
  for (const node of nodes) {
    if (!node.selected) continue;

    // Raised frames must keep their contents visible above their background.
    for (const child of allObjects({ nodes: node.data.object.entries ?? [] }))
      frameEntries.add(child.id);
  }
  return {
    // Leave integer slots between object ranks for foreground labels.
    nodes: nodes.map((node) => {
      const selectedByFrame = frameEntries.has(node.id);
      const zIndex =
        ((node.zIndex ?? 0) + (node.selected || selectedByFrame ? offset : 0)) *
        2;
      if (!selectedByFrame && zIndex === node.zIndex) return node;
      const old = raisedNodes.get(node);
      if (
        old?.zIndex === zIndex &&
        !!old.data.selectedByFrame === selectedByFrame
      )
        return old;
      const next = {
        ...node,
        zIndex,
        data: selectedByFrame ? { ...node.data, selectedByFrame } : node.data,
      };
      raisedNodes.set(node, next);
      return next;
    }),
    edges: edges.map((edge) => {
      const zIndex = edge.selected ? (max + offset + 1) * 2 : edge.zIndex;
      const labelZIndex =
        (edge.selected ? (max + offset + 1) * 2 : max * 2) + 1;
      const old = raisedEdges.get(edge);
      if (old?.data?.labelZIndex === labelZIndex && old.zIndex === zIndex)
        return old;
      const next = { ...edge, zIndex, data: { ...edge.data!, labelZIndex } };
      raisedEdges.set(edge, next);
      return next;
    }),
  };
}

// Host data wins over local previews once the gesture ends, including when
// the host rejected the edit and sent back the same snapshot.
export function reconcileNodes(
  previous: ObjectNode[],
  next: ObjectNode[],
  initial: Set<string>,
  active: boolean,
  lookup: ReadonlyMap<string, Pick<ObjectNode, 'measured'>>,
) {
  const byId = new Map(previous.map((node) => [node.id, node]));
  return reuseArray(
    previous,
    next.map((node) => {
      const old = byId.get(node.id);
      const selected = !node.hidden && (old?.selected ?? initial.has(node.id));
      // Preserve handle bounds even between DOM measurement and onNodesChange.
      const measured = lookup.get(node.id)?.measured ?? old?.measured;
      const geometry = active && old ? old : node;
      if (
        old &&
        old.data === node.data &&
        old.zIndex === node.zIndex &&
        old.selected === selected &&
        old.position === geometry.position &&
        old.style === geometry.style &&
        old.measured?.width === measured?.width &&
        old.measured?.height === measured?.height
      )
        return old;
      return {
        ...node,
        selected,
        position: geometry.position,
        style: geometry.style,
        ...(measured && { measured }),
      };
    }),
  );
}

export function reconcileEdges(
  previous: ConnectorEdge[],
  next: ConnectorEdge[],
  initial: Set<string>,
) {
  const byId = new Map(previous.map((edge) => [edge.id, edge]));
  return reuseArray(
    previous,
    next.map((edge) => {
      const old = byId.get(edge.id);
      const selected = !edge.hidden && (old?.selected ?? initial.has(edge.id));
      return old &&
        old.data === edge.data &&
        old.selected === selected &&
        old.markerStart === edge.markerStart &&
        old.markerEnd === edge.markerEnd
        ? old
        : { ...edge, selected };
    }),
  );
}
