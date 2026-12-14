import { invariant } from '../model';
import type { BoardImagePlan } from './types';

export const exportImageLimits = {
  dimension: 8192,
  pixels: 16_000_000,
  bytes: 8 * 1024 * 1024,
};
export type ImageExportOptions = {
  format: 'png' | 'jpg';
  background: 'transparent' | 'solid';
  colour: string;
  scale: 1 | 2 | 3;
  quality: number;
};
export const defaultImageExport: ImageExportOptions = {
  format: 'png',
  background: 'transparent',
  colour: '#ffffff',
  scale: 2,
  quality: 0.9,
};

/** Scale board units, independent of the current viewport and device density. */
export function planImageExport(
  bounds: BoardImagePlan['bounds'],
  requestedScale: number,
): BoardImagePlan {
  invariant(
    Object.values(bounds).every(Number.isFinite) &&
      bounds.width > 0 &&
      bounds.height > 0 &&
      [1, 2, 3].includes(requestedScale),
    'Invalid image export bounds or resolution.',
  );
  const scale = Math.min(
    requestedScale,
    exportImageLimits.dimension / bounds.width,
    exportImageLimits.dimension / bounds.height,
    Math.sqrt(exportImageLimits.pixels / (bounds.width * bounds.height)),
  );
  // Floor to keep rounded dimensions inside the pixel budget.
  const width = Math.max(1, Math.floor(bounds.width * scale));
  const height = Math.max(1, Math.floor(bounds.height * scale));
  return { bounds, width, height, scale };
}
