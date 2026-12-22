import { extensionId } from './manifest';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { createBoard, parseBoard, serializeBoard } from '../board/model';
import type { ClientMessage, HostMessage } from '../board/protocol/messages';
import { emptyCatalog } from '../board/legend/types';
import { BoardDocument } from '../host/document';
import {
  BoardAiEdits,
  aiEditReceipt,
  aiEditSummary,
} from '../host/ai/ai-edits';
import { BoardEditor } from '../host/editor';
import { BoardConnection } from '../mcp/connection';
import { nativeEdit } from './native';
import { WorkspaceFiles } from '../host/files';

function waitForMessage<T>(
  panel: vscode.WebviewPanel,
  description: string,
  match: (message: ClientMessage) => T | undefined,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const listener = panel.webview.onDidReceiveMessage(
      (message: ClientMessage) => {
        const result = match(message);
        if (result === undefined) return;
        clearTimeout(timer);
        listener.dispose();
        resolve(result);
      },
    );
    const timer = setTimeout(() => {
      listener.dispose();
      reject(
        new Error(`Timed out waiting for ${panel.title} to ${description}`),
      );
    }, 5000);
  });
}

function openCanvas(
  editor: BoardEditor,
  document: vscode.TextDocument,
  panel: vscode.WebviewPanel,
) {
  const ready = waitForMessage(panel, 'send ready', (message) =>
    message.type === 'ready' ? true : undefined,
  );
  editor.resolveCustomTextEditor(document, panel);
  return ready;
}

