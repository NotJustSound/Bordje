import { parseBoard, serializeBoard, type Board } from '../../board/model';
import { mountCanvas } from '../main';
import {
  downloadBoard,
  renameCurrent,
  blankBoard,
  currentBoard,
  setCloudAutosave,
  replaceDocument,
  displayCloud,
  ready,
  status,
} from './host';
import {
  ApiError,
  Client,
  Sync,
  recoveries,
  type Recovery,
  type Snapshot,
} from './sync';

import { gallery, type Summary } from './gallery';
import { editBoard } from './edits';

const button = (id: string) =>
  document.querySelector<HTMLButtonElement>('#' + id)!;
export function connectLibrary(
  bar: HTMLElement,
  restore: () => void,
  usageChanged: () => void,
) {
  const dialog = document.querySelector<HTMLDialogElement>('#library')!;
  const info = dialog.querySelector('p')!;
  const list = dialog.querySelector<HTMLElement>('#board-list')!;
  const label = document.querySelector<HTMLElement>('#sync')!;
  const root = document.querySelector<HTMLElement>('#root')!;
  const boards = gallery(dialog, list);
  let client: Client | undefined;
  let sync: Sync | undefined;
  let busy = false;
  let checking = true;
  let listing = 0;
  let notice = '';
  let lastOwner: string | undefined;
  let direct = new URL(location.href).searchParams.get('board');

  void ready.then(refresh);

  function refresh() {
    const card = button('local-new');
    card.title = client
      ? 'Start a new cloud board'
      : 'Start a new browser draft';
    card.querySelector('small')!.textContent = client
      ? 'Cloud board'
      : 'Browser draft';
    button('upload').hidden = !client || !!sync;
    const feedback = sync?.feedback;
    const quiet = feedback === undefined || feedback === 'Saved';
    button('retry').hidden = quiet || !!sync?.blocked;
    button('retry').disabled = busy || !sync?.canRetry;
    button('save-local').hidden = quiet;
    button('copy').hidden = button('reload').hidden =
      quiet || feedback === 'Pending';
    for (const id of ['boards', 'save-local', 'copy', 'reload'])
      button(id).disabled = busy;
    bar.querySelector<HTMLButtonElement>('#logout')!.disabled = busy;
    dialog
      .querySelectorAll('.board-actions button, .board-grid button')
      .forEach((el) => el.toggleAttribute('disabled', busy));
    card.disabled = busy || checking;
    const warning =
      sync?.dirty() && !sync.hasRecovery()
        ? ' · No local recovery. Download a copy.'
        : '';
    label.textContent =
      notice ||
      (sync
        ? feedback + warning
        : client
          ? status().localOnly
            ? 'Local only'
            : 'Edits save to cloud'
          : direct
            ? 'Sign in to open this board.'
            : '');
    if (!status().restoring) root.inert = busy;
  }

  function canLeave() {
    if (status().pending || status().writing || busy) return false;
    if (sync?.dirty()) {
      if (!sync.hasRecovery())
        return confirm(
          'Browser recovery is unavailable. Download first to keep edits after closing this tab. Leave now?',
        );
      return confirm(
        'Changes are not confirmed online. Leave a recovery copy in this browser?',
      );
    }
    return true;
  }
  function address(id?: string) {
    const url = new URL(location.href);
    if (id) url.searchParams.set('board', id);
    else url.searchParams.delete('board');
    history.replaceState(null, '', url);
    direct = id ?? null;
  }
  function guest(keepLink = false) {
    sync?.stop();
    sync = undefined;
    displayCloud();
    if (!keepLink) address();
    mountCanvas();
    dialog.close();
    notice = '';
    refresh();
  }
  function connect(api: Client, data: Snapshot, recovery?: Recovery) {
    return new Sync(
      api,
      data.boardId,
      data.revision,
      (sender) => {
        if (sync === sender) {
          notice = '';
          window.dispatchEvent(new Event('bordje-status'));
          refresh();
          if (!sender.dirty() && dialog.open) void library(api);
        }
      },
      recovery,
    );
  }
  function show(
    api: Client,
    data: Snapshot,
    recovery?: Recovery,
    discard = false,
  ) {
    const next = connect(api, data, recovery);
    displayCloud(data.board, next);
    sync?.stop(discard);
    sync = next;
    address(next.id);
    mountCanvas();
    dialog.close();
    notice = '';
    refresh();
  }

  async function run(action: (api: Client) => Promise<void>) {
    const api = client;
    if (!api || busy) return;
    busy = true;
    notice = '';
    refresh();
    try {
      await ready;
      if (status().pending || status().writing)
        throw new Error('Finish the current edit first.');
      if (api.active) await action(api);
    } catch (error) {
      if (api.active) {
        const message =
          error instanceof Error ? error.message : 'Cloud request failed.';
        if (dialog.open) info.textContent = message;
        else notice = message;
      }
    } finally {
      if (api.active) {
        busy = false;
        refresh();
      }
    }
  }

  async function open(
    api: Client,
    id: string,
    recovery?: Recovery,
    discard = false,
  ) {
    recovery ??= discard
      ? undefined
      : recoveries(api).find((item) => item.id === id);
    if (recovery) {
      show(
        api,
        {
          boardId: id,
          revision: recovery.revision,
          board: parseBoard(recovery.text),
        },
        recovery,
      );
    } else show(api, await api.snapshot('GET', id), undefined, discard);
  }
  async function create(api: Client, board: Board, discard = false) {
    const name = prompt('Cloud board name', board.name)?.trim();
    if (!name) return;
    show(
      api,
      await api.snapshot('POST', '', serializeBoard({ ...board, name })),
      undefined,
      discard,
    );
  }
  function row(
    name: string,
    subtitle: string,
    actions: Record<string, () => void>,
  ) {
    const section = document.createElement('section');
    const title = document.createElement('div');
    title.textContent = name;
    const time = document.createElement('small');
    time.textContent = subtitle;
    title.append(time);
    section.append(title);
    for (const [text, handler] of Object.entries(actions)) {
      const control = document.createElement('button');
      control.textContent = text;
      control.onclick = handler;
      section.append(control);
    }
    list.append(section);
  }
  async function library(api: Client) {
    boards.clear();
    info.textContent = 'Loading…';
    const request = ++listing;
    for (const recovery of recoveries(api)) {
      if (recovery.id === sync?.id) continue;
      let name: string;
      try {
        name = parseBoard(recovery.text).name;
      } catch {
        continue;
      }
      row(name, 'Unsaved in this browser', {
        Recover: () => {
          if (canLeave()) void run((a) => open(a, recovery.id, recovery));
        },
      });
    }
    let items: Summary[];
    try {
      items = (await api.request()) as Summary[];
    } catch (error) {
      if (api.active && request === listing)
        info.textContent =
          error instanceof Error
            ? error.message
            : 'Could not load cloud boards.';
      return;
    }
    if (!dialog.open || request !== listing || !api.active) return;
    info.textContent = items.length
      ? 'Private to your account'
      : 'No boards saved online yet.';
    for (const item of items.sort((a, b) => b.modified - a.modified)) {
      const { boardId: id, name, revision } = item;
      boards.card(
        api,
        item,
        () => {
          if (sync?.id === id) dialog.close();
          else if (canLeave()) void run((a) => open(a, id));
        },
        {
          Rename: () =>
            void run(async (a) => {
              const next = prompt('Cloud board name', name)?.trim();
              if (!next || next === name) return;
              if (sync?.id === id) {
                await renameCurrent(next);
                if (sync?.id === id) {
                  await sync.flush();
                  if (sync.feedback !== 'Saved')
                    info.textContent = sync.feedback;
                }
                return;
              }
              const original = await a.snapshot('GET', id);
              const edit = await editBoard(original.board, {
                type: 'renameBoard',
                name: next,
              });
              await a.snapshot('PUT', id, serializeBoard(edit.board), revision);
              if (dialog.open) void library(a);
            }),
          Duplicate: () => {
            if (canLeave())
              void run(async (a) => {
                const original = await a.snapshot('GET', id);
                await create(a, {
                  ...original.board,
                  name: original.board.name + ' copy',
                });
              });
          },
          Download: () =>
            void run(async (a) => {
              downloadBoard(
                sync?.id === id
                  ? currentBoard()
                  : (await a.snapshot('GET', id)).board,
              );
            }),
          'Open in new tab': () => {
            const url = new URL(location.href);
            url.searchParams.set('board', id);
            window.open(url, '_blank', 'noopener,noreferrer');
          },
          Delete: () => {
            if (sync?.id === id && !canLeave()) return;
            void run(async (a) => {
              if (!confirm('Permanently delete “' + name + '” from Boards?'))
                return;
              await a.request('DELETE', id, undefined, revision);
              if (sync?.id === id) {
                guest();
                dialog.showModal();
              }
              if (dialog.open) void library(a);
            });
          },
        },
      );
    }
  }
  button('boards').onclick = () => {
    dialog.showModal();
    if (client) void library(client);
    else {
      info.textContent = 'Sign in through Account to save boards online.';
    }
  };
  async function newCloudBoard(api: Client) {
    try {
      show(api, await api.snapshot('POST', '', serializeBoard(blankBoard())));
    } catch (error) {
      if (!api.active || !(error instanceof ApiError) || error.status !== 409)
        throw error;
      if (
        !confirm(
          'You’ve reached your cloud board limit. Create a new local board in this browser instead?',
        )
      )
        return;
      if (sync) guest();
      if (replaceDocument(undefined, true)) {
        address();
        mountCanvas();
        dialog.close();
        notice = '';
      }
    }
  }

  async function firstSave(
    api: Client,
    text: string,
  ): Promise<Sync | 'local' | undefined> {
    try {
      const data = await api.snapshot('POST', '', text);
      if (!api.active) return 'local';
      sync = connect(api, data);
      address(sync.id);
      notice = '';
      return sync;
    } catch (error) {
      if (!api.active) return 'local';
      const full = error instanceof ApiError && error.status === 409;
      notice =
        (error instanceof ApiError && error.status === 413
          ? error.message
          : full
            ? 'Board limit reached.'
            : 'Cloud save failed.') + ' Browser draft only.';
      if (
        full &&
        confirm(
          'You’ve reached your cloud board limit. Keep working on this board locally instead? Cancel to try cloud saving again on your next edit.',
        )
      )
        return 'local';
      return undefined;
    } finally {
      refresh();
    }
  }
  button('upload').onclick = () => {
    if (canLeave()) void run((api) => create(api, currentBoard()));
  };
  button('retry').onclick = () => {
    notice = '';
    void sync?.flush();
  };
  button('save-local').onclick = () => downloadBoard();
  button('copy').onclick = () =>
    void run((api) => create(api, currentBoard(), true));
  button('reload').onclick = () => {
    if (sync && confirm('Discard local changes and load the saved version?'))
      void run((api) => open(api, sync!.id, undefined, true));
  };
  window.addEventListener('online', () => void sync?.flush());
  window.addEventListener('offline', () => {
    if (sync?.dirty() && !sync.blocked) {
      sync.message = 'Offline';
      refresh();
    }
  });
  function identify(id?: string) {
    checking = false;
    if (id === client?.owner && (client || !sync)) {
      refresh();
      return;
    }
    if (client) client.active = false;
    client = undefined;
    setCloudAutosave(undefined);
    busy = false;
    notice = '';
    ++listing;
    boards.forget();
    info.textContent = '';
    dialog.close();
    document.querySelector<HTMLDialogElement>('#json-view')!.close();
    document.querySelector('#json-view pre')!.textContent = '';
    if (status().pending && sync) {
      root.inert = true;
      window.addEventListener('bordje-status', () => identify(id), {
        once: true,
      });
      return;
    }
    if (sync) guest(true);
    if (id) {
      if (lastOwner && lastOwner !== id) address();
      lastOwner = id;
      const api = new Client(id, restore, usageChanged);
      client = api;
      setCloudAutosave((text) => firstSave(api, text));
      if (direct && /^[\w-]+$/.test(direct))
        void run((api) => open(api, direct!));
    }
    refresh();
  }
  return {
    identify,
    canLeave,
    canDelete: () => !busy && !status().pending && !status().writing,
    deleted: () => address(),
    newBoard() {
      if (!canLeave()) return;
      if (client) void run(newCloudBoard);
      else {
        dialog.close();
        if (direct) address();
        if (replaceDocument()) mountCanvas();
      }
    },
    fileOpened() {
      notice = '';
      refresh();
    },
    leaveForFile() {
      if (!canLeave()) return false;
      if (sync) guest();
      else if (direct) address();
      return true;
    },
  };
}
