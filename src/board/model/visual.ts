import { fallbackColour } from '../rendering/colours';
import { defaultShapeSize, type Shape } from '../rendering/shapes';
import type { Side, Position, ObjectVisual, ObjectLayout } from './document';

/** Derive readable foreground and restrained outline colors from one base color. */
export function styledColors(
  base: string,
): Pick<ObjectVisual, 'fill' | 'border' | 'color'> {
  const rgb = fallbackColour(base)
    .match(/[\da-f]{2}/gi)!
    .map((part) => parseInt(part, 16) / 255);
  const [r, g, b] = rgb;
  const linear = (v: number) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const luminance =
    0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  let h = 0;
  const s =
    max === min ? 0 : (max - min) / (1 - Math.abs((2 * (max + min)) / 2 - 1));
  const l = (max + min) / 2;
  if (max !== min) {
    if (max === r) h = ((g - b) / (max - min)) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    h = (h / 6 + 1) % 1;
  }
  const outlineLightness =
    luminance > 0.179 ? Math.max(0.16, l - 0.16) : Math.min(0.84, l + 0.2);
  const outlineSaturation =
    luminance > 0.179 ? Math.min(1, s + 0.12) : Math.max(0.08, s - 0.12);
  const chroma = (1 - Math.abs(2 * outlineLightness - 1)) * outlineSaturation;
  const x = chroma * (1 - Math.abs(((h * 6) % 2) - 1));
  const [rr, gg, bb] =
    h < 1 / 6
      ? [chroma, x, 0]
      : h < 2 / 6
        ? [x, chroma, 0]
        : h < 3 / 6
          ? [0, chroma, x]
          : h < 4 / 6
            ? [0, x, chroma]
            : h < 5 / 6
              ? [x, 0, chroma]
              : [chroma, 0, x];
  const m = outlineLightness - chroma / 2;
  const hex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return {
    fill: base,
    border: `#${hex(rr)}${hex(gg)}${hex(bb)}`,
    color: luminance > 0.179 ? '#000000' : '#ffffff',
  };
}
export function deriveVisual<T extends ObjectVisual>(visual: T): T {
  return {
    ...visual,
    ...styledColors(visual.fill),
    ...(visual.shape === 'text' ? { color: visual.fill } : {}),
  };
}
export function defaultVisual(
  position: Position,
  shape: Shape = 'rectangle',
): ObjectVisual {
  const visual = {
    ...position,
    ...defaultShapeSize(shape),
    shape,
    fill:
      shape === 'group'
        ? '#889bb0'
        : shape === 'sticky'
          ? '#fff2ad'
          : '#283749',
    border: '#889bb0',
    color: shape === 'sticky' ? '#252525' : '#ffffff',
  };
  return deriveVisual(visual);
}
/** Creation defaults are explicit so stored layouts retain their sizing modes. */
export function newObjectVisual(
  position: Position,
  shape: Shape = 'rectangle',
): ObjectVisual {
  return {
    ...defaultVisual(position, shape),
    ...(shape === 'group' ? {} : { heightMode: 'auto' as const }),
  };
}
/** Place a sibling against the requested edge without a relationship gap. */
export function siblingPosition(
  source: ObjectLayout,
  sibling: Pick<ObjectLayout, 'width' | 'height'>,
  side: Side,
): Position {
  return {
    x:
      side === 'left'
        ? source.x - sibling.width
        : side === 'right'
          ? source.x + source.width
          : source.x,
    y:
      side === 'top'
        ? source.y - sibling.height
        : side === 'bottom'
          ? source.y + source.height
          : source.y,
  };
}
/** Touching and aligned along an axis, independent of frame membership. */
export function hugsSide(
  a: ObjectLayout,
  b: ObjectLayout,
  side: Side,
): boolean {
  const horizontal = side === 'left' || side === 'right';
  const position = horizontal ? 'x' : 'y';
  const size = horizontal ? 'width' : 'height';
  const cross = horizontal ? 'y' : 'x';
  const crossSize = horizontal ? 'height' : 'width';
  const forward = side === 'right' || side === 'bottom';
  const tolerance = 2;
  const gap = forward
    ? b[position] - a[position] - a[size]
    : a[position] - b[position] - b[size];
  return (
    (forward ? b[position] > a[position] : b[position] < a[position]) &&
    Math.abs(gap) <= tolerance &&
    Math.min(a[cross] + a[crossSize], b[cross] + b[crossSize]) -
      Math.max(a[cross], b[cross]) >
      tolerance &&
    [0, 0.5, 1].some(
      (fraction) =>
        Math.abs(
          a[cross] +
            a[crossSize] * fraction -
            b[cross] -
            b[crossSize] * fraction,
        ) <= tolerance,
    )
  );
}
