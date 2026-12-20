import { fileLabel, type CanvasObject, type ObjectLayout } from '../model';
import { textSizePixels } from '../rendering/text-formatting';
import { resolveVisual, type TypeCatalog } from '../legend/types';

export const minimumObjectSize = 40;

/** Portable, conservative sans-serif metrics, shared by the host and canvas.
 * Allow a little font fallback slack so sizing does not depend on a mounted DOM.
 */
function textWidth(text: string, fontSize: number, bold = false): number {
  let units = 0;
  for (const char of text) {
    if (char === '\t') units += 3.2;
    else if (/[ilI.,'`:;!| ]/.test(char)) units += 0.36;
    else if (/[MW@%&#]/.test(char)) units += 1.05;
    else if (/[A-Z]/.test(char)) units += 0.8;
    else if (char.codePointAt(0)! > 255) units += 1.2;
    else units += 0.66;
  }
  return units * fontSize * (bold ? 1.08 : 1);
}

function lineCount(
  text: string,
  width: number,
  font: number,
  bold = false,
): number {
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    let used = 0;
    lines++;
    for (const word of paragraph.split(/(\s+)/)) {
      const size = textWidth(word, font, bold);
      if (used && used + size > width) {
        lines++;
        used = 0;
      }
      // overflow-wrap:anywhere also breaks words wider than the content box.
      for (const char of word) {
        const size = textWidth(char, font, bold);
        if (used && used + size > width) {
          lines++;
          used = 0;
        }
        used += size;
      }
    }
  }
  return lines;
}

/** Update numeric geometry before grouping/routing; modes never replace numbers.
 * Frames and drawings retain their own geometry rather than fitting their labels.
 */
export function fitObjectText(
  object: CanvasObject,
  layout: ObjectLayout,
  catalog?: TypeCatalog,
): void {
  if (object.kind || object.image || layout.drawing) return;
  const type = catalog?.types.find((item) => item.id === object.typeId);
  const widthMode = layout.widthMode ?? type?.style.widthMode;
  const heightMode = layout.heightMode ?? type?.style.heightMode;
  for (const axis of ['width', 'height'] as const)
    if (
      type &&
      layout[`${axis}Override`] === false &&
      (axis === 'width' ? widthMode : heightMode) !== 'auto'
    )
      layout[axis] = type.style[axis];
  if (widthMode !== 'auto' && heightMode !== 'auto') return;
  const visual = resolveVisual(
    object,
    layout,
    catalog ?? { schemaVersion: 1, types: [] },
  );
  if (visual.widthMode === 'auto')
    layout.minWidth =
      type && layout.widthOverride === false
        ? type.style.width
        : (layout.minWidth ?? layout.width);
  if (visual.heightMode === 'auto')
    layout.minHeight =
      type && layout.heightOverride === false
        ? type.style.height
        : (layout.minHeight ?? layout.height);
  const shape = visual.shape;
  const font = textSizePixels(visual.textSize);
  const rows = object.text.trim()
    ? [{ text: object.text, font, bold: visual.bold }]
    : [];
  const label =
    visual.displayName === false
      ? ''
      : (type?.name ??
        object.objectType ??
        (object.typeId ? `Missing type: ${object.typeId}` : ''));
  if (label) rows.unshift({ text: label.toUpperCase(), font: 12, bold: false });
  if (object.file)
    rows.push({ text: `Missing: ${fileLabel(object)}`, font: 10, bold: false });
  // Match the canvas content insets, including flowchart symbols.
  const [insetX, insetY] =
    shape === 'diamond' || shape === 'decision' || shape === 'sort'
      ? [0.2, 0.22]
      : shape === 'ellipse'
        ? [0.12, 0.12]
        : shape === 'merge'
          ? [0.3, 0.25]
          : shape === 'document' || shape === 'multiple-documents'
            ? [0.14, 0.225]
            : shape?.startsWith('custom:')
              ? [0.4, 0.4]
              : [0, 0];
  const paddingX = insetX ? 0 : 24;
  const paddingY = insetY ? 0 : shape === 'cylinder' ? 42 : 24;
  const iconHeight = visual.icon?.trim() ? 24 : 0;
  if (visual.widthMode === 'auto')
    layout.width = Math.max(
      minimumObjectSize,
      layout.minWidth ?? minimumObjectSize,
      Math.ceil(
        (rows.reduce(
          (widest, row) =>
            row.text
              .split('\n')
              .reduce(
                (width, line) =>
                  Math.max(width, textWidth(line, row.font, row.bold)),
                widest,
              ),
          0,
        ) +
          paddingX +
          4) /
          (1 - 2 * insetX),
      ),
    );
  if (visual.heightMode === 'auto') {
    const width = Math.max(1, layout.width * (1 - 2 * insetX) - paddingX - 4);
    const height = rows.reduce(
      (sum, row) =>
        sum + lineCount(row.text, width, row.font, row.bold) * row.font * 1.3,
      0,
    );
    layout.height = Math.max(
      minimumObjectSize,
      layout.minHeight ?? minimumObjectSize,
      rows.length || iconHeight
        ? Math.ceil(
            (height +
              Math.max(0, rows.length - 1) * 5 +
              paddingY +
              iconHeight +
              4) /
              (1 - 2 * insetY),
          )
        : 0,
    );
  }
}
