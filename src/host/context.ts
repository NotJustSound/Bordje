import * as vscode from 'vscode';
import { boardContext } from '../board/ai/context';
import {
  allObjects,
  invariant,
  parseBoard,
  type Board,
  type Position,
} from '../board/model';
import {
  copySelection,
  pasteSelection,
  selectionCenter,
} from '../board/editing/clipboard';
import { randomUUID } from 'node:crypto';
import type { Intent } from '../board/protocol/messages';
import type { BoardDocument } from './document';
import type { WorkspaceFiles } from './files';
import type { ProjectLegends } from './legend';

// One immutable snapshot per extension host, independent of source panel lifetime.
let copied:
  | {
      text: string;
      board: Board;
      source: string;
      root: string;
      target?: string;
      count: number;
    }
  | undefined;

export async function copyBoardContext(
  document: BoardDocument,
  revision: number,
  files: WorkspaceFiles,
  legends: ProjectLegends,
  intent: Extract<Intent, { type: 'copyContext' }>,
): Promise<void> {
  document.requireRevision(revision);
  const board = parseBoard(document.text.getText());
  const legend = await legends.state(files, document);
  document.requireRevision(revision);
  const context = boardContext(board, legend.catalog, intent.ids, intent.mode);
  const text = legend.error
    ? `Warning: type definitions unavailable.\n${context}`
    : context;
  const snapshot = copySelection(board, legend.catalog, intent.ids);
  await vscode.env.clipboard.writeText(text);
  copied = {
    text,
    board: snapshot,
    source: document.text.uri.toString(),
    root: files.root,
    count: 0,
  };
  vscode.window.setStatusBarMessage('Bordje context copied.', 3000);
}

/** Call within the destination document queue. Never trust a stale internal clipboard. */
export async function pasteBoardContext(
  document: BoardDocument,
  revision: number,
  files: WorkspaceFiles,
  legends: ProjectLegends,
  position: Position,
): Promise<string[]> {
  document.requireRevision(revision);
  const snapshot = copied;
  invariant(
    snapshot && (await vscode.env.clipboard.readText()) === snapshot.text,
    'Copy a Bordje selection in this VS Code window before pasting.',
  );
  invariant(
    snapshot.root === files.root ||
      !allObjects(snapshot.board).some((node) => node.file || node.image),
    'Pasting file links or images requires boards in the same workspace folder.',
  );
  const legend = await legends.state(files, document);
  document.requireRevision(revision);
  const target = document.text.uri.toString();
  const count = snapshot.target === target ? snapshot.count + 1 : 1;
  const center = selectionCenter(snapshot.board);
  const offset =
    snapshot.source === target
      ? { x: 32 * count, y: 32 * count }
      : {
          x: position.x - center.x + 32 * (count - 1),
          y: position.y - center.y + 32 * (count - 1),
        };
  const result = pasteSelection(
    parseBoard(document.text.getText()),
    legend.catalog,
    snapshot.board,
    offset,
    randomUUID,
  );
  await document.replace(revision, result.board, async () => {
    invariant(
      (await legends.state(files, document)).revision === legend.revision,
      'The legend changed while pasting. Please try again.',
    );
  });
  snapshot.target = target;
  snapshot.count = count;
  return result.ids;
}
