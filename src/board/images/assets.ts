/** Portable image references and limits; no filesystem or renderer dependencies. */
export const imageAssetsDirectory = 'bordje.assets/images';
export const imageAssetPattern =
  '^bordje\\.assets/images/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(png|jpg|webp)$(?![\\s\\S])';
export const imageAssetLimits = {
  bytes: 8 * 1024 * 1024,
  side: 8192,
  pixels: 16_000_000,
  publishedBytes: 32 * 1024 * 1024,
  publishedPixels: 64_000_000,
} as const;
export function isImageAssetPath(value: unknown): value is string {
  return typeof value === 'string' && new RegExp(imageAssetPattern).test(value);
}
export interface ImageAssetState {
  src?: string;
  error?: string;
}
export type ImageAssetsState = Record<string, ImageAssetState>;

/** Numeric frame is capped; the renderer preserves image aspect with contain. */
export function initialImageFrame(
  width: number,
  height: number,
  centre: { x: number; y: number },
) {
  const scale = Math.min(
    480 / width,
    320 / height,
    Math.max(1, 40 / width, 40 / height),
  );
  const frameWidth = Math.max(40, width * scale),
    frameHeight = Math.max(40, height * scale);
  return {
    x: centre.x - frameWidth / 2,
    y: centre.y - frameHeight / 2,
    width: frameWidth,
    height: frameHeight,
  };
}

/** Only absolute HTTPS links without credentials can be used as remote sources. */
export function isImageLink(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 8192 ||
    !/^https:\/\/[^/@?#\s\\]+(?:[/?#][^\s\\]*)?$/u.test(value) ||
    /[\p{Cc}]/u.test(value)
  )
    return false;
  try {
    return !!new URL(value).hostname;
  } catch {
    return false;
  }
}
