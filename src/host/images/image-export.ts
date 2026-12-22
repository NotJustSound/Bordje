import { constants } from 'node:fs';
import { lstat, writeFile } from 'node:fs/promises';
import * as vscode from 'vscode';
import type { BoardDocument } from '../document';
import type { Intent } from '../../board/protocol/messages';
import { invariant } from '../../board/model';
import { inspectImage } from './image-codec';

/** Only an explicitly chosen image destination is written; the board is read-only. */
export async function saveBoardImage(
  document: BoardDocument,
  revision: number,
  image: Extract<Intent, { type: 'exportImage' }>,
  choose: typeof vscode.window.showSaveDialog = vscode.window.showSaveDialog,
): Promise<void> {
  document.requireRevision(revision);
  const bytes = Buffer.from(image.data, 'base64');
  const info = inspectImage(bytes);
  invariant(
    info.extension === image.format,
    'The exported image format does not match its contents.',
  );
  const uri = await choose({
    title: 'Export board image',
    saveLabel: 'Export',
    defaultUri:
      document.text.uri.scheme === 'bordje-cloud'
        ? undefined
        : document.text.uri.with({
            path:
              document.text.uri.path.replace(/(?:\.bordje)?\.json$/, '') +
              `.${image.format}`,
          }),
    filters:
      image.format === 'png' ? { PNG: ['png'] } : { JPG: ['jpg', 'jpeg'] },
  });
  if (!uri) return;
  document.requireRevision(revision);
  invariant(
    uri.scheme === 'file' &&
      (image.format === 'png' ? /\.png$/i : /\.jpe?g$/i).test(uri.path),
    'Choose a local image filename matching the export format.',
  );
  const existing = await lstat(uri.fsPath).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    },
  );
  invariant(
    !existing || (existing.isFile() && !existing.isSymbolicLink()),
    'Choose a regular image file, not a symbolic link.',
  );
  document.requireRevision(revision);
  await writeFile(uri.fsPath, bytes, {
    flag:
      constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_TRUNC |
      (constants.O_NOFOLLOW ?? 0),
  });
}
