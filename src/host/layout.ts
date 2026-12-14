import { cleanLayout, type LayoutRequest } from '../board/layout/commands';
import { parseBoard } from '../board/model';
import { BoardDocument } from './document';

export async function applyLayout(
  document: BoardDocument,
  revision: number,
  request: LayoutRequest,
): Promise<void> {
  document.requireRevision(revision);
  const next = await cleanLayout(parseBoard(document.text.getText()), request);
  await document.replace(revision, next);
}