// "ready" only means the message listener is installed. A small capture checks
// the revision before and after rendering, including two animation frames.
async function waitForRender(panel: vscode.WebviewPanel, revision: number) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const requestId = randomUUID();
    const response = waitForMessage(
      panel,
      `render revision ${revision}`,
      (message) =>
        message.type === 'boardImage' && message.requestId === requestId
          ? message
          : undefined,
    );
    void panel.webview.postMessage({
      type: 'viewBoard',
      requestId,
      revision,
      plan: {
        bounds: { x: 0, y: 0, width: 32, height: 32 },
        width: 32,
        height: 32,
        scale: 1,
      },
    } satisfies HostMessage);
    const result = await response;
    if (result.data) return;
    if (
      Date.now() >= deadline ||
      !result.error?.startsWith('The canvas changed or has an active edit')
    ) {
      assert.fail(
        `${panel.title} failed to render revision ${revision}: ${result.error}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

suite('Native AI edits', () => {
  let directory: string;
  let document: vscode.TextDocument;
  let session: BoardDocument;
  let aiEdits: BoardAiEdits;
  let legendRevision: string;
  setup(async () => {
    directory = await fs.mkdtemp(
      path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, 'aiEdits-'),
    );
    const uri = vscode.Uri.file(path.join(directory, 'Planning.bordje.json'));
    await fs.writeFile(
      uri.fsPath,
      serializeBoard(createBoard(randomUUID(), 'Planning')),
    );
    document = await vscode.workspace.openTextDocument(uri);
    session = new BoardDocument(document);
    legendRevision = 'catalog-1';
    aiEdits = new BoardAiEdits(
      session,
      async () => ({ catalog: emptyCatalog(), revision: legendRevision }),
      () => undefined,
      () => new WorkspaceFiles(directory),
    );
  });
  teardown(async () => {
    await vscode.window.showTextDocument(document);
    await vscode.commands.executeCommand(
      'workbench.action.revertAndCloseActiveEditor',
    );
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await fs.rm(directory, { recursive: true, force: true });
  });
  const input = (revision: number, legendRevision: string) => ({
    boardHandle: 'window:board',
    revision,
    legendRevision,
    explanation: 'Add task scheduling',
    edits: [
      { type: 'addObject', id: 'task', text: 'Task' },
      { type: 'setBoardComment', comment: 'Schedule tasks' },
    ],
  });
  test('dismissal clears shared feedback, retains history and ignores stale dismissals', async () => {
    const first = await aiEdits.apply(input(document.version, legendRevision));
    const before = document.getText();
    const revision = document.version;
    aiEdits.dismiss(first.id);
    assert.equal(aiEdits.current, undefined);
    assert.equal(aiEdits.history.at(-1)?.id, first.id);
    assert.equal(document.getText(), before);
    assert.equal(document.version, revision);
    const next = await aiEdits.apply({
      ...input(document.version, legendRevision),
      edits: [{ type: 'setBoardComment', comment: 'Next edit' }],
    });
    aiEdits.dismiss(first.id);
    assert.equal(aiEdits.current, next);
    await vscode.window.showTextDocument(document);
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), before);
  });
  test('applies immediately as one native undo/redo step', async () => {
    await vscode.window.showTextDocument(document);
    const before = document.getText();
    const edit = await aiEdits.apply(input(document.version, legendRevision));
    const applied = document.getText();
    assert.notEqual(applied, before);
    assert.equal(edit.status, 'applied');
    assert.equal(parseBoard(applied).comment, 'Schedule tasks');
    assert.equal(
      (await aiEdits.read()).recentEdits[0].resultingRevision,
      document.version,
    );
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), before);
    await nativeEdit(document, 'redo');
    assert.equal(document.getText(), applied);
  });
  test('links, replaces and unlinks files with native Undo/Redo without changing sources', async () => {
    await vscode.window.showTextDocument(document);
    const sources = ['first.ts', 'second.ts'];
    for (const file of sources)
      await fs.writeFile(path.join(directory, file), `// ${file}\n`);
    const stats = await Promise.all(
      sources.map((file) => fs.stat(path.join(directory, file))),
    );
    const before = document.getText();
    const added = await aiEdits.apply({
      ...input(document.version, legendRevision),
      edits: [
        {
          type: 'addObject',
          id: 'code',
          text: 'Code',
          file: sources[0],
          width: 240,
          height: 120,
        },
      ],
    });
    const id = added.created.code;
    const linked = document.getText();
    assert.equal(parseBoard(linked).nodes[0].file, sources[0]);
    assert.match((await aiEdits.read()).board, /file: "first.ts"/);
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), before);
    await nativeEdit(document, 'redo');
    assert.equal(document.getText(), linked);
    const geometry = parseBoard(linked).layout.objects[id];
    const update = async (file: string | null) =>
      aiEdits.apply({
        ...input(document.version, legendRevision),
        edits: [{ type: 'updateObject', id, changes: { file } }],
      });
    await update(sources[1]);
    const replaced = document.getText();
    assert.equal(parseBoard(replaced).nodes[0].file, sources[1]);
    assert.deepEqual(parseBoard(replaced).layout.objects[id], geometry);
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), linked);
    await nativeEdit(document, 'redo');
    assert.equal(document.getText(), replaced);
    await aiEdits.apply({
      ...input(document.version, legendRevision),
      edits: [
        { type: 'updateObject', id, changes: { comment: 'Keep this link' } },
      ],
    });
    assert.equal(parseBoard(document.getText()).nodes[0].file, sources[1]);
    await fs.unlink(path.join(directory, sources[1]));
    // Unrelated edits preserve dangling links; clearing one needs no target file.
    await aiEdits.apply({
      ...input(document.version, legendRevision),
      edits: [
        { type: 'updateObject', id, changes: { comment: 'Missing target' } },
      ],
    });
    const dangling = document.getText();
    await update(null);
    const cleared = document.getText();
    assert.equal(parseBoard(cleared).nodes[0].file, undefined);
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), dangling);
    await nativeEdit(document, 'redo');
    assert.equal(document.getText(), cleared);
    assert.equal(
      await fs.readFile(path.join(directory, sources[0]), 'utf8'),
      '// first.ts\n',
    );
    assert.equal(
      (await fs.stat(path.join(directory, sources[0]))).mtimeMs,
      stats[0].mtimeMs,
    );
    await assert.rejects(fs.stat(path.join(directory, sources[1])), {
      code: 'ENOENT',
    });
  });
  test('rejects invalid file links atomically, including missing files and directories', async () => {
    const before = document.getText();
    for (const file of [
      '/tmp/code.ts',
      '../code.ts',
      'src/../code.ts',
      'C:\\code.ts',
      'src//code.ts',
      '',
      'missing.ts',
      '.',
    ]) {
      await assert.rejects(
        aiEdits.apply({
          ...input(document.version, legendRevision),
          edits: [
            { type: 'setBoardComment', comment: 'Must not land' },
            { type: 'addObject', id: 'bad', text: 'Bad', file },
          ],
        }),
      );
      assert.equal(document.getText(), before);
    }
    await fs.mkdir(path.join(directory, 'folder'));
    await assert.rejects(
      aiEdits.apply({
        ...input(document.version, legendRevision),
        edits: [
          { type: 'addObject', id: 'bad', text: 'Directory', file: 'folder' },
        ],
      }),
      (error: unknown) =>
        error instanceof Error &&
        'code' in error &&
        error.code === 'invalid_file_link',
    );
    assert.equal(document.getText(), before);
    assert.equal(aiEdits.history.length, 0);
  });
  test('rejects file and parent symlink escapes but accepts contained symlinks', async function () {
    if (process.platform === 'win32') this.skip();
    const outside = `${directory}-outside`;
    await fs.mkdir(outside);
    try {
      await fs.writeFile(path.join(outside, 'external.ts'), '// outside');
      await fs.writeFile(path.join(directory, 'inside.ts'), '// inside');
      await fs.symlink(
        path.join(outside, 'external.ts'),
        path.join(directory, 'escape.ts'),
      );
      await fs.symlink(outside, path.join(directory, 'external'));
      await fs.symlink(
        path.join(directory, 'inside.ts'),
        path.join(directory, 'alias.ts'),
      );
      await fs.symlink(
        path.join(outside, 'missing.ts'),
        path.join(directory, 'dangling.ts'),
      );
      const before = document.getText();
      for (const file of ['escape.ts', 'external/external.ts', 'dangling.ts']) {
        await assert.rejects(
          aiEdits.apply({
            ...input(document.version, legendRevision),
            edits: [{ type: 'addObject', id: 'bad', text: 'Escape', file }],
          }),
          (error: unknown) =>
            error instanceof Error &&
            'code' in error &&
            error.code === 'invalid_file_link',
        );
        assert.equal(document.getText(), before);
      }
      await aiEdits.apply({
        ...input(document.version, legendRevision),
        edits: [
          { type: 'addObject', id: 'safe', text: 'Safe', file: 'alias.ts' },
        ],
      });
      assert.equal(parseBoard(document.getText()).nodes[0].file, 'alias.ts');
      assert.equal(
        await fs.readFile(path.join(outside, 'external.ts'), 'utf8'),
        '// outside',
      );
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
  test('rechecks link targets after asynchronous preparation before committing', async () => {
    await fs.writeFile(path.join(directory, 'vanishing.ts'), '// original');
    const prepared = new BoardDocument(
      document,
      () => false,
      async (board) => {
        await fs.unlink(path.join(directory, 'vanishing.ts'));
        return board;
      },
    );
    const guarded = new BoardAiEdits(
      prepared,
      async () => ({ catalog: emptyCatalog(), revision: legendRevision }),
      () => undefined,
      () => new WorkspaceFiles(directory),
    );
    const before = document.getText();
    await assert.rejects(
      guarded.apply({
        ...input(document.version, legendRevision),
        edits: [
          { type: 'addObject', id: 'code', text: 'Code', file: 'vanishing.ts' },
        ],
      }),
      (error: unknown) =>
        error instanceof Error &&
        'code' in error &&
        error.code === 'invalid_file_link',
    );
    assert.equal(document.getText(), before);
    assert.equal(guarded.history.length, 0);
  });
  test('focused reads refresh old aliases after intervening changes', async () => {
    await aiEdits.apply({
      ...input(document.version, legendRevision),
      edits: [
        { type: 'addObject', id: 'a', text: 'A', position: { x: 0, y: 0 } },
        { type: 'addObject', id: 'b', text: 'B', position: { x: 400, y: 0 } },
      ],
    });
    const old = await aiEdits.read();
    await session.apply(document.version, {
      type: 'setBoardComment',
      comment: 'Changed',
    });
    const section = await aiEdits.read({
      boardHandle: 'test',
      ids: ['n2'],
      revision: old.revision,
      legendRevision: old.legendRevision,
    });
    assert.match(section.board, /"B"/);
    assert.doesNotMatch(section.board, /"A"/);
    assert.equal(section.revision, document.version);
    await aiEdits.apply({
      ...input(section.revision, section.legendRevision),
      edits: [
        { type: 'updateObject', id: 'n2', changes: { comment: 'Explanation' } },
      ],
    });
    assert.equal(
      parseBoard(document.getText()).nodes.find((node) => node.text === 'B')
        ?.comment,
      'Explanation',
    );
    await assert.rejects(
      aiEdits.read({
        boardHandle: 'test',
        ids: ['n1'],
        revision: old.revision,
        legendRevision: old.legendRevision,
      }),
      /stale/i,
    );
    aiEdits.selection = [parseBoard(document.getText()).nodes[0].id];
    assert.match((await aiEdits.read({ boardHandle: 'test' })).board, /"A"/);
  });
  test('native spatial edits resolve scope and placement aliases and undo as one change', async () => {
    await vscode.window.showTextDocument(document);
    await aiEdits.apply({
      ...input(document.version, legendRevision),
      edits: [
        { type: 'addObject', id: 'a', text: 'A', position: { x: 0, y: 0 } },
        { type: 'addObject', id: 'b', text: 'B', position: { x: 400, y: 0 } },
      ],
    });
    const snapshot = await aiEdits.read();
    assert.match(snapshot.board, /pos: \[0,0\]/);
    assert.ok(!('actionGuidance' in snapshot));
    const inspection = await aiEdits.inspect({
      boardHandle: 'test',
      revision: snapshot.revision,
      legendRevision: snapshot.legendRevision,
      ids: ['n1'],
    });
    assert.deepEqual(inspection.anchors[0].bounds, {
      x: 0,
      y: 0,
      width: 160,
      height: 90,
    });
    assert.deepEqual(inspection.anchors[0].forSize, { width: 160, height: 90 });
    const before = document.getText();
    const next = {
      ...input(snapshot.revision, snapshot.legendRevision),
      preserve: ['n2'],
      movable: ['n1'],
      edits: [
        {
          type: 'updateObject',
          id: 'n1',
          changes: {},
          placement: { anchor: 'n2', side: 'bottom', gap: 80 },
        },
        {
          type: 'addRelationship',
          id: 'edge',
          source: 'n2',
          target: 'n1',
          label: '',
          direction: 'forward',
          sourceSide: 'bottom',
          targetSide: 'top',
        },
      ],
    };
    await aiEdits.apply(next);
    const changed = parseBoard(document.getText());
    assert.equal(changed.layout.objects[changed.nodes[0].id].y, 170);
    assert.equal(
      changed.layout.connectors[changed.edges[0].id].sourceSide,
      'bottom',
    );
    await assert.rejects(aiEdits.apply(next), /stale|changed/);
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), before);
    // Generic edits permit explicit deletion independently of retired suggestion settings.
    const current = await aiEdits.read();
    await aiEdits.apply({
      ...input(current.revision, current.legendRevision),
      edits: [{ type: 'delete', ids: ['n2'] }],
    });
    assert.equal(parseBoard(document.getText()).nodes.length, 1);
  });
  test('resolves revision-bound object and relationship aliases through inspection and native undo', async () => {
    await vscode.window.showTextDocument(document);
    await aiEdits.apply({
      ...input(document.version, legendRevision),
      edits: [
        { type: 'addObject', id: 'first', text: 'First' },
        { type: 'addObject', id: 'second', text: 'Second' },
        {
          type: 'addRelationship',
          id: 'link',
          source: 'first',
          target: 'second',
          direction: 'forward',
          label: '',
        },
      ],
    });
    const before = document.getText();
    const snapshot = await aiEdits.read();
    assert.match(
      snapshot.board,
      /e1: n1\["First"\] \{pos:[^\n]+ --> n2\["Second"\]/,
    );
    const inspection = await aiEdits.inspect({
      boardHandle: 'window:board',
      revision: snapshot.revision,
      legendRevision,
      ids: ['n1'],
    });
    assert.equal(inspection.anchors[0].id, 'n1');
    assert.ok(JSON.stringify(inspection).includes('e1'));
    await aiEdits.apply({
      ...input(snapshot.revision, legendRevision),
      edits: [
        { type: 'updateObject', id: 'n1', changes: { text: 'Renamed' } },
        {
          type: 'updateRelationship',
          id: 'e1',
          changes: { label: 'Initializes' },
        },
      ],
    });
    const after = parseBoard(document.getText());
    assert.equal(after.nodes[0].text, 'Renamed');
    assert.equal(after.edges[0].label, 'Initializes');
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), before);
    await assert.rejects(
      aiEdits.apply({
        ...input(document.version, legendRevision),
        edits: [
          { type: 'updateObject', id: 'n1', changes: { text: 'Stale alias' } },
        ],
      }),
      /aliases are stale/,
    );
    await aiEdits.read();
    await assert.rejects(
      aiEdits.apply({
        ...input(document.version, legendRevision),
        edits: [{ type: 'addObject', id: 'n1', text: 'Collision' }],
      }),
      /reserved/,
    );
    await assert.rejects(
      aiEdits.apply({
        ...input(document.version, legendRevision),
        edits: [
          { type: 'updateObject', id: 'n99', changes: { text: 'Unknown' } },
        ],
      }),
      /Unknown context alias/,
    );
    assert.equal(document.getText(), before);
  });
  test('rejects old board and Legend snapshots without editing', async () => {
    const stale = input(document.version, legendRevision);
    await session.apply(document.version, {
      type: 'setBoardComment',
      comment: 'User change',
    });
    const before = document.getText();
    await assert.rejects(aiEdits.apply(stale), /changed/);
    await assert.rejects(
      aiEdits.apply(input(document.version, 'old-catalog')),
      /Legend changed/,
    );
    assert.equal(document.getText(), before);
  });
  test('checks Legend and cancellation again immediately before the native edit', async () => {
    let reads = 0;
    const guarded = new BoardAiEdits(
      session,
      async () => {
        if (++reads === 2) legendRevision = 'changed-before-commit';
        return { catalog: emptyCatalog(), revision: legendRevision };
      },
      () => undefined,
    );
    const before = document.getText();
    await assert.rejects(
      guarded.apply(input(document.version, legendRevision)),
      /Legend changed/,
    );
    assert.equal(document.getText(), before);
    assert.equal(guarded.current, undefined);
    let checks = 0;
    await assert.rejects(
      aiEdits.apply(input(document.version, legendRevision), () => {
        if (++checks === 3) throw new Error('Cancelled before commit');
      }),
      /Cancelled/,
    );
    assert.equal(document.getText(), before);
  });
  test('keeps ten full local diffs but returns only three compact history entries', async () => {
    for (let i = 0; i < 11; i++)
      await aiEdits.apply({
        ...input(document.version, legendRevision),
        explanation: `Step ${i}`,
      });
    const context = await aiEdits.read();
    assert.match(context.board, /comment "Schedule tasks"/);
    assert.equal(context.recentEdits.length, 3);
    assert.equal(context.recentEdits[0].explanation, 'Step 8');
    assert.equal(aiEdits.history.length, 10);
    assert.equal('changes' in context.recentEdits[0], false);
    assert.ok(!context.board.includes('layout'));
    assert.equal('candidate' in context.recentEdits[0], false);
    assert.equal('pendingProposal' in context, false);
  });
  test('tool receipts omit repeated content while canvas details retain it', async () => {
    const comment = 'Detailed board context. '.repeat(1000);
    const edit = await aiEdits.apply({
      ...input(document.version, legendRevision),
      edits: [{ type: 'addObject', id: 'new_task', text: 'Task', comment }],
    });
    const receipt = aiEditReceipt(edit);
    assert.equal(
      receipt.created?.new_task,
      parseBoard(document.getText()).nodes[0].id,
    );
    assert.deepEqual(receipt.counts, { added: 1, updated: 0, removed: 0 });
    assert.ok(JSON.stringify(receipt).length < 400);
    assert.ok(JSON.stringify(aiEditSummary(edit)).includes(comment));
    const read = await aiEdits.read();
    assert.ok(!JSON.stringify(read.recentEdits).includes(comment));
  });
  test('live bridge shares one document across split views and discards AI sessions on final closure', async () => {
    const editor = new BoardEditor(
      vscode.extensions.getExtension(extensionId)!.extensionUri,
      vscode.Uri.file(path.join(directory, 'storage')),
    );
    let a = vscode.window.createWebviewPanel(
      'aiEdits-test',
      'One',
      vscode.ViewColumn.One,
      {},
    );
    const b = vscode.window.createWebviewPanel(
      'aiEdits-test',
      'Two',
      vscode.ViewColumn.Two,
      {},
    );
    try {
      await Promise.all([
        openCanvas(editor, document, a),
        openCanvas(editor, document, b),
      ]);
      await editor.ensureBridge();
      const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
      const connection = new BoardConnection(editor.bridge.directory, root);
      const listed = (await connection.call('list_boards', {})) as {
        boards: { boardHandle: string }[];
      };
      assert.equal(listed.boards.length, 1);
      const boardHandle = listed.boards[0].boardHandle;
      await session.apply(document.version, {
        type: 'setBoardComment',
        comment: 'Unsaved live goal',
      });
      const snapshot = (await connection.call('read_board', {
        boardHandle,
      })) as {
        revision: number;
        legendRevision: string;
        board: string;
      };
      assert.match(snapshot.board, /comment "Unsaved live goal"/);
      const source = path.join(directory, 'linked.ts');
      await fs.writeFile(source, '// linked source');
      const file = path.relative(root, source).split(path.sep).join('/');
      const applied = (await connection.call('apply_edits', {
        ...input(snapshot.revision, snapshot.legendRevision),
        edits: [
          { type: 'addObject', id: 'task', text: 'Task', file },
          { type: 'setBoardComment', comment: 'Schedule tasks' },
        ],
        boardHandle,
      })) as { id: string; status: string; resultingRevision: number };
      assert.equal(applied.status, 'applied');
      assert.equal(parseBoard(document.getText()).comment, 'Schedule tasks');
      assert.equal(parseBoard(document.getText()).nodes[0].file, file);
      assert.equal(await fs.readFile(source, 'utf8'), '// linked source');
      const refreshed = (await connection.call('read_board', {
        boardHandle,
      })) as { revision: number; legendRevision: string };
      const focused = (await connection.call('read_board_section', {
        boardHandle,
        ids: ['n1'],
        revision: refreshed.revision,
        legendRevision: refreshed.legendRevision,
      })) as { board: string };
      assert.match(focused.board, /Task/);
      const inspected = await connection.call('inspect_placement', {
        boardHandle,
        revision: document.version,
        legendRevision: refreshed.legendRevision,
        ids: [parseBoard(document.getText()).nodes[0].id],
      });
      assert.ok(JSON.stringify(inspected).includes('blockedBy'));
      // The bridge may select either visible split.
      await Promise.all([
        waitForRender(a, refreshed.revision),
        waitForRender(b, refreshed.revision),
      ]);
      const image = (await connection.call('view_board', {
        boardHandle,
        revision: document.version,
        legendRevision: refreshed.legendRevision,
        bounds: { x: -20, y: -20, width: 260, height: 180 },
      })) as { data: string; width: number; height: number; revision: number };
      const png = Buffer.from(image.data, 'base64');
      assert.equal(png.readUInt32BE(16), image.width);
      assert.equal(png.readUInt32BE(20), image.height);
      assert.equal(image.revision, document.version);
      await assert.rejects(
        connection.call('apply_edits', {
          ...input(snapshot.revision, snapshot.legendRevision),
          boardHandle,
        }),
        /changed/,
      );
      // Exercise dismissal through the real webview/host boundary, then create
      // a fresh webview document while the other split keeps the session alive.
      const feedback = (panel: vscode.WebviewPanel, dismiss = false) => {
        const probeId = randomUUID();
        const response = waitForMessage(
          panel,
          dismiss ? 'dismiss AI feedback' : 'report reopened AI feedback',
          (message) =>
            message.type === 'selection' && message.ids[0] === probeId
              ? message.ids.slice(1)
              : undefined,
        );
        panel.webview.html = `<script>
            const api = acquireVsCodeApi();
            const editToDismiss = ${JSON.stringify(dismiss ? applied.id : null)};
            let dismissRequested = false;
            window.addEventListener('message', ({ data }) => {
              if (data.type !== 'aiEdit') return;
              if (editToDismiss && !dismissRequested) {
                if (data.edit?.id !== editToDismiss) return;
                dismissRequested = true;
                api.postMessage({ type: 'dismissAiEdit', editId: editToDismiss });
                return;
              }
              if (dismissRequested && data.edit?.id === editToDismiss) return;
              api.postMessage({
                type: 'selection',
                ids: [${JSON.stringify(probeId)}, ...(data.edit ? [data.edit.id] : [])],
              });
            });
            api.postMessage({type:'ready'});
          </script>`;
        panel.reveal(panel.viewColumn);
        return response;
      };
      const beforeDismiss = document.getText();
      assert.deepEqual(await feedback(b, true), []);
      a.dispose();
      a = vscode.window.createWebviewPanel(
        'aiEdits-test',
        'Reopened One',
        vscode.ViewColumn.One,
        {},
      );
      await openCanvas(editor, document, a);
      assert.deepEqual(await feedback(a), []);
      assert.equal(document.getText(), beforeDismiss);
      const retained = (await connection.call('read_board', {
        boardHandle,
      })) as {
        recentEdits: { id: string }[];
      };
      assert.ok(retained.recentEdits.some((edit) => edit.id === applied.id));
      a.dispose();
      assert.equal(
        ((await connection.call('list_boards', {})) as { boards: unknown[] })
          .boards.length,
        1,
      );
      await session.apply(document.version, {
        type: 'setBoardComment',
        comment: 'Changed during aiEdits',
      });
      b.dispose();
      await assert.rejects(
        connection.call('read_board', { boardHandle }),
        /closed/,
      );
    } finally {
      a.dispose();
      b.dispose();
      editor.dispose();
    }
  });
});
