import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { exportImageLimits, planImageExport } from '../board/images/export';
import { parseClientMessage } from '../board/protocol/messages';
import { createBoard, serializeBoard } from '../board/model';
import { BoardDocument } from '../host/document';
import { saveBoardImage } from '../host/images/image-export';

suite('Board image export', () => {
  test('resolution follows board size and stays within side and pixel budgets', () => {
    const bounds = { x: -40, y: 20, width: 320, height: 200 };
    assert.deepEqual(planImageExport(bounds, 2), {
      bounds,
      width: 640,
      height: 400,
      scale: 2,
    });
    for (const [width, height] of [
      [1000000, 40],
      [5000, 5000],
      [999999, 999999],
      [20, 1000000],
    ]) {
      const plan = planImageExport({ ...bounds, width, height }, 3);
      assert.ok(plan.width <= exportImageLimits.dimension);
      assert.ok(plan.height <= exportImageLimits.dimension);
      assert.ok(plan.width * plan.height <= exportImageLimits.pixels);
    }
    assert.throws(() => planImageExport({ ...bounds, width: NaN }, 2));
    assert.throws(() => planImageExport(bounds, 99));
  });

  test('rejects invalid formats, base64 and oversized webview messages', () => {
    const message = (format: string, data: string) => ({
      type: 'intent',
      operationId: randomUUID(),
      revision: 1,
      intent: { type: 'exportImage', format, data },
    });
    assert.throws(() => parseClientMessage(message('pdf', 'AAAA')));
    assert.throws(() => parseClientMessage(message('png', 'invalid!')));
    assert.throws(() => parseClientMessage(message('png', 'AAA')));
    assert.throws(() =>
      parseClientMessage(
        message(
          'png',
          'A'.repeat(Math.ceil(exportImageLimits.bytes / 3) * 4 + 4),
        ),
      ),
    );
    assert.equal(parseClientMessage(message('jpg', 'AAAA')).type, 'intent');
  });

  test('real extension host saves PNG/JPG, cancels cleanly, rejects stale revisions and source destinations', async () => {
    const directory = await fs.mkdtemp(
      path.join(
        vscode.workspace.workspaceFolders![0].uri.fsPath,
        'export-image-',
      ),
    );
    const boardPath = path.join(directory, 'Board.bordje.json');
    try {
      const text = serializeBoard(createBoard(randomUUID(), 'Export'));
      await fs.writeFile(boardPath, text);
      const document = await vscode.workspace.openTextDocument(boardPath);
      const session = new BoardDocument(document);
      const revision = document.version;
      for (const format of ['png', 'jpg'] as const) {
        const bytes = await fs.readFile(
          path.resolve(
            __dirname,
            `../../src/test/fixtures/images/sample.${format}`,
          ),
        );
        const image = {
          type: 'exportImage' as const,
          format,
          data: bytes.toString('base64'),
        };
        const uri = vscode.Uri.file(path.join(directory, `export.${format}`));
        await saveBoardImage(session, revision, image, async (options) => {
          assert.ok(options?.defaultUri?.path.endsWith(`Board.${format}`));
          return uri;
        });
        assert.deepEqual(await fs.readFile(uri.fsPath), bytes);
        await saveBoardImage(session, revision, image, async () => undefined);
        await assert.rejects(
          saveBoardImage(session, revision + 1, image, async () => uri),
          /board changed/i,
        );
        await assert.rejects(
          saveBoardImage(session, revision, image, async () =>
            vscode.Uri.file(boardPath),
          ),
          /image filename/,
        );
        await assert.rejects(
          saveBoardImage(
            session,
            revision,
            { ...image, format: format === 'png' ? 'jpg' : 'png' },
            async () => uri,
          ),
          /format/,
        );
      }
      const source = path.join(directory, 'source.ts');
      const link = path.join(directory, 'linked.png');
      await fs.writeFile(source, 'Keep this source unchanged.');
      await fs.symlink(source, link);
      const png = await fs.readFile(
        path.resolve(__dirname, '../../src/test/fixtures/images/sample.png'),
      );
      await assert.rejects(
        saveBoardImage(
          session,
          revision,
          { type: 'exportImage', format: 'png', data: png.toString('base64') },
          async () => vscode.Uri.file(link),
        ),
        /symbolic link/,
      );
      assert.equal(
        await fs.readFile(source, 'utf8'),
        'Keep this source unchanged.',
      );
      assert.equal(document.getText(), text);
      assert.equal(document.version, revision);
      assert.equal(await fs.readFile(boardPath, 'utf8'), text);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});
