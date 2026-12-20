import { extensionId } from './manifest';
import { paletteEntries } from '../board/rendering/colours';
import { nativeEdit } from './native';
import { selectionOperations } from '../board/editing/multi-edit';
import { applyLayout } from '../host/layout';
import { compactToBoard } from '../host/compact-board';
import { emptyCatalog } from '../board/legend/types';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  createBoard,
  orderedObjects,
  defaultVisual,
  parseBoard,
  serializeBoard,
} from '../board/model';
import { drawingVisual } from '../board/rendering/drawing';
import { BoardDocument } from '../host/document';
import { openLinkedFile } from '../host/file-links';
import { BoardEditor } from '../host/editor';
import { applyTypeIntent, ProjectLegends } from '../host/legend';
import { copyBoardContext, pasteBoardContext } from '../host/context';
import { resolveVisual, type TypeCatalog } from '../board/legend/types';
import { WorkspaceFiles } from '../host/files';

async function waitUntil(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 10000;
  while (!predicate() && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(predicate(), 'Timed out waiting for the native document update');
}

suite('VS Code board documents', () => {
  let directory: string;
  let uri: vscode.Uri;
  let document: vscode.TextDocument;
  let session: BoardDocument;
  // A native edit resolves on the content change. The canvas queues its save
  // separately, so closing the editor then can race with the file write.
  async function savedNativeEdit(command: 'undo' | 'redo'): Promise<void> {
    await waitUntil(() => !document.isDirty);
    let savedVersion: number | undefined;
    const subscription = vscode.workspace.onDidSaveTextDocument((saved) => {
      if (saved === document) savedVersion = saved.version;
    });
    try {
      await nativeEdit(document, command);
      await waitUntil(
        () => savedVersion === document.version && !document.isDirty,
      );
    } finally {
      subscription.dispose();
    }
  }

  setup(async () => {
    const workspace = vscode.workspace.workspaceFolders?.[0];
    assert.ok(workspace);
    directory = await fs.mkdtemp(path.join(workspace.uri.fsPath, 'board-'));
    uri = vscode.Uri.file(path.join(directory, 'Design.bordje.json'));
    await fs.writeFile(
      uri.fsPath,
      serializeBoard(createBoard(randomUUID(), 'Design')),
    );
    document = await vscode.workspace.openTextDocument(uri);
    session = new BoardDocument(document);
  });
  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await fs.rm(directory, { recursive: true, force: true });
  });
  test('rename follows the open canvas and saves the title with the original board identity', async () => {
    await vscode.commands.executeCommand(
      'vscode.openWith',
      uri,
      'bordje.boardEditor',
    );
    const saved = new BoardDocument(document, () => true);
    const files = new WorkspaceFiles(directory);
    const before = parseBoard(document.getText());
    await saved.rename(document.version, files, ' Next design.bordje.json ');
    const target = path.join(directory, 'Next design.bordje.json');
    await assert.rejects(fs.stat(uri.fsPath), { code: 'ENOENT' });
    assert.deepEqual(parseBoard(await fs.readFile(target, 'utf8')), {
      ...before,
      name: 'Next design',
    });
    await waitUntil(() => {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      return (
        input instanceof vscode.TabInputCustom && input.uri.fsPath === target
      );
    });
  });
  test('rename carries unsaved changes to the new document with save on edit off', async () => {
    await vscode.commands.executeCommand(
      'vscode.openWith',
      uri,
      'bordje.boardEditor',
    );
    await session.apply(document.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'Unsaved' },
      visual: defaultVisual({ x: 10, y: 20 }),
    });
    const before = parseBoard(document.getText());
    await session.rename(
      document.version,
      new WorkspaceFiles(directory),
      'Draft',
    );
    const renamed = await vscode.workspace.openTextDocument(
      path.join(directory, 'Draft.bordje.json'),
    );
    try {
      assert.equal(renamed.isDirty, true);
      assert.deepEqual(parseBoard(renamed.getText()), {
        ...before,
        name: 'Draft',
      });
    } finally {
      await renamed.save();
    }
  });
  test('invalid, stale and conflicting renames preserve both files and the open document', async () => {
    const files = new WorkspaceFiles(directory);
    const before = document.getText();
    const other = path.join(directory, 'Taken.bordje.json');
    await fs.writeFile(other, 'untouched');
    for (const name of [
      '',
      '  ',
      '..',
      '.bordje.json',
      '../Escape',
      'sub/folder',
      'sub\\folder',
      'a:b',
      'NUL',
      'Taken',
    ]) {
      await assert.rejects(
        session.rename(document.version, files, name),
        /valid board name|already exists/,
      );
    }
    await assert.rejects(
      session.rename(document.version - 1, files, 'Stale'),
      /board changed/,
    );
    assert.equal(document.getText(), before);
    assert.equal(await fs.readFile(uri.fsPath, 'utf8'), before);
    assert.equal(await fs.readFile(other, 'utf8'), 'untouched');
  });
  test('a theme switch durably links old theme hex colours through the real webview host', async () => {
    const id = randomUUID();
    await session.apply(document.version, {
      type: 'addObject',
      node: { id, text: 'Old theme colour' },
      visual: { ...defaultVisual({ x: 0, y: 0 }), fill: '#112233' },
    });
    const before = document.getText();
    const editor = new BoardEditor(
      vscode.extensions.getExtension(extensionId)!.extensionUri,
      vscode.Uri.file(path.join(directory, 'theme-storage')),
    );
    const panel = vscode.window.createWebviewPanel(
      'theme-test',
      'Theme switch',
      vscode.ViewColumn.One,
      { enableScripts: true },
    );
    try {
      editor.resolveCustomTextEditor(document, panel);
      const colours = Object.fromEntries(
        paletteEntries.map((entry) => [entry.id, entry.fallback]),
      );
      const messages = [
        { type: 'palette', colours: { ...colours, function: '#112233' } },
        { type: 'palette', colours: { ...colours, function: '#445566' } },
      ];
      panel.webview.html = `<html><body><script>const api = acquireVsCodeApi(); for (const message of ${JSON.stringify(messages)}) api.postMessage(message);</script></body></html>`;
      await waitUntil(
        () =>
          parseBoard(document.getText()).layout.objects[id].fill === 'function',
      );
      await waitUntil(() => !document.isDirty);
      assert.equal(
        parseBoard(await fs.readFile(uri.fsPath, 'utf8')).layout.objects[id]
          .fill,
        'function',
      );
      await vscode.window.showTextDocument(document);
      await savedNativeEdit('undo');
      assert.equal(document.getText(), before);
      await savedNativeEdit('redo');
      assert.equal(
        parseBoard(document.getText()).layout.objects[id].fill,
        'function',
      );
      const linked = document.getText();
      panel.webview.html = `<html><body><script>acquireVsCodeApi().postMessage(${JSON.stringify({ type: 'palette', colours: { ...colours, function: '#778899' } })});</script></body></html>`;
      // A later theme change needs no further document edit once colours are references.
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(document.getText(), linked);
    } finally {
      panel.dispose();
      editor.dispose();
    }
  });
  test('selection properties and types are one native undo step and reject stale edits', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    await session.applyAll(
      document.version,
      ids.map((id, index) => ({
        type: 'addObject',
        node: { id, text: `Object ${index}` },
        visual: defaultVisual({ x: index * 300, y: 0 }),
      })),
    );
    await vscode.window.showTextDocument(document);
    const catalog: TypeCatalog = {
      schemaVersion: 1,
      types: [
        {
          id: 'shared',
          name: 'Shared',
          description: '',
          style: { shape: 'ellipse', fill: '#abcdef', width: 200, height: 120 },
        },
      ],
    };
    const before = document.getText();
    await session.applyAll(
      document.version,
      selectionOperations(parseBoard(before), catalog, ids.slice(0, 2), {
        type: 'assignType',
        typeId: 'shared',
      }),
    );
    const typed = document.getText();
    assert.deepEqual(
      parseBoard(typed).nodes.map((node) => node.typeId),
      ['shared', 'shared', undefined],
    );
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), before);
    await nativeEdit(document, 'redo');
    assert.equal(document.getText(), typed);
    await session.applyAll(
      document.version,
      selectionOperations(parseBoard(typed), catalog, ids.slice(0, 2), {
        type: 'assignType',
      }),
    );
    const detached = parseBoard(document.getText());
    assert.deepEqual(
      ids.slice(0, 2).map((id) => detached.layout.objects[id].fill),
      ['#abcdef', '#abcdef'],
    );
    const revision = document.version;
    const operations = selectionOperations(detached, catalog, ids.slice(0, 2), {
      type: 'updateVisual',
      changes: { fill: '#123456' },
    });
    await session.applyAll(revision, operations);
    const colored = document.getText();
    assert.equal(
      parseBoard(colored).layout.objects[ids[2]].fill,
      detached.layout.objects[ids[2]].fill,
    );
    await assert.rejects(
      session.applyAll(revision, operations),
      /board changed/,
    );
    assert.equal(document.getText(), colored);
    await nativeEdit(document, 'undo');
    assert.deepEqual(parseBoard(document.getText()), detached);
  });
  test('linked files open at the nearest literal match or the bounded fallback line', async () => {
    const source = vscode.Uri.file(path.join(directory, 'linked.ts'));
    const contents =
      'play()\n// intro\n// moved\nexport function play() {}\n// end';
    await fs.writeFile(source.fsPath, contents);
    for (const [target, line, selected] of [
      [{ line: 2 }, 1, ''],
      [{ text: 'play()' }, 0, 'play()'],
      [{ line: 3, text: 'play()' }, 3, 'play()'],
      [{ line: 99, text: 'missing' }, 4, ''],
    ] as const) {
      await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
      await openLinkedFile(source, target);
      const editor = vscode.window.activeTextEditor;
      assert.equal(editor?.document.uri.fsPath, source.fsPath);
      assert.equal(editor?.selection.start.line, line);
      assert.equal(editor?.document.getText(editor.selection), selected);
    }
    assert.equal(await fs.readFile(source.fsPath, 'utf8'), contents);
  });

  test('file links for a selection apply in one native undo step', async () => {
    const ids = [randomUUID(), randomUUID()];
    await session.applyAll(
      document.version,
      ids.map((id, index) => ({
        type: 'addObject',
        node: { id, text: `Object ${index}` },
        visual: defaultVisual({ x: index * 300, y: 0 }),
      })),
    );
    const before = document.getText();
    await session.applyAll(
      document.version,
      ids.map((id) => ({
        type: 'setFile',
        id,
        file: 'src/player.ts',
      })),
    );
    assert.deepEqual(
      ids.map(
        (id) =>
          parseBoard(document.getText()).nodes.find((n) => n.id === id)?.file,
      ),
      ['src/player.ts', 'src/player.ts'],
    );
    await vscode.window.showTextDocument(document);
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), before);
  });
  test('immediate canvas saving preserves native undo and redo', async () => {
    await vscode.window.showTextDocument(document);
    const savedSession = new BoardDocument(document, () => true);
    const before = document.getText();
    await savedSession.run(() =>
      savedSession.apply(document.version, {
        type: 'addObject',
        node: { id: randomUUID(), text: 'Saved immediately' },
        visual: defaultVisual({ x: 0, y: 0 }),
      }),
    );
    const after = document.getText();
    assert.equal(document.isDirty, false);
    assert.equal(await fs.readFile(uri.fsPath, 'utf8'), after);
    await nativeEdit(document, 'undo');
    await savedSession.save();
    assert.equal(await fs.readFile(uri.fsPath, 'utf8'), before);
    await nativeEdit(document, 'redo');
    await savedSession.save();
    assert.equal(await fs.readFile(uri.fsPath, 'utf8'), after);
    assert.equal(document.isDirty, false);
  });
  test('an open canvas reloads external disk writes after immediate saving', async () => {
    await vscode.commands.executeCommand(
      'vscode.openWith',
      uri,
      'bordje.boardEditor',
    );
    const savedSession = new BoardDocument(document, () => true);
    await savedSession.apply(document.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'Canvas object' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    const revision = document.version;
    const external = parseBoard(await fs.readFile(uri.fsPath, 'utf8'));
    external.nodes[0].text = 'AI updated this object';
    external.name = 'AI updated board';
    // Publish one complete revision so the watcher cannot observe a truncated file.
    const replacement = path.join(directory, 'external.tmp');
    await fs.writeFile(replacement, serializeBoard(external));
    await fs.rename(replacement, uri.fsPath);
    await waitUntil(() => document.version !== revision);
    assert.deepEqual(parseBoard(document.getText()), external);
    assert.equal(document.isDirty, false);
    await assert.rejects(
      savedSession.apply(revision, {
        type: 'updateObject',
        id: external.nodes[0].id,
        changes: { text: 'Stale canvas edit' },
      }),
      /board changed/,
    );
    await savedSession.apply(document.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'After AI edit' },
      visual: defaultVisual({ x: 200, y: 0 }),
    });
    const saved = parseBoard(await fs.readFile(uri.fsPath, 'utf8'));
    assert.equal(saved.name, external.name);
    assert.equal(saved.nodes[0].text, external.nodes[0].text);
    assert.equal(saved.nodes.length, 2);
  });
  test('native undo and redo in an open canvas save without a manual save', async () => {
    await vscode.commands.executeCommand(
      'vscode.openWith',
      uri,
      'bordje.boardEditor',
    );
    const savedSession = new BoardDocument(document, () => true);
    const before = document.getText();
    await savedSession.apply(document.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'Undo this' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    const after = document.getText();
    await savedNativeEdit('undo');
    assert.equal(await fs.readFile(uri.fsPath, 'utf8'), before);
    await savedNativeEdit('redo');
    assert.equal(await fs.readFile(uri.fsPath, 'utf8'), after);
  });
  test('save-on-edit can be disabled without losing pending edits', async () => {
    let enabled = false;
    const savedSession = new BoardDocument(document, () => enabled);
    const before = await fs.readFile(uri.fsPath, 'utf8');
    await savedSession.apply(document.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'Manual save' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    assert.equal(document.isDirty, true);
    assert.equal(await fs.readFile(uri.fsPath, 'utf8'), before);
    enabled = true;
    await savedSession.save();
    assert.equal(document.isDirty, false);
    assert.equal(await fs.readFile(uri.fsPath, 'utf8'), document.getText());
  });
  test('immediate saving refuses to overwrite an external write to a dirty board', async () => {
    await vscode.window.showTextDocument(document);
    await session.apply(document.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'Unsaved local object' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    const local = document.getText();
    const external = serializeBoard(
      createBoard(randomUUID(), 'External AI board'),
    );
    await fs.writeFile(uri.fsPath, external);
    try {
      await assert.rejects(
        new BoardDocument(document, () => true).save(),
        /still unsaved/,
      );
      assert.equal(await fs.readFile(uri.fsPath, 'utf8'), external);
      assert.equal(document.getText(), local);
      assert.equal(document.isDirty, true);
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });
  test('copies unsaved board and legend semantics through the native clipboard without editing files', async () => {
    const id = randomUUID();
    await session.apply(document.version, {
      type: 'addObject',
      node: { id, text: 'Unsaved object', typeId: 'context' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    const catalog: TypeCatalog = {
      schemaVersion: 1,
      types: [
        {
          id: 'context',
          name: 'Context',
          description: 'Saved definition',
          style: { shape: 'rounded', fill: '#abcdef', width: 180, height: 90 },
        },
      ],
    };
    const legendUri = vscode.Uri.file(
      path.join(directory, 'bordje.types.json'),
    );
    await fs.writeFile(legendUri.fsPath, JSON.stringify(catalog));
    const legendDocument = await vscode.workspace.openTextDocument(legendUri);
    const edit = new vscode.WorkspaceEdit();
    catalog.types[0].description = 'Unsaved definition';
    edit.replace(
      legendUri,
      new vscode.Range(
        legendDocument.positionAt(0),
        legendDocument.positionAt(legendDocument.getText().length),
      ),
      JSON.stringify(catalog),
    );
    assert.ok(await vscode.workspace.applyEdit(edit));
    const previous = await vscode.env.clipboard.readText();
    const text = document.getText();
    const version = document.version;
    try {
      await copyBoardContext(
        session,
        version,
        new WorkspaceFiles(directory),
        new ProjectLegends(),
        {
          type: 'copyContext',
          ids: [id],
          mode: 'selection',
        },
      );
      assert.ok(
        (await vscode.env.clipboard.readText()).includes('Unsaved object'),
      );
      assert.ok(
        (await vscode.env.clipboard.readText()).includes('Unsaved definition'),
      );
      assert.ok(
        !(await fs.readFile(legendUri.fsPath, 'utf8')).includes(
          'Unsaved definition',
        ),
      );
      assert.equal(document.getText(), text);
      assert.equal(document.version, version);
      assert.ok(
        !(await fs.readFile(uri.fsPath, 'utf8')).includes('Unsaved object'),
      );
      await assert.rejects(
        copyBoardContext(
          session,
          version - 1,
          new WorkspaceFiles(directory),
          new ProjectLegends(),
          {
            type: 'copyContext',
            ids: [id],
            mode: 'connections',
          },
        ),
      );
    } finally {
      await vscode.env.clipboard.writeText(previous);
    }
  });
  test('native clipboard paste uses the frozen copy across boards with one Undo and rejects stale or unrelated clipboard', async () => {
    const id = randomUUID();
    const files = new WorkspaceFiles(directory);
    const legends = new ProjectLegends();
    const previous = await vscode.env.clipboard.readText();
    try {
      await session.apply(document.version, {
        type: 'addObject',
        node: { id, text: 'Frozen copy' },
        visual: defaultVisual({ x: 10, y: 20 }),
      });
      await copyBoardContext(session, document.version, files, legends, {
        type: 'copyContext',
        ids: [id],
        mode: 'connections',
      });
      const copiedText = await vscode.env.clipboard.readText();
      await session.apply(document.version, {
        type: 'updateObject',
        id,
        changes: { text: 'Changed source' },
      });
      const targetUri = vscode.Uri.file(
        path.join(directory, 'Target.bordje.json'),
      );
      await fs.writeFile(
        targetUri.fsPath,
        serializeBoard(createBoard(randomUUID(), 'Target')),
      );
      const targetText = await vscode.workspace.openTextDocument(targetUri);
      const target = new BoardDocument(targetText);
      await vscode.window.showTextDocument(targetText);
      const before = targetText.getText();
      const ids = await pasteBoardContext(
        target,
        targetText.version,
        files,
        legends,
        { x: 500, y: 400 },
      );
      const pasted = targetText.getText();
      const board = parseBoard(pasted);
      assert.equal(board.nodes[0].text, 'Frozen copy');
      assert.notEqual(board.nodes[0].id, id);
      assert.deepEqual(ids, [board.nodes[0].id]);
      assert.equal(await vscode.env.clipboard.readText(), copiedText);
      await nativeEdit(targetText, 'undo');
      assert.equal(targetText.getText(), before);
      await nativeEdit(targetText, 'redo');
      assert.equal(targetText.getText(), pasted);
      await assert.rejects(
        pasteBoardContext(target, targetText.version - 1, files, legends, {
          x: 0,
          y: 0,
        }),
        /board changed/,
      );
      await vscode.env.clipboard.writeText('Ordinary text');
      await assert.rejects(
        pasteBoardContext(target, targetText.version, files, legends, {
          x: 0,
          y: 0,
        }),
        /Copy a Bordje selection/,
      );
      assert.equal(targetText.getText(), pasted);
      assert.equal(
        parseBoard(await fs.readFile(uri.fsPath, 'utf8')).nodes.length,
        0,
      );
    } finally {
      await vscode.env.clipboard.writeText(previous);
    }
  });
  test('the real webview host routes canvas copy and paste through the native clipboard and edit queue', async () => {
    const id = randomUUID();
    await session.apply(document.version, {
      type: 'addObject',
      node: { id, text: 'Panel copy' },
      visual: defaultVisual({ x: 20, y: 30 }),
    });
    const editor = new BoardEditor(
      vscode.extensions.getExtension(extensionId)!.extensionUri,
      vscode.Uri.file(path.join(directory, 'clipboard-storage')),
    );
    const panel = vscode.window.createWebviewPanel(
      'clipboard-test',
      'Clipboard test',
      vscode.ViewColumn.One,
      { enableScripts: true },
    );
    const previous = await vscode.env.clipboard.readText();
    try {
      editor.resolveCustomTextEditor(document, panel);
      panel.webview.html = `<html><body><script>
        const api = acquireVsCodeApi();
        let revision, stage = 0;
        window.addEventListener('message', ({ data }) => {
          if (data.type === 'state') {
            revision = data.revision;
            if (stage === 0) {
              stage = 1;
              api.postMessage({ type: 'intent', operationId: '${randomUUID()}', revision,
                intent: { type: 'copyContext', ids: ['${id}'], mode: 'connections' } });
            }
          }
          if (data.type === 'result' && stage === 1 && !data.error) {
            stage = 2;
            api.postMessage({ type: 'intent', operationId: '${randomUUID()}', revision,
              intent: { type: 'pasteContext', position: { x: 500, y: 400 } } });
          }
        });
        api.postMessage({ type: 'ready' });
      </script></body></html>`;
      await waitUntil(() => parseBoard(document.getText()).nodes.length === 2);
      await waitUntil(() => !document.isDirty);
      const board = parseBoard(document.getText());
      assert.equal(board.nodes[1].text, 'Panel copy');
      assert.equal(board.layout.objects[board.nodes[1].id].x, 52);
      assert.ok((await vscode.env.clipboard.readText()).includes('Panel copy'));
      await vscode.window.showTextDocument(document);
      await savedNativeEdit('undo');
      assert.equal(parseBoard(document.getText()).nodes.length, 1);
    } finally {
      panel.dispose();
      editor.dispose();
      await vscode.env.clipboard.writeText(previous);
    }
  });
  test('file and image references cannot silently retarget into a different workspace root', async () => {
    const id = randomUUID();
    await session.apply(document.version, {
      type: 'addObject',
      node: { id, text: 'Linked copy', file: 'src/example.ts' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    const previous = await vscode.env.clipboard.readText();
    try {
      const legends = new ProjectLegends();
      await copyBoardContext(
        session,
        document.version,
        new WorkspaceFiles(directory),
        legends,
        { type: 'copyContext', ids: [id], mode: 'selection' },
      );
      const before = document.getText();
      await assert.rejects(
        pasteBoardContext(
          session,
          document.version,
          new WorkspaceFiles(path.join(directory, 'other')),
          legends,
          { x: 0, y: 0 },
        ),
        /same workspace folder/,
      );
      assert.equal(document.getText(), before);
    } finally {
      await vscode.env.clipboard.writeText(previous);
    }
  });
  test('native context copying compresses complete group connections without editing the board', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    await session.applyAll(
      document.version,
      ids.map((id, index) => ({
        type: 'addObject' as const,
        node: { id, text: `Member ${index}` },
        visual: defaultVisual({ x: index * 300, y: 0 }),
      })),
    );
    await session.apply(document.version, {
      type: 'linkGroup',
      ids: ids.slice(1),
      groupId: randomUUID(),
    });
    await session.applyAll(
      document.version,
      ids.slice(1).map((target) => ({
        type: 'addConnector' as const,
        edge: {
          id: randomUUID(),
          source: ids[0],
          target,
          label: 'initializes',
          direction: 'forward' as const,
        },
        visual: {
          routing: 'elbow' as const,
          sourceSide: 'right' as const,
          targetSide: 'left' as const,
        },
      })),
    );
    const previous = await vscode.env.clipboard.readText();
    const text = document.getText();
    const version = document.version;
    const disk = await fs.readFile(uri.fsPath, 'utf8');
    try {
      await copyBoardContext(
        session,
        version,
        new WorkspaceFiles(directory),
        new ProjectLegends(),
        { type: 'copyContext', ids: [ids[0]], mode: 'connections' },
      );
      const context = await vscode.env.clipboard.readText();
      assert.ok(context.includes('LinkedGroup g1:'));
      assert.ok(context.includes('-->|"initializes"| g1'));
      assert.ok(context.includes('applies separately to every member'));
      assert.equal(document.getText(), text);
      assert.equal(document.version, version);
      assert.equal(await fs.readFile(uri.fsPath, 'utf8'), disk);
    } finally {
      await vscode.env.clipboard.writeText(previous);
    }
  });
  test('layout is one native undoable edit and rejects a stale computation', async () => {
    await vscode.window.showTextDocument(document);
    const ids = [randomUUID(), randomUUID()];
    await session.applyAll(
      document.version,
      ids.map((id) => ({
        type: 'addObject' as const,
        node: { id, text: 'Step', file: 'source.ts' },
        visual: defaultVisual({ x: 0, y: 0 }),
      })),
    );
    await fs.writeFile(path.join(directory, 'source.ts'), 'unchanged');
    const before = parseBoard(document.getText());
    const revision = document.version;
    await session.run(() =>
      applyLayout(session, revision, { direction: 'right', ids: [] }),
    );
    const after = parseBoard(document.getText());
    assert.notDeepEqual(after.layout, before.layout);
    assert.deepEqual(after.nodes, before.nodes);
    await nativeEdit(document, 'undo');
    assert.deepEqual(parseBoard(document.getText()), before);
    await nativeEdit(document, 'redo');
    assert.deepEqual(parseBoard(document.getText()), after);
    await assert.rejects(
      applyLayout(session, revision, { direction: 'down', ids: [] }),
      /board changed/,
    );
    await document.save();
    assert.deepEqual(parseBoard(await fs.readFile(uri.fsPath, 'utf8')), after);
    assert.equal(
      await fs.readFile(path.join(directory, 'source.ts'), 'utf8'),
      'unchanged',
    );
  });
  test('linked groups save, undo and redo as one native edit', async () => {
    await vscode.window.showTextDocument(document);
    const ids = [randomUUID(), randomUUID()];
    await session.applyAll(
      document.version,
      ids.map((id, i) => ({
        type: 'addObject' as const,
        node: { id, text: `Member ${i}` },
        visual: defaultVisual({ x: i * 300, y: 0 }),
      })),
    );
    const groupId = randomUUID();
    await session.apply(document.version, { type: 'linkGroup', ids, groupId });
    assert.ok(
      parseBoard(document.getText()).nodes.every((n) => n.groupId === groupId),
    );
    await vscode.commands.executeCommand('undo');
    assert.ok(parseBoard(document.getText()).nodes.every((n) => !n.groupId));
    await vscode.commands.executeCommand('redo');
    assert.ok(
      parseBoard(document.getText()).nodes.every((n) => n.groupId === groupId),
    );
    await document.save();
    assert.ok(
      parseBoard(await fs.readFile(uri.fsPath, 'utf8')).nodes.every(
        (n) => n.groupId === groupId,
      ),
    );
  });
  test('native edits save and undo/redo without modifying linked source files', async () => {
    await vscode.window.showTextDocument(document);
    const files = new WorkspaceFiles(directory);
    await files.create('new.ts');
    await session.apply(document.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'new.ts', file: 'new.ts' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    assert.equal(document.isDirty, true);
    assert.equal(parseBoard(document.getText()).nodes.length, 1);
    await vscode.commands.executeCommand('undo');
    assert.equal(parseBoard(document.getText()).nodes.length, 0);
    assert.equal(await files.missing('new.ts'), false);
    await vscode.commands.executeCommand('redo');
    assert.equal(parseBoard(document.getText()).nodes.length, 1);
    await document.save();
    assert.equal(
      parseBoard(await fs.readFile(uri.fsPath, 'utf8')).nodes.length,
      1,
    );
  });
  test('rendering order saves and changes as one native undo/redo edit', async () => {
    await vscode.window.showTextDocument(document);
    const first = randomUUID(),
      second = randomUUID();
    await session.applyAll(document.version, [
      {
        type: 'addObject',
        node: { id: first, text: 'First' },
        visual: defaultVisual({ x: 0, y: 0 }),
      },
      {
        type: 'addObject',
        node: { id: second, text: 'Second' },
        visual: defaultVisual({ x: 80, y: 0 }),
      },
    ]);
    const before = parseBoard(document.getText());
    await session.apply(document.version, {
      type: 'reorderObject',
      id: first,
      placement: 'foreground',
    });
    const after = parseBoard(document.getText());
    assert.deepEqual(
      orderedObjects(after).map((object) => object.id),
      [second, first],
    );
    await vscode.commands.executeCommand('undo');
    assert.deepEqual(parseBoard(document.getText()), before);
    await vscode.commands.executeCommand('redo');
    assert.deepEqual(parseBoard(document.getText()), after);
    await document.save();
    assert.deepEqual(parseBoard(await fs.readFile(uri.fsPath, 'utf8')), after);
  });
  test('a pen stroke saves and undoes as one native document edit', async () => {
    await vscode.window.showTextDocument(document);
    const id = randomUUID();
    const visual = drawingVisual(
      [
        { x: 10, y: 20 },
        { x: 80, y: 60 },
        { x: 150, y: 30 },
      ],
      '#123456',
      3,
    );
    await session.apply(document.version, {
      type: 'addObject',
      node: { id, text: '' },
      visual,
    });
    await vscode.commands.executeCommand('undo');
    assert.equal(parseBoard(document.getText()).nodes.length, 0);
    await vscode.commands.executeCommand('redo');
    await document.save();
    const saved = parseBoard(await fs.readFile(uri.fsPath, 'utf8'));
    assert.deepEqual(saved.layout.objects[id].drawing, visual.drawing);
  });
  test('group sibling insertion saves and restores geometry and membership with native undo', async () => {
    await vscode.window.showTextDocument(document);
    const source = randomUUID(),
      lower = randomUUID(),
      groupId = randomUUID(),
      added = randomUUID();
    await session.applyAll(document.version, [
      {
        type: 'addObject',
        node: { id: source, text: 'BaseSpeed' },
        visual: defaultVisual({ x: 100, y: 100 }),
      },
      {
        type: 'addObject',
        node: { id: lower, text: 'BaseJumpForce' },
        visual: defaultVisual({ x: 100, y: 220 }),
      },
      { type: 'createGroup', ids: [source, lower], groupId },
    ]);
    const before = parseBoard(document.getText());
    await session.apply(document.version, {
      type: 'addSiblingObject',
      source,
      node: { id: added, text: 'BaseHealth' },
      visual: defaultVisual({ x: 100, y: 220 }),
    });
    const after = parseBoard(document.getText());
    assert.equal(after.nodes[0].entries?.length, 3);
    assert.equal(after.layout.objects[lower].y, 310);
    assert.equal(after.edges.length, 0);
    await nativeEdit(document, 'undo');
    assert.deepEqual(parseBoard(document.getText()), before);
    await nativeEdit(document, 'redo');
    assert.deepEqual(parseBoard(document.getText()), after);
    await document.save();
    assert.deepEqual(parseBoard(await fs.readFile(uri.fsPath, 'utf8')), after);
  });
  test('outlined groups persist nested members and native undo restores the original roots', async () => {
    await vscode.window.showTextDocument(document);
    const first = randomUUID(),
      second = randomUUID(),
      group = randomUUID();
    await session.applyAll(document.version, [
      {
        type: 'addObject',
        node: { id: first, text: 'First' },
        visual: defaultVisual({ x: 20, y: 20 }),
      },
      {
        type: 'addObject',
        node: { id: second, text: 'Second' },
        visual: defaultVisual({ x: 400, y: 20 }),
      },
    ]);
    await session.apply(document.version, {
      type: 'createGroup',
      ids: [first, second],
      groupId: group,
    });
    await document.save();
    const saved = parseBoard(await fs.readFile(uri.fsPath, 'utf8'));
    assert.equal(saved.nodes[0].kind, 'group');
    assert.equal(saved.nodes[0].entries?.length, 2);
    await vscode.commands.executeCommand('undo');
    assert.equal(parseBoard(document.getText()).nodes.length, 2);
    await vscode.commands.executeCommand('redo');
    assert.equal(parseBoard(document.getText()).nodes[0].entries?.length, 2);
  });

  test('host creates typed Group frames with geometry-only layouts and assigns types to entries', async () => {
    const catalog: TypeCatalog = {
      schemaVersion: 1,
      types: [
        {
          id: 'module',
          name: 'Module',
          description: '',
          style: {
            shape: 'group',
            fill: '#283749',
            width: 480,
            height: 320,
          },
        },
        {
          id: 'file',
          name: 'File',
          description: '',
          style: {
            shape: 'rounded',
            fill: '#283749',
            width: 200,
            height: 120,
          },
        },
      ],
    };
    await applyTypeIntent(session, document.version, catalog, {
      type: 'addTypedObject',
      typeId: 'module',
      position: { x: 0, y: 0 },
    });
    const entry = randomUUID();
    await session.apply(document.version, {
      type: 'addObject',
      node: { id: entry, text: 'File' },
      visual: defaultVisual({ x: 40, y: 80 }),
    });
    await applyTypeIntent(session, document.version, catalog, {
      type: 'assignType',
      id: entry,
      typeId: 'file',
    });
    const board = parseBoard(document.getText());
    assert.equal(board.nodes[0].kind, 'group');
    assert.equal(board.nodes[0].entries![0].typeId, 'file');
    assert.equal(board.layout.objects[board.nodes[0].id].shape, undefined);
    assert.equal(
      resolveVisual(
        board.nodes[0],
        board.layout.objects[board.nodes[0].id],
        catalog,
      ).shape,
      'group',
    );
  });
  test('connector inversion uses one native undo/redo edit', async () => {
    await vscode.window.showTextDocument(document);
    const source = randomUUID(),
      target = randomUUID(),
      id = randomUUID();
    for (const nodeId of [source, target]) {
      await session.apply(document.version, {
        type: 'addObject',
        node: { id: nodeId, text: nodeId },
        visual: defaultVisual({ x: 0, y: 0 }),
      });
    }
    await session.apply(document.version, {
      type: 'addConnector',
      edge: { id, source, target, label: 'uses', direction: 'forward' },
      visual: { routing: 'elbow', sourceSide: 'bottom', targetSide: 'top' },
    });
    const original = parseBoard(document.getText());
    await session.apply(document.version, { type: 'invertConnector', id });
    const inverted = parseBoard(document.getText());
    assert.deepEqual(inverted.edges[0], {
      id,
      source: target,
      target: source,
      label: 'uses',
      direction: 'forward',
    });
    assert.deepEqual(inverted.layout.connectors[id], {
      routing: 'elbow',
      sourceSide: 'top',
      targetSide: 'bottom',
    });
    await vscode.commands.executeCommand('undo');
    assert.deepEqual(parseBoard(document.getText()), original);
    await vscode.commands.executeCommand('redo');
    assert.deepEqual(parseBoard(document.getText()), inverted);
    await document.save();
  });
  test('bundle positions and reset use atomic native undo and redo', async () => {
    await vscode.window.showTextDocument(document);
    const source = randomUUID(),
      target = randomUUID();
    for (const id of [source, target])
      await session.apply(document.version, {
        type: 'addObject',
        node: { id, text: id },
        visual: defaultVisual({ x: 0, y: 0 }),
      });
    const ids = [randomUUID(), randomUUID()];
    for (const id of ids)
      await session.apply(document.version, {
        type: 'addConnector',
        edge: { id, source, target, label: '', direction: 'forward' },
        visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
      });
    const original = parseBoard(document.getText());
    const bendPoints = [
      { x: 300, y: 100 },
      { x: 300, y: 200 },
    ];
    await session.apply(document.version, {
      type: 'transform',
      items: [{ id: target, x: 500, y: 300 }],
      connectorPositions: ids.map((id) => ({ id, bendPoints })),
    });
    const moved = parseBoard(document.getText());
    assert.equal(moved.layout.objects[target].x, 500);
    for (const id of ids)
      assert.deepEqual(moved.layout.connectors[id].bendPoints, bendPoints);
    await vscode.commands.executeCommand('undo');
    assert.deepEqual(parseBoard(document.getText()), original);
    await vscode.commands.executeCommand('redo');
    assert.deepEqual(parseBoard(document.getText()), moved);
    await session.apply(document.version, {
      type: 'setConnectorPositions',
      items: ids.map((id) => ({ id })),
    });
    for (const id of ids)
      assert.equal(
        parseBoard(document.getText()).layout.connectors[id].bendPoints,
        undefined,
      );
    await vscode.commands.executeCommand('undo');
    assert.deepEqual(parseBoard(document.getText()), moved);
    await document.save();
  });
  test('rejects stale edits and recovers the edit queue after failure', async () => {
    const revision = document.version;
    await session.run(() =>
      session.apply(revision, {
        type: 'addObject',
        node: { id: randomUUID(), text: 'a.ts', file: 'a.ts' },
        visual: defaultVisual({ x: 0, y: 0 }),
      }),
    );
    await assert.rejects(
      session.run(() =>
        session.apply(revision, {
          type: 'addObject',
          node: { id: randomUUID(), text: 'b.ts', file: 'b.ts' },
          visual: defaultVisual({ x: 0, y: 0 }),
        }),
      ),
      /board changed/,
    );
    await session.run(() =>
      session.apply(document.version, {
        type: 'addObject',
        node: { id: randomUUID(), text: 'b.ts', file: 'b.ts' },
        visual: defaultVisual({ x: 0, y: 0 }),
      }),
    );
    assert.equal(parseBoard(document.getText()).nodes.length, 2);
    await document.save();
  });
  test('malformed external text is retained and refuses visual mutations', async () => {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      uri,
      new vscode.Range(
        document.positionAt(0),
        document.positionAt(document.getText().length),
      ),
      '{ broken',
    );
    await vscode.workspace.applyEdit(edit);
    await assert.rejects(
      session.apply(document.version, { type: 'delete', ids: [] }),
      /Invalid JSON/,
    );
    assert.equal(document.getText(), '{ broken');
    await document.save();
  });
  test('version 1 documents remain intact and refuse visual changes', async () => {
    const legacy = JSON.stringify({ schemaVersion: 1, nodes: [] });
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      uri,
      new vscode.Range(
        document.positionAt(0),
        document.positionAt(document.getText().length),
      ),
      legacy,
    );
    await vscode.workspace.applyEdit(edit);
    await assert.rejects(
      session.apply(document.version, { type: 'delete', ids: [] }),
      /version 1/,
    );
    assert.equal(document.getText(), legacy);
    await document.save();
  });
  test('external valid JSON edits are read by the next visual operation', async () => {
    const board = parseBoard(document.getText());
    board.name = 'External brainstorm';
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      uri,
      new vscode.Range(
        document.positionAt(0),
        document.positionAt(document.getText().length),
      ),
      serializeBoard(board),
    );
    await vscode.workspace.applyEdit(edit);
    await session.apply(document.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'System' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    assert.equal(parseBoard(document.getText()).name, 'External brainstorm');
    await document.save();
  });
  test('registered editor opens a board and supports split views of one document', async () => {
    await vscode.commands.executeCommand('vscode.open', uri);
    assert.ok(
      vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof
        vscode.TabInputCustom,
    );
    await vscode.commands.executeCommand('workbench.action.splitEditorRight');
    const tabs = vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter(
        (tab) =>
          tab.input instanceof vscode.TabInputCustom &&
          tab.input.uri.toString() === uri.toString(),
      );
    assert.equal(tabs.length, 2);
    await session.apply(document.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'shared.ts', file: 'shared.ts' },
      visual: defaultVisual({ x: 10, y: 10 }),
    });
    assert.equal(parseBoard(document.getText()).nodes.length, 1);
    await document.save();
  });
  test('webview web-link edits use native undo and leave linked source files untouched', async () => {
    const id = randomUUID();
    const sourcePath = path.join(directory, 'source.ts');
    const source = 'export const value = 1;\n';
    await fs.writeFile(sourcePath, source);
    const file = new WorkspaceFiles(
      vscode.workspace.workspaceFolders![0].uri.fsPath,
    ).relative(sourcePath);
    await session.apply(document.version, {
      type: 'addObject',
      node: { id, text: 'Reference', file },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    const editor = new BoardEditor(
      vscode.extensions.getExtension(extensionId)!.extensionUri,
      vscode.Uri.file(path.join(directory, 'web-link-storage')),
    );
    const panel = vscode.window.createWebviewPanel(
      'web-link-test',
      'Web links',
      vscode.ViewColumn.One,
      { enableScripts: true },
    );
    try {
      editor.resolveCustomTextEditor(document, panel);
      const message = {
        type: 'intent',
        operationId: randomUUID(),
        revision: document.version,
        intent: {
          type: 'operation',
          operation: {
            type: 'updateObject',
            id,
            changes: { url: 'https://example.com/reference' },
          },
        },
      };
      panel.webview.html = `<html><body><script>acquireVsCodeApi().postMessage(${JSON.stringify(message)});</script></body></html>`;
      await waitUntil(
        () =>
          parseBoard(document.getText()).nodes[0].url ===
          'https://example.com/reference',
      );
      assert.equal(parseBoard(document.getText()).nodes[0].file, file);
      await vscode.window.showTextDocument(document);
      await savedNativeEdit('undo');
      assert.equal(parseBoard(document.getText()).nodes[0].url, undefined);
      await savedNativeEdit('redo');
      assert.equal(
        parseBoard(document.getText()).nodes[0].url,
        'https://example.com/reference',
      );
      assert.equal(await fs.readFile(sourcePath, 'utf8'), source);
    } finally {
      panel.dispose();
      editor.dispose();
    }
  });
  test('editable type labels save through the real webview host with native Undo', async () => {
    const id = randomUUID();
    await session.apply(document.version, {
      type: 'addObject',
      node: { id, text: 'Host label' },
      visual: { ...defaultVisual({ x: 0, y: 0 }), underline: true },
    });
    const editor = new BoardEditor(
      vscode.extensions.getExtension(extensionId)!.extensionUri,
      vscode.Uri.file(path.join(directory, 'storage')),
    );
    const panel = vscode.window.createWebviewPanel(
      'type-label-test',
      'Test',
      vscode.ViewColumn.One,
      { enableScripts: true },
    );
    try {
      editor.resolveCustomTextEditor(document, panel);
      const files = new WorkspaceFiles(
        vscode.workspace.workspaceFolders![0].uri.fsPath,
      );
      const post = async (
        type: 'setObjectTypeLabel' | 'saveObjectLabel',
        label: string,
      ) => {
        const state = await new ProjectLegends().read(files, session);
        const message = {
          type: 'intent',
          operationId: randomUUID(),
          revision: document.version,
          intent: { type, id, label, legendRevision: state.revision },
        };
        panel.webview.html = `<html><body><script>acquireVsCodeApi().postMessage(${JSON.stringify(message)});</script></body></html>`;
      };
      await post('saveObjectLabel', 'Native type');
      await waitUntil(
        () => parseBoard(document.getText()).nodes[0].typeId === 'Native type',
      );
      assert.equal(
        parseBoard(document.getText()).legend!.types[0].style.underline,
        true,
      );
      await post('setObjectTypeLabel', 'Local type');
      await waitUntil(
        () =>
          parseBoard(document.getText()).nodes[0].objectType === 'Local type',
      );
      assert.equal(parseBoard(document.getText()).nodes[0].typeId, undefined);
      assert.equal(
        parseBoard(document.getText()).layout.objects[id].underline,
        true,
      );
      await vscode.window.showTextDocument(document);
      await savedNativeEdit('undo');
      assert.equal(
        parseBoard(document.getText()).nodes[0].typeId,
        'Native type',
      );
      await savedNativeEdit('redo');
      assert.equal(
        parseBoard(document.getText()).nodes[0].objectType,
        'Local type',
      );
    } finally {
      panel.dispose();
      editor.dispose();
    }
  });
  test('compacting a selection saves its contents and native Undo keeps the new board', async () => {
    const id = randomUUID();
    await session.apply(document.version, {
      type: 'addObject',
      node: { id, text: 'Player' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    const before = document.getText();
    const files = new WorkspaceFiles(
      vscode.workspace.workspaceFolders![0].uri.fsPath,
    );
    const relative = files.relative(path.join(directory, 'Player.bordje.json'));
    const result = await compactToBoard(
      session,
      document.version,
      files,
      emptyCatalog(),
      [id],
      relative,
    );
    assert.equal(parseBoard(document.getText()).nodes[0].id, result);
    assert.equal(parseBoard(document.getText()).nodes[0].file, relative);
    const moved = parseBoard(
      await fs.readFile(path.join(directory, 'Player.bordje.json'), 'utf8'),
    );
    assert.equal(moved.nodes[0].id, id);
    await vscode.window.showTextDocument(document);
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), before);
    assert.ok(await fs.stat(path.join(directory, 'Player.bordje.json')));
    await nativeEdit(document, 'redo');
    assert.equal(parseBoard(document.getText()).nodes[0].file, relative);
    const unchanged = document.getText();
    await assert.rejects(
      compactToBoard(
        session,
        document.version,
        files,
        emptyCatalog(),
        [result],
        relative,
      ),
      /EEXIST/,
    );
    assert.equal(document.getText(), unchanged);
    await assert.rejects(
      compactToBoard(
        session,
        document.version - 1,
        files,
        emptyCatalog(),
        [result],
        files.relative(path.join(directory, 'Stale.bordje.json')),
      ),
      /changed/,
    );
    await assert.rejects(fs.stat(path.join(directory, 'Stale.bordje.json')));
  });
  test('New Board command creates a valid document at a nested repository location', async () => {
    const target = vscode.Uri.file(
      path.join(directory, 'plans', 'Runtime.bordje.json'),
    );
    await vscode.commands.executeCommand('bordje.newBoard', target);
    const created = parseBoard(await fs.readFile(target.fsPath, 'utf8'));
    assert.equal(created.name, 'Runtime');
    assert.deepEqual(created.nodes, []);
  });
});
