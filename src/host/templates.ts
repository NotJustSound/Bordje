import { randomUUID } from 'node:crypto';
import { allObjects, parseBoard } from '../board/model';
import { editTemplate, placeTemplate } from '../board/legend/templates';
import type { Intent } from '../board/protocol/messages';
import { resolveVisual, type TypeCatalog } from '../board/legend/types';
import type { BoardDocument } from './document';
import type { Shape } from '../board/rendering/shapes';

export async function applyTemplateIntent(
  document: BoardDocument,
  revision: number,
  catalog: TypeCatalog,
  intent: Extract<
    Intent,
    {
      type:
        | 'createTemplate'
        | 'assignTemplate'
        | 'saveTemplate'
        | 'updateTemplate'
        | 'detachTemplate'
        | 'renameTemplate'
        | 'deleteTemplate'
        | 'placeTemplate';
    }
  >,
  ensureShape: (shape: Shape) => Promise<void>,
): Promise<string | undefined> {
  document.requireRevision(revision);
  const board = parseBoard(document.text.getText());
  if (intent.type === 'placeTemplate') {
    const next = placeTemplate(
      board,
      intent.templateId,
      intent.position,
      randomUUID,
    );
    const root = allObjects(next.board).find(
      (node) => node.id === next.rootId,
    )!;
    for (const object of allObjects({ nodes: [root] })) {
      const layout = next.board.layout.objects[object.id];
      await ensureShape(resolveVisual(object, layout, catalog).shape);
    }
    await document.replace(revision, next.board);
    return next.rootId;
  }
  await document.replace(
    revision,
    editTemplate(board, catalog, intent, randomUUID),
  );
  return;
}
