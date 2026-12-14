import type { ObjectVisual } from '../../board/model';
import { ShapeArtwork } from '../shapes/shape-artwork';
import { useThemedVisual } from '../controls/theme-colours';

export interface DropPreviewData {
  entries?: DropPreviewData[];
  position: { x: number; y: number };
  visual: ObjectVisual;
  text: string;
  icon?: string;
}

export function DropPreview({
  data,
  className = '',
}: {
  data: DropPreviewData;
  className?: string;
}) {
  const v = useThemedVisual(data.visual);
  if (data.entries)
    return (
      <>
        {data.entries.map((entry, index) => (
          <DropPreview key={index} data={entry} className={className} />
        ))}
      </>
    );
  return (
    <div
      className={`drop-preview shape-${v.shape} ${className}`}
      data-shape={v.shape}
      style={{
        left: data.position.x,
        top: data.position.y,
        width: v.width,
        height: v.height,
        color: v.color,
      }}
      aria-hidden="true"
    >
      {v.shape !== 'text' && (
        <ShapeArtwork
          className="object-shape"
          shape={v.shape}
          fill={v.fill}
          border={v.border}
          width={v.width}
          height={v.height}

          groupOutline={v.groupOutline}
          groupFill={v.groupFill}
          groupFillColour={v.groupFillColour}
          groupOutlineColour={v.groupOutlineColour}
          groupFillOpacity={v.groupFillOpacity}
          groupOutlineOpacity={v.groupOutlineOpacity}
          groupOutlineStyle={v.groupOutlineStyle}
        />
      )}
      <span className="drop-preview-text">{data.text}</span>
      {data.icon?.trim() && (
        <span className="object-type-icon" aria-hidden="true">
          {data.icon}
        </span>
      )}
    </div>
  );
}
