import type {
  BoardAccess,
  BoardMember,
  BoardRequest,
  BoardShareLink,
  CreatedShareLink,
} from '../../board/cloud';
import {
  attachCopyButton,
  icon,
  iconButton,
  permission,
  permissionSelect,
  type ShareIcon,
} from './share-controls';
import { ApiError, type Client } from './sync';

function formatIdentity(entry: BoardMember | BoardRequest) {
  const login = entry.login?.trim() ?? '';
  const name = entry.displayName?.trim() ?? '';
  if ('role' in entry) return name || login || entry.userId;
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
  const resetCopy = attachCopyButton(linkInput, 'copy-share-link', 'Copy link');
  const createButton =
    dialog.querySelector<HTMLButtonElement>('#create-share-link')!;
  const createdPanel = dialog.querySelector<HTMLElement>(
    '#share-created-link',
  )!;
  const createdNote = dialog.querySelector<HTMLElement>('#share-created-note')!;
  const createdUrlInput =
    dialog.querySelector<HTMLInputElement>('#share-created-url')!;
  const resetCreatedCopy = attachCopyButton(
    createdUrlInput,
    'copy-created-link',
    'Copy share link',
  );
  const revokeCreated = iconButton('trash', 'Revoke share link', () => {
    if (createdLinkId) revokeLink(createdLinkId);
  });
  createdPanel.append(revokeCreated);
  const roleSelect = permissionSelect('Share link permission', 'viewer', () => {
    if (confirmed) renderLinks(confirmed.links);
  });
  roleSelect.id = 'share-link-role';
  createdPanel.before(roleSelect);
  const linksList = dialog.querySelector<HTMLElement>('#share-links-list')!;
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
  let createdLinkId = '';
  let loading = 0;
  let pending: 'read' | 'write' | undefined;
  let confirmed: BoardAccess | undefined;

  function hideCreated() {
    createdLinkId = '';
    createdUrlInput.value = '';
    createdPanel.hidden = true;
    createdNote.hidden = true;
    resetCreatedCopy();
  }

  function setBusy(next: boolean) {
    for (const control of dialog.querySelectorAll<
      HTMLButtonElement | HTMLSelectElement | HTMLInputElement
    >(
      'section button:not(select > button), section select, #share-block-requests',
    ))
      control.disabled = next;
  }

  function showStatus(message = '') {
    statusText.textContent = message;
    statusText.hidden = !message;
  }

  type Change = (
    api: Client,
    boardId: string,
  ) => Promise<BoardAccess | { link: CreatedShareLink; access: BoardAccess }>;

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
      const result = await (change
        ? change(api, boardId)
        : api.access(boardId));
      if (!current()) return;
      let next: BoardAccess;
      if ('link' in result) {
        next = result.access;
        const url = new URL(linkInput.value);
        url.hash = 'share=' + encodeURIComponent(result.link.token);
        createdLinkId = result.link.id;
        createdUrlInput.value = url.href;
        resetCreatedCopy();
      } else next = result;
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
    row.append(name);

    function action(symbol: ShareIcon, text: string, work: Change) {
      row.append(
        iconButton(symbol, text + ' ' + label, () => void update(work)),
      );
    }
    const { userId } = entry;
    if ('role' in entry) {
      row.prepend(
        permissionSelect(
          'Permission for ' + label,
          entry.role,
          (role) =>
            void update((api, id) => api.approveRequest(id, userId, role)),
        ),
      );
      action('close', 'Revoke', (api, id) => api.removeMember(id, userId));
    } else if (entry.status === 'blocked') {
      action('undo', 'Unblock', (api, id) => api.removeRequest(id, userId));
      return row;
    } else {
      action('check', 'Approve', (api, id) => api.approveRequest(id, userId));
      action('close', 'Deny', (api, id) => api.removeRequest(id, userId));
    }
    action('block', 'Block', (api, id) => api.blockRequester(id, userId));
    return row;
  }

  function revokeLink(linkId: string) {
    void update((api, id) => api.deleteShareLink(id, linkId));
  }

  function linkRow(link: BoardShareLink) {
    const row = document.createElement('div');
    row.className = 'share-row';
    const roleLabel = permission[link.role] + ' link';
    const name = document.createElement('span');
    name.textContent = `${roleLabel} · Created ${new Date(link.created).toLocaleDateString()}`;
    row.append(
      icon(link.role),
      name,
      iconButton('trash', 'Revoke ' + roleLabel, () => revokeLink(link.id)),
    );
    return row;
  }

  function renderLinks(links: BoardShareLink[]) {
    // The permission picker configures the next link. Never show a URL
    // beside a permission it doesn't grant, or list the same link twice.
    const created = links.find((link) => link.id === createdLinkId);
    if (createdLinkId && !created) hideCreated();
    const showUrl = created?.role === roleSelect.value;
    createdPanel.hidden = !showUrl;
    createdNote.hidden = !showUrl;
    linksList.replaceChildren();
    if (!links.length) emptyNote(linksList, 'No active share links.');
    for (const link of links) {
      if (showUrl && link === created) continue;
      linksList.append(linkRow(link));
    }
  }

  function render(state: BoardAccess) {
    blockToggle.checked = state.blockRequests;
    renderLinks(state.links);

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

  createButton.onclick = () => {
    const role = roleSelect.value === 'editor' ? 'editor' : 'viewer';
    void update(async (api, id) => {
      try {
        return await api.createShareLink(id, role);
      } catch (error) {
        if (error instanceof ApiError && error.status === 409)
          throw new Error(
            'Share link limit reached. Revoke an unused link first.',
            { cause: error },
          );
        throw error;
      }
    });
  };

  blockToggle.onchange = () => {
    const checked = blockToggle.checked;
    void update((api, id) => api.setBlockRequests(id, checked));
  };

  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    activeBoardId = '';
    ++loading;
    pending = undefined;
    confirmed = undefined;
    hideCreated();
    linksList.replaceChildren();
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
      resetCopy();
      hideCreated();
      linksList.replaceChildren();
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
