import { imageAssetLimits } from '../../board/images/assets';
import { invariant } from '../../board/model';

export interface ImageInfo {
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  extension: 'png' | 'jpg' | 'webp';
  width: number;
  height: number;
}
export function requireImageDimensions(width: number, height: number): void {
  invariant(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width <= imageAssetLimits.side &&
      height <= imageAssetLimits.side &&
      width * height <= imageAssetLimits.pixels,
    'Images must be at most 8192 pixels per side and 16 megapixels.',
  );
}
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes)
    value = crcTable[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
/** Validate byte structure and trusted pixel bounds before browser codec decode.
 * Full decoding is required by the one-use import handshake before any write. */
export function inspectImage(bytes: Buffer): ImageInfo {
  invariant(
    bytes.length > 0 && bytes.length <= imageAssetLimits.bytes,
    'Choose an image no larger than 8 MiB.',
  );
  let result: ImageInfo | undefined;
  if (
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    let offset = 8,
      data = false,
      ended = false;
    while (offset < bytes.length) {
      invariant(offset + 12 <= bytes.length, 'Truncated PNG chunk.');
      const size = bytes.readUInt32BE(offset),
        end = offset + 12 + size;
      invariant(end <= bytes.length, 'Truncated PNG image.');
      const kind = bytes.toString('ascii', offset + 4, offset + 8);
      invariant(
        crc(bytes.subarray(offset + 4, end - 4)) ===
          bytes.readUInt32BE(end - 4),
        'Corrupt PNG checksum.',
      );
      invariant(
        kind !== 'acTL' && kind !== 'fcTL' && kind !== 'fdAT',
        'Animated PNG images are not supported.',
      );
      if (offset === 8) {
        invariant(
          kind === 'IHDR' && size === 13,
          'PNG requires a valid header.',
        );
        const depth = bytes[offset + 16],
          colour = bytes[offset + 17];
        invariant(
          [0, 2, 3, 4, 6].includes(colour) &&
            [1, 2, 4, 8, 16].includes(depth) &&
            bytes[offset + 18] === 0 &&
            bytes[offset + 19] === 0 &&
            bytes[offset + 20] <= 1,
          'Unsupported PNG header.',
        );
        result = {
          mime: 'image/png',
          extension: 'png',
          width: bytes.readUInt32BE(offset + 8),
          height: bytes.readUInt32BE(offset + 12),
        };
      } else invariant(kind !== 'IHDR', 'Repeated PNG header.');
      if (kind === 'IDAT') data = true;
      if (kind === 'IEND') {
        invariant(size === 0 && end === bytes.length, 'Invalid PNG ending.');
        ended = true;
      }
      offset = end;
    }
    invariant(result && data && ended, 'Incomplete PNG image.');
  } else if (bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2,
      scanned = false,
      ended = false;
    while (offset < bytes.length) {
      invariant(bytes[offset++] === 255, 'Malformed JPEG marker.');
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 217) {
        ended = offset === bytes.length;
        break;
      }
      invariant(
        marker !== undefined &&
          marker !== 216 &&
          marker !== 0 &&
          offset + 2 <= bytes.length,
        'Malformed JPEG segment.',
      );
      const size = bytes.readUInt16BE(offset);
      invariant(
        size >= 2 && offset + size <= bytes.length,
        'Truncated JPEG segment.',
      );
      if ([192, 193, 194].includes(marker)) {
        invariant(
          !result &&
            size >= 8 &&
            bytes[offset + 2] === 8 &&
            bytes[offset + 7] >= 1 &&
            bytes[offset + 7] <= 4 &&
            size === 8 + bytes[offset + 7] * 3,
          'Invalid JPEG frame.',
        );
        result = {
          mime: 'image/jpeg',
          extension: 'jpg',
          width: bytes.readUInt16BE(offset + 5),
          height: bytes.readUInt16BE(offset + 3),
        };
      }
      offset += size;
      if (marker === 218) {
        scanned = true;
        while (offset < bytes.length) {
          if (bytes[offset] !== 255) {
            offset++;
            continue;
          }
          let next = offset + 1;
          while (bytes[next] === 255) next++;
          if (bytes[next] === 0 || (bytes[next] >= 208 && bytes[next] <= 215)) {
            offset = next + 1;
            continue;
          }
          break;
        }
      }
    }
    invariant(
      result && scanned && ended,
      'Incomplete or unsupported JPEG image.',
    );
  } else if (
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    invariant(
      bytes.length >= 20 && bytes.readUInt32LE(4) + 8 === bytes.length,
      'Invalid WebP length.',
    );
    let offset = 12,
      canvas: { width: number; height: number } | undefined;
    while (offset < bytes.length) {
      invariant(offset + 8 <= bytes.length, 'Truncated WebP chunk.');
      const kind = bytes.toString('ascii', offset, offset + 4),
        size = bytes.readUInt32LE(offset + 4),
        start = offset + 8;
      invariant(
        start + size + (size % 2) <= bytes.length,
        'Truncated WebP image.',
      );
      invariant(
        kind !== 'ANIM' && kind !== 'ANMF',
        'Animated WebP images are not supported.',
      );
      if (kind === 'VP8X') {
        invariant(
          !canvas && size === 10 && !(bytes[start] & 2),
          'Invalid or animated WebP header.',
        );
        canvas = {
          width: bytes.readUIntLE(start + 4, 3) + 1,
          height: bytes.readUIntLE(start + 7, 3) + 1,
        };
      } else if (kind === 'VP8 ' || kind === 'VP8L') {
        invariant(!result, 'WebP must contain one image.');
        let width: number, height: number;
        if (kind === 'VP8 ') {
          invariant(
            size >= 10 &&
              !(bytes[start] & 1) &&
              bytes
                .subarray(start + 3, start + 6)
                .equals(Buffer.from([157, 1, 42])),
            'Invalid WebP frame.',
          );
          width = bytes.readUInt16LE(start + 6) & 16383;
          height = bytes.readUInt16LE(start + 8) & 16383;
        } else {
          invariant(
            size >= 5 && bytes[start] === 47,
            'Invalid lossless WebP frame.',
          );
          const bits = bytes.readUInt32LE(start + 1);
          invariant(bits >>> 29 === 0, 'Invalid lossless WebP version.');
          width = (bits & 16383) + 1;
          height = ((bits >>> 14) & 16383) + 1;
        }
        result = { mime: 'image/webp', extension: 'webp', width, height };
      }
      offset = start + size + (size % 2);
    }
    invariant(
      result &&
        (!canvas ||
          (canvas.width === result.width && canvas.height === result.height)),
      'Incomplete WebP image.',
    );
  }
  invariant(result, 'Choose a static PNG, JPEG or WebP image.');
  requireImageDimensions(result.width, result.height);
  return result;
}
export function requireDecodedImage(
  info: ImageInfo,
  width: number,
  height: number,
): void {
  requireImageDimensions(width, height);
  invariant(
    (width === info.width && height === info.height) ||
      (info.mime === 'image/jpeg' &&
        width === info.height &&
        height === info.width),
    'Decoded dimensions do not match the image header.',
  );
}
