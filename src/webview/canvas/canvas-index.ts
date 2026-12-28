import {
  allObjects,
  type Board,
  type CanvasObject,
  type Connector,
  type Position,
} from '../../board/model';
import { routeIntersectsBox } from '../../board/layout/routing';
import { textSizePixels } from '../../board/rendering/text-formatting';
import type { ConnectorEdge, ObjectNode } from './graph';
import { buildSnapIndex, type SnapIndex, type SnapRect } from './snapping';
import {
  SpatialIndex,
  type Bounds2D,
  type SpatialEntry,
} from './spatial-index';

function pointToSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq),
  );
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function routeBounds(
  id: string,
  points: Position[],
):
  | SpatialEntry<{
      id: string;
      points: Position[];
    }>
  | undefined {
  if (!points.length) return undefined;
  let minX = points[0].x;
  let maxX = minX;
  let minY = points[0].y;
  let maxY = minY;
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { item: { id, points }, minX, minY, maxX, maxY };
}

/** Spatial R-tree over polyline connection routes for viewport, box, and hit-test queries. */
export class RouteSpatialIndex {
  readonly size: number;
  readonly estimatedBytes: number;
  private readonly tree: SpatialIndex<{ id: string; points: Position[] }>;

  constructor(routes: Iterable<readonly [string, Position[]]>) {
    const entries: SpatialEntry<{ id: string; points: Position[] }>[] = [];
    for (const [id, points] of routes) {
      const entry = routeBounds(id, points);
      if (entry) entries.push(entry);
    }
    this.size = entries.length;
    this.tree = new SpatialIndex(entries);
    this.estimatedBytes = this.tree.estimatedBytes + entries.length * 32 + 64;
  }

  /** Return IDs of routes whose segments intersect `box`. */
  queryIntersectingBox(box: Bounds2D): string[] {
    const hits: string[] = [];
    this.tree.forEachInBox(box, (entry) => {
      if (routeIntersectsBox(entry.points, box)) hits.push(entry.id);
    });
    return hits;
  }

  /**
   * Return `'all'` in O(1) when every route lies within `view`, otherwise the
   * exact set of route IDs intersecting `view`.
   */
  queryViewport(view: Bounds2D): 'all' | ReadonlySet<string> {
    if (this.tree.enclosesAll(view)) return 'all';
    const visible = new Set<string>();
    this.tree.forEachInBox(view, (entry) => {
      const start = entry.points[0];
      if (
        (start &&
          start.x >= view.left &&
          start.x <= view.right &&
          start.y >= view.top &&
          start.y <= view.bottom) ||
        routeIntersectsBox(entry.points, view)
      )
        visible.add(entry.id);
    });
    return visible;
  }

