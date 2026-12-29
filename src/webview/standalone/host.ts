import {
  allObjects,
  createBoard,
  equalJson,
  invariant,
  isWebLink,
  parseBoard,
  serializeBoard,
  validateBoard,
  type Board,
} from '../../board/model';
import { resolveGroupTypes } from '../../board/legend/templates';
import { boardContext } from '../../board/ai/context';
import { copySelection, pasteSelection } from '../../board/editing/clipboard';
import {
  editTypes,
  emptyCatalog,
  parseCatalog,
} from '../../board/legend/types';
import {
  type ClientMessage,
  type HostMessage,
  parseClientMessage,
  type Intent,
} from '../../board/protocol/messages';
import { defaultToolbar } from '../../board/rendering/toolbar';
import { defaultUiPreferences } from '../settings/ui-settings';
import { editBoard, type Edit } from './edits';
import { importImage } from './image';
import { hosted, openDraft, writeDraft } from './draft';

const maxHistoryEntries = 50;
const maxHistoryBytes = 32 * 1024 * 1024;
const mutationIntents = new Set<Intent['type']>([
  'operation',
  'editSelection',
  'cleanLayout',
]);
const settingsIntents = new Set<Intent['type']>([
  'setGridWidth',
  'setHotkeys',
  'setToolbar',
  'setLegendVisibility',
  'setUiPreferences',
]);

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map((item) =>
      item === undefined ? null : stripUndefined(item),
    );
  if (typeof value === 'number') return Object.is(value, -0) ? 0 : value;
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = stripUndefined(item);
    }
    return out;
  }
  return value;
}

function normalizeValidatedBoard(candidate: Board): Board {
  const normalized = stripUndefined(candidate);
  validateBoard(normalized);
  return resolveGroupTypes(normalized);
}

function estimateBoardBytes(value: unknown): number {
  if (value === null || value === undefined) return 4;
  switch (typeof value) {
    case 'string':
      return value.length * 2 + 16;
    case 'number':
    case 'boolean':
      return 8;
    case 'object': {
      if (Array.isArray(value)) {
        let total = 24;
        for (let i = 0; i < value.length; i++)
          total += estimateBoardBytes(value[i]);
        return total;
      }
      let total = 32;
      for (const [key, item] of Object.entries(value)) {
        if (item !== undefined)
          total += key.length * 2 + 16 + estimateBoardBytes(item);
      }
      return total;
    }
    default:
      return 8;
  }
}

export function blankBoard() {
  return {
    ...createBoard(crypto.randomUUID(), 'Untitled'),
    legend: emptyCatalog(),
  };
}

interface CloudDocument {
  live?: import('../../board/live').LiveSession;
  save(text: string): void;
  dirty(): boolean;
  readonly readOnly: boolean;
}
interface HistoryEntry {
  board: Board;
  bytes: number;
}
let cloud: CloudDocument | undefined;
let guest: { board: Board; saved: Board; dirty: boolean } | undefined;
export function currentBoard() {
  return board;
}

export function displayCloud(next?: Board, target?: CloudDocument) {
  invariant(
    !pending && !restoring && !writing,
    'Finish the current edit first.',
  );
  if (next && target) {
    const previous = { board, saved, dirty: status().dirty };
    load(next);
    guest ??= previous;
    saved = board;
    cloud = target;
  } else if (guest) {
    load(guest.board);
    saved = guest.saved;
    if (!guest.dirty) draftRevision = revision;
    guest = cloud = undefined;
  } else return;
  clearHistory();
  copied = undefined;
  changed();
}

let board: Board = blankBoard();
let boardText: string | undefined;
let legendText: string | undefined =
  board.legend === undefined ? undefined : JSON.stringify(board.legend);
// Keep replacement confirmation independent of browser autosave.
let saved = board;
let draftRevision = -1;
let db: IDBDatabase | undefined;
let writing = false;
let localOnly = false;
let creating = false;
let startCloud:
  ((text: string) => Promise<CloudDocument | 'local' | undefined>) | undefined;

const diag = {
  serializations: 0,
  parses: 0,
  publishes: 0,
};

