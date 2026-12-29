import { saveBoardImage } from './images/image-export';
import { readHotkeys, saveHotkeys } from './hotkeys';
import { compactToBoard } from './compact-board';
import { setObjectTypeLabel, saveObjectLabel } from '../board/legend/types';
import { imageAssetsDirectory, isImageAssetPath } from '../board/images/assets';
import {
  ImageAssetCache,
  ImageImports,
  imageAssetsWithSignature,
} from './images/image-assets';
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
import { watch, type FSWatcher } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { applyLayout } from './layout';
import { randomUUID, randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  allObjects,
  createBoard,
  invariant,
  serializeBoard,
  type Board,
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

interface PreparedState {
  revision: number;
  generation: number;
  syntaxColours: import('../board/rendering/colours').SyntaxPaletteValues;
  syntaxSignature: string;
  boardName?: string;
  stateSignature: string;
  imageAssetsSignature?: string;
  shapeLibrarySignature?: string;
  aiEditSignature: string;
  aiEdit?: import('../board/ai/ai-edits').AiEditSummary;
  stateBase?: Omit<
    Extract<HostMessage, { type: 'state' }>,
    'imageAssets' | 'shapeLibrary'
  >;
  imageAssets?: import('../board/images/assets').ImageAssetsState;
  shapeLibrary?: import('../board/rendering/shapes').ShapeLibrary;
  invalid?: Extract<HostMessage, { type: 'invalid' }>;
}

interface DeliveredState {
  syntaxSignature: string;
  stateSignature?: string;
  imageAssetsSignature?: string;
  shapeLibrarySignature?: string;
  aiEditSignature?: string;
}

interface PublishOptions {
  forceState?: boolean;
  resetPanel?: boolean;
  refreshExternal?: boolean;
}

interface Session {
  paletteAliases: Map<string, PaletteId>;
  paletteSignature?: string;
  document: BoardDocument;
  views: Set<vscode.WebviewPanel>;
  seen: Set<string>;
  generation: number;
  referencedFiles: Set<string>;
  referencedImages: Set<string>;
  prepared?: PreparedState;
  inflight?: {
    revision: number;
    generation: number;
    promise: Promise<PreparedState>;
  };
  aiEdits?: BoardAiEdits;
  handle?: string;
}

const broadcastIntents = new Set<Intent['type']>([
  'saveType',
  'saveObjectType',
  'createObjectType',
  'removeLegendEntries',
  'importSvg',
  'saveShape',
  'setToolbar',
  'setGridWidth',
  'setHotkeys',
  'setUiPreferences',
  'setLegendVisibility',
]);

const mutationIntents = new Set<Intent['type']>([
  'operation',
  'editSelection',
  'cleanLayout',
]);

const maxDirectoryWatchers = 64;

export class BoardEditor
  implements vscode.CustomTextEditorProvider, vscode.Disposable
{
  private readonly imageImports: ImageImports;
  private readonly imageAssetCache = new ImageAssetCache();
  private readonly images = new BoardImages();
  private readonly sessions = new Map<string, Session>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly directoryWatchers = new Map<string, FSWatcher>();
  private onDirectoryEvent: (
    dir: string,
    eventType: string,
    filename: string | null,
  ) => void = () => {};
  private readonly publications = new WeakMap<vscode.WebviewPanel, number>();
  private readonly delivered = new WeakMap<
    vscode.WebviewPanel,
    DeliveredState
  >();
  private readonly workspaceFileCache = new Map<string, WorkspaceFiles>();
  private readonly missingCache = new Map<string, boolean>();
  private readonly legends = new ProjectLegends();
  private readonly shapeLibraries: ShapeLibraries;
  private readonly syntaxColours = new SyntaxColours();
  readonly bridge: LocalBridge;
  readonly metrics = {
    prepares: 0,
    messages: 0,
    stateMessages: 0,
    missingChecks: 0,
  };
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
    const raw =
      uri.scheme === 'bordje-cloud'
        ? (this.boardFolder(uri)?.uri.fsPath ?? '')
        : workspaceFiles(uri).root;
    let cached = this.workspaceFileCache.get(raw);
    if (!cached) {
      cached = new WorkspaceFiles(raw);
      this.workspaceFileCache.set(raw, cached);
    }
    return cached;
  }
  private clearMissingCache(root?: string): void {
    if (root === undefined) {
      this.missingCache.clear();
      return;
    }
    const prefix = `${root}\0`;
    for (const key of this.missingCache.keys()) {
      if (key.startsWith(prefix)) this.missingCache.delete(key);
    }
  }
  private bumpAllSessions(): void {
    for (const session of this.sessions.values()) {
      session.generation++;
      session.prepared = undefined;
    }
  }
  private bumpSession(session: Session): void {
    session.generation++;
    session.prepared = undefined;
  }
  private fileMatchesSession(session: Session, uri: vscode.Uri): boolean {
    if (uri.scheme !== 'file') return false;
    const files = this.workspaceFiles(session.document.text.uri);
    if (!files.root) return false;
    let relative: string;
    try {
      relative = files.relative(uri.fsPath);
    } catch {
      return false;
    }
    const prefix = `${relative}/`;
    for (const ref of session.referencedFiles) {
      if (ref === relative || ref.startsWith(prefix)) return true;
    }
    return false;
  }
  refreshCloud(uri: vscode.Uri) {
    const session = this.sessions.get(uri.toString());
    if (session) {
      this.bumpSession(session);
      this.broadcast(session);
    }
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
    const next = live.history.reverse(doc.read(), undo);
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
          if (event.reason !== undefined && session.aiEdits) {
            session.aiEdits.current = undefined;
            this.bumpSession(session);
          }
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
        const base = path.basename(event.document.uri.fsPath);
        if (base === legendFilename) {
          this.legends.invalidate();
          this.bumpAllSessions();
          for (const current of this.sessions.values()) this.broadcast(current);
        } else if (base === shapesFilename) {
          this.shapeLibraries.invalidate();
          this.bumpAllSessions();
          for (const current of this.sessions.values()) this.broadcast(current);
        }
      }),
    );
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const pendingSessions = new Set<Session>();
    const scheduleUpdate = (targets?: Iterable<Session>): void => {
      if (targets) {
        for (const session of targets) pendingSessions.add(session);
      } else {
        for (const session of this.sessions.values())
          pendingSessions.add(session);
      }
      if (!pendingSessions.size) return;
      if (refresh) clearTimeout(refresh);
      refresh = setTimeout(() => {
        const list = [...pendingSessions];
        pendingSessions.clear();
        for (const session of list) {
          if (session.views.size) this.broadcast(session);
        }
      }, 150);
    };
    const handleFileEvent = (uri: vscode.Uri, forceMissing: boolean): void => {
      const base = path.basename(uri.fsPath);
      const isLegend = base === legendFilename;
      const isShapes = base === shapesFilename;
      const isImage = uri.path.includes('/bordje.assets');
      if (isLegend) this.legends.invalidate();
      if (isShapes) this.shapeLibraries.invalidate();
      if (isImage) {
        let deletedSingle = false;
        if (uri.scheme === 'file') {
          const folder = vscode.workspace.getWorkspaceFolder(uri);
          if (folder?.uri.scheme === 'file') {
            const rel = path
              .relative(folder.uri.fsPath, uri.fsPath)
              .split(path.sep)
              .join('/');
            if (isImageAssetPath(rel)) {
              this.imageAssetCache.delete(`${folder.uri.fsPath}\0${rel}`);
              deletedSingle = true;
            }
          }
        }
        if (!deletedSingle) this.imageAssetCache.invalidate();
      }
      if (isLegend || isShapes || isImage) {
        if (forceMissing) {
          this.clearMissingCache();
          for (const files of this.workspaceFileCache.values())
            files.invalidate();
        }
        this.bumpAllSessions();
        scheduleUpdate();
        return;
      }
      if (!forceMissing) return;
      const affected: Session[] = [];
      for (const session of this.sessions.values()) {
        if (this.fileMatchesSession(session, uri)) {
          this.bumpSession(session);
          affected.push(session);
        }
      }
      if (affected.length) {
        this.clearMissingCache();
        for (const files of this.workspaceFileCache.values())
          files.invalidate();
        scheduleUpdate(affected);
      }
    };
    this.onDirectoryEvent = (dir, eventType, filename) => {
      if (filename) {
        const target = vscode.Uri.file(path.join(dir, filename));
        handleFileEvent(target, eventType === 'rename');
        return;
      }
      const isImageDir = dir.includes('bordje.assets');
      if (isImageDir) this.imageAssetCache.invalidate();
      const affected: Session[] = [];
      for (const session of this.sessions.values()) {
        const root = this.workspaceFiles(session.document.text.uri).root;
        if (!root) continue;
        if (root === dir) {
          this.legends.invalidate(root);
          this.shapeLibraries.invalidate(root);
        }
        if (dir === root || dir.startsWith(root + path.sep)) {
          this.clearMissingCache(root);
          this.workspaceFileCache.get(root)?.invalidate();
          this.bumpSession(session);
          affected.push(session);
        }
      }
      if (affected.length) scheduleUpdate(affected);
    };
    this.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('bordje')) {
          this.shapeLibraries.invalidate();
          this.bumpAllSessions();
          scheduleUpdate();
        }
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
          this.bumpAllSessions();
          scheduleUpdate();
        }
      }),
      vscode.window.onDidChangeActiveColorTheme(() => {
        this.syntaxColours.invalidate();
        this.bumpAllSessions();
        scheduleUpdate();
      }),
      vscode.extensions.onDidChange(() => {
        this.syntaxColours.invalidate();
        this.bumpAllSessions();
        scheduleUpdate();
      }),
      watcher,
      watcher.onDidCreate((uri) => handleFileEvent(uri, true)),
      watcher.onDidDelete((uri) => handleFileEvent(uri, true)),
      watcher.onDidChange((uri) => handleFileEvent(uri, false)),
      new vscode.Disposable(() => {
        if (refresh) clearTimeout(refresh);
        pendingSessions.clear();
      }),
    );
  }

  private syncDirectoryWatchers(): void {
    const desired = new Set<string>();
    for (const session of this.sessions.values()) {
      const root = this.workspaceFiles(session.document.text.uri).root;
      if (!root) continue;
      desired.add(root);
      if (session.referencedImages.size > 0) {
        desired.add(path.join(root, imageAssetsDirectory));
      }
      for (const relative of session.referencedFiles) {
        desired.add(path.dirname(path.resolve(root, relative)));
      }
    }
    for (const [dir, watcher] of this.directoryWatchers) {
      if (!desired.has(dir)) {
        watcher.close();
        this.directoryWatchers.delete(dir);
      }
    }
    for (const dir of desired) {
      if (this.directoryWatchers.size >= maxDirectoryWatchers) break;
      if (this.directoryWatchers.has(dir)) continue;
      try {
        const watcher = watch(
          dir,
          { persistent: false },
          (eventType, filename) => {
            this.onDirectoryEvent(
              dir,
              eventType,
              filename ? String(filename) : null,
            );
          },
        );
        watcher.on('error', () => {
          watcher.close();
          if (this.directoryWatchers.get(dir) === watcher)
            this.directoryWatchers.delete(dir);
        });
        this.directoryWatchers.set(dir, watcher);
      } catch {
        // Directory may not exist yet or watch limits may be reached.
      }
    }
  }

  dispose(): void {
    this.images.dispose();
    this.imageImports.dispose();
    for (const watcher of this.directoryWatchers.values()) watcher.close();
    this.directoryWatchers.clear();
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
        generation: 0,
        referencedFiles: new Set(),
        referencedImages: new Set(),
      };
      this.sessions.set(key, session);
    }
    if (!session.aiEdits) {
      session.handle = `${this.bridge.id}:${randomUUID()}`;
      session.aiEdits = new BoardAiEdits(
        session.document,
        () => this.planningLegend(session!),
        () => {
          this.bumpSession(session!);
          this.broadcast(session!);
        },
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
      if (panel.visible)
        void this.publish(current, panel, { refreshExternal: true });
    });
    panel.onDidDispose(() => {
      this.images.disposePanel(panel);
      this.imageImports.disposePanel(panel);
      this.delivered.delete(panel);
      receive.dispose();
      visibility.dispose();
      current.views.delete(panel);
      if (!current.views.size) {
        this.sessions.delete(key);
        this.syncDirectoryWatchers();
      }
    });
  }

  private send(panel: vscode.WebviewPanel, message: HostMessage): void {
    this.metrics.messages++;
    if (message.type === 'state') this.metrics.stateMessages++;
    void panel.webview.postMessage(message);
  }
  private broadcast(session: Session, exclude?: vscode.WebviewPanel): void {
    for (const panel of session.views)
      if (panel !== exclude) void this.publish(session, panel);
  }

  private prepareState(
    session: Session,
    revision: number,
    generation: number,
  ): Promise<PreparedState> {
    if (
      session.prepared?.revision === revision &&
      session.prepared.generation === generation
    )
      return Promise.resolve(session.prepared);
    if (
      session.inflight?.revision === revision &&
      session.inflight.generation === generation
    )
      return session.inflight.promise;
    const promise = (async (): Promise<PreparedState> => {
      this.metrics.prepares++;
      const text = session.document.text;
      const colours = await this.syntaxColours.read();
      const syntaxSignature = JSON.stringify(colours);
      const aiEdit = session.aiEdits?.current
        ? aiEditSummary(session.aiEdits.current)
        : undefined;
      const aiEditSignature = aiEdit
        ? `${aiEdit.id}:${aiEdit.resultingRevision}`
        : '';
      let prepared: PreparedState;
      try {
        const board = session.document.read();
        const files = this.workspaceFiles(text.uri);
        const objects = allObjects(board);
        const linkedNodes = objects.filter((node) => node.file !== undefined);
        const uniqueFiles = new Set(linkedNodes.map((node) => node.file!));
        session.referencedFiles = uniqueFiles;
        session.referencedImages = new Set(
          objects.flatMap((node) =>
            isImageAssetPath(node.image) ? [node.image] : [],
          ),
        );
        this.syncDirectoryWatchers();
        const missingByFile = new Map<string, boolean>();
        await Promise.all(
          [...uniqueFiles].map(async (relative) => {
            const key = `${files.root}\0${relative}`;
            let isMissing = this.missingCache.get(key);
            if (isMissing === undefined) {
              this.metrics.missingChecks++;
              isMissing = await files.missing(relative);
              this.missingCache.set(key, isMissing);
            }
            missingByFile.set(relative, isMissing);
          }),
        );
        const missing = linkedNodes
          .filter((node) => missingByFile.get(node.file!))
          .map((node) => node.id);
        const legend = await this.planningLegend(session);
        const readOnly = this.isReadOnly(text.uri);
        const live = !!this.cloudBoard?.(text.uri)?.live;
        const shapeLibrary = await this.shapeLibraries.state(files);
        const shapeLibrarySignature = JSON.stringify(shapeLibrary);
        const { state: imageAssets, signature: imageAssetsSignature } =
          await imageAssetsWithSignature(
            files,
            board,
            undefined,
            this.imageAssetCache,
          );
        const uiPreferences = readUiPreferences(text.uri);
        const gridWidth = readGridWidth(text.uri);
        const hotkeys = readHotkeys(text.uri);
        const stateSignature = JSON.stringify([
          'state',
          revision,
          missing,
          legend.revision,
          legend.error ?? '',
          readOnly,
          live,
          shapeLibrarySignature,
          imageAssetsSignature,
          uiPreferences.showLegend,
          uiPreferences.bundleConnections,
          gridWidth,
          hotkeys,
        ]);
        prepared = {
          revision,
          generation,
          syntaxColours: colours,
          syntaxSignature,
          boardName: board.name,
          stateSignature,
          imageAssetsSignature,
          shapeLibrarySignature,
          aiEditSignature,
          aiEdit,
          stateBase: {
            type: 'state',
            revision,
            board,
            missing,
            legend,
            readOnly,
            live,
            uiPreferences,
            gridWidth,
            hotkeys,
          },
          imageAssets,
          shapeLibrary,
        };
      } catch (error) {
        const message = errorText(error);
        prepared = {
          revision,
          generation,
          syntaxColours: colours,
          syntaxSignature,
          stateSignature: `invalid:${revision}:${message}`,
          aiEditSignature,
          aiEdit,
          invalid: { type: 'invalid', revision, error: message },
        };
      }
      if (
        !text.isClosed &&
        text.version === revision &&
        session.generation === generation
      )
        session.prepared = prepared;
      return prepared;
    })();
    session.inflight = { revision, generation, promise };
    void promise.finally(() => {
      if (session.inflight?.promise === promise) session.inflight = undefined;
    });
    return promise;
  }

  private async publish(
    session: Session,
    panel: vscode.WebviewPanel,
    options?: PublishOptions,
  ): Promise<void> {
    if (options?.resetPanel) this.delivered.delete(panel);
    if (
      options?.refreshExternal &&
      session.inflight?.revision !== session.document.text.version
    ) {
      const files = this.workspaceFiles(session.document.text.uri);
      this.clearMissingCache(files.root);
      this.bumpSession(session);
    }
    const publication = (this.publications.get(panel) ?? 0) + 1;
    this.publications.set(panel, publication);
    const text = session.document.text;
    const revision = text.version;
    const generation = session.generation;
    const prepared = await this.prepareState(session, revision, generation);
    if (
      text.isClosed ||
      text.version !== revision ||
      !session.views.has(panel) ||
      this.publications.get(panel) !== publication
    )
      return;
    if (text.uri.scheme === 'bordje-cloud' && prepared.boardName !== undefined)
      panel.title = '☁ ' + prepared.boardName;
    const previous = this.delivered.get(panel);
    const nextDelivered: DeliveredState = {
      syntaxSignature: prepared.syntaxSignature,
      stateSignature: previous?.stateSignature,
      imageAssetsSignature: previous?.imageAssetsSignature,
      shapeLibrarySignature: previous?.shapeLibrarySignature,
      aiEditSignature: previous?.aiEditSignature,
    };
    if (!previous || previous.syntaxSignature !== prepared.syntaxSignature) {
      this.send(panel, {
        type: 'syntaxColours',
        colours: prepared.syntaxColours,
      });
    }
    if (
      options?.forceState ||
      !previous ||
      previous.stateSignature !== prepared.stateSignature
    ) {
      if (prepared.invalid) {
        this.send(panel, prepared.invalid);
        nextDelivered.imageAssetsSignature = undefined;
        nextDelivered.shapeLibrarySignature = undefined;
      } else if (prepared.stateBase) {
        const includeImages =
          !previous ||
          previous.imageAssetsSignature !== prepared.imageAssetsSignature;
        const includeShapes =
          !previous ||
          previous.shapeLibrarySignature !== prepared.shapeLibrarySignature;
        const message: Extract<HostMessage, { type: 'state' }> = {
          ...prepared.stateBase,
          ...(includeImages ? { imageAssets: prepared.imageAssets } : {}),
          ...(includeShapes ? { shapeLibrary: prepared.shapeLibrary } : {}),
        };
        this.send(panel, message);
        nextDelivered.imageAssetsSignature = prepared.imageAssetsSignature;
        nextDelivered.shapeLibrarySignature = prepared.shapeLibrarySignature;
      }
      nextDelivered.stateSignature = prepared.stateSignature;
    }
    if (!previous || previous.aiEditSignature !== prepared.aiEditSignature) {
      this.send(panel, { type: 'aiEdit', edit: prepared.aiEdit });
      nextDelivered.aiEditSignature = prepared.aiEditSignature;
    }
    this.delivered.set(panel, nextDelivered);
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
          const board = document.read();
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
      await this.publish(session, panel, {
        resetPanel: true,
        refreshExternal: true,
      });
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
      await this.publish(session, panel, { forceState: true });
      this.send(panel, {
        type: 'result',
        operationId: message.operationId,
        error: 'This board is view only.',
      });
      return;
    }
    // Replayed operation IDs never repeat filesystem side effects.
    if (session.seen.has(message.operationId)) {
      await this.publish(session, panel, { forceState: true });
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
      await this.publish(session, panel, { forceState: !!error });
      this.send(panel, {
        type: 'result',
        operationId: message.operationId,
        error,
      });
      return;
    }
    const intent = message.intent;
    await session.document.run(async () => {
      let result: Extract<HostMessage, { type: 'result' }>;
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
      if (intent.type === 'openFile' && result.error) {
        this.clearMissingCache(
          this.workspaceFiles(session.document.text.uri).root,
        );
        this.bumpSession(session);
      }
      const shouldBroadcast = broadcastIntents.has(intent.type);
      if (shouldBroadcast) {
        if (intent.type === 'setToolbar') this.shapeLibraries.invalidate();
        this.bumpAllSessions();
      }
      const forceState =
        !!result.error ||
        (session.document.text.version === message.revision &&
          mutationIntents.has(intent.type));
      await this.publish(session, panel, { forceState });
      if (shouldBroadcast) {
        this.broadcast(session, panel);
        for (const current of this.sessions.values()) {
          if (current !== session) this.broadcast(current);
        }
      }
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
          ...document.read(),
          name,
        });
      } else await document.rename(revision, files, intent.name);
      return;
    }
    let cachedBoard: Board | undefined;
    const readBoard = () => (cachedBoard ??= document.read());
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
      const available = legendEntries(readBoard(), state.catalog);
      const ordered = orderEntries(intent.rows);
      invariant(
        ordered.length === available.size &&
          ordered.every((entry) => available.has(entry)),
        'The Legend entries changed. Try again.',
      );
      await document.replace(revision, {
        ...readBoard(),
        legendOrder: intent.rows,
      });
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
              readBoard(),
              state.catalog,
              intent.entry,
              intent.shape,
              randomUUID,
            )
          : createLegendType(
              readBoard(),
              state.catalog,
              intent.sourceId,
              randomUUID,
            );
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
      const selected = allObjects(readBoard()).filter((node) =>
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
      const current = document.read();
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
      const board = readBoard();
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
      const objects = allObjects(readBoard());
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
    const node = allObjects(readBoard()).find((item) => item.id === intent.id);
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
    return this.legends.state(
      this.workspaceFiles(session.document.text.uri),
      session.document,
    );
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
              return session.document.read().name;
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