  /** Return routes within `tolerance` of `point`, sorted nearest-first then by ID. */
  hitTest(
    point: { x: number; y: number },
    tolerance: number,
  ): { id: string; distance: number }[] {
    const hits: { id: string; distance: number }[] = [];
    this.tree.forEachInBox(
      {
        left: point.x - tolerance,
        top: point.y - tolerance,
        right: point.x + tolerance,
        bottom: point.y + tolerance,
      },
      (entry) => {
        const pts = entry.points;
        let distance = Infinity;
        if (pts.length === 1) {
          distance = Math.hypot(point.x - pts[0].x, point.y - pts[0].y);
        } else {
          for (let i = 1; i < pts.length; i++) {
            const d = pointToSegmentDistance(
              point.x,
              point.y,
              pts[i - 1].x,
              pts[i - 1].y,
              pts[i].x,
              pts[i].y,
            );
            if (d < distance) distance = d;
          }
        }
        if (distance <= tolerance) hits.push({ id: entry.id, distance });
      },
    );
    hits.sort(
      (a, b) =>
        a.distance - b.distance || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    return hits;
  }
}

let renderedRoutesVersion = 0;
const cachedRouteIndexes = new WeakMap<
  ReadonlyMap<string, Position[]>,
  { version: number; index: RouteSpatialIndex }
>();

/** Mark rendered connection routes dirty so the next spatial query rebuilds lazily. */
export function invalidateRenderedRoutes(): void {
  renderedRoutesVersion++;
}

/**
 * Return a lazily built, version-cached `RouteSpatialIndex` for a plain `Map`.
 * Keeps native `Map.prototype.set` / `delete` speed on route mounts and updates.
 */
export function getRenderedRouteIndex(
  routes: ReadonlyMap<string, Position[]>,
): RouteSpatialIndex {
  const cached = cachedRouteIndexes.get(routes);
  if (cached && cached.version === renderedRoutesVersion) return cached.index;
  const index = new RouteSpatialIndex(routes);
  cachedRouteIndexes.set(routes, { version: renderedRoutesVersion, index });
  return index;
}

interface BoardTopology {
  readonly board: Board | undefined;
  readonly objectById: ReadonlyMap<string, CanvasObject>;
  readonly connectorById: ReadonlyMap<string, Connector>;
  readonly parentById: ReadonlyMap<string, string>;
  readonly ancestorsById: ReadonlyMap<string, readonly string[]>;
  readonly descendantsById: ReadonlyMap<string, readonly string[]>;
  readonly groupIdMembers: ReadonlyMap<string, readonly string[]>;
  readonly estimatedBytes: number;
}

function buildBoardTopology(board: Board | undefined): BoardTopology {
  const objectById = new Map<string, CanvasObject>();
  const connectorById = new Map<string, Connector>();
  const parentById = new Map<string, string>();
  const ancestorsById = new Map<string, string[]>();
  const descendantsById = new Map<string, string[]>();
  const groupIdMembers = new Map<string, string[]>();

  if (board) {
    const visit = (nodes: readonly CanvasObject[], ancestors: string[]) => {
      for (const node of nodes) {
        objectById.set(node.id, node);
        if (ancestors.length) {
          parentById.set(node.id, ancestors[ancestors.length - 1]);
          ancestorsById.set(node.id, ancestors.slice());
        }
        if (node.groupId) {
          const members = groupIdMembers.get(node.groupId);
          if (members) members.push(node.id);
          else groupIdMembers.set(node.groupId, [node.id]);
        }
        if (node.entries?.length) {
          const nextAncestors = [...ancestors, node.id];
          const descendants: string[] = [];
          for (const entry of allObjects({ nodes: node.entries }))
            descendants.push(entry.id);
          descendantsById.set(node.id, descendants);
          visit(node.entries, nextAncestors);
        }
      }
    };
    visit(board.nodes, []);
    for (const edge of board.edges) connectorById.set(edge.id, edge);
  }

  const estimatedBytes =
    (objectById.size + connectorById.size + parentById.size) * 48 +
    (ancestorsById.size + descendantsById.size + groupIdMembers.size) * 40 +
    128;

  return {
    board,
    objectById,
    connectorById,
    parentById,
    ancestorsById,
    descendantsById,
    groupIdMembers,
    estimatedBytes,
  };
}

interface EdgeTopology {
  readonly signature: readonly {
    id: string;
    source: string;
    target: string;
    hidden: boolean;
  }[];
  readonly incidentIdsByObjectId: ReadonlyMap<string, readonly string[]>;
  readonly estimatedBytes: number;
}

function sameEdgeTopology(
  previous: EdgeTopology,
  edges: readonly ConnectorEdge[],
): boolean {
  const sig = previous.signature;
  if (sig.length !== edges.length) return false;
  for (let i = 0; i < edges.length; i++) {
    const a = sig[i];
    const b = edges[i];
    if (
      a.id !== b.id ||
      a.source !== b.source ||
      a.target !== b.target ||
      a.hidden !== !!b.hidden
    )
      return false;
  }
  return true;
}

function buildEdgeTopology(edges: readonly ConnectorEdge[]): EdgeTopology {
  const signature = new Array<{
    id: string;
    source: string;
    target: string;
    hidden: boolean;
  }>(edges.length);
  const incident = new Map<string, string[]>();
  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    signature[i] = {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      hidden: !!edge.hidden,
    };
    let sourceList = incident.get(edge.source);
    if (!sourceList) {
      sourceList = [];
      incident.set(edge.source, sourceList);
    }
    sourceList.push(edge.id);
    if (edge.target !== edge.source) {
      let targetList = incident.get(edge.target);
      if (!targetList) {
        targetList = [];
        incident.set(edge.target, targetList);
      }
      targetList.push(edge.id);
    }
  }
  return {
    signature,
    incidentIdsByObjectId: incident,
    estimatedBytes: edges.length * 64 + incident.size * 32 + 96,
  };
}