function serializeCurrent(): string {
  if (boardText === undefined) {
    diag.serializations++;
    boardText = serializeBoard(board);
  }
  return boardText;
}

export function standaloneDiagnostics() {
  return {
    ...diag,
    pastEntries: past.length,
    futureEntries: future.length,
    historyEntries: past.length + future.length,
    historyBytes,
  };
}

export function setCloudAutosave(start: typeof startCloud) {
  startCloud = start;
}

let warning = '';
let revision = 0;
let legendRevision = 0;
let pending = false;
let copied: { text: string; snapshot: Board; count: number } | undefined;
const past: HistoryEntry[] = [];
const future: HistoryEntry[] = [];
let historyBytes = 0;

function clearFuture() {
  for (const entry of future) historyBytes -= entry.bytes;
  future.length = 0;
  if (historyBytes < 0) historyBytes = 0;
}

function clearHistory() {
  past.length = 0;
  future.length = 0;
  historyBytes = 0;
}

function pushHistory(stack: HistoryEntry[], snapshot: Board, bytes: number) {
  stack.push({ board: snapshot, bytes });
  historyBytes += bytes;
  while (
    stack.length > maxHistoryEntries ||
    (stack.length > 1 && historyBytes > maxHistoryBytes)
  ) {
    const evicted = stack.shift()!;
    historyBytes -= evicted.bytes;
  }
  if (historyBytes < 0) historyBytes = 0;
}

type State = Extract<HostMessage, { type: 'state' }>;
const settings: Pick<
  State,
  'gridWidth' | 'hotkeys' | 'shapeLibrary' | 'uiPreferences'
> = {
  uiPreferences: defaultUiPreferences,
  shapeLibrary: {
    shapes: [],
    toolbar: defaultToolbar(),
  },
};

let restoring = hosted;
export const ready = restoreDraft();

async function restoreDraft() {
  if (!hosted) return;
  try {
    const stored = await openDraft();
    db = stored.db;
    localOnly = stored.localOnly;
    if (stored.text !== undefined) {
      invariant(typeof stored.text === 'string', 'Invalid draft.');
      diag.parses++;
      load(parseBoard(stored.text));
      boardText = stored.text;
      draftRevision = revision;
    }
  } catch {
    warning = db
      ? 'The browser draft is invalid. Bordje opened a blank board.'
      : 'Browser storage is unavailable. Autosave is off.';
  } finally {
    restoring = false;
  }
}

// Keep the canvas and undo history alive while the first cloud revision is created.
// Edits during the POST are coalesced into a single follow-up save.
async function saveEdit(previous: Board, text?: string) {
  if (creating) return;
  if (!cloud && !localOnly && startCloud) {
    const original = {
      board: previous,
      saved,
      dirty: previous !== saved && revision - 1 !== draftRevision,
    };
    const first = board;
    writing = false;
    creating = true;
    const target = await startCloud(text ?? serializeCurrent());
    creating = false;
    if (target === 'local') localOnly = true;
    else if (target) {
      guest = original;
      cloud = target;
      saved = first;
      if (first !== board) target.save(serializeCurrent());
      changed();
      return;
    }
    text = undefined;
  }
  await autosave(text);
}

// Reuse the edit's serialized board where available. New clears the draft.
async function autosave(text?: string | null) {
  if (cloud) return cloud.save(text ?? serializeCurrent());
  if (!db) return;
  const current = revision;
  writing = true;
  try {
    await writeDraft(
      db,
      text === undefined ? serializeCurrent() : text,
      localOnly,
    );
    if (current !== revision) return;
    draftRevision = current;
    warning = '';
  } catch {
    if (current !== revision) return;
    warning = 'Autosave failed. An older draft may open next time.';
  } finally {
    if (current === revision) {
      writing = false;
      changed();
    }
  }
}

export function status() {
  return {
    name: board.name,
    writing: writing || creating,
    localOnly,
    unsavedGuest: guest?.dirty,
    dirty: cloud
      ? cloud.dirty()
      : creating || writing || (board !== saved && revision !== draftRevision),
    pending,
    restoring,
    warning: cloud
      ? ''
      : warning && warning + ' Use Save board to download a copy.',
  };
}

function changed() {
  window.dispatchEvent(new Event('bordje-status'));
}

