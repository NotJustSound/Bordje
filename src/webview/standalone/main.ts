import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolbarIcon } from '../controls/toolbar-icon';
import { vscode } from '../vscode-api';
import { connectAccount } from './account';
import { mountCanvas } from '../main';
import { parseBoard, type Board } from '../../board/model';
import { downloadBoard, replaceDocument, status } from './host';
import { hasVolatileEdits } from './sync';
import { hosted } from './draft';
import './style.css';

// Only the local host dispatches canvas messages. Ignore other browsing contexts.
window.addEventListener(
  'message',
  (event) => {
    if (event.source) event.stopImmediatePropagation();
  },
  true,
);
const file = document.querySelector<HTMLInputElement>('#file')!;
const root = document.querySelector<HTMLElement>('#root')!;
const gate = document.querySelector<HTMLElement>('#access-gate');
const alert = document.querySelector<HTMLElement>('#storage-warning')!;
if (hosted) {
  document.querySelector('#about h2')!.textContent =
    'Using Bordje in your browser';
  document.querySelector('#draft-help')!.removeAttribute('hidden');
}
let opening = false;
function refresh() {
  const { name, dirty, pending, restoring, warning } = status();
  root.inert = restoring || !!(gate && !gate.hidden);
  alert.hidden = !warning;
  if (alert.textContent !== warning) alert.textContent = warning;
  if (restoring) return;
  document.title =
    gate && !gate.hidden
      ? 'Permission required · Bordje'
      : (dirty ? '* ' : '') + name + ' · Bordje';
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    '.standalone-file-actions button, .standalone-help',
  ))
    button.disabled = opening || pending;
}
window.addEventListener('bordje-status', refresh);
window.addEventListener('beforeunload', (event) => {
  const { dirty, pending, unsavedGuest } = status();
  if (dirty || pending || unsavedGuest || hasVolatileEdits()) {
    event.preventDefault();
    event.returnValue = true;
  }
});

function open(board?: Board) {
  if (library && !library.leaveForFile()) return;
  if (replaceDocument(board)) {
    mountCanvas();
    library?.fileOpened();
  }
}
window.addEventListener('bordje-standalone-new', () =>
  library ? library.newBoard() : open(),
);
window.addEventListener('bordje-standalone-open', () => file.click());
file.addEventListener('change', async () => {
  const selected = file.files?.[0];
  if (!selected) return;
  file.value = '';
  opening = true;
  refresh();
  try {
    open(parseBoard(await selected.text()));
  } catch (error) {
    window.alert(
      'Could not open this board. ' +
        (error instanceof Error ? error.message : String(error)),
    );
  } finally {
    opening = false;
    refresh();
  }
});
function download() {
  if (
    opening ||
    status().pending ||
    status().restoring ||
    (gate && !gate.hidden)
  )
    return;
  downloadBoard();
}
window.addEventListener('bordje-standalone-save', download);
window.addEventListener('keydown', (event) => {
  if (
    event.defaultPrevented ||
    !(event.ctrlKey || event.metaKey) ||
    event.key.toLowerCase() !== 's'
  )
    return;
  event.preventDefault();
  if (event.repeat || event.isComposing) return;
  // Inline edits commit on blur. Let the host finish that edit before serializing.
  if (document.activeElement instanceof HTMLElement)
    document.activeElement.blur();
  setTimeout(download, 0);
});
window.addEventListener('bordje-standalone-help', () =>
  document.querySelector<HTMLDialogElement>('#about')!.showModal(),
);
for (const dialog of document.querySelectorAll('dialog'))
  dialog
    .querySelector('button')!
    .addEventListener('click', () => dialog.close());
refresh();

const account = document.querySelector<HTMLElement>('#account')!;
const library = vscode.account ? connectAccount(vscode.account) : undefined;
if (library) {
  account.hidden = false;
  document.querySelector('#draft-help')!.textContent =
    'Signed-in edits and new boards save to the cloud unless marked Local only. Guests use one browser draft. Opening a local file or starting a local board replaces the draft. Clearing site data can remove it.';
  document.querySelector('#save-help')!.textContent =
    'Boards → Save local copy';
  const dialog = document.querySelector<HTMLDialogElement>('#library')!;
  document.querySelector('#profile')!.addEventListener('click', () => {
    if (gate && !gate.hidden && vscode.account) {
      const panel =
        document.querySelector<HTMLDialogElement>('#access-account')!;
      panel.append(vscode.account);
      vscode.account.hidden = false;
      panel.showModal();
      vscode.account.dispatchEvent(new Event('account-visible'));
      return;
    }
    window.dispatchEvent(new Event('bordje-account'));
  });
  const icons = { save: 'save', open: 'folder', new: 'plus' } as const;
  for (const [action, name] of Object.entries(icons)) {
    const button = document.getElementById('local-' + action)!;
    createRoot(button.querySelector('.board-preview') ?? button).render(
      createElement(ToolbarIcon, { name }),
    );
    button.onclick = () => {
      if (action === 'new') return library.newBoard();
      dialog.close();
      window.dispatchEvent(new Event('bordje-standalone-' + action));
    };
  }
}