interface GeometrySignatureEntry {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  styleWidth: number;
  styleHeight: number;
  hidden: boolean;
  selectable: boolean;
  kind: string | undefined;
  text: string;
  label: string;
  textSize: unknown;
}

interface GeometryCache {
  readonly token: object;
  readonly signature: readonly GeometrySignatureEntry[];
  readonly rects: readonly SnapRect[];
  readonly visibleRects: readonly SnapRect[];
  readonly visibleNodes: readonly ObjectNode[];
  readonly orderById: ReadonlyMap<string, number>;
  snapIndexValue: SnapIndex | undefined;
  objectBoundsIndexValue: SpatialIndex<ObjectNode> | undefined;
  viewportObjectIndexValue: SpatialIndex<ObjectNode> | undefined;
}

function nodeLabel(node: ObjectNode): string {
  return (
    node.data.definition?.name ??
    node.data.object.objectType ??
    (node.data.object.typeId ? 'Missing type: ' + node.data.object.typeId : '')
  );
}

function sameNodeGeometry(
  previous: GeometryCache,
  nodes: readonly ObjectNode[],
): boolean {
  const sig = previous.signature;
  if (sig.length !== nodes.length) return false;
  for (let i = 0; i < nodes.length; i++) {
    const a = sig[i];
    const node = nodes[i];
    const v = node.data.visual;
    if (
      a.id !== node.id ||
      a.x !== node.position.x ||
      a.y !== node.position.y ||
      a.width !== (node.measured?.width ?? v.width) ||
      a.height !== (node.measured?.height ?? v.height) ||
      a.styleWidth !== Number(node.style?.width ?? v.width) ||
      a.styleHeight !== Number(node.style?.height ?? v.height) ||
      a.hidden !== !!node.hidden ||
      a.selectable !== (node.selectable !== false) ||
      a.kind !== node.data.object.kind ||
      a.text !== node.data.object.text ||
      a.label !== nodeLabel(node) ||
      a.textSize !== v.textSize
    )
      return false;
  }
  return true;
}

function buildGeometryCache(nodes: readonly ObjectNode[]): GeometryCache {
  const count = nodes.length;
  const signature = new Array<GeometrySignatureEntry>(count);
  const rects = new Array<SnapRect>(count);
  const visibleRects: SnapRect[] = [];
  const visibleNodes: ObjectNode[] = [];
  const orderById = new Map<string, number>();

  for (let i = 0; i < count; i++) {
    const node = nodes[i];
    const v = node.data.visual;
    const width = node.measured?.width ?? v.width;
    const height = node.measured?.height ?? v.height;
    const styleWidth = Number(node.style?.width ?? v.width);
    const styleHeight = Number(node.style?.height ?? v.height);
    const hidden = !!node.hidden;
    const label = nodeLabel(node);

    signature[i] = {
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width,
      height,
      styleWidth,
      styleHeight,
      hidden,
      selectable: node.selectable !== false,
      kind: node.data.object.kind,
      text: node.data.object.text,
      label,
      textSize: v.textSize,
    };
    rects[i] = {
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width: styleWidth,
      height: styleHeight,
    };
    orderById.set(node.id, i);
    if (!hidden) {
      visibleRects.push({
        id: node.id,
        x: node.position.x,
        y: node.position.y,
        width,
        height,
        kind: node.data.object.kind,
      });
      visibleNodes.push(node);
    }
  }

  return {
    token: {},
    signature,
    rects,
    visibleRects,
    visibleNodes,
    orderById,
    snapIndexValue: undefined,
    objectBoundsIndexValue: undefined,
    viewportObjectIndexValue: undefined,
  };
}

