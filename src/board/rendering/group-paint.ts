import { styledColors, type GroupAppearance } from '../model';
import { fallbackColour } from './colours';

export type GroupPaintSide = 'fill' | 'outline';
export type GroupPaint = GroupAppearance & { fill: string };

export function groupPaintColours(
  visual: GroupPaint,
  resolve: (value: string) => string = fallbackColour,
) {
  let fill = resolve(visual.groupFillColour ?? visual.fill);
  let outline = resolve(visual.groupOutlineColour ?? visual.fill);
  if (visual.groupFill && !visual.groupFillColour) {
    // Older filled frames mixed their base with 80% white in sRGB.
    fill =
      '#' +
      [1, 3, 5]
        .map((i) =>
          Math.round(parseInt(fill.slice(i, i + 2), 16) * 0.2 + 204)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('');
  }
  if (visual.groupAutoColour === 'fill' && visual.groupOutline !== false)
    fill = styledColors(outline).border;
  if (visual.groupAutoColour === 'outline' && visual.groupFill)
    outline = styledColors(fill).border;
  return { fill, outline };
}

/** Materialize the visible colour when its automatic source is removed or swapped. */
export function changeGroupPaint(
  visual: GroupPaint,
  side: GroupPaintSide,
  choice: string,
  resolve: (value: string) => string,
): Partial<GroupPaint> {
  const other = side === 'fill' ? 'outline' : 'fill';
  const visible = groupPaintColours(visual, resolve);
  const changes: Partial<GroupPaint> =
    side === 'fill'
      ? { groupFill: choice !== 'none' }
      : { groupOutline: choice !== 'none' };
  const setColour = (target: GroupPaintSide, value: string) => {
    if (target === 'fill') {
      // The base also colours the group label. Keep an inherited outline independent.
      if (!visual.groupOutlineColour) changes.groupOutlineColour = visual.fill;
      changes.fill = value;
      changes.groupFillColour = value;
    } else changes.groupOutlineColour = value;
  };
  if (choice === 'manual') {
    setColour(side, visible[side]);
    changes.groupAutoColour = 'none';
  } else if (choice === 'auto' || choice === 'none') {
    if (visual.groupAutoColour === other) setColour(other, visible[other]);
    changes.groupAutoColour = choice === 'auto' ? side : 'none';
  } else {
    setColour(side, choice);
    if (visual.groupAutoColour === side) changes.groupAutoColour = 'none';
  }
  return changes;
}
