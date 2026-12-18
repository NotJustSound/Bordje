import {
  allObjects,
  createBoard,
  invariant,
  isWebLink,
  parseBoard,
  serializeBoard,
  type Board,
} from '../../board/model';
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

export function blankBoard() {
  return {
    ...createBoard(crypto.randomUUID(), 'Untitled'),
    legend: emptyCatalog(),
  };
}

let board: Board = blankBoard();
let saved = board;
let revision = 0;
let legendRevision = 0;
let pending = false;
let copied: { text: string; snapshot: Board; count: number } | undefined;
const past: Board[] = [];
const future: Board[] = [];
type State = Extract<HostMessage, { type: 'state' }>;
const settings: Pick<
  State,
  'gridWidth' | 'hotkeys' | 'shapeLibrary' | 'uiPreferences'
> = {
  uiPreferences: defaultUiPreferences,
  shapeLibrary: {
    shapes: [],
    toolbar: defaultToolbar().filter((item) => item !== 'image'),
  },
};

export function status() {
  return { name: board.name, dirty: saved !== board, pending };
}

function changed() {
  window.dispatchEvent(new Event('bordje-status'));
}

function send(data: HostMessage) {
  window.dispatchEvent(new MessageEvent('message', { data }));
}

function publish() {
  send({
    type: 'state',
    revision,
    board,
    missing: [],
    legend: {
      catalog: board.legend ?? emptyCatalog(),
      revision: String(legendRevision),
    },
    ...settings,
  });
  changed();
}

function load(next: Board) {
  if (next.legend !== undefined) parseCatalog(JSON.stringify(next.legend));
  if (JSON.stringify(next.legend) !== JSON.stringify(board.legend))
    legendRevision++;
  board = next;
  revision++;
}

export function replaceDocument(next: Board) {
  invariant(!pending, 'Finish the current edit first.');
  if (
    board !== saved &&
    !window.confirm(
      'Discard changes to the current board? Download a copy first to keep them.',
    )
  )
    return false;
  load(next);
  saved = board;
  past.length = future.length = 0;
  copied = undefined;
  changed();
  return true;
}

function download(blob: Blob, extension: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download =
    board.name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 100) + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export function downloadBoard() {
  download(
    new Blob([serializeBoard(board)], { type: 'application/json' }),
    '.bordje.json',
  );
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
        toolbar: intent.items.filter((item) => item !== 'image'),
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
    case 'pasteLegend':
      return {
        board: editTypes(board, catalog, {
          paste: parseCatalog(await navigator.clipboard.readText()),
        }),
      };
    case 'copyContext': {
      const text = boardContext(board, catalog, intent.ids, intent.mode);
      const snapshot = copySelection(board, catalog, intent.ids);
      await navigator.clipboard.writeText(text);
      copied = { text, snapshot, count: 0 };
      return;
    }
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
  try {
    parseClientMessage(message);
    invariant(message.revision === revision, 'The board changed. Try again.');
    const edit = await apply(message.intent);
    if (edit) {
      const previous = board;
      const text = serializeBoard(edit.board);
      if (text !== serializeBoard(previous)) {
        load(parseBoard(text));
        past.push(previous);
        if (past.length > 50) past.shift();
        future.length = 0;
      }
      result.focusId = edit.focusId;
      result.selectionIds = edit.selectionIds;
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
  } finally {
    pending = false;
    publish();
    send(result);
  }
}

// Injected by esbuild only in the standalone entry point.
export function acquireVsCodeApi(): typeof import('../vscode-api').vscode {
  return {
    standalone: true,
    getState: () => undefined,
    setState: () => {},
    postMessage(message) {
      switch (message.type) {
        case 'ready':
          queueMicrotask(publish);
          break;
        case 'intent':
          void handle(message);
          break;
        case 'undo':
        case 'redo': {
          if (pending) return;
          const undo = message.type === 'undo';
          const next = (undo ? past : future).pop();
          if (!next) return;
          (undo ? future : past).push(board);
          load(next);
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
            serializeBoard(board);
          document.querySelector<HTMLDialogElement>('#json-view')!.showModal();
          break;
      }
    },
  };
}
