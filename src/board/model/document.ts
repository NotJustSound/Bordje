import type { LegendRow } from '../legend/order';
import type { TypeCatalog } from '../legend/types';
import type { TextAlignment, TextSize } from '../rendering/text-formatting';
import type { Shape } from '../rendering/shapes';
import type { BoardTemplate } from '../legend/templates';

export const sides = ['top', 'right', 'bottom', 'left'] as const;
export type Side = (typeof sides)[number];
export interface CanvasObject {
  id: string;
  text: string;
  comment?: string;
  /** Semantic membership independent of canvas frames and geometry. */
  groupId?: string;
  kind?: 'group';
  entries?: CanvasObject[];
  objectType?: string;
  typeId?: string;
  /** Shared group type metadata; contents and geometry remain instance-owned. */
  templateId?: string;
  file?: string;
  fileTarget?: { line?: number; text?: string };
  /** Optional HTTP(S) reference, independent of the workspace file link. */
  url?: string;
  /** Managed workspace-relative image asset, embedded PNG or HTTPS link, independent of code file links. */
  image?: string;
  [key: string]: unknown;
}
export function fileLabel({ file, fileTarget }: CanvasObject): string {
  if (!file) return '';
  const line = fileTarget?.line ? `:${fileTarget.line}` : '';
  const text = fileTarget?.text ? ` · ${fileTarget.text}` : '';
  return file + line + text;
}

export interface Connector {
  id: string;
  source: string;
  target: string;
  label: string;
  direction: 'none' | 'forward' | 'both';
  [key: string]: unknown;
}
export interface Position {
  x: number;
  y: number;
  [key: string]: unknown;
}
export interface TextFormatting {
  widthMode?: 'fixed' | 'auto';
  heightMode?: 'fixed' | 'auto';
  textSize?: TextSize;
  textAlign?: TextAlignment;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}
export interface Drawing {
  /** Points normalized to the object bounds, independent of renderer coordinates. */
  points: { x: number; y: number }[];
  strokeWidth: number;
}
export interface GroupAppearance {
  groupOutline?: boolean;
  groupFill?: boolean;
  groupFillColour?: string;
  groupOutlineColour?: string;
  groupOutlineStyle?: 'solid' | 'striped' | 'dotted';
  groupFillOpacity?: number;
  groupOutlineOpacity?: number;
  groupAutoColour?: 'fill' | 'outline' | 'none';
}
export interface ObjectVisual
  extends Position, TextFormatting, GroupAppearance {
  /** Empty text hides the inherited icon. Null resets it in a visual edit. */
  icon?: string | null;
  /** Configured lower bounds for text-fitted axes, separate from actual geometry. */
  minWidth?: number;
  minHeight?: number;
  displayName?: boolean;
  /** False follows type dimensions; omitted preserves legacy instance geometry. */
  widthOverride?: boolean;
  heightOverride?: boolean;
  drawing?: Drawing;
  /** Larger values render in front within the frame or ordinary-object layer. */
  zIndex?: number;
  width: number;
  height: number;
  shape: Shape;
  fill: string;
  border: string;
  color: string;
}
/** Numeric geometry plus optional local overrides of project type defaults. */
export type ObjectLayout = {
  groupOverrides?: Partial<
    Pick<
      ObjectVisual,
      | 'fill'
      | keyof GroupAppearance
      | 'displayName'
      | 'textSize'
      | 'textAlign'
      | 'bold'
      | 'italic'
      | 'underline'
    >
  >;
  drawing?: Drawing;
  zIndex?: number;
  displayName?: boolean;
  /** False follows type dimensions; omitted preserves legacy instance geometry. */
  widthOverride?: boolean;
  heightOverride?: boolean;
} & Position &
  GroupAppearance &
  Pick<ObjectVisual, 'width' | 'height' | 'minWidth' | 'minHeight' | 'icon'> &
  TextFormatting &
  Partial<Pick<ObjectVisual, 'shape' | 'fill' | 'border' | 'color'>>;
