import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { invariant, newObjectVisual, type Operation } from '../board/model';
import type { Intent } from '../board/protocol/messages';
import type { BoardDocument } from './document';
import type { WorkspaceFiles } from './files';

/** Validate the entire drop before committing one undoable board edit. */
export async function dropFiles(
  document: BoardDocument,
  revision: number,
  files: WorkspaceFiles,
  intent: Extract<Intent, { type: 'dropFiles' }>,
): Promise<string | undefined> {
  document.requireRevision(revision);
  const paths = new Set<string>();
  for (const value of intent.uris) {
    const uri = vscode.Uri.parse(value, true);
    invariant(
      uri.scheme === 'file' && !uri.query && uri.path.startsWith('/'),
      'Drop a local file from this board’s workspace folder.',
    );
    // Editor drags may include a line/column fragment; it is not part of the path.
    const relative = files.relative(uri.fsPath);
    if (!paths.has(relative)) {
      await files.requireFile(relative);
      paths.add(relative);
    }
  }
  const operations: Operation[] = [];
  for (const relative of paths) {
    operations.push({
      type: 'addObject',
      node: {
        id: randomUUID(),
        text: relative.split('/').at(-1)!,
        file: relative,
      },
      visual: newObjectVisual({
        x: intent.position.x + operations.length * 240,
        y: intent.position.y,
      }),
    });
  }
  await document.applyAll(revision, operations);
  return undefined;
}
