import { z } from 'zod';
import { isRelativePath } from '../model';

export const createEmptyBoardInputSchema = z.strictObject({
  location: z
    .string()
    .refine(
      (value) => value === '.' || isRelativePath(value),
      'Use . or a normalized workspace-relative directory.',
    )
    .describe('Workspace-relative directory; . means the workspace root.'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .refine(
      (value) =>
        value !== '.' &&
        value !== '..' &&
        !/[\\/:]/.test(value) &&
        [...value].every(
          (character) =>
            character.charCodeAt(0) >= 32 && character !== '\u007f',
        ),
      'Use a board name without directory separators.',
    )
    .describe('Board name; .bordje.json is appended unless already present.'),
  windowId: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Window from list_boards; required if multiple connected windows share this workspace.',
    ),
});
