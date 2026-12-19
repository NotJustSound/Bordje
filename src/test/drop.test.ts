import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  createBoard,
  newObjectVisual,
  parseBoard,
  serializeBoard,
} from '../board/model';
import { fitObjectText } from '../board/layout/auto-size';
import { parseClientMessage } from '../board/protocol/messages';
import { BoardDocument } from '../host/document';
import { dropFiles } from '../host/drop';
import { workspaceFiles } from '../host/editor';

suite('Dropped file references in VS Code', () => {
  let directory: string;
  let document: vscode.TextDocument;
  let session: BoardDocument;
  let source: vscode.Uri;
  setup(async () => {
    const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
    directory = await fs.mkdtemp(path.join(root, 'drop-'));
    const uri = vscode.Uri.file(path.join(directory, 'Plan.bordje.json'));
    await fs.writeFile(
      uri.fsPath,
      serializeBoard(createBoard(randomUUID(), 'Drop')),
    );
    source = vscode.Uri.file(path.join(directory, 'space # ü.ts'));
    await fs.writeFile(source.fsPath, 'keep source contents');
    document = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(document);
    session = new BoardDocument(document);
  });
  teardown(async () => {
    await document.save();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await fs.rm(directory, { recursive: true, force: true });
  });
  const drop = (uris: string[], revision = document.version) => {
    const message = parseClientMessage({
      type: 'intent',
      operationId: randomUUID(),
      revision,
      intent: { type: 'dropFiles', uris, position: { x: -120, y: 230 } },
    });
    assert.ok(message.type === 'intent' && message.intent.type === 'dropFiles');
    const intent = message.intent;
    return session.run(() =>
      dropFiles(session, revision, workspaceFiles(document.uri), intent),
    );
  };

  test('links at the drop position, deduplicates, saves and undoes without touching source', async () => {
    const second = vscode.Uri.file(path.join(directory, 'second.ts'));
    await fs.writeFile(second.fsPath, 'second contents');
    await drop([
      source.toString(),
      source.toString(),
      second.with({ fragment: 'L12,3' }).toString(),
    ]);
    const board = parseBoard(document.getText());
    assert.equal(board.nodes.length, 2);
    const first = board.nodes[0];
    assert.equal(
      first.file,
      workspaceFiles(document.uri).relative(source.fsPath),
    );
    for (const [index, node] of board.nodes.entries()) {
      const expected = newObjectVisual({ x: [-120, 120][index], y: 230 });
      fitObjectText(node, expected);
      assert.deepEqual(board.layout.objects[node.id], expected);
    }
    await document.save();
    assert.equal(
      parseBoard(await fs.readFile(document.uri.fsPath, 'utf8')).nodes.length,
      2,
    );
    await vscode.commands.executeCommand('undo');
    assert.equal(parseBoard(document.getText()).nodes.length, 0);
    await vscode.commands.executeCommand('redo');
    assert.equal(parseBoard(document.getText()).nodes.length, 2);
    await session.apply(document.version, {
      type: 'delete',
      ids: board.nodes.map((node) => node.id),
    });
    assert.equal(
      await fs.readFile(source.fsPath, 'utf8'),
      'keep source contents',
    );
    assert.equal(await fs.readFile(second.fsPath, 'utf8'), 'second contents');
  });

  test('multiple objects may link the same file and unlinking only edits the board', async () => {
    await drop([source.toString()]);
    await drop([source.toString()]);
    let board = parseBoard(document.getText());
    assert.equal(board.nodes.length, 2);
    assert.equal(board.nodes[0].file, board.nodes[1].file);
    await session.apply(document.version, {
      type: 'setFile',
      id: board.nodes[0].id,
    });
    board = parseBoard(document.getText());
    assert.equal(board.nodes[0].file, undefined);
    assert.ok(board.nodes[1].file);
    assert.equal(
      await fs.readFile(source.fsPath, 'utf8'),
      'keep source contents',
    );
  });

  test('rejects invalid targets atomically and recovers for the next drop', async function () {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-drop-'));
    try {
      const external = vscode.Uri.file(path.join(outside, 'outside.ts'));
      await fs.writeFile(external.fsPath, 'outside');
      const invalid = [
        'https://example.com/file.ts',
        'not a URI',
        external.toString(),
        vscode.Uri.file(directory).toString(),
        vscode.Uri.file(path.join(directory, 'missing.ts')).toString(),
        source.with({ query: 'unexpected' }).toString(),
      ];
      if (process.platform !== 'win32') {
        const link = vscode.Uri.file(path.join(directory, 'escape.ts'));
        await fs.symlink(external.fsPath, link.fsPath);
        invalid.push(link.toString());
      }
      const original = document.getText();
      for (const uri of invalid) {
        await assert.rejects(drop([source.toString(), uri]));
        assert.equal(document.getText(), original);
      }
      await drop([source.toString()]);
      assert.equal(parseBoard(document.getText()).nodes.length, 1);
      assert.equal(await fs.readFile(external.fsPath, 'utf8'), 'outside');
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  test('rejects stale drops and malformed messages', async () => {
    const revision = document.version;
    await drop([source.toString()]);
    await assert.rejects(drop([source.toString()], revision), /board changed/);
    for (const uris of [
      [],
      [123],
      'file:///bad',
      Array<string>(101).fill(source.toString()),
    ]) {
      assert.throws(
        () =>
          parseClientMessage({
            type: 'intent',
            operationId: randomUUID(),
            revision: document.version,
            intent: { type: 'dropFiles', uris, position: { x: 0, y: 0 } },
          }),
        /file URIs/,
      );
    }
    assert.throws(
      () =>
        parseClientMessage({
          type: 'intent',
          operationId: randomUUID(),
          revision: document.version,
          intent: {
            type: 'dropFiles',
            uris: [source.toString()],
            position: { x: Infinity, y: 0 },
          },
        }),
      /position/,
    );
  });
});
