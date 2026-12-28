import { oppositeSide } from '../../board/layout/placement';
import {
  BaseEdge,
  Position,
  getSmoothStepPath,
  useConnection,
  useReactFlow,
  type ConnectionLineComponentProps,
} from '@xyflow/react';
import { sides, type Side } from '../../board/model';
import { closeFacingRoute } from '../../board/layout/routing';
import type { ConnectorEdge, ObjectNode } from '../canvas/graph';
import { useThemedVisual } from '../controls/theme-colours';
import { sidePoint, edgeAttachment, polyline } from './connection-geometry';
import { type DropPreviewData, DropPreview } from '../canvas/drop-preview';

export function containsConnectionSource(node: ObjectNode, sourceId: string) {
  return (
    node.data.object.entries?.some((entry) => entry.id === sourceId) ?? false
  );
}

export function connectionTarget(
  point: { x: number; y: number },
  lookupNode: ObjectNode[] | ((id: string) => ObjectNode | undefined),
  sourceId: string,
) {
  const element = document
    .elementFromPoint(point.x, point.y)
    ?.closest<HTMLElement>('.react-flow__node[data-id]');
  if (!element) return undefined;
  const id = element.dataset.id!;
  const node = Array.isArray(lookupNode)
    ? lookupNode.find((n) => n.id === id)
    : lookupNode(id);
  if (node && containsConnectionSource(node, sourceId)) return undefined;
  const bounds = element.getBoundingClientRect();
  const distances: Record<Side, number> = {
    top: point.y - bounds.top,
    right: bounds.right - point.x,
    bottom: bounds.bottom - point.y,
    left: point.x - bounds.left,
  };
  return {
    id,
    side: sides.reduce((nearest, side) =>
      distances[side] < distances[nearest] ? side : nearest,
    ),
  };
}

export function ConnectionDragPreview({ data }: { data: DropPreviewData }) {
  const connection = useConnection<ObjectNode>();
  const flow = useReactFlow<ObjectNode, ConnectorEdge>();
  if (
    !connection.inProgress ||
    (connection.toNode &&
      !containsConnectionSource(connection.toNode, connection.fromNode.id)) ||
    connectionTarget(
      flow.flowToScreenPosition(connection.to),
      flow.getNode,
      connection.fromNode.id,
    )
  )
    return null;
  return <DropPreview data={data} />;
}

export function ConnectionLine({
  fromX,
  fromY,
  toX,
  toY,
  fromPosition,
  fromNode,
  toNode,
  toPosition,
}: ConnectionLineComponentProps<ObjectNode>) {
  const flow = useReactFlow<ObjectNode, ConnectorEdge>();
  const hovered = connectionTarget(
    flow.flowToScreenPosition({ x: toX, y: toY }),
    flow.getNode,
    fromNode.id,
  );
  if (toNode && containsConnectionSource(toNode, fromNode.id)) toNode = null;
  const hoveredNode = hovered && flow.getNode(hovered.id);
  const visual = useThemedVisual(fromNode.data.visual);
  const targetSide = toNode
    ? (toPosition as Side)
    : hoveredNode
      ? hovered.side
      : oppositeSide(fromPosition as Side);
  const target = toNode
    ? { x: toX, y: toY }
    : sidePoint(
        hoveredNode?.position ?? {
          x: toX - visual.width / 2,
          y: toY - visual.height / 2,
        },
        hoveredNode?.data.visual.width ?? visual.width,
        hoveredNode?.data.visual.height ?? visual.height,
        targetSide,
      );
  const source = edgeAttachment(fromPosition as Side, fromX, fromY);
  const targetAttachment = edgeAttachment(
    targetSide,
    target.x,
    target.y,
    toNode ? undefined : 0,
  );
  const [path] = getSmoothStepPath({
    sourceX: source.x,
    sourceY: source.y,
    targetX: targetAttachment.x,
    targetY: targetAttachment.y,
    sourcePosition: fromPosition,
    targetPosition: targetSide as Position,
    borderRadius: 0,
    offset: 30,
  });
  const closeRoute = closeFacingRoute(
    source,
    targetAttachment,
    fromPosition as Side,
    targetSide,
  );
  return (
    <BaseEdge
      path={closeRoute ? polyline(closeRoute)[0] : path}
      style={{ stroke: visual.border, strokeWidth: 2, opacity: 1 }}
    />
  );
}
