import type { GroupPaint } from '../rendering/group-paint';
import {
  allObjects,
  invariant,
  isId,
  isTypeId,
  record,
  validateOperation,
  type Board,
  type Operation,
} from '../model';
import { resolveVisual, typedLayout, type TypeCatalog } from '../legend/types';

export type PropertyOperation = Extract<
  Operation,
  {
    type:
      | 'updateObject'
      | 'updateVisual'
      | 'updateConnector'
      | 'updateConnectorVisual'
      | 'invertConnector';
  }
>;
type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
export type SelectionEdit =
  | WithoutId<PropertyOperation>
  | { type: 'updateGroupPaint'; changes: Partial<GroupPaint>[] }
  | { type: 'assignType'; typeId?: string }
  | { type: 'assignGroupType'; templateId?: string };

export function validateSelectionEdit(
  ids: unknown,
  edit: unknown,
): asserts edit is SelectionEdit {
  invariant(
    Array.isArray(ids) &&
      ids.length > 0 &&
      ids.length <= 10000 &&
      ids.every(isId) &&
      new Set(ids).size === ids.length,
    'Invalid edit selection.',
  );
  invariant(record(edit), 'Invalid selection edit.');
  if (edit.type === 'updateGroupPaint') {
    invariant(
      Array.isArray(edit.changes) && edit.changes.length === ids.length,
      'Missing group paint changes.',
    );
    for (const changes of edit.changes) {
      invariant(
        record(changes) &&
          Object.keys(changes).every((key) =>
            [
              'fill',
              'groupFill',
              'groupOutline',
              'groupFillColour',
              'groupOutlineColour',
              'groupAutoColour',
            ].includes(key),
          ),
        'Invalid group paint changes.',
      );
      validateOperation({ type: 'updateVisual', id: ids[0], changes });
    }
    return;
  }
  if (edit.type === 'assignType') {
    invariant(
      edit.typeId === undefined || isTypeId(edit.typeId),
      'Invalid type assignment.',
    );
    return;
  }
  if (edit.type === 'assignGroupType') {
    invariant(
      edit.templateId === undefined || isId(edit.templateId),
      'Invalid group type assignment.',
    );
    return;
  }
  invariant(
    [
      'updateObject',
      'updateVisual',
      'updateConnector',
      'updateConnectorVisual',
      'invertConnector',
    ].includes(String(edit.type)),
    'Unsupported selection edit.',
  );
  validateOperation({ ...edit, id: ids[0] });
}

/** Only explicit targets are edited; file links and shared type styles stay host-owned. */
export function selectionOperations(
  board: Board,
  catalog: TypeCatalog,
  ids: string[],
  edit: SelectionEdit,
): Operation[] {
  validateSelectionEdit(ids, edit);
  invariant(
    edit.type !== 'assignGroupType',
    'Group types use template assignment.',
  );
  const objects = allObjects(board);
  return ids.map((id, index): Operation => {
    const object = objects.find((item) => item.id === id);
    if (edit.type === 'updateGroupPaint') {
      invariant(object?.kind === 'group', 'Select a group to edit its paint.');
      return { type: 'updateVisual', id, changes: edit.changes[index] };
    }
    const objectEdit = ['assignType', 'updateObject', 'updateVisual'].includes(
      edit.type,
    );
    invariant(
      objectEdit ? object : board.edges.some((edge) => edge.id === id),
      objectEdit ? 'Object no longer exists.' : 'Connector no longer exists.',
    );
    if (edit.type === 'assignType') {
      const type = catalog.types.find((item) => item.id === edit.typeId);
      invariant(
        edit.typeId === undefined || type,
        'This type is missing from the board legend.',
      );
      const visual = board.layout.objects[id];
      return {
        type: 'setType',
        id,
        typeId: edit.typeId,
        ...(type?.style.shape === 'group' ? { kind: type.style.shape } : {}),
        visual: type
          ? typedLayout({
              ...visual,
              widthOverride: visual.width !== type.style.width,
              heightOverride: visual.height !== type.style.height,
            })
          : resolveVisual(object!, visual, catalog),
      };
    }
    return { ...edit, id };
  });
}