export interface CanvasIndex {
  readonly board: Board | undefined;
  readonly nodes: readonly ObjectNode[];
  readonly edges: readonly ConnectorEdge[];
  readonly geometryToken: object;

  // Layer 1: board topology (lazy)
  readonly objectById: ReadonlyMap<string, CanvasObject>;
  readonly connectorById: ReadonlyMap<string, Connector>;
  readonly parentById: ReadonlyMap<string, string>;
  readonly ancestorsById: ReadonlyMap<string, readonly string[]>;
  readonly descendantsById: ReadonlyMap<string, readonly string[]>;
  readonly groupIdMembers: ReadonlyMap<string, readonly string[]>;
  linkedSelectionIds(ids: Iterable<string>): string[];
  selectionIds(ids: Iterable<string>): string[];

  // Layer 2: edge lookup & adjacency (lazy)
  readonly edgeById: ReadonlyMap<string, ConnectorEdge>;
  readonly incidentEdgesByObjectId: ReadonlyMap<
    string,
    readonly ConnectorEdge[]
  >;
  incidentEdges(objectIds: Iterable<string>): ConnectorEdge[];
  internalEdges(objectIds: ReadonlySet<string>): ConnectorEdge[];

  // Layer 3: node lookup & lazy geometry indexes
  readonly nodeById: ReadonlyMap<string, ObjectNode>;
  readonly rects: readonly SnapRect[];
  readonly visibleRects: readonly SnapRect[];
  readonly snapIndex: SnapIndex;
  readonly objectBoundsIndex: SpatialIndex<ObjectNode>;
  readonly viewportObjectIndex: SpatialIndex<ObjectNode>;

  queryObjectsInBox(box: Bounds2D): ObjectNode[];
  querySelectionHits(box: Bounds2D): ObjectNode[];
  queryViewportObjects(view: Bounds2D): 'all' | ReadonlySet<string>;
  hitTestObjects(point: { x: number; y: number }): ObjectNode[];
  hitTestTopObject(point: { x: number; y: number }): ObjectNode | undefined;
  estimatedBytes(): number;
}

class CanvasIndexImpl implements CanvasIndex {
  readonly board: Board | undefined;
  readonly nodes: readonly ObjectNode[];
  readonly edges: readonly ConnectorEdge[];

  private _previous: CanvasIndexImpl | undefined;
  private _topology: BoardTopology | undefined;
  private _edgeTopology: EdgeTopology | undefined;
  private _geometry: GeometryCache | undefined;
  private _nodeById: ReadonlyMap<string, ObjectNode> | undefined;
  private _edgeById: ReadonlyMap<string, ConnectorEdge> | undefined;
  private _incidentEdgesCache:
    ReadonlyMap<string, readonly ConnectorEdge[]> | undefined;

  constructor(
    previous: CanvasIndexImpl | undefined,
    board: Board | undefined,
    nodes: readonly ObjectNode[],
    edges: readonly ConnectorEdge[],
  ) {
    // Cap the unmaterialized chain to at most one prior snapshot.
    if (previous) previous._previous = undefined;
    this._previous = previous;
    this.board = board;
    this.nodes = nodes;
    this.edges = edges;
  }

  private _maybeReleasePrevious(): void {
    if (
      this._previous &&
      this._topology &&
      this._edgeTopology &&
      this._geometry &&
      this._nodeById &&
      this._edgeById
    )
      this._previous = undefined;
  }

