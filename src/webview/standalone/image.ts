import { imageAssetLimits, initialImageFrame } from '../../board/images/assets';
import {
  applyOperation,
  defaultVisual,
  invariant,
  type Board,
  type Position,
} from '../../board/model';

function chooseImage() {
  return new Promise<File | undefined>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = () => resolve(input.files?.[0]);
    input.oncancel = () => resolve(undefined);
    input.click();
  });
}

export async function importImage(
  board: Board,
  position: Position,
  clipboardBytes?: Uint8Array<ArrayBuffer>,
) {
  const file = clipboardBytes
    ? new Blob([clipboardBytes])
    : await chooseImage();
  if (!file) return;
  invariant(
    file.size <= imageAssetLimits.bytes,
    'Choose an image no larger than 8 MiB.',
  );
  const header = await file.slice(0, 12).arrayBuffer();
  const magic = String.fromCharCode(...new Uint8Array(header));
  invariant(
    magic.startsWith('\x89PNG\r\n\x1a\n') ||
      magic.startsWith('\xff\xd8\xff') ||
      (magic.startsWith('RIFF') && magic.endsWith('WEBP')),
    'Choose a PNG, JPEG or WebP image.',
  );
  // Store only decoded pixels. Metadata, animation and local paths stay off the board.
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const canvas = document.createElement('canvas');
  try {
    invariant(
      width <= imageAssetLimits.side &&
        height <= imageAssetLimits.side &&
        width * height <= imageAssetLimits.pixels,
      'Images must be at most 8192 pixels per side and 16 megapixels.',
    );
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    invariant(context, 'Image conversion unavailable.');
    context.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
  const image = canvas.toDataURL('image/png');
  invariant(
    image.length <= 1024 * 1024,
    'Embedded PNG exceeds 1 MiB. Choose a smaller image.',
  );
  const id = crypto.randomUUID();
  return {
    focusId: id,
    board: applyOperation(board, {
      type: 'addObject',
      node: { id, text: '', image },
      visual: {
        ...defaultVisual(position, 'rectangle'),
        ...initialImageFrame(width, height, position),
        widthMode: 'fixed',
        heightMode: 'fixed',
      },
    }),
  };
}
