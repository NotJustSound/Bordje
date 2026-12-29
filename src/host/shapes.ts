import { configuredToolbar } from '../board/rendering/toolbar';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import { invariant, record } from '../board/model';
import {
  type CustomShape,
  type Shape,
  type ShapeLibrary,
} from '../board/rendering/shapes';
import {
  maxSvgBytes,
  sanitizeSvg,
  validateCustomShape,
} from '../board/rendering/svg';
import { hasFileErrorCode, WorkspaceFiles } from './files';

export const shapesFilename = 'bordje.shapes.json';
export function parseShapeCatalog(text: string): CustomShape[] {
  invariant(
    text.length <= 4 * 1024 * 1024,
    'Shape library is too large (maximum 4 MiB).',
  );
  const catalog: unknown = JSON.parse(text);
  invariant(
    record(catalog) &&
      catalog.schemaVersion === 1 &&
      Array.isArray(catalog.shapes),
    'Expected shape library schemaVersion 1 and shapes array.',
  );
  const ids = new Set<string>();
  for (const shape of catalog.shapes) {
    validateCustomShape(shape);
    invariant(!ids.has(shape.id), 'Duplicate custom shape ID.');
    invariant(
      shape.id ===
        `custom:${createHash('sha256').update(shape.svg).digest('hex')}`,
      'Shape ID does not match its SVG.',
    );
    ids.add(shape.id);
  }
  return catalog.shapes as CustomShape[];
}
export function importedShape(svg: string, name: string): CustomShape {
  const normalized = sanitizeSvg(svg);
  return {
    id: `custom:${createHash('sha256').update(normalized).digest('hex')}`,
    name,
    svg: normalized,
    colorMode: 'original',
    preserveAspectRatio: true,
    textInset: 12,
  };
}
export class ShapeLibraries {
  private queue: Promise<unknown> = Promise.resolve();
  private personalCache?: { key: string; shapes: CustomShape[] };
  private readonly projectCache = new Map<
    string,
    { key: string; shapes: CustomShape[] }
  >();
  readonly stats = { personalReads: 0, projectReads: 0 };
  constructor(private readonly storage: vscode.Uri) {}

  invalidate(root?: string): void {
    if (root === undefined) {
      this.personalCache = undefined;
      this.projectCache.clear();
    } else {
      this.projectCache.delete(root);
    }
  }

