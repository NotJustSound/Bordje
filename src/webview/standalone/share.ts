import type { BoardAccess, BoardMember, BoardRequest } from '../../board/cloud';
import type { Client } from './sync';

function formatIdentity(entry: {
  userId: string;
  displayName?: string;
  provider?: string;
  login?: string;
}) {
  const login = entry.login?.trim() ?? '';
  const name = entry.displayName?.trim() ?? '';
  const handle = login
    ? entry.provider === 'google'
      ? 'Google · ' + login
      : entry.provider === 'microsoft'
        ? 'Microsoft · ' + login
        : '@' + login
    : '';
  if (name && handle && name !== login) return `${name} (${handle})`;
  return name || handle || entry.userId;
}

export function connectShare(getClient: () => Client | undefined) {
  const dialog = document.querySelector<HTMLDialogElement>('#share-dialog')!;
  const boardTitle = dialog.querySelector<HTMLElement>('#share-board-name')!;
  const linkInput = dialog.querySelector<HTMLInputElement>('#share-link')!;
  const copyButton =
    dialog.querySelector<HTMLButtonElement>('#copy-share-link')!;
  const blockToggle = dialog.querySelector<HTMLInputElement>(
    '#share-block-requests',
  )!;
  const statusText = dialog.querySelector<HTMLElement>('#share-status')!;
  const requestsList = dialog.querySelector<HTMLElement>(
    '#share-requests-list',
  )!;
  const membersList = dialog.querySelector<HTMLElement>('#share-members-list')!;
  const blockedSection = dialog.querySelector<HTMLElement>('#share-blocked')!;
  const blockedList = dialog.querySelector<HTMLElement>('#share-blocked-list')!;

  let activeBoardId = '';
  let loading = 0;
  let pending: 'read' | 'write' | undefined;
  let confirmed: BoardAccess | undefined;

  function setBusy(next: boolean) {
    blockToggle.disabled = next;
    for (const control of dialog.querySelectorAll<HTMLButtonElement>(
      '#share-requests-list button, #share-members-list button, #share-blocked-list button',
    ))
      control.disabled = next;
  }

  function showStatus(message = '') {
    statusText.textContent = message;
    statusText.hidden = !message;
  }

  type Change = (api: Client, boardId: string) => Promise<BoardAccess>;

  async function update(change?: Change) {
    const api = getClient();
    const boardId = activeBoardId;
    if (!api || !boardId || !dialog.open) return;
    // A user action supersedes a background read, never the reverse.
    if (pending === 'write' || (pending && !change)) return;
    pending = change ? 'write' : 'read';
    const token = ++loading;
    const current = () => api.active && dialog.open && token === loading;
    if (change || !confirmed) {
      setBusy(true);
      showStatus(confirmed ? '' : 'Loading…');
    }
    try {
      const next = await (change ? change(api, boardId) : api.access(boardId));
      if (!current()) return;
      // Preserve keyboard focus when a refresh returns the same people.
      if (change || JSON.stringify(next) !== JSON.stringify(confirmed))
        render(next);
      confirmed = next;
      showStatus('');
    } catch (error) {
      if (!current()) return;
      if (change && confirmed) render(confirmed);
      showStatus(
        error instanceof Error
          ? error.message
          : 'Could not load sharing settings.',
      );
    } finally {
      if (current()) {
        pending = undefined;
        if (confirmed) setBusy(false);
      }
    }
  }

  function emptyNote(container: HTMLElement, text: string) {
    const note = document.createElement('small');
    note.textContent = text;
    container.append(note);
  }

  function personRow(entry: BoardRequest | BoardMember) {
    const row = document.createElement('div');
    row.className = 'share-row';
    const label = formatIdentity(entry);
    const name = document.createElement('span');
    name.textContent = label;
    const controls = document.createElement('div');
    controls.className = 'share-controls';
    row.append(name, controls);

    function action(text: string, work: Change) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = text;
      button.setAttribute('aria-label', text + ' ' + label);
      button.onclick = () => void update(work);
      controls.append(button);
      return button;
    }
    const { userId } = entry;
    if ('role' in entry) {
      const editing = entry.role === 'editor';
      emptyNote(controls, editing ? 'Can edit' : 'Can view');
      action(editing ? 'Make viewer' : 'Make editor', (api, id) =>
        api.approveRequest(id, userId, editing ? 'viewer' : 'editor'),
      );
      action('Revoke', (api, id) => api.removeMember(id, userId));
    } else if (entry.status === 'blocked') {
      action('Unblock', (api, id) => api.removeRequest(id, userId));
      return row;
    } else {
      action('Approve', (api, id) => api.approveRequest(id, userId)).className =
        'button-primary';
      action('Deny', (api, id) => api.removeRequest(id, userId));
    }
    action('Block', (api, id) => api.blockRequester(id, userId));
    return row;
  }

  function render(state: BoardAccess) {
    blockToggle.checked = state.blockRequests;
    requestsList.replaceChildren();
    const pending = state.requests.filter((item) => item.status === 'pending');
    if (!pending.length) emptyNote(requestsList, 'No pending requests.');
    else for (const item of pending) requestsList.append(personRow(item));

    membersList.replaceChildren();
    const ownerRow = document.createElement('div');
    ownerRow.className = 'share-row';
    const you = document.createElement('span');
    you.textContent = 'You';
    const badge = document.createElement('small');
    badge.textContent = 'Owner';
    ownerRow.append(you, badge);
    membersList.append(ownerRow);
    for (const member of state.members) membersList.append(personRow(member));

    const blocked = state.requests.filter((item) => item.status === 'blocked');
    blockedList.replaceChildren();
    blockedSection.hidden = !blocked.length;
    for (const item of blocked) blockedList.append(personRow(item));
  }

  blockToggle.onchange = () => {
    const checked = blockToggle.checked;
    void update((api, id) => api.setBlockRequests(id, checked));
  };

  copyButton.onclick = async () => {
    try {
      await navigator.clipboard.writeText(linkInput.value);
      copyButton.textContent = 'Copied';
      setTimeout(() => {
        copyButton.textContent = 'Copy link';
      }, 1500);
    } catch {
      linkInput.select();
    }
  };

  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    activeBoardId = '';
    ++loading;
    pending = undefined;
    confirmed = undefined;
    requestsList.replaceChildren();
    membersList.replaceChildren();
    blockedList.replaceChildren();
    blockedSection.hidden = true;
    showStatus('');
  });

  return {
    open(boardId: string, name: string) {
      const api = getClient();
      if (!api) return;
      pending = undefined;
      blockToggle.checked = false;
      activeBoardId = boardId;
      boardTitle.textContent = name;
      const url = new URL(location.origin + location.pathname);
      url.searchParams.set('board', boardId);
      linkInput.value = url.href;
      copyButton.textContent = 'Copy link';
      requestsList.replaceChildren();
      membersList.replaceChildren();
      blockedList.replaceChildren();
      blockedSection.hidden = true;
      confirmed = undefined;
      if (!dialog.open) dialog.showModal();
      void update();
    },
    refresh: () => void update(),
    close() {
      dialog.close();
    },
  };
}
