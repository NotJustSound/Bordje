import type { Intent } from '../board/protocol/messages';
import type { BoardDocument } from './document';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as vscode from 'vscode';
import { allObjects, invariant, parseBoard } from '../board/model';
import {
  emptyCatalog,
  legendFilename,
  parseCatalog,
  editTypes,
  saveObjectType,
  createObjectType,
  type LegendChange,
  type TypeCatalog,
  resolveVisual,
  typedLayout,
  type LegendState,
} from '../board/legend/types';
import { hasFileErrorCode, WorkspaceFiles } from './files';

/** Board-local definitions, with read-only compatibility for legacy workspace catalogs. */
export class ProjectLegends {
  async read(
    files: WorkspaceFiles,
    document?: BoardDocument,
  ): Promise<LegendState> {
    const board = document && parseBoard(document.text.getText());
    if (board?.legend !== undefined) {
      const text = JSON.stringify(board.legend);
      return {
        catalog: parseCatalog(text),
        revision: createHash('sha256').update(text).digest('hex'),
      };
    }
    const filename = legendFilename;
    const target = await files.resolve(filename);
    try {
      await fs.stat(target);
    } catch (error) {
      if (hasFileErrorCode(error, 'ENOENT'))
        return { catalog: emptyCatalog(), revision: 'missing' };
      throw error;
    }
    await files.requireFile(filename);
    const legacy = await vscode.workspace.openTextDocument(
      vscode.Uri.file(target),
    );
    const text = legacy.getText();
    return {
      catalog: parseCatalog(text),
      revision: createHash('sha256').update(text).digest('hex'),
    };
  }

  async state(
    files: WorkspaceFiles,
    document?: BoardDocument,
  ): Promise<LegendState> {
    try {
      return await this.read(files, document);
    } catch (error) {
      return {
        catalog: emptyCatalog(),
        revision: 'invalid',
        error: `Board legend: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  /** Call within the board document's edit queue. */
  async update(
    files: WorkspaceFiles,
    revision: string,
    change: LegendChange,
    document: BoardDocument,
  ): Promise<void> {
    const boardRevision = document.text.version;
    const state = await this.read(files, document);
    invariant(
      state.revision === revision,
      'The board legend changed while you were editing. Reopen the type and try again.',
    );
    const board = editTypes(
      parseBoard(document.text.getText()),
      state.catalog,
      change,
    );
    await document.replace(boardRevision, board);
  }

  async saveObject(
    files: WorkspaceFiles,
    revision: string,
    id: string,
    document: BoardDocument,
  ): Promise<void> {
    const boardRevision = document.text.version;
    const state = await this.read(files, document);
    invariant(
      state.revision === revision,
      'The board legend changed while you were editing. Try again.',
    );
    await document.replace(
      boardRevision,
      saveObjectType(parseBoard(document.text.getText()), state.catalog, id),
    );
  }

  async createObject(
    files: WorkspaceFiles,
    revision: string,
    id: string,
    name: string,
    document: BoardDocument,
  ): Promise<void> {
    const boardRevision = document.text.version;
    const state = await this.read(files, document);
    invariant(
      state.revision === revision,
      'The board legend changed while you were editing. Try again.',
    );
    await document.replace(
      boardRevision,
      createObjectType(
        parseBoard(document.text.getText()),
        state.catalog,
        id,
        name,
        randomUUID,
      ),
    );
  }

  async copy(files: WorkspaceFiles, document: BoardDocument): Promise<void> {
    const { catalog } = await this.read(files, document);
    await vscode.env.clipboard.writeText(
      `${JSON.stringify(catalog, null, 2)}\n`,
    );
    vscode.window.setStatusBarMessage('Bordje legend copied.', 3000);
  }

  async open(document: BoardDocument): Promise<void> {
    await vscode.window.showTextDocument(document.text, {
      viewColumn: vscode.ViewColumn.Beside,
    });
  }
}

/** The host resolves shared types; the webview cannot inject arbitrary styles or references. */
export async function applyTypeIntent(
  document: BoardDocument,
  revision: number,
  catalog: TypeCatalog,
  intent: Extract<Intent, { type: 'addTypedObject' | 'assignType' }>,
): Promise<string | undefined> {
  const board = parseBoard(document.text.getText());
  const type = catalog.types.find((item) => item.id === intent.typeId);
  invariant(
    intent.typeId === undefined || type,
    'This type is missing from the board legend.',
  );
  if (intent.type === 'addTypedObject') {
    const id = randomUUID();
    await document.apply(revision, {
      type: 'addObject',
      node: {
        id,
        text: '',
        typeId: type!.id,
        ...(type!.style.shape === 'group' ? { kind: type!.style.shape } : {}),
      },
      visual: {
        ...intent.position,
        width: type!.style.width,
        height: type!.style.height,
        widthOverride: false,
        heightOverride: false,
      },
    });
    return id;
  }
  const node = allObjects(board).find((item) => item.id === intent.id);
  invariant(node, 'Object no longer exists.');
  const visual = board.layout.objects[node.id];
  await document.apply(revision, {
    type: 'setType',
    id: node.id,
    typeId: intent.typeId,
    ...(type?.style.shape === 'group' ? { kind: type.style.shape } : {}),
    visual: type
      ? typedLayout({
          ...visual,
          widthOverride: visual.width !== type.style.width,
          heightOverride: visual.height !== type.style.height,
        })
      : resolveVisual(node, visual, catalog),
  });
  return;
}
