import * as assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import * as vscode from 'vscode';
import {
  createBoard,
  defaultVisual,
  serializeBoard,
  type Board,
} from '../board/model';
import { emptyCatalog } from '../board/legend/types';
import type { HostMessage } from '../board/protocol/messages';
import { BoardDocument } from '../host/document';
import { BoardEditor } from '../host/editor';
import { WorkspaceFiles } from '../host/files';
import {
  ImageAssetCache,
  imageAssetsWithSignature,
} from '../host/images/image-assets';
import { ProjectLegends } from '../host/legend';
import { ShapeLibraries } from '../host/shapes';

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++)
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function makePng(width: number, height: number, seed: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3);
    for (let x = 0; x < width; x++) {
      const i = row + 1 + x * 3;
      raw[i] = (x * 7 + seed) & 0xff;
      raw[i + 1] = (y * 11 + seed * 3) & 0xff;
      raw[i + 2] = ((x ^ y) + seed * 5) & 0xff;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 0 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
function makeCustomShape(name: string, d: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="${d}" fill="currentColor"/></svg>`;
  const id =
    `custom:${createHash('sha256').update(svg).digest('hex')}` as const;
  return {
    id,
    name,
    svg,
    colorMode: 'original' as const,
    preserveAspectRatio: true,
    textInset: 12,
  };
}
async function waitUntil(
  predicate: () => boolean,
  label: string,
  timeoutMs = 10000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(predicate(), `Timed out waiting for: ${label}`);
}

interface FakePanel {
  panel: vscode.WebviewPanel;
  messages: HostMessage[];
  reset(): void;
  send(message: unknown): void;
  states(): Extract<HostMessage, { type: 'state' }>[];
}
function createFakePanel(): FakePanel {
  const recv: ((message: unknown) => void)[] = [];
  const disposers: (() => void)[] = [];
  const messages: HostMessage[] = [];
  let html = '';
  const panelObj = {
    active: true,
    visible: true,
    title: 'Pipeline Test',
    webview: {
      options: {},
      get html() {
        return html;
      },
      set html(value: string) {
        html = value;
      },
      asWebviewUri: (uri: vscode.Uri) => uri,
      cspSource: 'vscode-webview:',
      postMessage(message: HostMessage) {
        messages.push(message);
        return Promise.resolve(true);
      },
      onDidReceiveMessage(listener: (message: unknown) => void) {
        recv.push(listener);
        return new vscode.Disposable(() => {
          const idx = recv.indexOf(listener);
          if (idx >= 0) recv.splice(idx, 1);
        });
      },
    },
    onDidChangeViewState() {
      return new vscode.Disposable(() => {});
    },
    onDidDispose(listener: () => void) {
      disposers.push(listener);
      return new vscode.Disposable(() => {});
    },
    dispose() {
      for (const listener of disposers) listener();
    },
  };
  return {
    panel: panelObj as unknown as vscode.WebviewPanel,
    messages,
    reset() {
      messages.length = 0;
    },
    send(message: unknown) {
      for (const listener of recv) listener(message);
    },
    states() {
      return messages.filter(
        (m): m is Extract<HostMessage, { type: 'state' }> => m.type === 'state',
      );
    },
  };
}

suite('Host edit pipeline caching and deduplication', () => {
  let ws: string;
  let dir: string;
  let storage: string;
  let editor: BoardEditor | undefined;
  let prevSave: boolean | undefined;
  let prevGrid: number | undefined;
  let cfg: vscode.WorkspaceConfiguration;
  const createdFiles: string[] = [];

  suiteSetup(async () => {
    ws = vscode.workspace.workspaceFolders![0].uri.fsPath;
    dir = await fs.mkdtemp(path.join(ws, 'pipeline-'));
    storage = await fs.mkdtemp(
      path.join(os.tmpdir(), 'bordje-pipeline-storage-'),
    );
    await fs.mkdir(path.join(ws, 'bordje.assets', 'images'), {
      recursive: true,
    });
  });

  setup(async () => {
    cfg = vscode.workspace.getConfiguration('bordje');
    prevSave = cfg.inspect<boolean>('saveOnEdit')?.globalValue;
    prevGrid = cfg.inspect<number>('gridWidth')?.globalValue;
  });

  teardown(async () => {
    editor?.dispose();
    editor = undefined;
    await cfg.update('saveOnEdit', prevSave, vscode.ConfigurationTarget.Global);
    await cfg.update('gridWidth', prevGrid, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    for (const file of createdFiles.splice(0)) {
      await fs.rm(file, { force: true });
    }
  });

  suiteTeardown(async () => {
    await fs.rm(dir, { recursive: true, force: true });
    await fs.rm(storage, { recursive: true, force: true });
    await fs.rm(path.join(ws, 'bordje.assets'), {
      recursive: true,
      force: true,
    });
  });

  test('BoardDocument caches validated board and Legend per version and promotes pending writes', async () => {
    const board = createBoard(randomUUID(), 'CacheTest');
    board.legend = emptyCatalog();
    const id = randomUUID();
    board.nodes.push({ id, text: 'Hello' });
    board.layout.objects[id] = defaultVisual({ x: 10, y: 20 });
    const file = path.join(dir, 'CacheTest.bordje.json');
    createdFiles.push(file);
    await fs.writeFile(file, serializeBoard(board));
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const boardDoc = new BoardDocument(doc);

    const first = boardDoc.read();
    const second = boardDoc.read();
    assert.strictEqual(first, second);
    assert.equal(boardDoc.stats.parses, 1);

    const leg1 = boardDoc.readLegend();
    const leg2 = boardDoc.readLegend();
    assert.strictEqual(leg1, leg2);

    // No-op replace parses 0 extra times and writes 0 times
    await boardDoc.replace(doc.version, first);
    assert.equal(boardDoc.stats.parses, 1);
    assert.equal(boardDoc.stats.writes, 0);

    // Real edit parses once (validation of replacement) and promotes without reparsing on read()
    const beforeVersion = doc.version;
    await boardDoc.apply(doc.version, {
      type: 'updateObject',
      id,
      changes: { text: 'Updated' },
    });
    assert.ok(doc.version > beforeVersion);
    assert.equal(boardDoc.stats.parses, 2);
    const updated = boardDoc.read();
    assert.equal(updated.nodes[0].text, 'Updated');
    assert.equal(boardDoc.stats.parses, 2);
  });

  test('ImageAssetCache reuses stat-verified bytes and invalidates on disk overwrite', async () => {
    const assetsDir = path.join(ws, 'bordje.assets', 'images');
    await fs.mkdir(assetsDir, { recursive: true });
    const rel = `bordje.assets/images/${randomUUID()}.png`;
    const full = path.join(ws, rel);
    createdFiles.push(full);
    await fs.writeFile(full, makePng(32, 32, 1));
    const board: Board = createBoard(randomUUID(), 'ImgCache');
    const id = randomUUID();
    board.nodes.push({ id, text: '', image: rel });
    board.layout.objects[id] = {
      ...defaultVisual({ x: 0, y: 0 }),
      widthMode: 'fixed',
      heightMode: 'fixed',
      width: 32,
      height: 32,
    };
    const files = new WorkspaceFiles(ws);
    const cache = new ImageAssetCache();

    const first = await imageAssetsWithSignature(
      files,
      board,
      undefined,
      cache,
    );
    assert.ok(first.state[rel].src);
    assert.equal(cache.stats.reads, 1);
    assert.equal(cache.stats.hits, 0);

    const second = await imageAssetsWithSignature(
      files,
      board,
      undefined,
      cache,
    );
    assert.equal(second.state[rel].src, first.state[rel].src);
    assert.equal(second.signature, first.signature);
    assert.equal(cache.stats.reads, 1);
    assert.equal(cache.stats.hits, 1);

    // Overwrite file with different bytes -> stat changes, must re-read
    await new Promise((resolve) => setTimeout(resolve, 15));
    await fs.writeFile(full, makePng(32, 32, 99));
    const third = await imageAssetsWithSignature(
      files,
      board,
      undefined,
      cache,
    );
    assert.ok(third.state[rel].src);
    assert.notEqual(third.state[rel].src, first.state[rel].src);
    assert.notEqual(third.signature, first.signature);
    assert.equal(cache.stats.reads, 2);
  });

  test('ShapeLibraries and ProjectLegends cache unchanged catalogs', async () => {
    const shapesFile = path.join(ws, 'bordje.shapes.json');
    createdFiles.push(shapesFile);
    const shape = makeCustomShape('Hex', 'M10 10 H90 V90 H10 Z');
    await fs.writeFile(
      shapesFile,
      JSON.stringify({ schemaVersion: 1, shapes: [shape] }, null, 2) + '\n',
    );
    const libs = new ShapeLibraries(vscode.Uri.file(storage));
    const files = new WorkspaceFiles(ws);
    const s1 = await libs.state(files);
    const s2 = await libs.state(files);
    assert.equal(s1.shapes.length, 1);
    assert.equal(s2.shapes.length, 1);
    assert.equal(libs.stats.projectReads, 1);

    const legendFile = path.join(ws, 'bordje.types.json');
    createdFiles.push(legendFile);
    await fs.writeFile(legendFile, JSON.stringify(emptyCatalog(), null, 2));
    const legends = new ProjectLegends();
    const l1 = await legends.read(files);
    const l2 = await legends.read(files);
    assert.equal(l1.revision, l2.revision);
    assert.equal(legends.stats.legacyReads, 1);
  });

  test('split views deduplicate state publications, skip unchanged asset payloads and preserve external invalidation', async () => {
    const linkedRel = path
      .join(path.relative(ws, dir), 'linked.ts')
      .split(path.sep)
      .join('/');
    const linkedFull = path.join(dir, 'linked.ts');
    createdFiles.push(linkedFull);
    await fs.writeFile(linkedFull, 'export const a = 1;\n');

    const assetsDir = path.join(ws, 'bordje.assets', 'images');
    await fs.mkdir(assetsDir, { recursive: true });
    const imgRel = `bordje.assets/images/${randomUUID()}.png`;
    createdFiles.push(path.join(ws, imgRel));
    await fs.writeFile(path.join(ws, imgRel), makePng(64, 64, 3));

    const shape = makeCustomShape('Diamond', 'M50 10 L90 50 L50 90 L10 50 Z');
    const shapesPath = path.join(ws, 'bordje.shapes.json');
    createdFiles.push(shapesPath);
    await fs.writeFile(
      shapesPath,
      JSON.stringify({ schemaVersion: 1, shapes: [shape] }, null, 2) + '\n',
    );

    const board = createBoard(randomUUID(), 'SplitTest');
    board.legend = emptyCatalog();
    const textId = randomUUID();
    const linkId1 = randomUUID();
    const linkId2 = randomUUID();
    const imgId = randomUUID();
    board.nodes.push(
      { id: textId, text: 'Initial' },
      { id: linkId1, text: 'Link 1', file: linkedRel },
      { id: linkId2, text: 'Link 2', file: linkedRel },
      { id: imgId, text: '', image: imgRel },
    );
    board.layout.objects[textId] = defaultVisual({ x: 0, y: 0 });
    board.layout.objects[linkId1] = defaultVisual({ x: 200, y: 0 });
    board.layout.objects[linkId2] = defaultVisual({ x: 400, y: 0 });
    board.layout.objects[imgId] = {
      ...defaultVisual({ x: 600, y: 0 }),
      widthMode: 'fixed',
      heightMode: 'fixed',
      width: 64,
      height: 64,
    };
    const boardPath = path.join(dir, 'SplitTest.bordje.json');
    createdFiles.push(boardPath);
    await fs.writeFile(boardPath, serializeBoard(board));
    const doc = await vscode.workspace.openTextDocument(
      vscode.Uri.file(boardPath),
    );

    await new Promise((resolve) => setTimeout(resolve, 200));
    editor = new BoardEditor(
      vscode.Uri.file(path.resolve(__dirname, '..')),
      vscode.Uri.file(storage),
    );
    const viewA = createFakePanel();
    const viewB = createFakePanel();
    editor.resolveCustomTextEditor(doc, viewA.panel);
    editor.resolveCustomTextEditor(doc, viewB.panel);

    viewA.send({ type: 'ready' });
    viewB.send({ type: 'ready' });
    await waitUntil(
      () => viewA.states().length === 1 && viewB.states().length === 1,
      'initial ready',
    );
    const initialA = viewA.states()[0];
    assert.ok(initialA.imageAssets?.[imgRel]?.src);
    assert.equal(initialA.shapeLibrary?.shapes.length, 1);
    assert.equal(editor.metrics.missingChecks, 1); // deduplicated shared link path

    // Run edits with saveOnEdit both true and false
    for (const saveOnEdit of [true, false]) {
      await cfg.update(
        'saveOnEdit',
        saveOnEdit,
        vscode.ConfigurationTarget.Global,
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
      viewA.reset();
      viewB.reset();
      const opId = randomUUID();
      const rev = doc.version;
      viewA.send({
        type: 'intent',
        operationId: opId,
        revision: rev,
        intent: {
          type: 'operation',
          operation: {
            type: 'updateObject',
            id: textId,
            changes: { text: `Edited save=${saveOnEdit}` },
          },
        },
      });
      await waitUntil(
        () =>
          viewA.messages.some(
            (m) => m.type === 'result' && m.operationId === opId,
          ) &&
          viewA.states().some((s) => s.revision > rev) &&
          viewB.states().some((s) => s.revision > rev),
        `edit saveOnEdit=${saveOnEdit}`,
      );
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(
        viewA.states().length,
        1,
        `expected 1 state on viewA for saveOnEdit=${saveOnEdit}`,
      );
      assert.equal(
        viewB.states().length,
        1,
        `expected 1 state on viewB for saveOnEdit=${saveOnEdit}`,
      );
      assert.equal(viewA.states()[0].imageAssets, undefined);
      assert.equal(viewA.states()[0].shapeLibrary, undefined);
      assert.equal(
        viewA.messages.filter((m) => m.type === 'syntaxColours').length,
        0,
      );
      assert.equal(viewA.messages.filter((m) => m.type === 'aiEdit').length, 0);
    }

    await doc.save();

    // Read-only intent sends no redundant state messages
    viewA.reset();
    viewB.reset();
    const copyId = randomUUID();
    viewA.send({
      type: 'intent',
      operationId: copyId,
      revision: doc.version,
      intent: { type: 'copyContext', ids: [textId], mode: 'selection' },
    });
    await waitUntil(
      () =>
        viewA.messages.some(
          (m) => m.type === 'result' && m.operationId === copyId,
        ),
      'copyContext',
    );
    assert.equal(viewA.states().length, 0);
    assert.equal(viewB.states().length, 0);

    // Stale revision rejection forces state reconciliation
    viewA.reset();
    const staleId = randomUUID();
    viewA.send({
      type: 'intent',
      operationId: staleId,
      revision: doc.version - 1,
      intent: {
        type: 'operation',
        operation: {
          type: 'updateObject',
          id: textId,
          changes: { text: 'Stale' },
        },
      },
    });
    await waitUntil(
      () =>
        viewA.messages.some(
          (m) => m.type === 'result' && m.operationId === staleId && !!m.error,
        ),
      'stale rejection',
    );
    assert.equal(viewA.states().length, 1);

    // External linked file deleted at unchanged revision -> missing updates on both views
    const staticRev = doc.version;
    viewA.reset();
    viewB.reset();
    await fs.unlink(linkedFull);
    await waitUntil(
      () =>
        viewA
          .states()
          .some(
            (s) => s.missing.includes(linkId1) && s.missing.includes(linkId2),
          ) &&
        viewB
          .states()
          .some(
            (s) => s.missing.includes(linkId1) && s.missing.includes(linkId2),
          ),
      'external linked file delete',
    );
    assert.equal(doc.version, staticRev);

    // External image overwrite at unchanged revision -> imageAssets re-sent
    viewA.reset();
    const previousSrc = initialA.imageAssets![imgRel].src;
    await new Promise((resolve) => setTimeout(resolve, 15));
    await fs.writeFile(path.join(ws, imgRel), makePng(64, 64, 77));
    await waitUntil(
      () =>
        viewA
          .states()
          .some(
            (s) =>
              s.imageAssets?.[imgRel]?.src !== undefined &&
              s.imageAssets[imgRel].src !== previousSrc,
          ),
      'external image overwrite',
    );
    assert.equal(doc.version, staticRev);

    // External bordje.shapes.json edit at unchanged revision -> shapeLibrary re-sent
    viewA.reset();
    const shape2 = makeCustomShape(
      'Star',
      'M50 5 L65 40 L95 40 L70 60 L80 95 L50 75 L20 95 L30 60 L5 40 L35 40 Z',
    );
    await new Promise((resolve) => setTimeout(resolve, 15));
    await fs.writeFile(
      shapesPath,
      JSON.stringify({ schemaVersion: 1, shapes: [shape, shape2] }, null, 2) +
        '\n',
    );
    await waitUntil(
      () => viewA.states().some((s) => s.shapeLibrary?.shapes.length === 2),
      'external shapes update',
    );
    assert.equal(doc.version, staticRev);

    // External config change (bordje.gridWidth) at unchanged revision -> state updates
    viewA.reset();
    await cfg.update('gridWidth', 40, vscode.ConfigurationTarget.Global);
    await waitUntil(
      () => viewA.states().some((s) => s.gridWidth === 40),
      'external gridWidth change',
    );
    assert.equal(doc.version, staticRev);
  });
});