  private _getTopology(): BoardTopology {
    if (!this._topology) {
      const prev = this._previous;
      this._topology =
        prev?._topology && prev.board === this.board
          ? prev._topology
          : buildBoardTopology(this.board);
      this._maybeReleasePrevious();
    }
    return this._topology;
  }

  private _getEdgeTopology(): EdgeTopology {
    if (!this._edgeTopology) {
      const prev = this._previous;
      this._edgeTopology =
        prev?._edgeTopology &&
        (prev.edges === this.edges ||
          sameEdgeTopology(prev._edgeTopology, this.edges))
          ? prev._edgeTopology
          : buildEdgeTopology(this.edges);
      this._maybeReleasePrevious();
    }
    return this._edgeTopology;
  }

  private _getGeometry(): GeometryCache {
    if (!this._geometry) {
      const prev = this._previous;
      this._geometry =
        prev?._geometry &&
        (prev.nodes === this.nodes ||
          sameNodeGeometry(prev._geometry, this.nodes))
          ? prev._geometry
          : buildGeometryCache(this.nodes);
      this._maybeReleasePrevious();
    }
    return this._geometry;
  }

  get nodeById(): ReadonlyMap<string, ObjectNode> {
    if (!this._nodeById) {
      const prev = this._previous;
      this._nodeById =
        prev?._nodeById && prev.nodes === this.nodes
          ? prev._nodeById
          : new Map(this.nodes.map((node) => [node.id, node]));
      this._maybeReleasePrevious();
    }
    return this._nodeById;
  }

  get edgeById(): ReadonlyMap<string, ConnectorEdge> {
    if (!this._edgeById) {
      const prev = this._previous;
      this._edgeById =
        prev?._edgeById && prev.edges === this.edges
          ? prev._edgeById
          : new Map(this.edges.map((edge) => [edge.id, edge]));
      this._maybeReleasePrevious();
    }
    return this._edgeById;
  }

  get geometryToken(): object {
    return this._getGeometry().token;
  }
  get objectById(): ReadonlyMap<string, CanvasObject> {
    return this._getTopology().objectById;
  }
  get connectorById(): ReadonlyMap<string, Connector> {
    return this._getTopology().connectorById;
  }
  get parentById(): ReadonlyMap<string, string> {
    return this._getTopology().parentById;
  }
  get ancestorsById(): ReadonlyMap<string, readonly string[]> {
    return this._getTopology().ancestorsById;
  }
  get descendantsById(): ReadonlyMap<string, readonly string[]> {
    return this._getTopology().descendantsById;
  }
  get groupIdMembers(): ReadonlyMap<string, readonly string[]> {
    return this._getTopology().groupIdMembers;
  }
  get rects(): readonly SnapRect[] {
    return this._getGeometry().rects;
  }
  get visibleRects(): readonly SnapRect[] {
    return this._getGeometry().visibleRects;
  }

  get incidentEdgesByObjectId(): ReadonlyMap<string, readonly ConnectorEdge[]> {
    if (!this._incidentEdgesCache) {
      const map = new Map<string, ConnectorEdge[]>();
      const edgeById = this.edgeById;
      for (const [objectId, edgeIds] of this._getEdgeTopology()
        .incidentIdsByObjectId) {
        const list: ConnectorEdge[] = [];
        for (const edgeId of edgeIds) {
          const edge = edgeById.get(edgeId);
          if (edge) list.push(edge);
        }
        map.set(objectId, list);
      }
      this._incidentEdgesCache = map;
    }
    return this._incidentEdgesCache;
  }

  get snapIndex(): SnapIndex {
    const geometry = this._getGeometry();
    if (!geometry.snapIndexValue)
      geometry.snapIndexValue = buildSnapIndex(geometry.visibleRects);
    return geometry.snapIndexValue;
  }

