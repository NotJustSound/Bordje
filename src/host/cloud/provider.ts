import * as vscode from 'vscode';
import { CloudStore, type CloudBoard } from './store';

export const scheme = 'bordje-cloud';
export function documentFor(uri: vscode.Uri) {
  return vscode.workspace.textDocuments.find(
    (doc) => doc.uri.toString() === uri.toString(),
  );
}
export class CloudFiles implements vscode.FileSystemProvider {
  readonly events = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.events.event;
  constructor(
    readonly current: () => CloudStore | undefined,
    private readonly protocol = scheme,
  ) {}
  uri(id: string) {
    return vscode.Uri.from({
      scheme: this.protocol,
      path: '/' + this.current()!.owner + '/' + id + '.bordje.json',
    });
  }
  entry(uri: vscode.Uri) {
    const store = this.current();
    const id = /^\/[a-f0-9]{64}\/([\w-]+)\.bordje\.json$/.exec(uri.path)?.[1];
    if (!store || !id || this.uri(id).toString() !== uri.toString())
      throw vscode.FileSystemError.FileNotFound(uri);
    return { store, id };
  }
  async resolve(uri: vscode.Uri) {
    const { store, id } = this.entry(uri);
    const board = await store.open(id);
    if (!store.api.active) throw vscode.FileSystemError.NoPermissions();
    return board;
  }
  refresh(board: CloudBoard) {
    this.events.fire([
      { type: vscode.FileChangeType.Changed, uri: this.uri(board.id) },
    ]);
  }
  async stat(uri: vscode.Uri) {
    const board = await this.resolve(uri);
    return {
      type: vscode.FileType.File,
      ctime: 0,
      mtime: board.mtime,
      size: Buffer.byteLength(board.text),
      ...(board.readOnly
        ? { permissions: vscode.FilePermission.Readonly }
        : {}),
    };
  }
  async readFile(uri: vscode.Uri) {
    const board = await this.resolve(uri);
    // VS Code can reopen a URI directly without going through the tree command.
    if (board.role !== 'owner') {
      await board.sync();
      if (
        board.revoked ||
        !board.accessConfirmed ||
        this.current()?.boards.get(board.id) !== board ||
        !this.current()?.api.active
      )
        throw vscode.FileSystemError.NoPermissions(uri);
    }
    return Buffer.from(board.text);
  }
  async writeFile(uri: vscode.Uri, bytes: Uint8Array) {
    const { store, id } = this.entry(uri);
    const board = store.boards.get(id);
    if (!board) throw vscode.FileSystemError.FileNotFound(uri);
    await board.edit(Buffer.from(bytes).toString('utf8'));
  }
  watch() {
    return new vscode.Disposable(() => {});
  }
  readDirectory(): never {
    throw vscode.FileSystemError.NoPermissions();
  }
  createDirectory(): never {
    throw vscode.FileSystemError.NoPermissions();
  }
  delete(): never {
    throw vscode.FileSystemError.NoPermissions();
  }
  rename(): never {
    throw vscode.FileSystemError.NoPermissions();
  }
}