  private async personal(): Promise<CustomShape[]> {
    const uri = vscode.Uri.joinPath(this.storage, shapesFilename);
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      const key = `${stat.size}:${stat.mtime}`;
      if (this.personalCache?.key === key)
        return [...this.personalCache.shapes];
      this.stats.personalReads++;
      const shapes = parseShapeCatalog(
        Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'),
      );
      this.personalCache = { key, shapes };
      return [...shapes];
    } catch (error) {
      if (
        error instanceof vscode.FileSystemError &&
        error.code === 'FileNotFound'
      ) {
        this.personalCache = { key: 'missing', shapes: [] };
        return [];
      }
      this.personalCache = undefined;
      throw error;
    }
  }
  private async project(files: WorkspaceFiles): Promise<CustomShape[]> {
    try {
      const target = await files.requireFile(shapesFilename);
      const openDoc = vscode.workspace.textDocuments.find(
        (doc) => doc.uri.scheme === 'file' && doc.uri.fsPath === target,
      );
      let key: string;
      if (openDoc) {
        key = `doc:${openDoc.version}:${openDoc.isDirty}`;
      } else {
        const stat = await fs.stat(target);
        key = `fs:${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      }
      const cached = this.projectCache.get(files.root);
      if (cached?.key === key) return [...cached.shapes];
      this.stats.projectReads++;
      const document =
        openDoc ??
        (await vscode.workspace.openTextDocument(vscode.Uri.file(target)));
      const shapes = parseShapeCatalog(document.getText());
      this.projectCache.set(files.root, {
        key: `doc:${document.version}:${document.isDirty}`,
        shapes,
      });
      return [...shapes];
    } catch (error) {
      if (hasFileErrorCode(error, 'ENOENT')) {
        this.projectCache.set(files.root, { key: 'missing', shapes: [] });
        return [];
      }
      this.projectCache.delete(files.root);
      throw error;
    }
  }
  async state(files: WorkspaceFiles): Promise<ShapeLibrary> {
    const errors: string[] = [];
    const read = async (task: Promise<CustomShape[]>) =>
      task.catch((error: unknown) => {
        errors.push(error instanceof Error ? error.message : String(error));
        return [] as CustomShape[];
      });
    const personal = await read(this.personal()),
      project = files.root ? await read(this.project(files)) : [];
    const shapes = [
      ...new Map(
        [...personal, ...project].map((shape) => [shape.id, shape]),
      ).values(),
    ];
    const configured = vscode.workspace
      .getConfiguration(
        'bordje',
        files.root ? vscode.Uri.file(files.root) : undefined,
      )
      .get<unknown>('toolbarShapes');
    const toolbar = configuredToolbar(configured).filter(
      (id) =>
        !id.startsWith('custom:') || shapes.some((shape) => shape.id === id),
    );
    return {
      shapes,
      toolbar,
      ...(errors.length ? { error: `Shape library: ${errors.join(' ')}` } : {}),
    };
  }
  private run(work: () => Promise<void>): Promise<void> {
    const pending = this.queue.then(work);
    this.queue = pending.catch(() => undefined);
    return pending;
  }
  private async writeProject(
    files: WorkspaceFiles,
    shape: CustomShape,
  ): Promise<void> {
    const shapes = await this.project(files);
    const previous = JSON.stringify(shapes);
    const index = shapes.findIndex((item) => item.id === shape.id);
    if (index < 0) shapes.push(shape);
    else shapes[index] = shape;
    const text = `${JSON.stringify({ schemaVersion: 1, shapes }, null, 2)}\n`;
    parseShapeCatalog(text);
    const target = await files.resolve(shapesFilename);
    try {
      await fs.stat(target);
    } catch (error) {
      if (!hasFileErrorCode(error, 'ENOENT')) throw error;
      await files.create(shapesFilename, text);
      this.invalidate(files.root);
      return;
    }
    const document = await vscode.workspace.openTextDocument(
      vscode.Uri.file(await files.requireFile(shapesFilename)),
    );
    invariant(
      !document.isDirty,
      'Save or revert the shape library JSON before changing shapes.',
    );
    invariant(
      JSON.stringify(parseShapeCatalog(document.getText())) === previous,
      'The shape library changed. Try again.',
    );
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      document.uri,
      new vscode.Range(
        document.positionAt(0),
        document.positionAt(document.getText().length),
      ),
      text,
    );
    invariant(
      (await vscode.workspace.applyEdit(edit)) && (await document.save()),
      'Could not save the project shape library.',
    );
    this.invalidate(files.root);
  }
  async ensure(files: WorkspaceFiles, id: Shape): Promise<void> {
    if (!id.startsWith('custom:')) return;
    await this.run(async () => {
      if ((await this.project(files)).some((shape) => shape.id === id)) return;
      const shape = (await this.personal()).find((shape) => shape.id === id);
      invariant(shape, 'Custom shape is missing. Import its SVG again.');
      await this.writeProject(files, shape);
    });
  }
  async import(files: WorkspaceFiles): Promise<CustomShape['id'] | undefined> {
    const selected = await vscode.window.showOpenDialog({
      title: 'Import SVG shape',
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      filters: { SVG: ['svg'] },
    });
    if (!selected?.length) return;
    invariant(selected[0].scheme === 'file', 'Select a local SVG file.');
    const stat = await vscode.workspace.fs.stat(selected[0]);
    invariant(
      stat.type === vscode.FileType.File && stat.size <= maxSvgBytes,
      'Select an SVG file of at most 256 KiB.',
    );
    const shape = importedShape(
      Buffer.from(await vscode.workspace.fs.readFile(selected[0])).toString(
        'utf8',
      ),
      path.basename(selected[0].fsPath, '.svg'),
    );
    const name = await vscode.window.showInputBox({
      title: 'Name imported shape',
      value: shape.name,
      validateInput: (value) =>
        !value.trim() || value.length > 100
          ? 'Enter a name of 1–100 characters.'
          : undefined,
    });
    if (name === undefined) return;
    shape.name = name.trim();
    await this.add(files, shape);
    return shape.id;
  }
  /** Shared import path, also used by extension-host tests without native dialogs. */
  async add(files: WorkspaceFiles, shape: CustomShape): Promise<void> {
    parseShapeCatalog(JSON.stringify({ schemaVersion: 1, shapes: [shape] }));
    await this.run(async () => {
      const personal = await this.personal();
      const existing = personal.find((item) => item.id === shape.id);
      const imported = existing ?? shape;
      await this.writeProject(files, imported);
      if (!existing) {
        personal.push(imported);
        await vscode.workspace.fs.createDirectory(this.storage);
        await vscode.workspace.fs.writeFile(
          vscode.Uri.joinPath(this.storage, shapesFilename),
          Buffer.from(
            `${JSON.stringify({ schemaVersion: 1, shapes: personal }, null, 2)}\n`,
          ),
        );
        this.personalCache = undefined;
      }
    });
  }
  async update(
    files: WorkspaceFiles,
    definition: CustomShape,
    expected: CustomShape,
  ): Promise<void> {
    validateCustomShape(definition);
    await this.run(async () => {
      const current = (await this.project(files)).find(
        (shape) => shape.id === definition.id,
      );
      invariant(
        current && JSON.stringify(current) === JSON.stringify(expected),
        'The shape changed. Reopen its settings and try again.',
      );
      invariant(
        current.svg === definition.svg,
        'Reimport to change SVG geometry.',
      );
      await this.writeProject(files, definition);
    });
  }
}
