import { artworkBounds } from '../canvas/artwork-bounds';
import { copySelection } from '../../board/editing/clipboard';
import { allObjects, type Board } from '../../board/model';
import type { TypeCatalog } from '../../board/legend/types';
import {
  planImageExport,
  type ImageExportOptions,
} from '../../board/images/export';
import { captureBoardImage, includedInImage } from './inspect-board';

export function exportScope(
  board: Board,
  catalog: TypeCatalog,
  selection: string[],
) {
  const snapshot = copySelection(board, catalog, selection);
  const ids = new Set(
    [...allObjects(snapshot), ...snapshot.edges].map((item) => item.id),
  );
  return { ids, bounds: renderedBounds(document, ids) };
}
export function renderedBounds(scope: ParentNode, ids: Set<string>) {
  const viewport = scope.querySelector<HTMLElement>('.react-flow__viewport');
  if (!viewport)
    throw new Error('Wait for the canvas to render before exporting.');
  const origin = viewport.getBoundingClientRect();
  const zoom = new DOMMatrix(getComputedStyle(viewport).transform).a;
  const boxes = [
    ...viewport.querySelectorAll<HTMLElement>(
      '.react-flow__node, .react-flow__edge, .connection-label-layer',
    ),
  ]
    .filter((element) => includedInImage(element, ids))
    .map((element) =>
      artworkBounds(
        element.matches('.connection-label-layer')
          ? (element.querySelector('.connection-label') ?? element)
          : element,
      ),
    )
    .filter((box) => box.width > 0 || box.height > 0);
  if (!boxes.length)
    throw new Error(
      'Select at least one rendered object or relationship to export.',
    );
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.right));
  const bottom = Math.max(...boxes.map((box) => box.bottom));
  return {
    x: (left - origin.left) / zoom - 24,
    y: (top - origin.top) / zoom - 24,
    width: (right - left) / zoom + 48,
    height: (bottom - top) / zoom + 48,
  };
}

export async function renderExport(
  scope: ReturnType<typeof exportScope>,
  settings: ImageExportOptions,
) {
  return captureBoardImage(planImageExport(scope.bounds, settings.scale), {
    settings,
    ids: scope.ids,
  });
}

/** Start clipboard access in the click gesture; Chromium can await the PNG blob. */
export async function copyPng(data: Promise<string>) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error(
      'Image clipboard access is unavailable here. Use Export selection to save a PNG.',
    );
  }
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        'image/png': data.then((base64) => {
          const bytes = Uint8Array.from(atob(base64), (character) =>
            character.charCodeAt(0),
          );
          return new Blob([bytes], { type: 'image/png' });
        }),
      }),
    ]);
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : 'Copy failed.'} Use Export selection to save a PNG.`,
      { cause: error },
    );
  }
}
