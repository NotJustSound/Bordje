import { z } from 'zod';
import { allObjects, invariant, type Board } from '../model';
import type { TypeCatalog } from '../legend/types';
import { textSizePixels } from '../rendering/text-formatting';
import { AiToolError } from './errors';
import { imageLimits, type BoardImagePlan } from '../images/types';

export { imageLimits, type BoardImagePlan } from '../images/types';

export const viewBoardInputSchema = z.strictObject({
  boardHandle: z.string().min(1),
  revision: z.number().int().nonnegative(),
  legendRevision: z.string().min(1),
  bounds: z.strictObject({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().positive().max(10000),
    height: z.number().positive().max(10000),
  }),
});

export function planBoardImage(
  board: Board,
  catalog: TypeCatalog,
  bounds: BoardImagePlan['bounds'],
): BoardImagePlan {
  invariant(
    Object.values(bounds).every(Number.isFinite) &&
      bounds.width > 0 &&
      bounds.height > 0,
    'Invalid image inspection bounds.',
  );
  const maxFont = Math.max(
    10,
    ...allObjects(board).map((node) => {
      const style = node.typeId
        ? catalog.types.find((type) => type.id === node.typeId)?.style
        : undefined;
      const override = board.layout.objects[node.id]?.textSize;
      return textSizePixels(override ?? style?.textSize ?? 'medium');
    }),
  );
  const scale = Math.min(1, 10 / maxFont);
  const width = Math.max(1, Math.floor(bounds.width * scale));
  const height = Math.max(1, Math.floor(bounds.height * scale));
  if (
    width > imageLimits.dimension ||
    height > imageLimits.dimension ||
    width * height > imageLimits.pixels
  )
    throw new AiToolError(
      'image_region_too_large',
      'This region cannot fit a readable image within the inspection budget.',
      'Request a smaller crop.',
      { limits: imageLimits },
    );
  return { bounds, width, height, scale };
}
