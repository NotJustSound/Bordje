import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  imageAssetsDirectory,
  imageAssetLimits,
  initialImageFrame,
  isImageAssetPath,
} from '../board/images/assets';
import {
  allObjects,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
  validateBoard,
} from '../board/model';
import {
  parseClientMessage,
  type HostMessage,
} from '../board/protocol/messages';
import { captureTemplate, placeTemplate } from '../board/legend/templates';
import { emptyCatalog } from '../board/legend/types';
import { BoardDocument } from '../host/document';
import { WorkspaceFiles } from '../host/files';
import {
  ImageImports,
  addImageAsset,
  imageAssetPath,
  imageAssetsState,
  readImageFile,
} from '../host/images/image-assets';
import { inspectImage, requireDecodedImage } from '../host/images/image-codec';
import { nativeEdit } from './native';

const fixture = (name: string) =>
  path.resolve(__dirname, '../../src/test/fixtures/images', name);
const bytes = (name: string) => fs.readFile(fixture(name));
async function until(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 10000;
  while (!predicate() && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(predicate(), 'Timed out waiting for image handshake.');
}

suite('Local image assets', () => {
  let directory: string,
    document: vscode.TextDocument,
    session: BoardDocument,
    files: WorkspaceFiles;
  const cleanups: string[] = [];
  setup(async () => {
    directory = await fs.mkdtemp(
      path.join(
        vscode.workspace.workspaceFolders![0].uri.fsPath,
        'image-assets-',
      ),
    );
    const uri = vscode.Uri.file(path.join(directory, 'Images.bordje.json'));
    await fs.writeFile(
      uri.fsPath,
      serializeBoard(createBoard(randomUUID(), 'Images')),
    );
    document = await vscode.workspace.openTextDocument(uri);
    session = new BoardDocument(document);
    files = new WorkspaceFiles(directory);
    await vscode.window.showTextDocument(document);
  });
  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await fs.rm(directory, { recursive: true, force: true });
    for (const target of cleanups.splice(0))
      await fs.rm(target, { recursive: true, force: true });
  });
  test('validates actual static formats and bounds; rejects malformed, oversized and animated bytes', async () => {
    for (const [name, mime] of [
      ['sample.png', 'image/png'],
      ['sample.jpg', 'image/jpeg'],
      ['sample.webp', 'image/webp'],
      ['oriented.jpg', 'image/jpeg'],
    ]) {
      const info = inspectImage(await bytes(name));
      assert.equal(info.mime, mime);
      assert.equal(info.width, 8);
      assert.equal(info.height, 4);
    }
    for (const name of ['too-wide.png', 'animated.png'])
      assert.throws(() => inspectImage(requireBytes(name)));
    const corrupt = await bytes('sample.png');
    corrupt[45] ^= 1;
    assert.throws(() => inspectImage(corrupt), /checksum/);
    assert.throws(
      () => inspectImage(Buffer.from('GIF89a')),
      /PNG, JPEG or WebP/,
    );
    assert.throws(
      () => inspectImage(Buffer.from('<svg/>')),
      /PNG, JPEG or WebP/,
    );
    assert.throws(
      () => inspectImage(Buffer.alloc(imageAssetLimits.bytes + 1)),
      /8 MiB/,
    );
    assert.throws(
      () => inspectImage(requireBytes('sample.jpg').subarray(0, -2)),
      /JPEG/,
    );
    assert.throws(
      () => inspectImage(requireBytes('sample.webp').subarray(0, -1)),
      /WebP/,
    );
    const animatedWebp = await bytes('sample.webp');
    assert.equal(animatedWebp.toString('ascii', 12, 16), 'VP8X');
    animatedWebp[20] |= 2;
    assert.throws(() => inspectImage(animatedWebp), /animated WebP/);
    requireDecodedImage(inspectImage(await bytes('oriented.jpg')), 4, 8);
    assert.throws(
      () => requireDecodedImage(inspectImage(requireBytes('sample.png')), 4, 8),
      /dimensions/,
    );
  });
  test('validates image references recursively, separately from file links and captured templates', async () => {
    const id = randomUUID(),
      group = randomUUID();
    const board = createBoard(randomUUID(), 'Nested images');
    board.nodes.push({
      id: group,
      text: 'Frame',
      kind: 'group',
      entries: [
        {
          id,
          text: 'Caption',
          image: `${imageAssetsDirectory}/${randomUUID()}.png`,
          file: 'src/example.ts',
        },
      ],
    });
    board.layout.objects[group] = {
      ...defaultVisual({ x: 0, y: 0 }, 'group'),
      width: 400,
      height: 300,
    };
    board.layout.objects[id] = defaultVisual({ x: 20, y: 40 });
    validateBoard(board);
    const roundtrip = parseBoard(serializeBoard(board));
    assert.equal(allObjects(roundtrip)[1].image, allObjects(board)[1].image);
    const template = captureTemplate(
      board,
      emptyCatalog(),
      group,
      'Pictures',
      randomUUID(),
    );
    assert.equal(
      allObjects({ nodes: [template.root] })[1].image,
      allObjects(board)[1].image,
    );
    const placed = placeTemplate(
      { ...createBoard(randomUUID(), 'Target'), templates: [template] },
      template.id,
      { x: 10, y: 20 },
      randomUUID,
    );
    assert.ok(
      allObjects(placed.board).some(
        (node) => node.image === allObjects(board)[1].image,
      ),
    );
    const linked = structuredClone(board);
    const url = 'https://example.org/photo?id=1&size=2';
    allObjects(linked)[1].image = url;
    assert.equal(allObjects(parseBoard(serializeBoard(linked)))[1].image, url);
    assert.deepEqual(await imageAssetsState(files, linked), {});
    const embedded =
      'data:image/png;base64,' + (await bytes('sample.png')).toString('base64');
    allObjects(linked)[1].image = embedded;
    assert.equal(
      allObjects(parseBoard(serializeBoard(linked)))[1].image,
      embedded,
    );
    assert.deepEqual(await imageAssetsState(files, linked), {});
    for (const invalid of [
      '../photo.png',
      'http://example.org/a.png',
      'https://user:password@example.org/a.png',
      'https:///missing-host',
      'https://example.org:invalid/a.png',
      'https://example.org/a.png\n',
      'https://example.org/' + 'a'.repeat(8192),
      'data:image/png;base64,abc',
      'javascript:alert(1)',
      'bordje.assets/images/photo.png',
      '/tmp/a.png',
      `${allObjects(board)[1].image}\n`,
    ]) {
      const bad = structuredClone(board);
      allObjects(bad)[1].image = invalid;
      assert.throws(() => validateBoard(bad), /managed asset/);
    }
    for (const changes of [
      { typeId: 'Photo' },
      { kind: 'group' },
      { templateId: randomUUID() },
    ]) {
      const bad = structuredClone(board);
      Object.assign(allObjects(bad)[1], changes);
      assert.throws(() => validateBoard(bad));
    }
    const auto = structuredClone(board);
    auto.layout.objects[id].widthMode = 'auto';
    assert.throws(() => validateBoard(auto), /fixed numeric/);
    assert.doesNotThrow(() =>
      parseClientMessage({
        type: 'intent',
        operationId: randomUUID(),
        revision: 1,
        intent: { type: 'importImage', position: { x: 2000000, y: -2000000 } },
      }),
    );
  });
  test('rejects invalid clipboard payloads before import', () => {
    for (const clipboardBytes of [
      'file:///photo.jpg',
      new Uint8Array(),
      new Uint8Array(imageAssetLimits.bytes + 1),
    ]) {
      assert.throws(
        () =>
          parseClientMessage({
            type: 'intent',
            operationId: randomUUID(),
            revision: 1,
            intent: {
              type: 'importImage',
              position: { x: 0, y: 0 },
              clipboardBytes,
            },
          }),
        /Invalid clipboard image/,
      );
    }
  });
  test('copies binary bytes exclusively; source, asset and references survive native operations and relocation', async () => {
    const source = await readImageFile(fixture('sample.png'));
    const sourceBefore = await fs.stat(fixture('sample.png'));
    const before = document.getText();
    const first = await session.run(() =>
      addImageAsset(
        session,
        files,
        document.version,
        source,
        { x: 300, y: 200 },
        8,
        4,
      ),
    );
    let board = parseBoard(document.getText());
    const reference = board.nodes[0].image!;
    assert.ok(isImageAssetPath(reference));
    assert.equal(board.nodes[0].file, undefined);
    const visual = board.layout.objects[first];
    assert.equal(visual.width / visual.height, 2);
    assert.equal(visual.x + visual.width / 2, 300);
    assert.equal(visual.y + visual.height / 2, 200);
    assert.deepEqual(
      await fs.readFile(await files.requireFile(reference)),
      source.bytes,
    );
    await assert.rejects(
      () => files.create(reference, Buffer.from('overwrite')),
      /EEXIST/,
    );
    await nativeEdit(document, 'undo');
    assert.equal(document.getText(), before);
    assert.deepEqual(
      await fs.readFile(await files.requireFile(reference)),
      source.bytes,
    );
    await nativeEdit(document, 'redo');
    assert.equal(parseBoard(document.getText()).nodes[0].image, reference);
    const second = await session.run(() =>
      addImageAsset(
        session,
        files,
        document.version,
        source,
        { x: 600, y: 200 },
        8,
        4,
      ),
    );
    board = parseBoard(document.getText());
    assert.notEqual(board.nodes[1].image, reference);
    const assetPaths = (
      await fs.readdir(path.join(directory, imageAssetsDirectory))
    ).sort();
    const assetStats = await Promise.all(
      assetPaths.map((name) =>
        fs.stat(path.join(directory, imageAssetsDirectory, name)),
      ),
    );
    await session.apply(document.version, {
      type: 'updateObject',
      id: first,
      changes: { text: 'Optional caption' },
    });
    await session.apply(document.version, {
      type: 'transform',
      items: [{ id: first, x: 50, y: 70, width: 160, height: 90 }],
    });
    const duplicate = randomUUID();
    await session.apply(document.version, {
      type: 'duplicate',
      ids: [first],
      idMap: { [first]: duplicate },
    });
    const group = randomUUID();
    await session.apply(document.version, {
      type: 'createGroup',
      ids: [first, duplicate],
      groupId: group,
    });
    await session.apply(document.version, {
      type: 'addConnector',
      edge: {
        id: randomUUID(),
        source: first,
        target: second,
        label: 'Example',
        direction: 'forward',
      },
      visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'left' },
    });
    board = parseBoard(document.getText());
    assert.equal(
      allObjects(board).filter((node) => node.image === reference).length,
      2,
    );
    assert.equal(
      allObjects(board).find((node) => node.id === duplicate)!.text,
      'Optional caption',
    );
    await document.save();
    const relocated = await fs.mkdtemp(
      path.join(
        vscode.workspace.workspaceFolders![0].uri.fsPath,
        'relocated-images-',
      ),
    );
    cleanups.push(relocated);
    await fs.cp(directory, relocated, { recursive: true });
    const reopened = await vscode.workspace.openTextDocument(
      vscode.Uri.file(path.join(relocated, 'Images.bordje.json')),
    );
    const copied = parseBoard(reopened.getText());
    assert.equal(
      allObjects(copied).find((node) => node.id === first)!.image,
      reference,
    );
    assert.ok(
      (await imageAssetsState(new WorkspaceFiles(relocated), copied))[
        reference
      ].src?.startsWith('data:image/png;base64,'),
    );
    await vscode.window.showTextDocument(document);
    await session.apply(document.version, {
      type: 'delete',
      ids: [group, second],
    });
    assert.equal(
      allObjects(parseBoard(document.getText())).filter((node) => node.image)
        .length,
      0,
    );
    await nativeEdit(document, 'undo');
    assert.equal(
      allObjects(parseBoard(document.getText())).find(
        (node) => node.id === first,
      )!.image,
      reference,
    );
    await nativeEdit(document, 'redo');
    assert.deepEqual(
      (await fs.readdir(path.join(directory, imageAssetsDirectory))).sort(),
      assetPaths,
    );
    const afterStats = await Promise.all(
      assetPaths.map((name) =>
        fs.stat(path.join(directory, imageAssetsDirectory, name)),
      ),
    );
    assert.deepEqual(
      afterStats.map((s) => [s.size, s.mtimeMs]),
      assetStats.map((s) => [s.size, s.mtimeMs]),
    );
    assert.equal(
      (await fs.stat(fixture('sample.png'))).mtimeMs,
      sourceBefore.mtimeMs,
    );
  });
  test('reserves aggregate read work even for corrupt large assets and skips later reads', async () => {
    const board = createBoard(randomUUID(), 'Read budget');
    for (let i = 0; i < 6; i++) {
      const relative = `${imageAssetsDirectory}/${randomUUID()}.png`,
        id = randomUUID();
      await files.create(relative, await bytes('sample.png'));
      const handle = await fs.open(await files.resolve(relative), 'r+');
      await handle.truncate(imageAssetLimits.bytes);
      await handle.close();
      board.nodes.push({ id, text: 'Large broken asset', image: relative });
      board.layout.objects[id] = defaultVisual({ x: i * 200, y: 0 });
    }
    let reads = 0,
      reserved = 0;
    const state = await imageAssetsState(
      files,
      board,
      async (source, maximum) => {
        reads++;
        reserved += maximum ?? imageAssetLimits.bytes;
        return readImageFile(source, maximum);
      },
    );
    assert.equal(reads, 4);
    assert.equal(reserved, imageAssetLimits.publishedBytes);
    assert.equal(Object.values(state).length, 6);
    assert.ok(Object.values(state).every((asset) => asset.error));
    assert.match(state[board.nodes[4].image!].error!, /read budget/);
  });
  test('caps an extreme panorama frame while centering the actual dimensions', async () => {
    const source = await readImageFile(fixture('panorama.png'));
    const id = await session.run(() =>
      addImageAsset(
        session,
        files,
        document.version,
        source,
        { x: 125, y: 175 },
        8192,
        1,
      ),
    );
    const frame = parseBoard(document.getText()).layout.objects[id];
    assert.equal(frame.width, 480);
    assert.equal(frame.height, 40);
    assert.equal(frame.x + frame.width / 2, 125);
    assert.equal(frame.y + frame.height / 2, 175);
  });
  test('rejects FIFO image sources without waiting for a writer', async function () {
    if (process.platform === 'win32') this.skip();
    const fifo = path.join(directory, 'source.png');
    execFileSync('mkfifo', [fifo]);
    await assert.rejects(() => readImageFile(fifo), /regular image file/);
  });
  test('rejects managed path/symlink escapes and publishes recoverable missing/corrupt placeholders', async () => {
    const relative = `${imageAssetsDirectory}/${randomUUID()}.png`;
    for (const invalid of [
      '../image.png',
      'https://example.com/a.png',
      'bordje.assets/images/a.png',
    ])
      await assert.rejects(() => imageAssetPath(files, invalid));
    const board = createBoard(randomUUID(), 'Recovery');
    const id = randomUUID();
    board.nodes.push({ id, text: 'Recoverable', image: relative });
    board.layout.objects[id] = defaultVisual({ x: 0, y: 0 });
    assert.ok((await imageAssetsState(files, board))[relative].error);
    await files.create(relative, Buffer.from('corrupt'));
    assert.ok((await imageAssetsState(files, board))[relative].error);
    await fs.writeFile(
      await files.resolve(relative),
      await bytes('sample.png'),
    );
    assert.ok((await imageAssetsState(files, board))[relative].src);
    const saved = await fs.readFile(await files.resolve(relative));
    await fs.unlink(await files.resolve(relative));
    await fs.symlink(fixture('sample.png'), path.join(directory, relative));
    await assert.rejects(() => imageAssetPath(files, relative));
    await assert.rejects(
      () => readImageFile(path.join(directory, relative)),
      /symbolic/,
    );
    await fs.unlink(path.join(directory, relative));
    await fs.rename(
      path.join(directory, imageAssetsDirectory),
      path.join(directory, 'real-images'),
    );
    await fs.symlink(
      path.join(directory, 'real-images'),
      path.join(directory, imageAssetsDirectory),
    );
    await assert.rejects(() => imageAssetPath(files, relative), /symbolic/);
    assert.deepEqual(saved, await bytes('sample.png'));
  });
  test('consumes panel-bound decode tokens once; failed/stale/cancelled requests create no object or asset', async () => {
    const panel = vscode.window.createWebviewPanel(
      'image-pending',
      'Image pending',
      vscode.ViewColumn.Beside,
      {},
    );
    const other = vscode.window.createWebviewPanel(
      'image-other',
      'Other panel',
      vscode.ViewColumn.Beside,
      {},
    );
    const imports = new ImageImports(async () => fixture('sample.png'));
    const sent: HostMessage[] = [];
    let lastError: string | undefined;
    const begin = (clipboardBytes?: Uint8Array) =>
      imports.begin(
        panel,
        session,
        files,
        document.version,
        { x: 50, y: 50 },
        (message) => sent.push(message),
        async (error) => {
          lastError = error;
        },
        clipboardBytes,
      );
    const latest = () =>
      sent.at(-1) as Extract<HostMessage, { type: 'decodeImage' }>;
    try {
      await begin(await bytes('animated.png'));
      assert.match(lastError!, /Animated PNG/);
      assert.equal(sent.length, 0);
      await begin();
      const first = latest();
      await imports.finish(other, {
        type: 'imageDecoded',
        token: first.token,
        width: 8,
        height: 4,
      });
      assert.equal(parseBoard(document.getText()).nodes.length, 0);
      await imports.finish(panel, {
        type: 'imageDecoded',
        token: first.token,
        error: 'Decoder rejected bytes',
      });
      assert.match(lastError!, /Decoder rejected/);
      await assert.rejects(
        () => fs.stat(path.join(directory, imageAssetsDirectory)),
        /ENOENT/,
      );
      await begin();
      await session.apply(document.version, {
        type: 'setBoardComment',
        comment: 'Changed while decoding',
      });
      await imports.finish(panel, {
        type: 'imageDecoded',
        token: latest().token,
        width: 8,
        height: 4,
      });
      assert.match(lastError!, /board changed/);
      await begin();
      let release!: () => void;
      const held = session.run(
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      );
      await until(() => !!release);
      const finishing = imports.finish(panel, {
        type: 'imageDecoded',
        token: latest().token,
        width: 8,
        height: 4,
      });
      imports.disposePanel(panel);
      release();
      await held;
      await finishing;
      assert.match(lastError!, /cancelled/);
      assert.equal(parseBoard(document.getText()).nodes.length, 0);
      await assert.rejects(
        () => fs.stat(path.join(directory, imageAssetsDirectory)),
        /ENOENT/,
      );
      await begin();
      const valid = latest();
      await imports.finish(panel, {
        type: 'imageDecoded',
        token: valid.token,
        width: 8,
        height: 4,
      });
      assert.equal(lastError, undefined);
      await imports.finish(panel, {
        type: 'imageDecoded',
        token: valid.token,
        width: 8,
        height: 4,
      });
      assert.equal(parseBoard(document.getText()).nodes.length, 1);
      assert.equal(
        (await fs.readdir(path.join(directory, imageAssetsDirectory))).length,
        1,
      );
      assert.throws(
        () =>
          parseClientMessage({
            type: 'imageDecoded',
            token: valid.token,
            width: 9000,
            height: 1,
          }),
        /decode response/,
      );
    } finally {
      imports.dispose();
      panel.dispose();
      other.dispose();
    }
  });
  for (const [name, width, height, paste] of [
    ['sample.png', 8, 4],
    ['sample.jpg', 8, 4],
    ['sample.webp', 8, 4],
    ['oriented.jpg', 4, 8],
    ['decode-invalid.png', 0, 0],
    ['sample.png', 8, 4, true],
  ] as const) {
    test(`real webview decodes ${paste ? 'pasted ' : ''}${name} before one native attachment`, async () => {
      const panel = vscode.window.createWebviewPanel(
        'image-codec',
        'Image codec',
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true },
      );
      const imports = new ImageImports(async () => {
        assert.ok(!paste, 'Pasting should skip the picker.');
        return fixture(name);
      });
      let ready = false;
      let clipboardBytes: Uint8Array | undefined;
      let result: { error?: string; id?: string } | undefined;
      let decoded: { width?: number; height?: number } | undefined;
      const listener = panel.webview.onDidReceiveMessage((value: unknown) => {
        const message = parseClientMessage(value);
        if (message.type === 'ready') ready = true;
        if (
          message.type === 'intent' &&
          message.intent.type === 'importImage'
        ) {
          clipboardBytes = message.intent.clipboardBytes;
          ready = true;
        }
        if (message.type === 'imageDecoded') {
          decoded = message;
          void imports.finish(panel, message);
        }
      });
      const start = paste
        ? `api.postMessage({type:'intent', operationId:'${randomUUID()}', revision:${document.version},
            intent:{type:'importImage', position:{x:300,y:200}, clipboardBytes:new Uint8Array([${(await bytes(name)).join(',')}])}});`
        : "api.postMessage({type:'ready'});";
      panel.webview.html = `<html><body><script>const api=acquireVsCodeApi();window.addEventListener('message',async({data})=>{if(data.type!=='decodeImage')return;try{const image=new Image();image.src=data.src;await image.decode();api.postMessage({type:'imageDecoded',token:data.token,width:image.naturalWidth,height:image.naturalHeight});}catch(error){api.postMessage({type:'imageDecoded',token:data.token,error:String(error)});}});${start}</script></body></html>`;
      const before = document.getText();
      try {
        await until(() => ready);
        await imports.begin(
          panel,
          session,
          files,
          document.version,
          { x: 300, y: 200 },
          (message) => {
            void panel.webview.postMessage(message);
          },
          async (error, id) => {
            result = { error, id };
          },
          clipboardBytes,
        );
        await until(() => !!result);
        if (name === 'decode-invalid.png') {
          assert.match(result!.error!, /decode/i);
          assert.equal(document.getText(), before);
          await assert.rejects(
            () => fs.stat(path.join(directory, imageAssetsDirectory)),
            /ENOENT/,
          );
          return;
        }
        assert.equal(result!.error, undefined);
        assert.deepEqual([decoded!.width, decoded!.height], [width, height]);
        const node = parseBoard(document.getText()).nodes[0];
        assert.equal(node.id, result!.id);
        assert.deepEqual(
          await fs.readFile(await files.requireFile(node.image!)),
          await bytes(name),
        );
        const frame = parseBoard(document.getText()).layout.objects[node.id];
        assert.equal(frame.width / frame.height, width / height);
        panel.dispose();
        await vscode.window.showTextDocument(document);
        await nativeEdit(document, 'undo');
        assert.equal(document.getText(), before);
        assert.ok(await fs.stat(await files.requireFile(node.image!)));
        await nativeEdit(document, 'redo');
        assert.equal(parseBoard(document.getText()).nodes[0].image, node.image);
      } finally {
        listener.dispose();
        imports.dispose();
        panel.dispose();
      }
    });
  }

  test('initialImageFrame preserves aspect ratio across orientations, caps extremes, and guards invalid sizes', () => {
    const centre = { x: 200, y: 150 };
    const landscape = initialImageFrame(1920, 1080, centre);
    assert.deepEqual(landscape, { x: -40, y: 15, width: 480, height: 270 });
    assert.ok(Math.abs(landscape.width / landscape.height - 16 / 9) < 1e-9);

    const portrait = initialImageFrame(1080, 1920, centre);
    assert.deepEqual(portrait, { x: 110, y: -10, width: 180, height: 320 });
    assert.ok(Math.abs(portrait.width / portrait.height - 9 / 16) < 1e-9);

    assert.deepEqual(initialImageFrame(800, 800, centre), {
      x: 40,
      y: -10,
      width: 320,
      height: 320,
    });
    assert.deepEqual(initialImageFrame(200, 100, centre), {
      x: 100,
      y: 100,
      width: 200,
      height: 100,
    });
    assert.deepEqual(initialImageFrame(8, 4, centre), {
      x: 160,
      y: 130,
      width: 80,
      height: 40,
    });
    assert.deepEqual(initialImageFrame(2000, 100, centre), {
      x: -40,
      y: 130,
      width: 480,
      height: 40,
    });
    assert.deepEqual(initialImageFrame(100, 2000, centre), {
      x: 180,
      y: -10,
      width: 40,
      height: 320,
    });
    for (const [w, h] of [
      [0, 100],
      [100, 0],
      [-50, 100],
      [Number.NaN, 100],
      [100, Number.POSITIVE_INFINITY],
    ]) {
      assert.deepEqual(initialImageFrame(w, h, centre), {
        x: 40,
        y: 50,
        width: 320,
        height: 200,
      });
    }
  });
});

// Fixture bytes are deliberately fixed and tiny, including malformed fixtures.
function requireBytes(name: string): Buffer {
  return readFileSync(fixture(name));
}