  get objectBoundsIndex(): SpatialIndex<ObjectNode> {
    const geometry = this._getGeometry();
    if (!geometry.objectBoundsIndexValue) {
      const entries: SpatialEntry<ObjectNode>[] = [];
      for (const node of geometry.visibleNodes) {
        const width = node.measured?.width ?? node.data.visual.width;
        const height = node.measured?.height ?? node.data.visual.height;
        entries.push({
          item: node,
          minX: node.position.x,
          minY: node.position.y,
          maxX: node.position.x + width,
          maxY: node.position.y + height,
        });
      }
      geometry.objectBoundsIndexValue = new SpatialIndex(entries);
    }
    return geometry.objectBoundsIndexValue;
  }

  get viewportObjectIndex(): SpatialIndex<ObjectNode> {
    const geometry = this._getGeometry();
    if (!geometry.viewportObjectIndexValue) {
      const entries: SpatialEntry<ObjectNode>[] = [];
      for (const node of geometry.visibleNodes) {
        const v = node.data.visual;
        const width = node.measured?.width ?? v.width;
        const height = node.measured?.height ?? v.height;
        const font = Math.max(16, textSizePixels(v.textSize));
        const label = nodeLabel(node);
        const dx = font * 4;
        const dy = 2 * font * (node.data.object.text.length + label.length + 4);
        entries.push({
          item: node,
          minX: node.position.x - dx,
          minY: node.position.y - dy,
          maxX: node.position.x + width + dx,
          maxY: node.position.y + height + dy,
        });
      }
      geometry.viewportObjectIndexValue = new SpatialIndex(entries);
    }
    return geometry.viewportObjectIndexValue;
  }

  linkedSelectionIds(ids: Iterable<string>): string[] {
    const topology = this._getTopology();
    const selected = new Set<string>(ids);
    const groups = new Set<string>();
    for (const id of selected) {
      const gid = topology.objectById.get(id)?.groupId;
      if (gid) groups.add(gid);
    }
    for (const gid of groups) {
      const members = topology.groupIdMembers.get(gid);
      if (!members) continue;
      for (const memberId of members) selected.add(memberId);
    }
    return [...selected];
  }

  selectionIds(ids: Iterable<string>): string[] {
    const topology = this._getTopology();
    const selected = new Set<string>(ids);
    const expandedGroups = new Set<string>();
    const queue = [...selected];
    while (queue.length > 0) {
      const id = queue.pop()!;
      const obj = topology.objectById.get(id);
      if (!obj) continue;
      if (obj.groupId && !expandedGroups.has(obj.groupId)) {
        expandedGroups.add(obj.groupId);
        const members = topology.groupIdMembers.get(obj.groupId);
        if (members) {
          for (const memberId of members) {
            if (!selected.has(memberId)) {
              selected.add(memberId);
              queue.push(memberId);
            }
          }
        }
      }
      if (obj.entries?.length) {
        for (const entry of obj.entries) {
          if (!selected.has(entry.id)) {
            selected.add(entry.id);
            queue.push(entry.id);
          }
        }
      }
    }
    return [...selected];
  }

  incidentEdges(objectIds: Iterable<string>): ConnectorEdge[] {
    const edgeTopology = this._getEdgeTopology();
    const edgeById = this.edgeById;
    const seen = new Set<string>();
    const result: ConnectorEdge[] = [];
    for (const objectId of objectIds) {
      const ids = edgeTopology.incidentIdsByObjectId.get(objectId);
      if (!ids) continue;
      for (const edgeId of ids) {
        if (seen.has(edgeId)) continue;
        seen.add(edgeId);
        const edge = edgeById.get(edgeId);
        if (edge) result.push(edge);
      }
    }
    return result;
  }

