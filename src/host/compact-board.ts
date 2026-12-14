import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { compactSelection } from '../board/ai/compact-board';
import { invariant, parseBoard, serializeBoard } from '../board/model';
import type { TypeCatalog } from '../board/legend/types';
import type { BoardDocument } from './document';
import type { WorkspaceFiles } from './files';

/** Exclusive creation precedes the native source edit. Undo restores the selection and keeps the new board. */
export async function compactToBoard(
  document: BoardDocument,
  revision: number,
  files: WorkspaceFiles,
  catalog: TypeCatalog,
  ids: string[],
  relative: string,
): Promise<string> {
  document.requireRevision(revision);
  invariant(
    relative.endsWith('.bordje.json'),
    'Board filenames must end in .bordje.json.',
  );
  const target = await files.resolve(relative);
  invariant(
    !vscode.workspace.textDocuments.some(
      (item) => item.uri.scheme === 'file' && item.uri.fsPath === target,
    ),
    'The destination is already open. Choose a new board file.',
  );
  const result = compactSelection(
    parseBoard(document.text.getText()),
    catalog,
    ids,
    relative,
    path.basename(relative, '.bordje.json'),
    randomUUID,
  );
  document.requireRevision(revision);
  await files.create(relative, serializeBoard(result.destination));
  try {
    await document.replace(revision, result.source);
  } catch (error) {
    throw new Error(
      `The new board is saved at ${relative}, but the selection could not be moved: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  return result.linkId;
}
