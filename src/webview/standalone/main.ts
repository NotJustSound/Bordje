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
const output = document.querySelector('#status')!;
const controls = document.querySelectorAll<HTMLButtonElement>('nav button');
let opening = false;
function refresh() {
  const { name, dirty, pending } = status();
  document.title = (dirty ? '* ' : '') + name + ' · Bordje';
  output.textContent = dirty ? 'Unsaved changes' : 'Local copy · No autosave';
  for (const button of controls) button.disabled = opening || pending;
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
document
  .querySelector('#new')!
  .addEventListener('click', () => open(blankBoard()));
document.querySelector('#open')!.addEventListener('click', () => file.click());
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
  output.textContent = 'Download requested · Check your downloads';
}
document.querySelector('#download')!.addEventListener('click', download);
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
document
  .querySelector('#help')!
  .addEventListener('click', () =>
    document.querySelector<HTMLDialogElement>('#about')!.showModal(),
  );
for (const dialog of document.querySelectorAll('dialog'))
  dialog
    .querySelector('button')!
    .addEventListener('click', () => dialog.close());
refresh();
