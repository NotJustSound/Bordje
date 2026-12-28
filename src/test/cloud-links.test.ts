import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { ApiError } from '../board/cloud';
import {
  boardLinkBasename,
  defaultCloudOrigin,
  formatCloudLink,
  isCloudLinkFilename,
  parseCloudLink,
  parseCloudUri,
} from '../board/cloud-link';
import { applyOperation, createBoard, defaultVisual } from '../board/model';
import {
  CloudLinkDecorationProvider,
  CloudLinkEditor,
  hasLocalImageAssets,
  siblingBoardUri,
  writeCloudLinkExclusive,
} from '../host/cloud/links';

suite('Cloud link files', () => {
  test('formats and strictly parses canonical cloud link URLs', () => {
    const boardId = randomUUID();
    const formatted = formatCloudLink(boardId);
    assert.equal(formatted, `https://bordje.dev/?board=${boardId}\n`);
    assert.deepEqual(parseCloudLink(formatted), {
      boardId,
      url: `https://bordje.dev/?board=${boardId}`,
    });
    assert.deepEqual(parseCloudLink(`\uFEFF  ${formatted.trim()}\r\n\r\n`), {
      boardId,
      url: `https://bordje.dev/?board=${boardId}`,
    });
    assert.deepEqual(
      parseCloudLink(
        `http://127.0.0.1:8787/?board=${boardId}\n`,
        'http://127.0.0.1:8787',
      ),
      {
        boardId,
        url: `http://127.0.0.1:8787/?board=${boardId}`,
      },
    );

    for (const invalid of [
      '',
      '   ',
      'not a url',
      `https://evil.example/?board=${boardId}`,
      `http://bordje.dev/?board=${boardId}`,
      `https://bordje.dev/other?board=${boardId}`,
      `https://bordje.dev/?board=${boardId}#share=${'a'.repeat(43)}`,
      `https://bordje.dev/?board=${boardId}&extra=1`,
      `https://user:pass@bordje.dev/?board=${boardId}`,
      `https://bordje.dev/?board=bad%20id`,
      `https://bordje.dev/?board=${boardId}\nhttps://bordje.dev/?board=${boardId}`,
    ]) {
      assert.throws(() => parseCloudLink(invalid, defaultCloudOrigin));
    }

    assert.throws(() => formatCloudLink('bad id'));
    assert.throws(() => formatCloudLink(boardId, 'https://evil.example'));
  });

  test('parses vscode:// cloud board URIs, filenames and local image detection', () => {
    const boardId = randomUUID();
    assert.equal(parseCloudUri(`/board/${boardId}`), boardId);
    assert.equal(parseCloudUri(`/board/${boardId}`, 'token=abc'), undefined);
    assert.equal(parseCloudUri(`/board/${boardId}`, '', 'frag'), undefined);
    assert.equal(parseCloudUri(`/board/${boardId}/extra`), undefined);
    assert.equal(parseCloudUri('/other/123'), undefined);
    assert.equal(parseCloudUri('/board/bad id'), undefined);

    assert.equal(isCloudLinkFilename('architecture.bordje.url'), true);
    assert.equal(isCloudLinkFilename('ARCHITECTURE.BORDJE.URL'), true);
    assert.equal(isCloudLinkFilename('architecture.bordje.json'), false);

    assert.equal(
      boardLinkBasename('System: A/B*Map?'),
      'System- A-B-Map-.bordje.url',
    );
    assert.equal(boardLinkBasename('   ...   '), 'Untitled.bordje.url');

    const base = createBoard(randomUUID(), 'Images');
    assert.equal(hasLocalImageAssets(base), false);
    const localImg = applyOperation(base, {
      type: 'addObject',
      node: {
        id: randomUUID(),
        text: '',
        image: `bordje.assets/images/${randomUUID()}.png`,
      },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    assert.equal(hasLocalImageAssets(localImg), true);

    const webImg = applyOperation(base, {
      type: 'addObject',
      node: {
        id: randomUUID(),
        text: '',
        image: 'https://example.org/pic.png',
      },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    assert.equal(hasLocalImageAssets(webImg), false);

    const jsonUri = vscode.Uri.file('/tmp/board.bordje.json');
    assert.equal(
      siblingBoardUri(jsonUri, '.bordje.url').fsPath,
      '/tmp/board.bordje.url',
    );
    assert.equal(
      siblingBoardUri(vscode.Uri.file('/tmp/board.bordje.url'), '.bordje.json')
        .fsPath,
      '/tmp/board.bordje.json',
    );
  });

  test('decorates cloud link files, writes exclusively, and registers cloud link commands', async () => {
    const provider = new CloudLinkDecorationProvider();
    const linkDecoration = provider.provideFileDecoration(
      vscode.Uri.file('/workspace/diagram.bordje.url'),
    );
    assert.equal(linkDecoration?.badge, '☁');
    assert.match(linkDecoration?.tooltip ?? '', /Bordje Cloud/);
    assert.equal(
      provider.provideFileDecoration(
        vscode.Uri.file('/workspace/diagram.bordje.json'),
      ),
      undefined,
    );

    const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const directory = await fs.mkdtemp(path.join(root, 'cloud-link-'));
    try {
      const boardId = randomUUID();
      const target = vscode.Uri.file(path.join(directory, 'arch.bordje.url'));
      await writeCloudLinkExclusive(target, boardId);
      assert.equal(
        await fs.readFile(target.fsPath, 'utf8'),
        formatCloudLink(boardId),
      );
      await assert.rejects(() => writeCloudLinkExclusive(target, boardId));
      await assert.rejects(() =>
        writeCloudLinkExclusive(
          vscode.Uri.file(path.join(directory, 'wrong.txt')),
          boardId,
        ),
      );
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }

    const commands = await vscode.commands.getCommands(true);
    for (const command of [
      'bordje.convertToCloudBoard',
      'bordje.createCloudLink',
      'bordje.convertToLocalBoard',
    ])
      assert.ok(commands.includes(command), `Missing command: ${command}`);
  });

  test('CloudLinkEditor handles signed-out, open, denied and invalid link states', async () => {
    const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const directory = await fs.mkdtemp(path.join(root, 'link-editor-'));
    try {
      const boardId = randomUUID();
      const validFile = vscode.Uri.file(path.join(directory, 'ok.bordje.url'));
      await fs.writeFile(validFile.fsPath, formatCloudLink(boardId));
      const invalidFile = vscode.Uri.file(
        path.join(directory, 'bad.bordje.url'),
      );
      await fs.writeFile(
        invalidFile.fsPath,
        `https://evil.example/?board=${boardId}\n`,
      );

      const authChanged = new vscode.EventEmitter<void>();
      let signedIn = false;
      let mode: 'ok' | 'denied' = 'ok';
      const opened: string[] = [];
      const remembered: string[] = [];
      const editor = new CloudLinkEditor({
        origin: defaultCloudOrigin,
        isSignedIn: () => signedIn,
        openBoard: async (id) => {
          if (mode === 'denied') throw new ApiError(404);
          opened.push(id);
        },
        signIn: async () => {
          signedIn = true;
          authChanged.fire();
        },
        onAuthChanged: authChanged.event,
        rememberLink: (id) => remembered.push(id),
      });

      function fakePanel() {
        let html = '';
        let disposed = false;
        const disposeListeners: (() => void)[] = [];
        const messageListeners: ((message: unknown) => void)[] = [];
        return {
          get html() {
            return html;
          },
          get disposed() {
            return disposed;
          },
          webview: {
            options: {},
            get html() {
              return html;
            },
            set html(value: string) {
              html = value;
            },
            onDidReceiveMessage: (listener: (message: unknown) => void) => {
              messageListeners.push(listener);
              return new vscode.Disposable(() => {});
            },
          },
          onDidDispose: (listener: () => void) => {
            disposeListeners.push(listener);
            return new vscode.Disposable(() => {});
          },
          dispose: () => {
            disposed = true;
            for (const listener of disposeListeners) listener();
          },
        };
      }

      const validDoc = await vscode.workspace.openTextDocument(validFile);
      const panel1 = fakePanel();
      editor.resolveCustomTextEditor(
        validDoc,
        panel1 as unknown as vscode.WebviewPanel,
      );
      assert.match(panel1.html, /Sign in to Bordje Cloud/);
      assert.equal(opened.length, 0);
      assert.deepEqual(remembered, [boardId]);

      signedIn = true;
      authChanged.fire();
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.deepEqual(opened, [boardId]);
      assert.equal(panel1.disposed, true);

      mode = 'denied';
      const panel2 = fakePanel();
      editor.resolveCustomTextEditor(
        validDoc,
        panel2 as unknown as vscode.WebviewPanel,
      );
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.match(panel2.html, /Permission required/);
      assert.equal(panel2.disposed, false);
      panel2.dispose();

      const invalidDoc = await vscode.workspace.openTextDocument(invalidFile);
      const panel3 = fakePanel();
      editor.resolveCustomTextEditor(
        invalidDoc,
        panel3 as unknown as vscode.WebviewPanel,
      );
      assert.match(panel3.html, /Invalid Bordje Cloud link/);
      assert.equal(opened.length, 1);
      panel3.dispose();
      authChanged.dispose();
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});
