import { saveBoardImage } from './images/image-export';
import { readHotkeys, saveHotkeys } from './hotkeys';
import { compactToBoard } from './compact-board';
import { setObjectTypeLabel, saveObjectLabel } from '../board/legend/types';
import { ImageImports, imageAssetsState } from './images/image-assets';
import { applyTemplateIntent } from './templates';
import { assignGroupTypeSelection } from '../board/legend/templates';
import {
  linkPaletteColours,
  paletteEntries,
  paletteAliases,
  rememberPalette,
  type PaletteId,
} from '../board/rendering/colours';
import { selectionOperations } from '../board/editing/multi-edit';
import { LocalBridge } from './ai/bridge';
import {
  BoardAiEdits,
  toolArgs,
  aiEditSummary,
  aiEditReceipt,
} from './ai/ai-edits';
import { realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { applyLayout } from './layout';
import { randomUUID, randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  allObjects,
  createBoard,
  invariant,
  parseBoard,
  serializeBoard,
} from '../board/model';
import {
  parseClientMessage,
  type HostMessage,
  type Intent,
} from '../board/protocol/messages';
import { copyBoardContext, pasteBoardContext } from './context';
import { BoardDocument } from './document';
import { WorkspaceFiles } from './files';
import { openLinkedFile } from './file-links';
import { dropFiles } from './drop';
import {
  emptyCatalog,
  parseCatalog,
  type LegendState,
  legendFilename,
} from '../board/legend/types';
import { ProjectLegends, applyTypeIntent } from './legend';
import { ShapeLibraries, shapesFilename } from './shapes';
import { SyntaxColours } from './syntax-colours';
import { BoardImages } from './images/board-images';
import { AiToolError } from '../board/ai/errors';
import { createEmptyBoard } from './board-creation';
import { readLegendInputSchema } from '../board/legend/edits';
import { legendEntries, orderEntries } from '../board/legend/order';
import { convertLegendType, createLegendType } from '../board/legend/instances';

const allowedInViewOnly = new Set<Intent['type']>([
  'exportImage',
  'copyContext',
  'copyLegend',
  'openFile',
  'openWebLink',
  'setUiPreferences',
  'setLegendVisibility',
  'setGridWidth',
  'setHotkeys',
  'setToolbar',
  'importSvg',
  'saveShape',
]);

export const viewType = 'bordje.boardEditor';
const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function boardFolder(uri: vscode.Uri) {
  if (uri.scheme !== 'bordje-cloud')
    return vscode.workspace.getWorkspaceFolder(uri);
  const folders = vscode.workspace.workspaceFolders;
  return folders?.length === 1 && folders[0].uri.scheme === 'file'
    ? folders[0]
    : undefined;
}
export function workspaceFiles(uri: vscode.Uri): WorkspaceFiles {
  if (uri.scheme === 'bordje-cloud')
    return new WorkspaceFiles(boardFolder(uri)?.uri.fsPath ?? '');
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  invariant(
    uri.scheme === 'file' && folder?.uri.scheme === 'file',
    'Open a local workspace folder containing this board to edit it.',
  );
  return new WorkspaceFiles(folder.uri.fsPath);
}

export async function newBoard(target?: vscode.Uri): Promise<void> {
  try {
    const folders = vscode.workspace.workspaceFolders;
    invariant(
      folders?.length,
      'Open a local workspace folder before creating a board.',
    );
    const uri =
      target ??
      (await vscode.window.showSaveDialog({
        title: 'Create Bordje',
        defaultUri: vscode.Uri.joinPath(folders[0].uri, 'Untitled.bordje.json'),
        filters: { Bordje: ['bordje.json'] },
      }));
    if (!uri) return;
    invariant(
      uri.path.endsWith('.bordje.json'),
      'Board filenames must end in .bordje.json.',
    );
    const files = workspaceFiles(uri);
    await files.create(
      files.relative(uri.fsPath),
      serializeBoard({
        ...createBoard(randomUUID(), path.basename(uri.fsPath, '.bordje.json')),
        legend: emptyCatalog(),
      }),
    );
    await vscode.commands.executeCommand('vscode.openWith', uri, viewType);
  } catch (error) {
    void vscode.window.showErrorMessage(`Bordje: ${errorText(error)}`);
  }
}

interface Session {
  paletteAliases: Map<string, PaletteId>;
  paletteSignature?: string;
  document: BoardDocument;
  views: Set<vscode.WebviewPanel>;
  seen: Set<string>;
  aiEdits?: BoardAiEdits;
  handle?: string;
}

export class BoardEditor
  implements vscode.CustomTextEditorProvider, vscode.Disposable
{
  private readonly imageImports: ImageImports;
  private readonly images = new BoardImages();
  private readonly sessions = new Map<string, Session>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly publications = new WeakMap<vscode.WebviewPanel, number>();
  private readonly legends = new ProjectLegends();
  private readonly shapeLibraries: ShapeLibraries;
  private readonly syntaxColours = new SyntaxColours();
  readonly bridge: LocalBridge;
  cloudReadOnly?: (uri: vscode.Uri) => boolean;
  cloudFolder?: (uri: vscode.Uri) => vscode.WorkspaceFolder | undefined;
  cloudBoard?: (
    uri: vscode.Uri,
  ) => import('./cloud/store').CloudBoard | undefined;
  private boardFolder(uri: vscode.Uri) {
    if (uri.scheme === 'bordje-cloud')
      return this.cloudFolder?.(uri) ?? boardFolder(uri);
    return vscode.workspace.getWorkspaceFolder(uri);
  }
  private workspaceFiles(uri: vscode.Uri): WorkspaceFiles {
    if (uri.scheme === 'bordje-cloud')
      return new WorkspaceFiles(this.boardFolder(uri)?.uri.fsPath ?? '');
    return workspaceFiles(uri);
  }
  refreshCloud(uri: vscode.Uri) {
    const session = this.sessions.get(uri.toString());
    if (session) this.broadcast(session);
  }
  presence(
    uri: vscode.Uri,
    peers: import('../board/live').Peer[],
    notice?: string,
  ) {
    const session = this.sessions.get(uri.toString());
    if (session)
      for (const panel of session.views)
        this.send(panel, { type: 'presence', peers, notice });
  }
  private async reverse(session: Session, undo: boolean) {
    const doc = session.document;
    const live = this.cloudBoard?.(doc.text.uri)?.live;
    if (!live) {
      await vscode.commands.executeCommand(undo ? 'undo' : 'redo');
      return;
    }
    const next = live.history.reverse(parseBoard(doc.text.getText()), undo);
    if (next) await doc.replace(doc.text.version, next);
    session.aiEdits?.dismiss(session.aiEdits.current?.id ?? '');
  }
  private isReadOnly(uri: vscode.Uri) {
    return uri.scheme === 'bordje-cloud' && (this.cloudReadOnly?.(uri) ?? true);
  }

  constructor(
    private readonly extensionUri: vscode.Uri,
    storageUri: vscode.Uri,
    chooseImage?: () => Promise<string | undefined>,
  ) {
    this.imageImports = new ImageImports(chooseImage);
    this.shapeLibraries = new ShapeLibraries(storageUri);
    this.bridge = new LocalBridge(
      path.join(storageUri.fsPath, 'bordje-bridge'),
      (root, tool, args) => this.boardTool(root, tool, args),
    );
    this.subscriptions.push(this.bridge);
    this.subscriptions.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        const session = this.sessions.get(event.document.uri.toString());
        if (session) {
          if (event.reason !== undefined && session.aiEdits)
            session.aiEdits.current = undefined;
          this.broadcast(session);
        }
        if (
          session &&
          event.reason !== undefined &&
          event.contentChanges.length
        ) {
          const revision = event.document.version;
          const undo = event.reason === vscode.TextDocumentChangeReason.Undo;
          void session.document
            .run(async () => {
              const live = this.cloudBoard?.(event.document.uri)?.live;
              if (!live) return session.document.save();
              session.document.requireRevision(revision);
              let next;
              try {
                if (live.role !== 'viewer')
                  next = live.history.reverse(live.board, undo);
              } catch {
                // Restore the previously visible board if a peer owns the field now.
              }
              await session.document.reconcileNative(
                revision,
                next ?? live.board,
              );
              if (!next)
                throw new Error(
                  'No safe reversal is available for this live board.',
                );
            })
            .catch((error: unknown) => {
              void vscode.window.showErrorMessage(
                `Bordje: ${errorText(error)}`,
              );
            });
        }
        if (
          [legendFilename, shapesFilename].includes(
            path.basename(event.document.uri.fsPath),
          )
        )
          for (const current of this.sessions.values()) this.broadcast(current);
      }),
    );
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const update = (): void => {
      if (refresh) clearTimeout(refresh);
      refresh = setTimeout(() => {
        for (const session of this.sessions.values()) this.broadcast(session);
      }, 150);
    };
    this.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('bordje')) update();
        if (
          [
            'workbench.colorTheme',
            'workbench.colorCustomizations',
            'editor.tokenColorCustomizations',
            'editor.semanticTokenColorCustomizations',
            'editor.semanticHighlighting',
          ].some((key) => event.affectsConfiguration(key))
        ) {
          this.syntaxColours.invalidate();
          update();
        }
      }),
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.syntaxColours.invalidate();
        update();
      }),
      vscode.extensions.onDidChange(() => {
        this.syntaxColours.invalidate();
        update();
      }),
      watcher,
      watcher.onDidCreate(update),
      watcher.onDidDelete(update),
      watcher.onDidChange((uri) => {
        if (
          [legendFilename, shapesFilename].includes(
            path.basename(uri.fsPath),
          ) ||
          uri.path.includes('/bordje.assets/images/')
        )
          update();
      }),
      new vscode.Disposable(() => {
        if (refresh) clearTimeout(refresh);
      }),
    );
  }

  dispose(): void {
    this.images.dispose();
    this.imageImports.dispose();
    for (const disposable of this.subscriptions) disposable.dispose();
    for (const session of this.sessions.values())
      for (const panel of session.views) panel.dispose();
    this.sessions.clear();
  }

  resolveCustomTextEditor(
    text: vscode.TextDocument,
    panel: vscode.WebviewPanel,
  ): void {
    const key = text.uri.toString();
    let session = this.sessions.get(key);
    if (!session) {
      const aliases = paletteAliases();
      session = {
        paletteAliases: aliases,
        document: new BoardDocument(
          text,
          () =>
            text.uri.scheme === 'bordje-cloud' ||
            vscode.workspace
              .getConfiguration('bordje', text.uri)
              .get<boolean>('saveOnEdit', true),
          async (board) => {
            invariant(!this.isReadOnly(text.uri), 'This board is view only.');
            if (board.legend !== undefined)
              return linkPaletteColours(board, aliases);
            const state = await this.legends.state(
              this.workspaceFiles(text.uri),
            );
            return linkPaletteColours(
              state.error ? board : { ...board, legend: state.catalog },
              aliases,
            );
          },
          text.uri.scheme === 'bordje-cloud'
            ? (before, after, strict) =>
                this.cloudBoard?.(text.uri)?.prepare(before, after, strict)
            : undefined,
          text.uri.scheme === 'bordje-cloud'
            ? () => this.cloudBoard?.(text.uri)?.cloudRevision
            : undefined,
        ),
        views: new Set(),
        seen: new Set(),
      };
      this.sessions.set(key, session);
    }
    if (!session.aiEdits) {
      session.handle = `${this.bridge.id}:${randomUUID()}`;
      session.aiEdits = new BoardAiEdits(
        session.document,
        () => this.planningLegend(session!),
        () => this.broadcast(session!),
        () => this.workspaceFiles(text.uri),
      );
    }
    void this.ensureBridge().catch(() => undefined);
    const current = session;
    current.views.add(panel);
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist')],
    };
    panel.webview.html = this.html(panel.webview);
    const receive = panel.webview.onDidReceiveMessage((value: unknown) => {
      void this.receive(current, panel, value).catch((error: unknown) => {
        void vscode.window.showErrorMessage(`Bordje: ${errorText(error)}`);
      });
    });
    const visibility = panel.onDidChangeViewState(() => {
      if (panel.visible) void this.publish(current, panel);
    });
    panel.onDidDispose(() => {
      this.images.disposePanel(panel);
      this.imageImports.disposePanel(panel);
      receive.dispose();
      visibility.dispose();
      current.views.delete(panel);
      if (!current.views.size) this.sessions.delete(key);
    });
  }

  private send(panel: vscode.WebviewPanel, message: HostMessage): void {
    void panel.webview.postMessage(message);
  }
  private broadcast(session: Session): void {
    for (const panel of session.views) void this.publish(session, panel);
  }

  private async publish(
    session: Session,
    panel: vscode.WebviewPanel,
  ): Promise<void> {
    const publication = (this.publications.get(panel) ?? 0) + 1;
    this.publications.set(panel, publication);
    const text = session.document.text;
    const revision = text.version;
    const colours = await this.syntaxColours.read();
    let message: HostMessage;
    try {
      const board = parseBoard(text.getText());
      const files = this.workspaceFiles(text.uri);
      if (text.uri.scheme === 'bordje-cloud') panel.title = '☁ ' + board.name;
      const missing = await Promise.all(
        allObjects(board)
          .filter((node) => node.file !== undefined)
          .map(async (node) =>
            (await files.missing(node.file!)) ? node.id : undefined,
          ),
      );
      const legend = await this.planningLegend(session);
      message = {
        type: 'state',
        revision,
        board,
        missing: missing.filter((id): id is string => id !== undefined),
        legend,
        readOnly: this.isReadOnly(text.uri),
        live: !!this.cloudBoard?.(text.uri)?.live,
        shapeLibrary: await this.shapeLibraries.state(files),
        imageAssets: await imageAssetsState(files, board),
        uiPreferences: readUiPreferences(text.uri),
        gridWidth: readGridWidth(text.uri),
        hotkeys: readHotkeys(text.uri),
      };
    } catch (error) {
      message = { type: 'invalid', revision, error: errorText(error) };
    }
    if (
      !text.isClosed &&
      text.version === revision &&
      session.views.has(panel) &&
      this.publications.get(panel) === publication
    ) {
      this.send(panel, { type: 'syntaxColours', colours });
      this.send(panel, message);
      this.send(panel, {
        type: 'aiEdit',
        edit: session.aiEdits?.current
          ? aiEditSummary(session.aiEdits.current)
          : undefined,
      });
    }
  }

  private async receive(
    session: Session,
    panel: vscode.WebviewPanel,
    value: unknown,
  ): Promise<void> {
    const message = parseClientMessage(value);
    if (message.type === 'dismissAiEdit') {
      session.aiEdits?.dismiss(message.editId);
      return;
    }
    if (message.type === 'imageDecoded') {
      await this.imageImports.finish(panel, message);
      return;
    }
    if (message.type === 'boardImage') {
      this.images.receive(panel, message);
      return;
    }
    if (message.type === 'palette') {
      const signature = paletteEntries
        .map((entry) => message.colours[entry.id].toLowerCase())
        .join(',');
      const changed =
        session.paletteSignature !== undefined &&
        session.paletteSignature !== signature;
      session.paletteSignature = signature;
      rememberPalette(session.paletteAliases, message.colours);
      if (changed && !this.isReadOnly(session.document.text.uri))
        await session.document.run(async () => {
          const document = session.document;
          const revision = document.text.version;
          const board = parseBoard(document.text.getText());
          const legend = await this.legends.state(
            this.workspaceFiles(document.text.uri),
            document,
          );
          const candidate =
            board.legend === undefined && !legend.error
              ? { ...board, legend: legend.catalog }
              : board;
          const linked = linkPaletteColours(candidate, session.paletteAliases);
          if (JSON.stringify(linked) !== JSON.stringify(candidate))
            await document.replace(revision, linked);
        });
      return;
    }
    if (message.type === 'draftInput') {
      this.cloudBoard?.(session.document.text.uri)?.live?.draftInput(
        message.field,
        message.value,
      );
      return;
    }
    if (message.type === 'activity' || message.type === 'draft') {
      const live = this.cloudBoard?.(session.document.text.uri)?.live;
      if (message.type === 'draft') live?.draft(message.fields);
      else live?.activity(message.activity);
      return;
    }
    if (message.type === 'selection') {
      session.aiEdits?.setSelection(message.ids);
      return;
    }
    if (message.type === 'openSupport') {
      const opened = await vscode.env.openExternal(
        vscode.Uri.parse(
          'https://github.com/sponsors/matthiaspeene?frequency=one-time&sponsor=matthiaspeene',
        ),
      );
      invariant(opened, 'Could not open GitHub Sponsors in your browser.');
      return;
    }
    if (message.type === 'openLegend') {
      await this.legends.open(session.document);
      return;
    }
    if (message.type === 'ready') {
      await this.publish(session, panel);
      return;
    }
    if (message.type === 'openJson') {
      await vscode.commands.executeCommand(
        'vscode.openWith',
        session.document.text.uri,
        'default',
      );
      return;
    }
    if (message.type === 'undo' || message.type === 'redo') {
      if (panel.active && !this.isReadOnly(session.document.text.uri))
        await session.document.run(async () => {
          await this.reverse(session, message.type === 'undo');
        });
      return;
    }
    if (message.type !== 'intent') return;
    const viewOnly = this.isReadOnly(session.document.text.uri);
    if (viewOnly && !allowedInViewOnly.has(message.intent.type)) {
      await this.publish(session, panel);
      this.send(panel, {
        type: 'result',
        operationId: message.operationId,
        error: 'This board is view only.',
      });
      return;
    }
    // Replayed operation IDs never repeat filesystem side effects.
    if (session.seen.has(message.operationId)) {
      await this.publish(session, panel);
      this.send(panel, { type: 'result', operationId: message.operationId });
      return;
    }
    session.seen.add(message.operationId);
    if (session.seen.size > 1000)
      session.seen.delete(session.seen.values().next().value!);
    if (message.intent.type === 'importImage') {
      await this.imageImports.begin(
        panel,
        session.document,
        this.workspaceFiles(session.document.text.uri),
        message.revision,
        message.intent.position,
        (value) => this.send(panel, value),
        async (error, focusId) => {
          if (!session.views.has(panel)) return;
          await this.publish(session, panel);
          this.send(panel, {
            type: 'result',
            operationId: message.operationId,
            error,
            focusId,
          });
        },
        message.intent.clipboardBytes,
      );
      return;
    }
    if (message.intent.type === 'undoAiEdit') {
      const intent = message.intent;
      let error: string | undefined;
      try {
        await session.document.run(async () => {
          session.document.requireRevision(message.revision);
          invariant(
            panel.active &&
              session.aiEdits?.current &&
              session.aiEdits.current.id === intent.editId &&
              session.aiEdits.current.resultingRevision === message.revision,
            'This AI edit is no longer the latest change. Use normal Undo to step back through board edits.',
          );
          await this.reverse(session, true);
        });
      } catch (cause) {
        error = errorText(cause);
      }
      await this.publish(session, panel);
      this.send(panel, {
        type: 'result',
        operationId: message.operationId,
        error,
      });
      return;
    }
    const intent = message.intent;
    await session.document.run(async () => {
      let result: HostMessage;
      try {
        session.document.requireRevision(message.revision);
        const outcome = await this.intent(
          session.document,
          message.revision,
          intent,
        );
        result = {
          type: 'result',
          operationId: message.operationId,
          ...(message.intent.type === 'importSvg'
            ? { importedShapeId: outcome as `custom:${string}` | undefined }
            : Array.isArray(outcome)
              ? { selectionIds: outcome }
              : { focusId: outcome }),
        };
      } catch (error) {
        result = {
          type: 'result',
          operationId: message.operationId,
          error: errorText(error),
        };
      }
      // A native rename can dispose the original panel and reopen it at the new URI.
      if (!session.views.has(panel)) return;
      await this.publish(session, panel);
      if (
        message.intent.type === 'saveType' ||
        message.intent.type === 'saveObjectType' ||
        message.intent.type === 'createObjectType' ||
        message.intent.type === 'removeLegendEntries' ||
        message.intent.type === 'importSvg' ||
        message.intent.type === 'saveShape' ||
        message.intent.type === 'setToolbar' ||
        message.intent.type === 'setGridWidth' ||
        message.intent.type === 'setHotkeys' ||
        message.intent.type === 'setUiPreferences' ||
        message.intent.type === 'setLegendVisibility'
      )
        for (const current of this.sessions.values()) this.broadcast(current);
      this.send(panel, result);
    });
  }

  private async intent(
    document: BoardDocument,
    revision: number,
    intent: Exclude<Intent, { type: 'importImage' }>,
  ): Promise<string | string[] | undefined> {
    if (intent.type === 'exportImage') {
      await saveBoardImage(document, revision, intent);
      return;
    }
    const files = this.workspaceFiles(document.text.uri);
    if (intent.type === 'renameBoard') {
      if (document.text.uri.scheme === 'bordje-cloud') {
        const name = intent.name.trim();
        invariant(
          name && name.length <= 256,
          'Choose a board name up to 256 characters.',
        );
        await document.replace(revision, {
          ...parseBoard(document.text.getText()),
          name,
        });
      } else await document.rename(revision, files, intent.name);
      return;
    }
    const board = parseBoard(document.text.getText());
    if (intent.type === 'cleanLayout') {
      await applyLayout(document, revision, intent);
      return;
    }
    if (intent.type === 'pasteContext') {
      return pasteBoardContext(
        document,
        revision,
        files,
        this.legends,
        intent.position,
      );
    }
    if (intent.type === 'copyContext') {
      await copyBoardContext(document, revision, files, this.legends, intent);
      return;
    }
    if (intent.type === 'importSvg') {
      return this.shapeLibraries.import(files);
    }
    if (intent.type === 'saveShape') {
      await this.shapeLibraries.ensure(files, intent.definition.id);
      await this.shapeLibraries.update(
        files,
        intent.definition,
        intent.expected,
      );
      return;
    }
    if (
      intent.type === 'setUiPreferences' ||
      intent.type === 'setLegendVisibility'
    ) {
      const configuration = vscode.workspace.getConfiguration(
        'bordje',
        document.text.uri,
      );
      await configuration.update(
        'showLegend',
        intent.type === 'setLegendVisibility'
          ? intent.visible
          : intent.showLegend,
        vscode.ConfigurationTarget.Global,
      );
      if (intent.type === 'setUiPreferences')
        await configuration.update(
          'bundleConnections',
          intent.bundleConnections,
          vscode.ConfigurationTarget.Global,
        );
      return;
    }
    if (intent.type === 'setHotkeys') {
      await saveHotkeys(document.text.uri, intent.hotkeys, intent.expected);
      return;
    }
    if (intent.type === 'setGridWidth') {
      await vscode.workspace
        .getConfiguration('bordje', document.text.uri)
        .update('gridWidth', intent.width, vscode.ConfigurationTarget.Global);
      return;
    }
    if (intent.type === 'setToolbar') {
      const library = await this.shapeLibraries.state(files);
      invariant(
        intent.items.every(
          (id) =>
            !id.startsWith('custom:') ||
            library.shapes.some((shape) => shape.id === id),
        ),
        'Toolbar references a missing shape.',
      );
      await vscode.workspace
        .getConfiguration('bordje')
        .update(
          'toolbarShapes',
          intent.items,
          vscode.ConfigurationTarget.Global,
        );
      return;
    }
    if (intent.type === 'undoAiEdit')
      throw new Error('Use the AI edit handler.');
    if (
      intent.type === 'createTemplate' ||
      intent.type === 'assignTemplate' ||
      intent.type === 'saveTemplate' ||
      intent.type === 'updateTemplate' ||
      intent.type === 'detachTemplate' ||
      intent.type === 'renameTemplate' ||
      intent.type === 'deleteTemplate' ||
      intent.type === 'placeTemplate'
    ) {
      const { catalog } = await this.legends.read(files, document);
      return applyTemplateIntent(
        document,
        revision,
        catalog,
        intent,
        async (shape) => {
          await this.shapeLibraries.ensure(files, shape);
        },
      );
    }
    if (intent.type === 'copyLegend') {
      await this.legends.copy(files, document);
      return;
    }
    if (intent.type === 'organizeLegend') {
      const state = await this.legends.read(files, document);
      invariant(
        state.revision === intent.legendRevision,
        'The Legend changed. Try again.',
      );
      const available = legendEntries(board, state.catalog);
      const ordered = orderEntries(intent.rows);
      invariant(
        ordered.length === available.size &&
          ordered.every((entry) => available.has(entry)),
        'The Legend entries changed. Try again.',
      );
      await document.replace(revision, { ...board, legendOrder: intent.rows });
      return;
    }
    if (
      intent.type === 'createLegendType' ||
      intent.type === 'convertLegendType'
    ) {
      const state = await this.legends.read(files, document);
      invariant(
        state.revision === intent.legendRevision,
        'The Legend changed. Try again.',
      );
      if (intent.type === 'convertLegendType')
        await this.shapeLibraries.ensure(files, intent.shape);
      const next =
        intent.type === 'convertLegendType'
          ? convertLegendType(
              board,
              state.catalog,
              intent.entry,
              intent.shape,
              randomUUID,
            )
          : createLegendType(board, state.catalog, intent.sourceId, randomUUID);
      await document.replace(revision, next);
      return;
    }
    if (intent.type === 'pasteLegend') {
      const catalog = parseCatalog(await vscode.env.clipboard.readText());
      document.requireRevision(revision);
      for (const type of catalog.types)
        await this.shapeLibraries.ensure(files, type.style.shape);
      document.requireRevision(revision);
      await this.legends.update(
        files,
        intent.legendRevision,
        { paste: catalog },
        document,
      );
      return;
    }
    if (intent.type === 'compactToBoard') {
      const { catalog } = await this.legends.read(files, document);
      const selected = allObjects(board).filter((node) =>
        intent.ids.includes(node.id),
      );
      invariant(selected.length, 'Select objects to compact.');
      const name =
        selected.length === 1
          ? selected[0].text.trim() || 'Selection'
          : 'Selection';
      const filename =
        name
          .replace(/[\\/:*?"<>|]/g, '-')
          .split('')
          .map((character) => (character.charCodeAt(0) < 32 ? '-' : character))
          .join('')
          .replace(/[. ]+$/g, '')
          .slice(0, 150) || 'Selection';
      const target = await vscode.window.showSaveDialog({
        title: 'Compact selection to new board',
        defaultUri: vscode.Uri.file(
          path.join(
            path.dirname(document.text.uri.fsPath),
            `${filename}.bordje.json`,
          ),
        ),
        filters: { Bordje: ['bordje.json'] },
      });
      if (!target) return;
      invariant(
        target.scheme === 'file' && target.path.endsWith('.bordje.json'),
        'Choose a local .bordje.json file.',
      );
      const result = await compactToBoard(
        document,
        revision,
        files,
        catalog,
        intent.ids,
        files.relative(target.fsPath),
      );
      return [result];
    }
    if (
      intent.type === 'setObjectTypeLabel' ||
      intent.type === 'saveObjectLabel'
    ) {
      const state = await this.legends.read(files, document);
      document.requireRevision(revision);
      invariant(
        state.revision === intent.legendRevision,
        'The Legend changed. Try again.',
      );
      const current = parseBoard(document.text.getText());
      await document.replace(
        revision,
        intent.type === 'setObjectTypeLabel'
          ? setObjectTypeLabel(current, state.catalog, intent.id, intent.label)
          : saveObjectLabel(
              current,
              state.catalog,
              intent.id,
              intent.label,
              randomUUID,
            ),
      );
      return;
    }
    if (intent.type === 'createObjectType') {
      await this.legends.createObject(
        files,
        intent.legendRevision,
        intent.id,
        intent.name,
        document,
      );
      return;
    }
    if (intent.type === 'saveObjectType') {
      await this.legends.saveObject(
        files,
        intent.legendRevision,
        intent.id,
        document,
      );
      return;
    }
    if (intent.type === 'saveType' || intent.type === 'removeLegendEntries') {
      if (intent.type === 'saveType')
        await this.shapeLibraries.ensure(files, intent.definition.style.shape);
      await this.legends.update(
        files,
        intent.legendRevision,
        intent.type === 'saveType'
          ? { type: intent.definition, previousTypeId: intent.previousTypeId }
          : { removeEntries: intent.entries },
        document,
      );
      return;
    }
    if (intent.type === 'editSelection') {
      if (intent.edit.type === 'assignGroupType') {
        await document.replace(
          revision,
          assignGroupTypeSelection(board, intent.ids, intent.edit.templateId),
        );
        return;
      }
      const { catalog } = await this.legends.state(files, document);
      const operations = selectionOperations(
        board,
        catalog,
        intent.ids,
        intent.edit,
      );
      if (intent.edit.type === 'updateVisual' && intent.edit.changes.shape)
        await this.shapeLibraries.ensure(files, intent.edit.changes.shape);
      await document.applyAll(revision, operations);
      return;
    }
    if (intent.type === 'addTypedObject' || intent.type === 'assignType') {
      const { catalog } = await this.legends.read(files, document);
      return applyTypeIntent(document, revision, catalog, intent);
    }
    if (intent.type === 'operation') {
      const op = intent.operation;
      const shape =
        op.type === 'addObject' ||
        op.type === 'addLinkedObject' ||
        op.type === 'addSiblingObject'
          ? op.visual.shape
          : op.type === 'updateVisual'
            ? op.changes.shape
            : undefined;
      if (shape) await this.shapeLibraries.ensure(files, shape);
      if (
        (intent.operation.type === 'addLinkedObject' ||
          intent.operation.type === 'addSiblingObject') &&
        intent.operation.node.typeId !== undefined
      ) {
        const typeId = intent.operation.node.typeId;
        const { catalog } = await this.legends.read(files, document);
        invariant(
          catalog.types.some((type) => type.id === typeId),
          'This type is missing from the board legend.',
        );
      }
      await document.apply(revision, intent.operation);
      return intent.operation.type === 'createGroup'
        ? intent.operation.groupId
        : undefined;
    }
    if (intent.type === 'dropFiles')
      return dropFiles(document, revision, files, intent);
    if (intent.type === 'linkFile') {
      const objects = allObjects(board);
      const targets = intent.ids.map((id) => {
        const target = objects.find((item) => item.id === id);
        invariant(target, 'Object no longer exists.');
        return target;
      });
      const choices = await vscode.window.showOpenDialog({
        title: 'Link existing workspace file',
        canSelectMany: false,
        defaultUri: vscode.Uri.file(files.root),
        canSelectFiles: true,
        canSelectFolders: false,
      });
      if (!choices?.length) return;
      invariant(choices[0].scheme === 'file', 'Select a local file.');
      const relative = files.relative(choices[0].fsPath);
      await files.requireFile(relative);
      await document.applyAll(
        revision,
        targets.map((target) => ({
          type: 'setFile',
          id: target.id,
          file: relative,
        })),
      );
      return;
    }
    const node = allObjects(board).find((item) => item.id === intent.id);
    invariant(node, 'Object no longer exists.');
    if (intent.type === 'openWebLink') {
      invariant(node.url, 'Object has no web link.');
      const uri = vscode.Uri.parse(node.url);
      invariant(
        uri.scheme === 'http' || uri.scheme === 'https',
        'Unsupported web link.',
      );
      await vscode.env.openExternal(uri);
      return;
    }
    if (intent.type === 'openFile') {
      invariant(node.file, 'Object has no file link.');
      await openLinkedFile(
        vscode.Uri.file(await files.requireFile(node.file)),
        node.fileTarget,
      );
      return;
    }
    if (intent.type === 'unlinkFile') {
      await document.apply(revision, { type: 'setFile', id: node.id });
      return;
    }
    return;
  }

  private async planningLegend(session: Session): Promise<LegendState> {
    const board = parseBoard(session.document.text.getText());
    if (board.legend !== undefined) {
      try {
        const text = JSON.stringify(board.legend);
        return {
          catalog: parseCatalog(text),
          revision: createHash('sha256').update(text).digest('hex'),
        };
      } catch (error) {
        return {
          catalog: emptyCatalog(),
          revision: 'invalid',
          error: `Board legend: ${errorText(error)}`,
        };
      }
    }
    return this.legends.state(this.workspaceFiles(session.document.text.uri));
  }

  async ensureBridge(): Promise<void> {
    invariant(
      vscode.workspace.isTrusted && !vscode.env.remoteName,
      'The AI connection requires a trusted local desktop workspace.',
    );
    const roots = (vscode.workspace.workspaceFolders ?? [])
      .filter((folder) => folder.uri.scheme === 'file')
      .map((folder) => folder.uri.fsPath);
    invariant(roots.length > 0, 'Open a local workspace first.');
    await this.bridge.start(roots);
  }

  private async boardTool(
    root: string,
    tool: string,
    args: unknown,
  ): Promise<unknown> {
    invariant(
      vscode.workspace.isTrusted && !vscode.env.remoteName,
      'Trust the local workspace before connecting an AI client.',
    );
    if (tool === 'create_empty_board') {
      const folders = await Promise.all(
        (vscode.workspace.workspaceFolders ?? [])
          .filter((folder) => folder.uri.scheme === 'file')
          .map(async (folder) => ({
            folder,
            real: await realpath(folder.uri.fsPath),
          })),
      );
      const folder = folders.find((entry) => entry.real === root)?.folder;
      invariant(
        folder,
        'The configured workspace folder is no longer open. Reconnect Bordje.',
      );
      const created = await createEmptyBoard(
        new WorkspaceFiles(folder.uri.fsPath),
        args,
      );
      const uri = vscode.Uri.joinPath(folder.uri, created.path);
      try {
        await vscode.commands.executeCommand('vscode.openWith', uri, viewType);
      } catch (error) {
        throw new AiToolError(
          'board_open_failed',
          'The board file was created, but its canvas could not be opened.',
          'Open the returned path in Bordje and call list_boards. Do not retry creation at the same path.',
          { path: created.path, reason: errorText(error) },
        );
      }
      const session = this.sessions.get(uri.toString());
      if (!session?.aiEdits)
        throw new AiToolError(
          'board_open_failed',
          'The board was created but its connected canvas is unavailable.',
          'Open the returned path in Bordje and call list_boards; do not recreate the file.',
          { path: created.path },
        );
      const legend = await session.aiEdits.readLegend();
      return {
        ...created,
        boardHandle: session.handle,
        revision: legend.revision,
        legendRevision: legend.legendRevision,
      };
    }
    const sessions: Session[] = [];
    for (const session of this.sessions.values()) {
      const folder = this.boardFolder(session.document.text.uri);
      if (
        folder?.uri.scheme === 'file' &&
        (await realpath(folder.uri.fsPath)) === root
      )
        sessions.push(session);
    }
    if (tool === 'list_boards')
      return {
        boards: sessions.map((session) => ({
          boardHandle: session.handle,
          name: (() => {
            try {
              return parseBoard(session.document.text.getText()).name;
            } catch {
              return '(invalid board)';
            }
          })(),
          path:
            session.document.text.uri.scheme === 'bordje-cloud'
              ? session.document.text.uri.toString()
              : path.relative(root, session.document.text.uri.fsPath),
        })),
      };
    const input = toolArgs(args);
    const session = sessions.find(
      (session) => session.handle === input.boardHandle,
    );
    invariant(
      session?.aiEdits,
      'This board is closed or belongs to another window/workspace. Run list_boards again.',
    );
    if (tool === 'read_board') return session.aiEdits.read();
    if (tool === 'read_board_section') return session.aiEdits.read(args);
    if (tool === 'read_legend') {
      readLegendInputSchema.parse(args);
      return session.aiEdits.readLegend();
    }
    if (tool === 'replace_legend' || tool === 'apply_edits')
      invariant(
        !this.isReadOnly(session.document.text.uri),
        'This board is view only.',
      );
    if (tool === 'replace_legend')
      return session.aiEdits.replaceLegend(args, async (catalog) => {
        const custom = catalog.types.filter((type) =>
          type.style.shape.startsWith('custom:'),
        );
        if (!custom.length) return;
        const library = await this.shapeLibraries.state(
          this.workspaceFiles(session.document.text.uri),
        );
        for (const type of custom)
          if (!library.shapes.some((shape) => shape.id === type.style.shape))
            throw new AiToolError(
              'missing_shape',
              'A Legend type refers to an unavailable custom shape.',
              'Choose a built-in shape or import this custom shape through Bordje before retrying.',
              { typeId: type.id, shape: type.style.shape },
            );
      });
    if (tool === 'inspect_placement') return session.aiEdits.inspect(args);
    if (tool === 'view_board') {
      const request = await session.aiEdits.imagePlan(args);
      const panel = [...session.views].find((view) => view.visible);
      if (!panel)
        throw new AiToolError(
          'canvas_not_visible',
          'The board canvas must be visible to inspect its rendering.',
          'Show this board in VS Code, wait for it to render, then retry only if visual feedback is needed.',
        );
      await this.publish(session, panel);
      const data = await this.images.capture(
        panel,
        request.revision,
        request.plan,
      );
      await session.aiEdits.imagePlan(args);
      return {
        revision: request.revision,
        legendRevision: request.legendRevision,
        ...request.plan,
        mimeType: 'image/png',
        data,
      };
    }
    if (tool === 'apply_edits') {
      const edit = await session.aiEdits.apply(args);
      return aiEditReceipt(edit);
    }
    throw new Error('Unknown Bordje tool.');
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('hex');
    const script = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview.js'),
    );
    const style = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview.css'),
    );
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${webview.cspSource} 'unsafe-inline'; img-src ${webview.cspSource} data: https:; font-src ${webview.cspSource};"><link rel="stylesheet" href="${style}"><title>Bordje</title></head><body><div id="root"></div><script nonce="${nonce}" src="${script}"></script></body></html>`;
  }
}

export function readGridWidth(resource: vscode.Uri): number {
  const width = vscode.workspace
    .getConfiguration('bordje', resource)
    .get<unknown>('gridWidth', 20);
  return typeof width === 'number' &&
    Number.isInteger(width) &&
    width >= 1 &&
    width <= 200
    ? width
    : 20;
}

export function readUiPreferences(resource: vscode.Uri): {
  showLegend: boolean;
  bundleConnections: boolean;
} {
  const configuration = vscode.workspace.getConfiguration('bordje', resource);
  return {
    showLegend: configuration.get<unknown>('showLegend') !== false,
    bundleConnections:
      configuration.get<unknown>('bundleConnections') !== false,
  };
}
