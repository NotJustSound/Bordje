import { resolveVisual } from '../board/legend/types';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createBoard, parseBoard, serializeBoard } from '../board/model';
import { BoardDocument } from '../host/document';
import { applyTypeIntent } from '../host/legend';
import { nativeEdit } from './native';

suite('Auto sizing in the extension host', () => {
  test('type defaults fit new objects and text plus dimensions undo together', async () => {
    const workspace = vscode.workspace.workspaceFolders![0];
    const directory = await fs.mkdtemp(
      path.join(workspace.uri.fsPath, 'auto-size-'),
    );
    try {
      const uri = vscode.Uri.file(path.join(directory, 'Auto.bordje.json'));
      const board = createBoard(randomUUID(), 'Auto');
      const catalog = {
        schemaVersion: 1 as const,
        types: [
          {
            id: 'auto',
            name: 'Auto',
            description: '',
            style: {
              shape: 'rectangle' as const,
              fill: '#ffffff',
              width: 200,
              height: 120,
              widthMode: 'auto' as const,
              heightMode: 'auto' as const,
            },
          },
        ],
      };
      board.legend = catalog;
      await fs.writeFile(uri.fsPath, serializeBoard(board));
      const document = await vscode.workspace.openTextDocument(uri);
      const session = new BoardDocument(document);
      await applyTypeIntent(session, document.version, catalog, {
        type: 'addTypedObject',
        typeId: 'auto',
        position: { x: 10, y: 20 },
      });
      const before = document.getText();
      const added = parseBoard(before);
      const id = added.nodes[0].id;
      assert.equal(
        resolveVisual(added.nodes[0], added.layout.objects[id], catalog)
          .widthMode,
        'auto',
      );
      assert.equal(
        resolveVisual(added.nodes[0], added.layout.objects[id], catalog)
          .heightMode,
        'auto',
      );
      await vscode.window.showTextDocument(document);
      await session.apply(document.version, {
        type: 'updateObject',
        id,
        changes: {
          text: 'This title grows the object\nAnd adds another line\nThird line\nFourth line\nFifth line',
        },
      });
      const after = document.getText();
      const grown = parseBoard(after);
      assert.ok(
        grown.layout.objects[id].width > added.layout.objects[id].width,
      );
      assert.ok(
        grown.layout.objects[id].height > added.layout.objects[id].height,
      );
      await nativeEdit(document, 'undo');
      assert.equal(document.getText(), before);
      await nativeEdit(document, 'redo');
      assert.equal(document.getText(), after);
      await session.apply(document.version, {
        type: 'updateVisual',
        id,
        changes: { minHeight: 80 },
      });
      const lowered = parseBoard(document.getText());
      assert.equal(lowered.layout.objects[id].minHeight, 80);
      assert.ok(lowered.layout.objects[id].height > 80);
      assert.equal(
        resolveVisual(lowered.nodes[0], lowered.layout.objects[id], catalog)
          .heightMode,
        'auto',
      );
      await nativeEdit(document, 'undo');
      assert.equal(document.getText(), after);
      await nativeEdit(document, 'redo');
      assert.equal(
        parseBoard(document.getText()).layout.objects[id].minHeight,
        80,
      );
      await session.apply(document.version, {
        type: 'updateObject',
        id,
        changes: { text: '' },
      });
      const beforeFormatting = document.getText();
      await session.apply(document.version, {
        type: 'updateVisual',
        id,
        changes: { shape: 'cylinder', textSize: 57, textAlign: 'right' },
      });
      const afterFormatting = document.getText();
      const visual = parseBoard(afterFormatting).layout.objects[id];
      assert.equal(visual.textSize, 57);
      assert.equal(visual.textAlign, 'right');
      await nativeEdit(document, 'undo');
      assert.equal(document.getText(), beforeFormatting);
      await nativeEdit(document, 'redo');
      assert.equal(document.getText(), afterFormatting);
      await session.apply(document.version, {
        type: 'updateVisual',
        id,
        changes: { minHeight: 110 },
      });
      await session.apply(document.version, {
        type: 'updateVisual',
        id,
        changes: { minHeight: 90 },
      });
      assert.equal(
        parseBoard(document.getText()).layout.objects[id].height,
        90,
      );
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});
