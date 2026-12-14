import * as fs from 'node:fs/promises';
import { cleanLayout, type LayoutDirection } from '../board/layout/commands';
import { parseBoard, serializeBoard } from '../board/model';

async function main(): Promise<void> {
  const [filename, direction = 'right', ...ids] = process.argv.slice(2);
  if (
    !filename?.endsWith('.bordje.json') ||
    !['right', 'down'].includes(direction)
  )
    throw new Error(
      'Usage: npm run layout -- board.bordje.json [right|down] [object UUID ...]. Writes JSON to stdout; redirect to a separate file, review, then replace the original.',
    );
  const board = parseBoard(await fs.readFile(filename, 'utf8'));
  process.stdout.write(
    serializeBoard(
      await cleanLayout(board, {
        direction: direction as LayoutDirection,
        ids,
      }),
    ),
  );
}
void main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
