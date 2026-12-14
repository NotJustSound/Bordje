import type { ObjectType } from '../../board/legend/types';
import { ShapeArtwork } from '../shapes/shape-artwork';
import {
  useThemeColours,
  useThemedStyle,
  themedGroupPaint,
} from '../controls/theme-colours';

export const typeDragMime = 'application/x-bordje-type';
export function TypeIcon({ type }: { type: ObjectType }) {
  const { shape, fill } = type.style;
  const { resolve } = useThemeColours();
  const { fill: resolvedFill, border } = useThemedStyle(fill);
  return (
    <span className="type-icon">
      <ShapeArtwork
        shape={shape}
        fill={resolvedFill}
        border={shape === 'text' ? resolvedFill : border}
        groupOutline={type.groupOutline !== false}
        groupFill={type.groupFill === true}
        {...(shape === 'group' &&
          themedGroupPaint(
            {
              fill,
              groupFill: type.groupFill === true,
              groupOutline: type.groupOutline !== false,
              groupAutoColour:
                type.groupAutoColour === 'fill' ||
                type.groupAutoColour === 'outline'
                  ? type.groupAutoColour
                  : undefined,
              groupFillColour:
                typeof type.groupFillColour === 'string'
                  ? type.groupFillColour
                  : undefined,
              groupOutlineColour:
                typeof type.groupOutlineColour === 'string'
                  ? type.groupOutlineColour
                  : undefined,
            },
            resolve,
          ))}
        groupFillOpacity={type.groupFillOpacity as number | undefined}
        groupOutlineOpacity={type.groupOutlineOpacity as number | undefined}
        groupOutlineStyle={
          type.groupOutlineStyle as 'solid' | 'striped' | 'dotted' | undefined
        }
      />
      {type.icon?.trim() && (
        <span className="legend-type-symbol" aria-hidden="true">
          {type.icon}
        </span>
      )}
    </span>
  );
}
export function DeleteTypeButton({
  disabled,
  onClick,
  label = 'Delete type',
}: {
  disabled: boolean;
  onClick(): void;
  label?: string;
}) {
  return (
    <button
      type="button"
      className="toolbar-button"
      aria-label={label}
      title={`${label}. Objects keep their current appearance and contents. Use Undo to restore the type.`}
      disabled={disabled}
      onClick={onClick}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
      </svg>
    </button>
  );
}
