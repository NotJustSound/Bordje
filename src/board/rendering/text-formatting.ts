export const legacyTextSizes = {
  small: 10,
  medium: 16,
  large: 26,
  'extra-large': 42,
} as const;

export type TextSize = number | keyof typeof legacyTextSizes;

export const textAlignments = ['left', 'center', 'right'] as const;
export type TextAlignment = (typeof textAlignments)[number];

export function isNumericTextSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function textSizePixels(value: TextSize = 'medium'): number {
  return typeof value === 'number' ? value : legacyTextSizes[value];
}
