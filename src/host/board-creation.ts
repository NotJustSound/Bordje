import { randomUUID } from 'node:crypto';
import { createBoard, serializeBoard } from '../board/model';
import { emptyCatalog } from '../board/legend/types';
import { createEmptyBoardInputSchema } from '../board/ai/board-creation';
import { AiToolError } from '../board/ai/errors';
import { hasFileErrorCode, WorkspaceFiles } from './files';

/** Exclusive creation shares the same filesystem boundary as native New Board. */
export async function createEmptyBoard(files: WorkspaceFiles, input: unknown) {
  const args = createEmptyBoardInputSchema.parse(input);
  const suffix = '.bordje.json';
  const name = args.name.endsWith(suffix)
    ? args.name.slice(0, -suffix.length)
    : args.name;
  if (!name.trim())
    throw new AiToolError(
      'invalid_board_name',
      'A board needs a name.',
      'Supply a name before .bordje.json.',
    );
  const relative = `${args.location === '.' ? '' : `${args.location}/`}${name}${suffix}`;
  try {
    await files.create(
      relative,
      serializeBoard({
        ...createBoard(randomUUID(), name),
        legend: emptyCatalog(),
      }),
    );
  } catch (error) {
    const exists = hasFileErrorCode(error, 'EEXIST');
    throw new AiToolError(
      exists ? 'board_exists' : 'board_creation_failed',
      exists
        ? 'A file or directory already exists at this board path.'
        : error instanceof Error
          ? error.message
          : 'Could not create board.',
      exists
        ? 'Choose another name or use the existing board. No file was overwritten.'
        : 'Choose a writable directory inside the connected workspace; check permissions, parent files and symlinks.',
      { path: relative },
    );
  }
  return { path: relative, name };
}
