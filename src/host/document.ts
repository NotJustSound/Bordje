import * as vscode from 'vscode';
import {
  applyOperation,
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
  ) {}

  /** Native saving retains undo history and VS Code's external-write protection. */
  async save(): Promise<void> {
    // Undo content events can arrive before the host receives the dirty flag.
    // Let the native save service decide whether there is anything to write.
    if (!this.saveOnEdit() || this.text.isClosed) return;
    invariant(
      await this.text.save(),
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

  async applyAll(revision: number, operations: Operation[]): Promise<void> {
    this.requireRevision(revision);
    if (!operations.length) return;
    const next = operations.reduce(
      (board, operation) => applyOperation(board, operation),
      parseBoard(this.text.getText()),
    );
    await this.replace(revision, next);
  }

  /** Commit computed presentation as one native edit, checking after async work. */
  async replace(
    revision: number,
    board: Board,
    verify?: () => Promise<void>,
  ): Promise<void> {
    this.requireRevision(revision);
    if (this.prepare) board = await this.prepare(board);
    this.requireRevision(revision);
    await verify?.();
    this.requireRevision(revision);
    const replacement = serializeBoard(board);
    parseBoard(replacement);
    if (replacement === this.text.getText()) return;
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
