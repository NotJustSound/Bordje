import { oppositeSide } from '../../board/layout/placement';
import { pathPoints } from '../connections/path-points';
import { roundedConnectionPath } from '../connections/rounded-connection';
import { getSmoothStepPath } from '@xyflow/react';
import type { ObjectVisual, Side } from '../../board/model';
import { closeFacingRoute, customRoute } from '../../board/layout/routing';
import { useThemedVisual } from '../controls/theme-colours';
import {
  positions,
  sidePoint,
  edgeAttachment,
} from '../connections/connection-geometry';
import { DropPreview } from '../canvas/drop-preview';

export function AdjacentPreview({
  visual,
  position,
  sibling,
  side,
  text,
  icon,
}: {
  visual: ObjectVisual;
  position: { x: number; y: number };
  sibling?: boolean;
  side: Side;
  text: string;
  icon?: string;
}) {
  const themed = useThemedVisual(visual);
  const targetSide = oppositeSide(side);
  const sourcePoint = sidePoint(
    { x: 0, y: 0 },
    visual.width,
    visual.height,
    side,
  );
  const targetPoint = sidePoint(
    {
      x: position.x - visual.x,
      y: position.y - visual.y,
    },
    visual.width,
    visual.height,
    targetSide,
  );
  const sourceAttachment = edgeAttachment(
    side,
    sourcePoint.x,
    sourcePoint.y,
    0,
  );
  const targetAttachment = edgeAttachment(
    targetSide,
    targetPoint.x,
    targetPoint.y,
    0,
  );
  const [path] = getSmoothStepPath({
    sourceX: sourceAttachment.x,
    sourceY: sourceAttachment.y,
    targetX: targetAttachment.x,
    targetY: targetAttachment.y,
    sourcePosition: positions[side],
    targetPosition: positions[targetSide],
    borderRadius: 0,
    offset: 30,
  });
  const automatic = pathPoints(path);
  const displayPath = roundedConnectionPath(
    closeFacingRoute(sourceAttachment, targetAttachment, side, targetSide) ??
      customRoute(
        sourceAttachment,
        targetAttachment,
        side,
        targetSide,
        automatic.slice(1, -1),
      ),
  );
  return (
    <>
      {!sibling && (
        <svg className="create-connection-preview" aria-hidden="true">
          <path
            d={displayPath}
            fill="none"
            stroke={themed.border}
            strokeWidth={2}
          />
        </svg>
      )}
      <DropPreview
        className="create-preview visible"
        data={{
          position: { x: position.x - visual.x, y: position.y - visual.y },
          visual,
          text,
          icon,
        }}
      />
    </>
  );
}
