import * as vscode from 'vscode';
import { lstat } from 'node:fs/promises';
import * as path from 'node:path';
import { hasFileErrorCode, type WorkspaceFiles } from './files';
import {
  applyOperations,
  invariant,
  parseBoard,
  serializeBoard,
  type Operation,
  type Board,
} from '../board/model';

/** One serialized edit stream per text document, shared by all its visual views. */
export class BoardDocument {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    readonly text: vscode.TextDocument,
    private readonly saveOnEdit: () => boolean = () => false,
    private readonly prepare?: (board: Board) => Promise<Board>,
    private readonly cloud?: (
      before: Board,
      after: Board,
      strict: boolean,
    ) => Promise<void> | undefined,
    private readonly cloudRevision?: () => string | undefined,
  ) {}

  private plannedRevision?: string;
  rememberCloudRevision() {
    this.plannedRevision = this.cloudRevision?.();
  }

  /** Native saving retains undo history and VS Code's external-write protection. */
  async save(text = this.text): Promise<void> {
    // Undo content events can arrive before the host receives the dirty flag.
    // Let the native save service decide whether there is anything to write.
    if (!this.saveOnEdit() || text.isClosed) return;
    invariant(
      await text.save(),
      'The board edit is still unsaved. Save or resolve the file conflict before continuing.',
    );
  }

  run<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  requireRevision(revision: number): void {
    invariant(
      !this.text.isClosed && this.text.version === revision,
      'The board changed while you were editing. The canvas has refreshed; please try again.',
    );
  }

  async apply(revision: number, operation: Operation): Promise<void> {
    await this.applyAll(revision, [operation]);
  }

  async rename(
    revision: number,
    files: WorkspaceFiles,
    requested: string,
  ): Promise<void> {
    this.requireRevision(revision);
    const suffix = '.bordje.json';
    const name = requested
      .trim()
      .replace(/\.bordje\.json$/i, '')
      .trim();
    invariant(
      name &&
        name !== '.' &&
        name !== '..' &&
        !/[\\/:*?"<>|]/.test(name) &&
        !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name) &&
        [...name].every((c) => c.charCodeAt(0) >= 32 && c !== '\u007f') &&
        Buffer.byteLength(name + suffix) <= 255,
      'Choose a valid board name without a folder or file path.',
    );
    const source = this.text.uri;
    invariant(
      source.scheme === 'file' && source.path.endsWith(suffix),
      'Only local .bordje.json boards can be renamed.',
    );
    const board = parseBoard(this.text.getText());
    const from = await files.requireFile(files.relative(source.fsPath));
    invariant((await lstat(from)).isFile(), 'Cannot rename a symbolic link.');
    const target = vscode.Uri.file(
      path.join(path.dirname(from), name + suffix),
    );
    const edit = new vscode.WorkspaceEdit();
    if (source.fsPath !== target.fsPath) {
      await files.resolve(files.relative(target.fsPath));
      try {
        await lstat(target.fsPath);
        throw new Error(
          'A file or folder with that board name already exists.',
        );
      } catch (error) {
        if (!hasFileErrorCode(error, 'ENOENT')) throw error;
      }
      // Move first so a rejected rename never changes the original title.
      edit.renameFile(source, target, { overwrite: false });
    }
    this.requireRevision(revision);
    if (board.name !== name)
      edit.replace(
        target,
        new vscode.Range(
          this.text.positionAt(0),
          this.text.positionAt(this.text.getText().length),
        ),
        serializeBoard({ ...board, name }),
      );
    invariant(
      await vscode.workspace.applyEdit(edit),
      'VS Code could not rename this board.',
    );
    await this.save(await vscode.workspace.openTextDocument(target));
  }

  async applyAll(revision: number, operations: Operation[]): Promise<void> {
    this.requireRevision(revision);
    if (!operations.length) return;
    const next = applyOperations(parseBoard(this.text.getText()), operations);
    await this.replace(revision, next);
  }

  /** Commit computed presentation as one native edit, checking after async work. */
  async replace(
    revision: number,
    board: Board,
    verify?: () => Promise<void>,
    strict = false,
  ): Promise<void> {
    this.requireRevision(revision);
    if (this.prepare) board = await this.prepare(board);
    this.requireRevision(revision);
    await verify?.();
    this.requireRevision(revision);
    const replacement = serializeBoard(board);
    parseBoard(replacement);
    if (replacement === this.text.getText()) return;
    if (this.cloud) {
      if (strict && this.cloudRevision)
        invariant(
          this.plannedRevision && this.plannedRevision === this.cloudRevision(),
          'Cloud revision changed. Reread the board and Legend before applying AI edits.',
        );
      await this.cloud(parseBoard(this.text.getText()), board, strict);
      this.requireRevision(revision);
    }
    await this.writeNative(replacement);
  }

  // A native Undo may restore an entire older JSON snapshot. Only the
  // validated author reversal (or the unchanged live board) may be saved.
  async reconcileNative(revision: number, board: Board) {
    this.requireRevision(revision);
    const text = serializeBoard(board);
    if (text === this.text.getText()) await this.save();
    else await this.writeNative(text);
  }

  private async writeNative(replacement: string) {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      this.text.uri,
      new vscode.Range(
        this.text.positionAt(0),
        this.text.positionAt(this.text.getText().length),
      ),
      replacement,
    );
    invariant(
      await vscode.workspace.applyEdit(edit),
      'VS Code could not apply this board edit.',
    );
    await this.save();
  }
}