  internalEdges(objectIds: ReadonlySet<string>): ConnectorEdge[] {
    const edgeTopology = this._getEdgeTopology();
    const edgeById = this.edgeById;
    const seen = new Set<string>();
    const result: ConnectorEdge[] = [];
    for (const objectId of objectIds) {
      const ids = edgeTopology.incidentIdsByObjectId.get(objectId);
      if (!ids) continue;
      for (const edgeId of ids) {
        if (seen.has(edgeId)) continue;
        const edge = edgeById.get(edgeId);
        if (edge && objectIds.has(edge.source) && objectIds.has(edge.target)) {
          seen.add(edgeId);
          result.push(edge);
        }
      }
    }
    return result;
  }

  queryObjectsInBox(box: Bounds2D): ObjectNode[] {
    return this.objectBoundsIndex.queryBox(box);
  }

  querySelectionHits(box: Bounds2D): ObjectNode[] {
    if (box.right <= box.left || box.bottom <= box.top) return [];
    const nodeById = this.nodeById;
    const hits: ObjectNode[] = [];
    this.objectBoundsIndex.forEachInBox(box, (node) => {
      if (node.hidden || node.selectable === false) return;
      const width = node.measured?.width ?? node.data.visual.width;
      const height = node.measured?.height ?? node.data.visual.height;
      const nx = node.position.x;
      const ny = node.position.y;
      if (node.data.object.kind) {
        if (
          nx >= box.left &&
          ny >= box.top &&
          nx + width <= box.right &&
          ny + height <= box.bottom
        )
          hits.push(nodeById.get(node.id) ?? node);
      } else if (
        nx < box.right &&
        ny < box.bottom &&
        nx + width > box.left &&
        ny + height > box.top
      ) {
        hits.push(nodeById.get(node.id) ?? node);
      }
    });
    return hits;
  }

  queryViewportObjects(view: Bounds2D): 'all' | ReadonlySet<string> {
    if (this.viewportObjectIndex.enclosesAll(view)) return 'all';
    const visible = new Set<string>();
    this.viewportObjectIndex.forEachInBox(view, (node) => visible.add(node.id));
    return visible;
  }

  hitTestObjects(point: { x: number; y: number }): ObjectNode[] {
    const geometry = this._getGeometry();
    const nodeById = this.nodeById;
    const hits = this.objectBoundsIndex
      .queryPoint(point.x, point.y)
      .map((node) => nodeById.get(node.id) ?? node);
    hits.sort((a, b) => {
      const zDiff = (b.zIndex ?? 0) - (a.zIndex ?? 0);
      if (zDiff !== 0) return zDiff;
      return (
        (geometry.orderById.get(b.id) ?? 0) -
        (geometry.orderById.get(a.id) ?? 0)
      );
    });
    return hits;
  }

  hitTestTopObject(point: { x: number; y: number }): ObjectNode | undefined {
    return this.hitTestObjects(point)[0];
  }

  estimatedBytes(): number {
    return (
      (this._topology?.estimatedBytes ?? 0) +
      (this._edgeTopology?.estimatedBytes ?? 0) +
      (this._nodeById ? this._nodeById.size * 48 : 0) +
      (this._edgeById ? this._edgeById.size * 48 : 0) +
      (this._geometry ? this._geometry.rects.length * 96 : 0) +
      (this._geometry?.snapIndexValue?.estimatedBytes ?? 0) +
      (this._geometry?.objectBoundsIndexValue?.estimatedBytes ?? 0) +
      (this._geometry?.viewportObjectIndexValue?.estimatedBytes ?? 0)
    );
  }
}

/**
 * Create an O(1) lazy `CanvasIndex` handle for `(board, nodes, edges)`.
 * Each layer materializes only when queried and reuses the prior layer when unchanged.
 */
export function updateCanvasIndex(
  previous: CanvasIndex | undefined,
  board: Board | undefined,
  nodes: readonly ObjectNode[],
  edges: readonly ConnectorEdge[],
): CanvasIndex {
  const prev = previous instanceof CanvasIndexImpl ? previous : undefined;
  if (
    prev &&
    prev.board === board &&
    prev.nodes === nodes &&
    prev.edges === edges
  )
    return prev;
  return new CanvasIndexImpl(prev, board, nodes, edges);
}
