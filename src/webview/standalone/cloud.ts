import { parseBoard, serializeBoard, type Board } from '../../board/model';
import { mountCanvas } from '../main';
import { blankBoard, currentBoard, displayCloud, ready, status } from './host';
import { Client, Sync, recoveries, type Recovery, type Snapshot } from './sync';

interface Summary {
  boardId: string;
  revision: string;
  modified: number;
  name: string;
}
const button = (id: string) =>
  document.querySelector<HTMLButtonElement>('#' + id)!;
export function connectLibrary(bar: HTMLElement, restore: () => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#library')!;
  const info = dialog.querySelector('p')!;
  const list = dialog.querySelector<HTMLElement>('#board-list')!;
  const label = bar.querySelector<HTMLElement>('#sync')!;
  const root = document.querySelector<HTMLElement>('#root')!;
  let client: Client | undefined;
  let sync: Sync | undefined;
  let busy = false;
  let notice = '';
  let lastOwner: string | undefined;
  let direct = new URL(location.href).searchParams.get('board');

  function refresh() {
    button('boards').hidden = !client;
    button('guest').hidden = !sync;
    button('upload').hidden = !!sync;
    button('retry').hidden =
      !sync?.dirty() || sync.blocked || sync.message === 'Saving…';
    button('copy').hidden = button('reload').hidden = !sync?.dirty();
    for (const id of ['boards', 'retry', 'copy', 'reload', 'logout'])
      button(id).disabled = busy;
    dialog
      .querySelectorAll('.board-actions button, section button')
      .forEach((el) => el.toggleAttribute('disabled', busy));
    const warning =
      sync?.dirty() && !sync.hasRecovery()
        ? ' · No local recovery. Download a copy.'
        : '';
    label.textContent =
      notice ||
      (sync
        ? sync.message + warning
        : client
          ? 'Browser draft'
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
  function show(
    api: Client,
    data: Snapshot,
    recovery?: Recovery,
    discard = false,
  ) {
    const next = new Sync(
      api,
      data.boardId,
      data.revision,
      (sender) => {
        if (sync === sender) {
          notice = '';
          window.dispatchEvent(new Event('bordje-status'));
          refresh();
        }
      },
      recovery,
    );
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
    list.replaceChildren();
    info.textContent = 'Loading…';
    dialog.showModal();
    for (const recovery of recoveries(api)) {
      if (recovery.id === sync?.id) continue;
      let name: string;
      try {
        name = parseBoard(recovery.text).name;
      } catch {
        continue;
      }
      row(name, 'Unsaved in this browser', {
        Recover: () => void run((a) => open(a, recovery.id, recovery)),
      });
    }
    const items = (await api.request()) as Summary[];
    info.textContent = items.length
      ? 'Private to your account. Open a board and double-click its title to rename it.'
      : 'No boards saved online yet.';
    for (const item of items) {
      const { boardId: id, name, revision } = item;
      row(name, new Date(item.modified).toLocaleString(), {
        Open: () => {
          if (sync?.id === id) dialog.close();
          else void run((a) => open(a, id));
        },
        Duplicate: () =>
          void run(async (a) => {
            const original = await a.snapshot('GET', id);
            await create(a, {
              ...original.board,
              name: original.board.name + ' copy',
            });
          }),
        Delete: () =>
          void run(async (a) => {
            if (!confirm('Permanently delete “' + name + '” from My boards?'))
              return;
            await a.request('DELETE', id, undefined, revision);
            if (sync?.id === id) guest();
            await library(a);
          }),
      });
    }
  }
  button('boards').onclick = () => {
    if (canLeave()) void run(library);
  };
  button('create').onclick = () => void run((api) => create(api, blankBoard()));
  button('upload').onclick = () =>
    void run((api) => create(api, currentBoard()));
  button('guest').onclick = () => guest();
  button('retry').onclick = () => {
    notice = '';
    void sync?.flush();
  };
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
    if (id === client?.owner && (client || !sync)) {
      refresh();
      return;
    }
    if (client) client.active = false;
    client = undefined;
    busy = false;
    notice = '';
    list.replaceChildren();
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
      client = new Client(id, restore);
      if (direct && /^[\w-]+$/.test(direct))
        void run((api) => open(api, direct!));
    }
    refresh();
  }
  return {
    identify,
    canLeave,
    leaveForFile() {
      if (!canLeave()) return false;
      if (sync) guest();
      else if (direct) address();
      return true;
    },
  };
}
