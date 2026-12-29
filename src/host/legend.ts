import type { Intent } from '../board/protocol/messages';
import type { BoardDocument } from './document';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as vscode from 'vscode';
import { allObjects, invariant } from '../board/model';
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
  private readonly legacyCache = new Map<
    string,
    { key: string; state: LegendState }
  >();
  readonly stats = { legacyReads: 0 };

  invalidate(root?: string): void {
    if (root === undefined) this.legacyCache.clear();
    else this.legacyCache.delete(root);
  }

  async read(
    files: WorkspaceFiles,
    document?: BoardDocument,
  ): Promise<LegendState> {
    const embedded = document?.readLegend();
    if (embedded) return embedded;
    const filename = legendFilename;
    const target = await files.resolve(filename);
    let stat: Awaited<ReturnType<typeof fs.stat>>;
    try {
      stat = await fs.stat(target);
    } catch (error) {
      if (hasFileErrorCode(error, 'ENOENT')) {
        const missing: LegendState = {
          catalog: emptyCatalog(),
          revision: 'missing',
        };
        this.legacyCache.set(files.root, { key: 'missing', state: missing });
        return missing;
      }
      this.legacyCache.delete(files.root);
      throw error;
    }
    await files.requireFile(filename);
    const openDoc = vscode.workspace.textDocuments.find(
      (doc) => doc.uri.scheme === 'file' && doc.uri.fsPath === target,
    );
    const key = openDoc
      ? `doc:${openDoc.version}:${openDoc.isDirty}`
      : `fs:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    const cached = this.legacyCache.get(files.root);
    if (cached?.key === key) return cached.state;
    this.stats.legacyReads++;
    const legacy =
      openDoc ??
      (await vscode.workspace.openTextDocument(vscode.Uri.file(target)));
    const text = legacy.getText();
    const state: LegendState = {
      catalog: parseCatalog(text),
      revision: createHash('sha256').update(text).digest('hex'),
    };
    this.legacyCache.set(files.root, {
      key: `doc:${legacy.version}:${legacy.isDirty}`,
      state,
    });
    return state;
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
    const board = editTypes(document.read(), state.catalog, change);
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
      saveObjectType(document.read(), state.catalog, id),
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
      createObjectType(document.read(), state.catalog, id, name, randomUUID),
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
  const board = document.read();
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