function send(data: HostMessage) {
  window.dispatchEvent(new MessageEvent('message', { data }));
}

export function liveUpdate(source: CloudDocument, next: Board) {
  if (cloud !== source) return;
  if (pending) {
    window.addEventListener(
      'bordje-status',
      () => liveUpdate(source, source.live?.board ?? next),
      { once: true },
    );
    return;
  }
  if (!equalJson(next, board)) load(next);
  publish();
}
export function livePresence(
  peers: import('../../board/live').Peer[],
  notice?: string,
) {
  send({ type: 'presence', peers, notice });
}
function publish() {
  diag.publishes++;
  send({
    type: 'state',
    revision,
    board,
    missing: [],
    readOnly: cloud?.readOnly ?? false,
    live: !!cloud?.live,
    legend: {
      catalog: board.legend ?? emptyCatalog(),
      revision: String(legendRevision),
    },
    ...settings,
  });
  changed();
}

function load(next: Board) {
  const nextLegendText =
    next.legend === undefined ? undefined : JSON.stringify(next.legend);
  if (nextLegendText !== legendText) {
    if (nextLegendText !== undefined) parseCatalog(nextLegendText);
    legendText = nextLegendText;
    legendRevision++;
  }
  board = next;
  boardText = undefined;
  revision++;
}

export function replaceDocument(next?: Board, keepLocal = false) {
  invariant(!cloud, 'Return to the browser draft first.');
  invariant(!pending, 'Finish the current edit first.');
  if (
    board !== saved &&
    !window.confirm(
      'Discard changes to the current board? Download a copy first to keep them.',
    )
  )
    return false;
  load(next ?? blankBoard());
  localOnly = keepLocal;
  saved = board;
  clearHistory();
  copied = undefined;
  void autosave(next ? undefined : null);
  changed();
  return true;
}

function download(blob: Blob, extension: string, name = board.name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 100) + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export function downloadBoard(source = board) {
  const serialized =
    source === board ? serializeCurrent() : serializeBoard(source);
  download(
    new Blob([serialized], { type: 'application/json' }),
    '.bordje.json',
    source.name,
  );
  if (source !== board) return;
  saved = board;
  changed();
}

