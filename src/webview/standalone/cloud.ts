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
  liveUpdate,
  livePresence,
  ready,
  status,
} from './host';
import {
  ApiError,
  Client,
  Sync,
  recoveries,
  dismissRecovery,
  sharedInputs,
  discardInput,
  type Recovery,
  type Snapshot,
} from './sync';

import { lastCloudBoard, rememberCloudBoard } from './draft';
import { gallery, type Summary } from './gallery';
import { editBoard } from './edits';
import { connectShare } from './share';
import { iconButton } from './share-controls';

function readShareToken(href: string) {
  const url = new URL(href);
  return (
    new URLSearchParams(url.hash.slice(1)).get('share') ??
    url.searchParams.get('share')
  );
}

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
  const gate = document.querySelector<HTMLElement>('#access-gate')!;
  const gateCopy = document.querySelector<HTMLElement>('#access-gate-copy')!;
  const gateSignIn = document.querySelector<HTMLElement>('#access-signin')!;
  const gateStatus = document.querySelector<HTMLElement>(
    '#access-gate-status',
  )!;
  const requestButton = button('request-access');
  const continueLocal = button('access-local');
  const boards = gallery(dialog, list);
  let client: Client | undefined;
  let sync: Sync | undefined;
  const share = connectShare(() => client);
  let busy = false;
  let checking = true;
  let listing = 0;
  let notice = '';
  let lastOwner: string | undefined;
  const params = new URL(location.href).searchParams;
  let direct = params.get('board');
  let directShare = readShareToken(location.href);
  let gateBoardId: string | undefined;
  let requestedAccess = false;
  let requestingAccess = false;
  let requestFailed = false;
  let gateMessage = '';

  let previous =
    direct === null && directShare === null && !params.has('privacy')
      ? lastCloudBoard()
      : undefined;
  if (previous || (direct && /^[\w-]+$/.test(direct))) root.hidden = true;

  void ready.then(refresh);

  function showGate(boardId: string, message = '') {
    if (gateBoardId !== boardId) {
      gateBoardId = boardId;
      requestedAccess = false;
      requestingAccess = false;
      requestFailed = false;
      gateMessage = message;
    } else if (message) {
      gateMessage = message;
    }
    dialog.close();
    share.close();
    boards.forget();
    document.querySelector<HTMLDialogElement>('#json-view')!.close();
    document.querySelector('#json-view pre')!.textContent = '';
    notice = '';
    refresh();
    window.dispatchEvent(new Event('bordje-status'));
  }

  function hideGate() {
    const wasOpen = !gate.hidden || root.hidden;
    gateBoardId = undefined;
    requestedAccess = false;
    requestingAccess = false;
    requestFailed = false;
    gateMessage = '';
    gate.hidden = true;
    document.querySelector<HTMLDialogElement>('#access-account')!.close();
    root.hidden = false;
    if (wasOpen) window.dispatchEvent(new Event('bordje-status'));
  }

  function refresh() {
    const card = button('local-new');
    card.title = client
      ? 'Start a new cloud board'
      : 'Start a new browser draft';
    card.querySelector('small')!.textContent = client
      ? 'Cloud board'
      : 'Browser draft';
    button('upload').hidden = !client || !!sync || !!gateBoardId;
    button('share').hidden = !sync || sync.role !== 'owner';
    button('share').disabled = busy;
    const feedback = sync?.feedback;
    const quiet =
      feedback === undefined ||
      feedback === 'Saved' ||
      feedback === 'View only';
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
    button('local-save').disabled = busy || !!gateBoardId;

    if (gateBoardId) {
      gate.hidden = false;
      root.hidden = true;
      gateCopy.textContent = client
        ? 'You do not have access to this board. Request view permission from its owner, or switch accounts if it was shared with another sign-in.'
        : directShare !== null
          ? 'Sign in to open this shared board.'
          : 'Sign in to open this private board or request permission from its owner.';
      gateSignIn.hidden = !!client;
      requestButton.hidden = !client;
      requestButton.disabled = busy || requestingAccess || requestedAccess;
      requestButton.textContent = requestedAccess
        ? 'Request sent'
        : requestingAccess
          ? 'Sending request…'
          : requestFailed
            ? 'Retry request'
            : 'Request permission';
      continueLocal.disabled = busy || requestingAccess;
      gateStatus.textContent = gateMessage;
      gateStatus.hidden = !gateMessage;
    } else if (!checking && !busy) {
      gate.hidden = true;
      root.hidden = false;
    }

    const warning =
      sync?.dirty() && !sync.hasRecovery()
        ? ' · No local recovery. Download a copy.'
        : '';
    label.textContent =
      notice ||
      (previous && root.hidden && !gateBoardId && 'Opening last board…') ||
      (gateBoardId
        ? client
          ? 'Permission required'
          : 'Sign in to open this board.'
        : sync
          ? feedback + warning
          : client
            ? status().localOnly
              ? 'Local only'
              : 'Edits save to cloud'
            : direct
              ? 'Sign in to open this board.'
              : '');
    if (!status().restoring) root.inert = busy || !!gateBoardId;
  }

  requestButton.onclick = () => {
    const api = client;
    const target = gateBoardId;
    if (!api || !target || requestingAccess || requestedAccess || busy) return;
    requestingAccess = true;
    requestFailed = false;
    gateMessage = '';
    refresh();
    void (async () => {
      try {
        await api.requestAccess(target);
        if (!api.active || gateBoardId !== target) return;
        requestedAccess = true;
        gateMessage =
          'Request sent. If this board accepts requests, the owner can grant view access.';
      } catch (error) {
        if (!api.active || gateBoardId !== target) return;
        requestFailed = true;
        gateMessage =
          error instanceof ApiError && error.status === 401
            ? error.message
            : 'Could not send the access request. Please try again.';
      } finally {
        if (api.active && gateBoardId === target) {
          requestingAccess = false;
          refresh();
        }
      }
    })();
  };

  continueLocal.onclick = () => {
    directShare = null;
    hideGate();
    address();
    mountCanvas();
    refresh();
  };

  button('share').onclick = () => {
    if (sync?.role === 'owner') share.open(sync.id, currentBoard().name);
  };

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
    url.searchParams.delete('share');
    const hashParams = new URLSearchParams(url.hash.slice(1));
    if (hashParams.has('share')) {
      hashParams.delete('share');
      url.hash = hashParams.size ? hashParams.toString() : '';
    }
    history.replaceState(null, '', url);
    direct = id ?? null;
    previous = undefined;
    if (!id) rememberCloudBoard();
    else if (sync?.id === id)
      rememberCloudBoard({ owner: sync.client.owner, id });
  }
  function guest(keepLink = false) {
    if (status().pending && sync) {
      const current = sync;
      root.hidden = true;
      window.addEventListener(
        'bordje-status',
        () => {
          if (sync === current) guest(keepLink);
        },
        { once: true },
      );
      return;
    }
    sync?.stop();
    sync = undefined;
    share.close();
    displayCloud();
    if (!keepLink) {
      hideGate();
      address();
    }
    mountCanvas();
    dialog.close();
    notice = '';
    refresh();
  }
  function connect(api: Client, data: Snapshot, recovery?: Recovery) {
    const target = new Sync(
      api,
      data.boardId,
      data.revision,
      data.role ?? 'owner',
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
    target.join(
      data,
      (board) => {
        if (sync === target) liveUpdate(target, board);
      },
      (peers, notice) => {
        if (sync === target) livePresence(peers, notice);
      },
      () => {
        if (sync !== target) return;
        guest(true);
        showGate(target.id);
      },
    );
    return target;
  }
  function show(
    api: Client,
    data: Snapshot,
    recovery?: Recovery,
    discard = false,
  ) {
    hideGate();
    share.close();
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

  async function resume(api: Client, id: string) {
    try {
      // Check current access before opening. Leave pending copies for explicit recovery.
      show(api, await api.snapshot('GET', id));
    } catch (error) {
      if (!api.active) return;
      if (error instanceof ApiError && error.status === 404) {
        const last = lastCloudBoard();
        if (last?.owner === api.owner && last.id === id) rememberCloudBoard();
      }
      notice = 'Could not reopen the last board. Showing the browser draft.';
    }
  }

  async function openDirect(api: Client, id: string, discard = false) {
    let shareInvalid = false;
    if (directShare !== null) {
      const shareToken = directShare;
      directShare = null;
      try {
        await api.redeemShareLink(id, shareToken);
      } catch (error) {
        if (!api.active) return;
        if (error instanceof ApiError && error.status === 404) {
          shareInvalid = true;
        } else {
          directShare = shareToken;
          hideGate();
          throw error;
        }
      }
    }
    try {
      await open(api, id, undefined, discard);
    } catch (error) {
      if (!api.active) return;
      if (error instanceof ApiError && error.status === 404) {
        if (sync) guest(true);
        address(id);
        showGate(
          id,
          shareInvalid
            ? 'This share link is invalid or has been revoked. You can still request permission from the board owner.'
            : '',
        );
        return;
      }
      hideGate();
      throw error;
    }
  }

  let validating: Sync | undefined;
  async function revalidate(api: Client) {
    const active = sync;
    if (
      !active ||
      active.role === 'owner' ||
      active === validating ||
      busy ||
      status().pending
    )
      return;
    validating = active;
    try {
      const latest = await api.snapshot('GET', active.id);
      if (
        sync === active &&
        !busy &&
        !status().pending &&
        !active.live &&
        (latest.revision !== active.currentRevision ||
          latest.role !== active.role)
      )
        show(api, latest);
    } catch (error) {
      if (
        api.active &&
        sync === active &&
        error instanceof ApiError &&
        error.status === 404
      ) {
        active.keepInput();
        guest(true);
        showGate(active.id);
      }
    } finally {
      if (validating === active) validating = undefined;
    }
  }

  window.setInterval(() => {
    if (client && !document.hidden) {
      share.refresh();
      void revalidate(client);
    }
  }, 30000);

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
    return section;
  }
  async function library(api: Client) {
    boards.clear();
    info.textContent = 'Loading…';
    const request = ++listing;
    for (const { key, text } of sharedInputs(api)) {
      row(
        'Pending shared edits',
        'Your input only · review before reapplying',
        {
          Download: () => {
            const link = document.createElement('a');
            link.href = URL.createObjectURL(
              new Blob([text], { type: 'application/json' }),
            );
            link.download = 'bordje-pending.json';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 60000);
          },
          Discard: () => {
            if (confirm('Permanently discard these pending changes?')) {
              discardInput(key, text);
              void library(api);
            }
          },
        },
      );
    }
    for (const recovery of recoveries(api)) {
      if (sync?.ownsRecovery(recovery.key)) continue;
      let name: string;
      try {
        name = parseBoard(recovery.text).name;
      } catch {
        continue;
      }
      const section = row(name, 'Unsaved in this browser', {
        Recover: () => {
          if (canLeave()) void run((a) => open(a, recovery.id, recovery));
        },
      });
      section.className = 'board-recovery';
      section.append(
        iconButton('close', 'Dismiss recovery for ' + name, () => {
          if (
            !confirm(
              'Permanently remove the recovery for “' +
                name +
                '” from this browser? The cloud board will be kept.',
            )
          )
            return;
          if (dismissRecovery(recovery)) section.remove();
          else
            info.textContent =
              'Could not dismiss this recovery. Reopen Boards to check the latest copy.';
        }),
      );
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
    if (
      sync &&
      sync.role !== 'owner' &&
      !items.some((item) => item.boardId === sync?.id)
    ) {
      const id = sync.id;
      sync.keepInput();
      guest(true);
      showGate(id);
      return;
    }
    info.textContent = items.length
      ? items.some((item) => item.role && item.role !== 'owner')
        ? 'Your private and shared boards'
        : 'Private to your account'
      : 'No boards saved online yet.';
    for (const item of items.sort((a, b) => b.modified - a.modified)) {
      const { boardId: id, name, revision } = item;
      const role = item.role ?? 'owner';
      const actions: Record<string, () => void> = {};
      if (role === 'owner') {
        actions.Rename = () =>
          void run(async (a) => {
            const next = prompt('Cloud board name', name)?.trim();
            if (!next || next === name) return;
            if (sync?.id === id) {
              await renameCurrent(next);
              if (sync?.id === id) {
                await sync.flush();
                if (sync.feedback !== 'Saved') info.textContent = sync.feedback;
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
          });
        actions['Share…'] = () => {
          dialog.close();
          share.open(id, name);
        };
      }
      actions.Duplicate = () => {
        if (canLeave())
          void run(async (a) => {
            const original = await a.snapshot('GET', id);
            await create(a, {
              ...original.board,
              name: original.board.name + ' copy',
            });
          });
      };
      actions.Download = () =>
        void run(async (a) => {
          downloadBoard(
            sync?.id === id
              ? currentBoard()
              : (await a.snapshot('GET', id)).board,
          );
        });
      actions['Open in new tab'] = () => {
        const url = new URL(location.href);
        url.searchParams.set('board', id);
        window.open(url, '_blank', 'noopener,noreferrer');
      };
      actions['Open in VS Code'] = () => {
        const link = document.createElement('a');
        link.href =
          'vscode://NotJustSound.bordje/board/' + encodeURIComponent(id);
        link.click();
      };
      if (role === 'owner') {
        actions.Delete = () => {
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
        };
      }
      boards.card(
        api,
        item,
        () => {
          if (sync?.id === id) dialog.close();
          else if (canLeave()) void run((a) => open(a, id));
        },
        actions,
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
      if (
        !api.active ||
        !(error instanceof ApiError) ||
        (error.status !== 409 && error.status !== 413)
      )
        throw error;
      const message =
        error.status === 413
          ? 'You’ve reached your cloud storage limit. Create a new local board in this browser instead?'
          : 'You’ve reached your cloud board limit. Create a new local board in this browser instead?';
      if (!confirm(message)) return;
      if (sync) guest();
      if (replaceDocument(undefined, true)) {
        hideGate();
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
      const boardLimitHit = error instanceof ApiError && error.status === 409;
      const storageLimitHit = error instanceof ApiError && error.status === 413;
      const full = boardLimitHit || storageLimitHit;
      notice =
        (storageLimitHit
          ? error.message
          : boardLimitHit
            ? 'Board limit reached.'
            : 'Cloud save failed.') + ' Browser draft only.';
      if (
        full &&
        confirm(
          (storageLimitHit
            ? 'You’ve reached your cloud storage limit. '
            : 'You’ve reached your cloud board limit. ') +
            'Keep working on this board locally instead? Cancel to try cloud saving again on your next edit.',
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
      void run((api) => openDirect(api, sync!.id, true));
  };
  window.addEventListener('online', () => void sync?.flush());
  window.addEventListener('hashchange', () => {
    const token = readShareToken(location.href);
    const id = new URL(location.href).searchParams.get('board');
    if (token === null || !id || !/^[\w-]+$/.test(id)) return;
    direct = id;
    directShare = token;
    if (client && !busy) void run((a) => openDirect(a, id));
    else refresh();
  });
  window.addEventListener('offline', () => {
    if (sync?.dirty() && !sync.blocked) {
      sync.message = 'Offline';
      refresh();
    }
  });
  function identify(id?: string) {
    const resumeId =
      checking && previous?.owner === id ? previous?.id : undefined;
    checking = false;
    if (client && id === client.owner) {
      share.refresh();
      const target = gateBoardId;
      if (sync) void revalidate(client);
      else if (target && !busy && !requestingAccess)
        void run((a) => openDirect(a, target));
      refresh();
      return;
    }
    if (!client && !sync && !id) {
      if (!gateBoardId && direct && /^[\w-]+$/.test(direct)) showGate(direct);
      else refresh();
      return;
    }
    const hadSync = !!sync;
    if (client) client.active = false;
    client = undefined;
    setCloudAutosave(undefined);
    busy = false;
    notice = '';
    ++listing;
    boards.forget();
    info.textContent = '';
    dialog.close();
    share.close();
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
      if (hadSync && lastOwner && lastOwner !== id) {
        hideGate();
        address();
      } else if (gateBoardId && lastOwner !== id) {
        requestedAccess = false;
        requestingAccess = false;
        requestFailed = false;
        gateMessage = '';
      }
      lastOwner = id;
      const api = new Client(id, restore, usageChanged);
      client = api;
      setCloudAutosave((text) => firstSave(api, text));
      const target = direct;
      if (target && /^[\w-]+$/.test(target))
        void run((a) => openDirect(a, target));
      else if (resumeId) void run((a) => resume(a, resumeId));
      else hideGate();
    } else if (direct && /^[\w-]+$/.test(direct)) {
      showGate(direct);
    } else {
      hideGate();
    }
    refresh();
  }
  return {
    identify,
    canLeave,
    canDelete: () => !busy && !status().pending && !status().writing,
    deleted: () => {
      directShare = null;
      hideGate();
      address();
    },
    newBoard() {
      if (!canLeave()) return;
      directShare = null;
      if (client) void run(newCloudBoard);
      else {
        dialog.close();
        hideGate();
        address();
        if (replaceDocument()) mountCanvas();
      }
    },
    fileOpened() {
      notice = '';
      refresh();
    },
    leaveForFile() {
      if (!canLeave()) return false;
      directShare = null;
      hideGate();
      if (sync) guest();
      else address();
      return true;
    },
  };
}
