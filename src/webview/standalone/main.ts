import { mountCanvas } from '../main';
import { parseBoard, type Board } from '../../board/model';
import { blankBoard, downloadBoard, replaceDocument, status } from './host';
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
let opening = false;
function refresh() {
  const { name, dirty, pending } = status();
  document.title = (dirty ? '* ' : '') + name + ' · Bordje';
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    '.standalone-file-actions button, .standalone-help',
  ))
    button.disabled = opening || pending;
}
window.addEventListener('bordje-status', refresh);
window.addEventListener('beforeunload', (event) => {
  if (status().dirty || status().pending) {
    event.preventDefault();
    event.returnValue = true;
  }
});

function open(board: Board) {
  if (replaceDocument(board)) mountCanvas();
}
window.addEventListener('bordje-standalone-new', () => open(blankBoard()));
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
  if (opening || status().pending) return;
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
