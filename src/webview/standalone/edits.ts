import {
  applyOperation,
  applyOperations,
  invariant,
  type Board,
} from '../../board/model';
import type { Intent } from '../../board/protocol/messages';
import { selectionOperations } from '../../board/editing/multi-edit';
import { cleanLayout } from '../../board/layout/commands';
import {
  convertLegendType,
  createLegendType,
} from '../../board/legend/instances';
import { legendEntries, orderEntries } from '../../board/legend/order';
import {
  assignGroupTypeSelection,
  editTemplate,
  placeTemplate,
} from '../../board/legend/templates';
import {
  createObjectType,
  editTypes,
  emptyCatalog,
  saveObjectLabel,
  saveObjectType,
  setObjectTypeLabel,
} from '../../board/legend/types';

const uuid = () => crypto.randomUUID();

export interface Edit {
  board: Board;
  focusId?: string;
  selectionIds?: string[];
}

// Only board-local changes belong here. File access and the clipboard are host actions.
export async function editBoard(board: Board, intent: Intent): Promise<Edit> {
  const catalog = board.legend ?? emptyCatalog();
  switch (intent.type) {
    case 'renameBoard': {
      const name = intent.name
        .trim()
        .replace(/\.bordje\.json$/i, '')
        .trim();
      invariant(
        name && !/[\\/:*?"<>|]/.test(name),
        'Choose a board name without a path.',
      );
      return { board: { ...board, name } };
    }
    case 'operation':
      return {
        board: applyOperation(board, intent.operation),
        focusId:
          intent.operation.type === 'createGroup'
            ? intent.operation.groupId
            : undefined,
      };
    case 'cleanLayout':
      return { board: await cleanLayout(board, intent) };
    case 'unlinkFile':
      return {
        board: applyOperation(board, { type: 'setFile', id: intent.id }),
      };
    case 'editSelection':
    case 'assignType': {
      const ids = intent.type === 'assignType' ? [intent.id] : intent.ids;
      const edit = intent.type === 'assignType' ? intent : intent.edit;
      if (edit.type === 'assignGroupType')
        return { board: assignGroupTypeSelection(board, ids, edit.templateId) };
      return {
        board: applyOperations(
          board,
          selectionOperations(board, catalog, ids, edit),
        ),
      };
    }
    case 'addTypedObject': {
      const type = catalog.types.find((item) => item.id === intent.typeId);
      invariant(type, 'This type is missing from the board legend.');
      const id = uuid();
      const { shape, width, height } = type.style;
      return {
        focusId: id,
        board: applyOperation(board, {
          type: 'addObject',
          node: {
            id,
            text: '',
            typeId: type.id,
            ...(shape === 'group' ? { kind: shape } : {}),
          },
          visual: {
            ...intent.position,
            width,
            height,
            widthOverride: false,
            heightOverride: false,
          },
        }),
      };
    }
    case 'organizeLegend': {
      const available = legendEntries(board, catalog);
      const ordered = orderEntries(intent.rows);
      invariant(
        ordered.length === available.size &&
          ordered.every((entry) => available.has(entry)),
        'The Legend entries changed. Try again.',
      );
      return { board: { ...board, legendOrder: intent.rows } };
    }
    case 'createLegendType':
      return { board: createLegendType(board, catalog, intent.sourceId, uuid) };
    case 'convertLegendType':
      return {
        board: convertLegendType(
          board,
          catalog,
          intent.entry,
          intent.shape,
          uuid,
        ),
      };
    case 'saveType':
      return {
        board: editTypes(board, catalog, {
          type: intent.definition,
          previousTypeId: intent.previousTypeId,
        }),
      };
    case 'removeLegendEntries':
      return {
        board: editTypes(board, catalog, { removeEntries: intent.entries }),
      };
    case 'createObjectType':
      return {
        board: createObjectType(board, catalog, intent.id, intent.name, uuid),
      };
    case 'saveObjectType':
      return { board: saveObjectType(board, catalog, intent.id) };
    case 'setObjectTypeLabel':
      return {
        board: setObjectTypeLabel(board, catalog, intent.id, intent.label),
      };
    case 'saveObjectLabel':
      return {
        board: saveObjectLabel(board, catalog, intent.id, intent.label, uuid),
      };
    case 'placeTemplate': {
      const next = placeTemplate(
        board,
        intent.templateId,
        intent.position,
        uuid,
      );
      return { board: next.board, focusId: next.rootId };
    }
    case 'createTemplate':
    case 'assignTemplate':
    case 'saveTemplate':
    case 'updateTemplate':
    case 'detachTemplate':
    case 'renameTemplate':
    case 'deleteTemplate':
      return { board: editTemplate(board, catalog, intent, uuid) };
    default:
      throw new Error(
        'This action requires a project folder in the Bordje VS Code extension.',
      );
  }
}