export interface ConnectorVisual {
  startMarker?: ConnectorMarker;
  endMarker?: ConnectorMarker;
  strokeWidth?: number;
  colourMode?: 'custom' | 'source' | 'target';
  routing: 'straight' | 'elbow';
  /** Omitted on older boards; renders as solid. */
  lineStyle?: 'solid' | 'striped' | 'dotted';
  /** Custom orthogonal bends in canvas coordinates; endpoint stubs stay automatic. */
  bendPoints?: Position[];
  /** Generated routes are discarded when an endpoint moves. Omitted means manual. */
  bendOrigin?: 'automatic';
  /** Label distance along the rendered route, from source (0) to target (1). */
  labelPosition?: number;
  /** Label displacement from its route anchor, in canvas coordinates. */
  labelOffset?: Position;
  labelOrientation?: 'horizontal' | 'vertical';
  sourceSide: Side;
  targetSide: Side;
  /** Optional for compatibility; new connectors copy the source outline colour. */
  color?: string;
  [key: string]: unknown;
}
export const connectorMarkers = [
  'none',
  'arrow',
  'triangle',
  'diamond-open',
  'diamond-filled',
] as const;
export type ConnectorMarker = (typeof connectorMarkers)[number];
export function connectorMarker(
  visual: ConnectorVisual,
  direction: Connector['direction'],
  end: 'start' | 'end',
): ConnectorMarker {
  return (
    (end === 'start' ? visual.startMarker : visual.endMarker) ??
    ((end === 'start' ? direction === 'both' : direction !== 'none')
      ? 'arrow'
      : 'none')
  );
}
export interface Board {
  templates?: BoardTemplate[];
  schemaVersion: 2 | 3;
  id: string;
  name: string;
  comment?: string;
  legend?: TypeCatalog;
  legendOrder?: LegendRow[];
  nodes: CanvasObject[];
  edges: Connector[];
  layout: {
    objects: Record<string, ObjectLayout>;
    connectors: Record<string, ConnectorVisual>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}
export type Operation =
  | { type: 'setBoardComment'; comment: string }
  | { type: 'createGroup'; ids: string[]; groupId: string }
  | { type: 'linkGroup'; ids: string[]; groupId: string }
  | { type: 'unlinkGroup'; ids: string[] }
  | { type: 'addObject'; node: CanvasObject; visual: ObjectLayout }
  | {
      type: 'addSiblingObject';
      source: string;
      side?: Side;
      node: CanvasObject;
      visual: ObjectLayout;
    }
  | {
      type: 'addLinkedObject';
      node: CanvasObject;
      visual: ObjectLayout;
      edge: Connector;
      connectorVisual: ConnectorVisual;
    }
  | {
      type: 'setType';
      id: string;
      typeId?: string;
      kind?: 'group';
      visual: ObjectLayout;
    }
  | {
      type: 'updateObject';
      id: string;
      changes: {
        text?: string;
        comment?: string;
        objectType?: string;
        url?: string;
      };
    }
  | {
      type: 'reorderObject';
      id: string;
      placement: 'foreground' | 'background';
    }
  | { type: 'setFileTarget'; id: string; target?: CanvasObject['fileTarget'] }
  | { type: 'setFile'; id: string; file?: string }
  | { type: 'updateVisual'; id: string; changes: Partial<ObjectVisual> }
  | {
      type: 'transform';
      connectorPositions?: ConnectorPosition[];
      items: {
        id: string;
        x: number;
        y: number;
        width?: number;
        height?: number;
      }[];
    }
  | { type: 'addConnector'; edge: Connector; visual: ConnectorVisual }
  | {
      type: 'updateConnector';
      id: string;
      changes: { label?: string; direction?: Connector['direction'] };
    }
  | {
      type: 'updateConnectorVisual';
      id: string;
      changes: Partial<ConnectorVisual>;
    }
  | { type: 'setConnectorPositions'; items: ConnectorPosition[] }
  | {
      type: 'reconnectConnector';
      id: string;
      end: 'source' | 'target';
      objectId: string;
      side: Side;
    }
  | {
      type: 'reconnectConnectors';
      items: {
        id: string;
        end: 'source' | 'target';
        objectId: string;
        side: Side;
      }[];
    }
  | { type: 'invertConnector'; id: string }
  | { type: 'duplicate'; ids: string[]; idMap: Record<string, string> }
  | { type: 'delete'; ids: string[] };

export interface ConnectorPosition {
  id: string;
  bendPoints?: Position[];
}
export function createBoard(id: string, name: string): Board {
  return {
    schemaVersion: 3,
    id,
    name,
    nodes: [],
    edges: [],
    layout: { objects: {}, connectors: {} },
  };
}
/** Meaning stays nested in JSON; consumers can traverse the same objects by ID. */
export function allObjects(board: Pick<Board, 'nodes'>): CanvasObject[] {
  return board.nodes.flatMap((node) => [
    node,
    ...allObjects({ nodes: node.entries ?? [] }),
  ]);
}
/** Expand linked membership without selecting Group contents in the renderer. */
export function linkedSelectionIds(
  board: Pick<Board, 'nodes'>,
  ids: string[],
): string[] {
  const selected = new Set(ids);
  const objects = allObjects(board);
  const groups = new Set(
    objects
      .filter((node) => selected.has(node.id))
      .flatMap((node) => (node.groupId ? [node.groupId] : [])),
  );
  for (const node of objects)
    if (node.groupId && groups.has(node.groupId)) selected.add(node.id);
  return [...selected];
}
export function selectionIds(board: Board, ids: string[]): string[] {
  let selected = new Set(ids);
  let size: number;
  do {
    size = selected.size;
    selected = new Set(linkedSelectionIds(board, [...selected]));
    for (const node of allObjects(board))
      if (selected.has(node.id))
        for (const entry of node.entries ?? []) selected.add(entry.id);
  } while (selected.size !== size);
  return [...selected];
}
/** Legacy boards keep temporary selection elevation until an explicit order is set. */
export function hasRenderingOrder(board: Board): boolean {
  return allObjects(board).some(
    (object) => board.layout.objects[object.id].zIndex !== undefined,
  );
}
/** Back to front, with stable document order for omitted or equal ranks. */
export function orderedObjects(board: Board): CanvasObject[] {
  return allObjects(board).sort(
    (a, b) =>
      Number(!!b.kind) - Number(!!a.kind) ||
      (board.layout.objects[a.id].zIndex ?? 0) -
        (board.layout.objects[b.id].zIndex ?? 0),
  );
}