async function apply(intent: Intent): Promise<Edit | void> {
  const catalog = board.legend ?? emptyCatalog();
  if ('legendRevision' in intent)
    invariant(
      intent.legendRevision === String(legendRevision),
      'The Legend changed. Try again.',
    );
  switch (intent.type) {
    case 'setGridWidth':
      settings.gridWidth = intent.width;
      return;
    case 'setHotkeys':
      settings.hotkeys = intent.hotkeys;
      return;
    case 'setToolbar':
      settings.shapeLibrary = {
        shapes: [],
        toolbar: intent.items,
      };
      return;
    case 'setLegendVisibility':
      settings.uiPreferences = {
        ...settings.uiPreferences!,
        showLegend: intent.visible,
      };
      return;
    case 'setUiPreferences':
      settings.uiPreferences = {
        showLegend: intent.showLegend,
        bundleConnections: intent.bundleConnections,
      };
      return;
    case 'copyLegend':
      return navigator.clipboard.writeText(JSON.stringify(catalog, null, 2));
    case 'copyContext': {
      const text = boardContext(board, catalog, intent.ids, intent.mode);
      const snapshot = copySelection(board, catalog, intent.ids);
      await navigator.clipboard.writeText(text);
      copied = { text, snapshot, count: 0 };
      return;
    }
    case 'openWebLink': {
      const url = allObjects(board).find((node) => node.id === intent.id)?.url;
      invariant(isWebLink(url), 'Invalid web link.');
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    case 'exportImage': {
      const bytes = Uint8Array.from(atob(intent.data), (c) => c.charCodeAt(0));
      download(
        new Blob([bytes], {
          type: intent.format === 'png' ? 'image/png' : 'image/jpeg',
        }),
        '.' + intent.format,
      );
      return;
    }
  }
  invariant(!cloud?.readOnly, 'This board is view only.');
  switch (intent.type) {
    case 'pasteLegend':
      return {
        board: editTypes(board, catalog, {
          paste: parseCatalog(await navigator.clipboard.readText()),
        }),
      };
    case 'pasteContext': {
      invariant(
        copied && (await navigator.clipboard.readText()) === copied.text,
        'Copy objects in this board before pasting.',
      );
      const offset = 32 * ++copied.count;
      const result = pasteSelection(
        board,
        catalog,
        copied.snapshot,
        { x: offset, y: offset },
        () => crypto.randomUUID(),
      );
      return { board: result.board, selectionIds: result.ids };
    }
    case 'importImage':
      return importImage(board, intent.position, intent.clipboardBytes);
    default:
      return editBoard(board, intent);
  }
}

async function handle(message: Extract<ClientMessage, { type: 'intent' }>) {
  const result: Extract<HostMessage, { type: 'result' }> = {
    type: 'result',
    operationId: message.operationId,
  };
  if (pending) {
    send({ ...result, error: 'Finish the current edit first.' });
    return;
  }
  pending = true;
  changed();
  let stateChanged = false;
  try {
    parseClientMessage(message);
    invariant(message.revision === revision, 'The board changed. Try again.');
    if (settingsIntents.has(message.intent.type)) stateChanged = true;
    const edit = await apply(message.intent);
    if (edit) invariant(!cloud?.readOnly, 'This board is view only.');
    if (edit) {
      const previous = board;
      const next = normalizeValidatedBoard(edit.board);
      if (!equalJson(previous, next)) {
        load(next);
        clearFuture();
        if (!cloud?.live) {
          pushHistory(past, previous, estimateBoardBytes(previous));
        }
        void saveEdit(previous);
        stateChanged = true;
      }
      result.focusId = edit.focusId;
      result.selectionIds = edit.selectionIds;
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  } finally {
    pending = false;
    if (
      stateChanged ||
      result.error ||
      mutationIntents.has(message.intent.type)
    )
      publish();
    else changed();
    send(result);
  }
  return result.error;
}

// Injected by esbuild only in the standalone entry point.
export function acquireVsCodeApi(): typeof import('../vscode-api').vscode {
  return {
    standalone: true,
    account:
      location.origin === document.getElementById('account')?.dataset.origin
        ? document.getElementById('session')!
        : undefined,
    getState: () => undefined,
    setState: () => {},
    postMessage(message) {
      switch (message.type) {
        case 'activity':
          cloud?.live?.activity(message.activity);
          break;
        case 'draftInput':
          cloud?.live?.draftInput(message.field, message.value);
          break;
        case 'draft':
          cloud?.live?.draft(message.fields);
          break;
        case 'ready':
          void ready.then(publish);
          break;
        case 'intent':
          void handle(message);
          break;
        case 'undo':
        case 'redo': {
          if (pending || cloud?.readOnly) return;
          const undo = message.type === 'undo';
          if (cloud?.live) {
            try {
              const next = cloud.live.history.reverse(board, undo);
              if (next) {
                load(next);
                cloud.save(serializeCurrent());
                publish();
              }
            } catch {
              window.alert(
                'A collaborator changed this edit. Undo or Redo would overwrite their work.',
              );
            }
            return;
          }
          const sourceStack = undo ? past : future;
          const targetStack = undo ? future : past;
          const entry = sourceStack.pop();
          if (!entry) return;
          historyBytes -= entry.bytes;
          if (historyBytes < 0) historyBytes = 0;
          const previous = board;
          pushHistory(targetStack, previous, estimateBoardBytes(previous));
          load(entry.board);
          void saveEdit(previous);
          publish();
          break;
        }
        case 'openSupport':
          window.open(
            'https://github.com/sponsors/matthiaspeene',
            '_blank',
            'noopener,noreferrer',
          );
          break;
        case 'openLegend':
        case 'openJson':
          document.querySelector('#json-view pre')!.textContent =
            serializeCurrent();
          document.querySelector<HTMLDialogElement>('#json-view')!.showModal();
          break;
      }
    },
  };
}

export async function renameCurrent(name: string) {
  const error = await handle({
    type: 'intent',
    intent: { type: 'renameBoard', name },
    revision,
    operationId: crypto.randomUUID(),
  });
  if (error) throw new Error(error);
}
