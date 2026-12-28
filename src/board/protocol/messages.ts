import { validToolbar, type ToolbarItem } from '../rendering/toolbar';
import { exportImageLimits } from '../images/export';
import { imageLimits, type BoardImagePlan } from '../images/types';
import { parseHotkeys, type Hotkeys } from './hotkeys';
import { imageAssetLimits, type ImageAssetsState } from '../images/assets';
import {
  paletteEntries,
  isHexColour,
  type PaletteValues,
  type SyntaxPaletteValues,
} from '../rendering/colours';
import type { AiEditSummary } from '../ai/ai-edits';
import {
  validateSelectionEdit,
  type SelectionEdit,
} from '../editing/multi-edit';
import {
  invariant,
  isId,
  isTypeId,
  isPosition,
  record,
  validateOperation,
  type Board,
  type Operation,
  type Position,
} from '../model';
import {
  validateType,
  type ObjectType,
  type LegendState,
} from '../legend/types';
import {
  isShape,
  type Shape,
  type CustomShape,
  type ShapeLibrary,
} from '../rendering/shapes';
import { validateCustomShape } from '../rendering/svg';
import {
  validateLegendOrder,
  type LegendEntry,
  type LegendRow,
} from '../legend/order';
import {
  validateTemplateName,
  validateGroupTypeSettings,
  type GroupTypeSettings,
} from '../legend/templates';

export type Intent =
  | { type: 'renameBoard'; name: string }
  | { type: 'exportImage'; format: 'png' | 'jpg'; data: string }
  | { type: 'createTemplate'; settings: GroupTypeSettings }
  | { type: 'assignTemplate'; id: string; templateId: string }
  | {
      type: 'saveTemplate';
      id: string;
      name: string;
      description?: string;
      settings?: GroupTypeSettings;
      templateId?: string;
    }
  | {
      type: 'updateTemplate';
      templateId: string;
      settings: GroupTypeSettings;
      expected?: GroupTypeSettings;
    }
  | { type: 'detachTemplate'; id: string }
  | { type: 'renameTemplate'; templateId: string; name: string }
  | { type: 'deleteTemplate'; templateId: string }
  | { type: 'placeTemplate'; templateId: string; position: Position }
  | { type: 'undoAiEdit'; editId: string }
  | { type: 'cleanLayout'; direction: 'right' | 'down'; ids: string[] }
  | { type: 'pasteContext'; position: Position }
  | { type: 'copyContext'; ids: string[]; mode: 'connections' | 'selection' }
  | {
      type: 'importImage';
      position: Position;
      clipboardBytes?: Uint8Array<ArrayBuffer>;
    }
  | { type: 'importSvg' }
  | {
      type: 'setUiPreferences';
      showLegend: boolean;
      bundleConnections: boolean;
    }
  | { type: 'setHotkeys'; hotkeys: Hotkeys; expected: Hotkeys }
  | { type: 'setGridWidth'; width: number }
  | { type: 'setToolbar'; items: ToolbarItem[] }
  | { type: 'saveShape'; definition: CustomShape; expected: CustomShape }
  | { type: 'copyLegend' }
  | {
      type: 'removeLegendEntries';
      legendRevision: string;
      entries: LegendEntry[];
    }
  | { type: 'organizeLegend'; legendRevision: string; rows: LegendRow[] }
  | { type: 'createLegendType'; legendRevision: string; sourceId?: string }
  | {
      type: 'convertLegendType';
      legendRevision: string;
      entry: LegendEntry;
      shape: Shape;
    }
  | { type: 'setLegendVisibility'; visible: boolean }
  | { type: 'pasteLegend'; legendRevision: string }
  | {
      type: 'saveType';
      legendRevision: string;
      definition: ObjectType;
      previousTypeId?: string;
    }
  | { type: 'saveObjectType'; legendRevision: string; id: string }
  | {
      type: 'createObjectType';
      legendRevision: string;
      id: string;
      name: string;
    }
  | { type: 'addTypedObject'; typeId: string; position: Position }
  | { type: 'assignType'; id: string; typeId?: string }
  | { type: 'editSelection'; ids: string[]; edit: SelectionEdit }
  | { type: 'operation'; operation: Operation }
  | { type: 'compactToBoard'; ids: string[] }
  | {
      type: 'setObjectTypeLabel' | 'saveObjectLabel';
      id: string;
      label: string;
      legendRevision: string;
    }
  | { type: 'linkFile'; ids: string[] }
  | { type: 'unlinkFile'; id: string }
  | { type: 'dropFiles'; uris: string[]; position: Position }
  | { type: 'openFile'; id: string }
  | { type: 'openWebLink'; id: string };
export type ClientMessage =
  | { type: 'activity'; activity: import('../live').Activity }
  | { type: 'draft'; fields: string[] }
  | { type: 'draftInput'; field: string; value: string }
  | { type: 'dismissAiEdit'; editId: string }
  | {
      type: 'imageDecoded';
      token: string;
      width?: number;
      height?: number;
      error?: string;
    }
  | { type: 'boardImage'; requestId: string; data?: string; error?: string }
  | { type: 'palette'; colours: PaletteValues }
  | { type: 'selection'; ids: string[] }
  | {
      type:
        'ready' | 'openJson' | 'openLegend' | 'openSupport' | 'undo' | 'redo';
    }
  | { type: 'intent'; operationId: string; revision: number; intent: Intent };
export type HostMessage =
  | { type: 'presence'; peers: import('../live').Peer[]; notice?: string }
  | { type: 'decodeImage'; token: string; revision: number; src: string }
  | {
      type: 'viewBoard';
      requestId: string;
      revision: number;
      plan: BoardImagePlan;
    }
  | { type: 'syntaxColours'; colours: SyntaxPaletteValues }
  | { type: 'aiEdit'; edit?: AiEditSummary }
  | {
      type: 'state';
      revision: number;
      board: Board;
      missing: string[];
      legend: LegendState;
      readOnly?: boolean;
      live?: boolean;
      shapeLibrary?: ShapeLibrary;
      imageAssets?: ImageAssetsState;
      uiPreferences?: { showLegend: boolean; bundleConnections: boolean };
      gridWidth?: number;
      hotkeys?: Hotkeys;
    }
  | { type: 'invalid'; revision: number; error: string }
  | {
      type: 'result';
      operationId: string;
      error?: string;
      focusId?: string;
      selectionIds?: string[];
      importedShapeId?: CustomShape['id'];
    };

export function parseClientMessage(value: unknown): ClientMessage {
  if (record(value) && value.type === 'imageDecoded') {
    invariant(
      isId(value.token) &&
        (value.error === undefined ||
          (typeof value.error === 'string' && value.error.length <= 500)) &&
        (value.width === undefined ||
          (Number.isInteger(value.width) &&
            Number(value.width) > 0 &&
            Number(value.width) <= 8192)) &&
        (value.height === undefined ||
          (Number.isInteger(value.height) &&
            Number(value.height) > 0 &&
            Number(value.height) <= 8192)),
      'Invalid image decode response.',
    );
    return value as ClientMessage;
  }
  invariant(record(value), 'Invalid message.');
  if (value.type === 'dismissAiEdit') {
    invariant(isId(value.editId), 'Invalid AI edit identity.');
    return { type: 'dismissAiEdit', editId: value.editId };
  }
  if (value.type === 'boardImage') {
    invariant(
      isId(value.requestId) &&
        ((typeof value.data === 'string' &&
          value.data.length > 0 &&
          value.data.length <= Math.ceil(imageLimits.bytes / 3) * 4 &&
          /^[A-Za-z0-9+/]*={0,2}$/.test(value.data) &&
          value.error === undefined) ||
          (typeof value.error === 'string' &&
            value.error.length > 0 &&
            value.error.length <= 1000 &&
            value.data === undefined)),
      'Invalid board image response.',
    );
    return value as ClientMessage;
  }
  if (value.type === 'palette') {
    invariant(
      record(value.colours) &&
        Object.keys(value.colours).length === paletteEntries.length &&
        paletteEntries.every((entry) =>
          isHexColour((value.colours as Record<string, unknown>)[entry.id]),
        ),
      'Invalid theme palette.',
    );
    return value as unknown as ClientMessage;
  }
  if (value.type === 'draftInput') {
    invariant(
      typeof value.field === 'string' &&
        /^((name|comment):|(text|label|comment):[0-9a-f-]{36})$/.test(
          value.field,
        ) &&
        typeof value.value === 'string' &&
        value.value.length <= 1024 * 1024,
      'Invalid local input.',
    );
    return { type: 'draftInput', field: value.field, value: value.value };
  }
  if (value.type === 'draft') {
    invariant(
      Array.isArray(value.fields) &&
        value.fields.length <= 100 &&
        value.fields.every(
          (field) =>
            typeof field === 'string' &&
            /^((name|comment):|(geometry|text|comment|label):[0-9a-f-]{36})$/.test(
              field,
            ),
        ),
      'Invalid draft.',
    );
    return { type: 'draft', fields: value.fields };
  }
  if (value.type === 'activity') {
    const a = value.activity;
    invariant(
      record(a) &&
        Array.isArray(a.selection) &&
        a.selection.length <= 100 &&
        a.selection.every(isId) &&
        Array.isArray(a.preview) &&
        a.preview.length <= 100 &&
        a.preview.every(
          (p) =>
            record(p) &&
            isId(p.id) &&
            isPosition(p) &&
            Number.isFinite(p.width) &&
            Number.isFinite(p.height),
        ) &&
        (a.cursor === undefined || isPosition(a.cursor)),
      'Invalid activity.',
    );
    return value as ClientMessage;
  }
  if (value.type === 'selection') {
    invariant(
      Array.isArray(value.ids) && value.ids.every(isId),
      'Invalid selection.',
    );
    return value as ClientMessage;
  }
  if (
    value.type === 'ready' ||
    value.type === 'openJson' ||
    value.type === 'openLegend' ||
    value.type === 'openSupport' ||
    value.type === 'undo' ||
    value.type === 'redo'
  )
    return { type: value.type };
  invariant(
    value.type === 'intent' &&
      isId(value.operationId) &&
      Number.isInteger(value.revision) &&
      (value.revision as number) >= 0 &&
      record(value.intent),
    'Invalid intent envelope.',
  );
  const intent = value.intent;
  switch (intent.type) {
    case 'renameBoard':
      invariant(typeof intent.name === 'string', 'Invalid board name.');
      break;
    case 'exportImage':
      invariant(
        (intent.format === 'png' || intent.format === 'jpg') &&
          typeof intent.data === 'string' &&
          intent.data.length > 0 &&
          intent.data.length <= Math.ceil(exportImageLimits.bytes / 3) * 4 &&
          intent.data.length % 4 === 0 &&
          /^[A-Za-z0-9+/]*={0,2}$/.test(intent.data),
        'Invalid exported image.',
      );
      break;
    case 'createTemplate':
      validateGroupTypeSettings(intent.settings);
      break;
    case 'assignTemplate':
      invariant(
        isId(intent.id) && isId(intent.templateId),
        'Invalid group type assignment.',
      );
      break;
    case 'saveTemplate':
      invariant(isId(intent.id), 'Invalid template group.');
      validateTemplateName(intent.name);
      if (intent.settings !== undefined)
        validateGroupTypeSettings(intent.settings);
      invariant(
        intent.templateId === undefined || isId(intent.templateId),
        'Invalid group type.',
      );
      invariant(
        intent.description === undefined ||
          typeof intent.description === 'string',
        'Invalid group type description.',
      );
      break;
    case 'updateTemplate':
      invariant(isId(intent.templateId), 'Invalid group type.');
      validateGroupTypeSettings(intent.settings);
      if (intent.expected !== undefined)
        validateGroupTypeSettings(intent.expected);
      break;
    case 'detachTemplate':
      invariant(isId(intent.id), 'Invalid group.');
      break;
    case 'renameTemplate':
      validateTemplateName(intent.name);
      invariant(isId(intent.templateId), 'Invalid template.');
      break;
    case 'deleteTemplate':
    case 'placeTemplate':
      invariant(isId(intent.templateId), 'Invalid template.');
      if (intent.type === 'placeTemplate')
        invariant(isPosition(intent.position), 'Invalid template position.');
      break;
    case 'undoAiEdit':
      invariant(isId(intent.editId), 'Invalid AI edit identity.');
      break;
    case 'cleanLayout':
      invariant(
        Array.isArray(intent.ids) &&
          intent.ids.every(isId) &&
          (intent.direction === 'right' || intent.direction === 'down'),
        'Invalid layout request.',
      );
      break;
    case 'copyContext':
      invariant(
        Array.isArray(intent.ids) &&
          intent.ids.every(isId) &&
          (intent.mode === 'connections' || intent.mode === 'selection'),
        'Invalid context selection.',
      );
      break;
    case 'pasteContext':
      invariant(isPosition(intent.position), 'Invalid paste position.');
      break;
    case 'importImage':
      invariant(isPosition(intent.position), 'Invalid image placement.');
      invariant(
        intent.clipboardBytes === undefined ||
          (intent.clipboardBytes instanceof Uint8Array &&
            intent.clipboardBytes.byteLength > 0 &&
            intent.clipboardBytes.byteLength <= imageAssetLimits.bytes),
        'Invalid clipboard image. Paste an image no larger than 8 MiB.',
      );
      break;
    case 'importSvg':
      break;
    case 'setUiPreferences':
      invariant(
        typeof intent.showLegend === 'boolean' &&
          typeof intent.bundleConnections === 'boolean',
        'Invalid display preferences.',
      );
      break;
    case 'setHotkeys':
      parseHotkeys(intent.hotkeys);
      parseHotkeys(intent.expected);
      break;
    case 'setGridWidth':
      invariant(
        typeof intent.width === 'number' &&
          Number.isInteger(intent.width) &&
          intent.width >= 1 &&
          intent.width <= 200,
        'Grid width must be a whole number from 1 to 200.',
      );
      break;
    case 'setToolbar':
      invariant(validToolbar(intent.items), 'Invalid toolbar layout.');
      break;
    case 'saveShape':
      validateCustomShape(intent.definition);
      validateCustomShape(intent.expected);
      break;
    case 'copyLegend':
      break;
    case 'removeLegendEntries':
      invariant(
        typeof intent.legendRevision === 'string' &&
          Array.isArray(intent.entries) &&
          intent.entries.length > 0 &&
          intent.entries.every((entry) => typeof entry === 'string'),
        'Invalid Legend selection.',
      );
      validateLegendOrder(intent.entries);
      break;
    case 'organizeLegend':
      invariant(
        typeof intent.legendRevision === 'string',
        'Invalid Legend revision.',
      );
      validateLegendOrder(intent.rows);
      break;
    case 'createLegendType':
      invariant(
        typeof intent.legendRevision === 'string' &&
          (intent.sourceId === undefined || isId(intent.sourceId)),
        'Invalid new Legend type.',
      );
      break;
    case 'convertLegendType':
      invariant(
        typeof intent.legendRevision === 'string' &&
          typeof intent.entry === 'string' &&
          isShape(intent.shape),
        'Invalid type shape change.',
      );
      validateLegendOrder([intent.entry]);
      break;
    case 'setLegendVisibility':
      invariant(
        typeof intent.visible === 'boolean',
        'Invalid Legend visibility.',
      );
      break;
    case 'pasteLegend':
      invariant(
        typeof intent.legendRevision === 'string',
        'Invalid legend revision.',
      );
      break;
    case 'saveType':
      invariant(
        typeof intent.legendRevision === 'string',
        'Invalid legend revision.',
      );
      invariant(
        intent.previousTypeId === undefined || isTypeId(intent.previousTypeId),
        'Invalid previous type name.',
      );
      validateType(intent.definition);
      break;
    case 'createObjectType':
      invariant(
        typeof intent.legendRevision === 'string' &&
          isId(intent.id) &&
          isTypeId(intent.name),
        'Invalid new object type.',
      );
      break;
    case 'saveObjectType':
      invariant(
        typeof intent.legendRevision === 'string' && isId(intent.id),
        'Invalid object type save.',
      );
      break;
    case 'addTypedObject':
      invariant(
        isTypeId(intent.typeId) && isPosition(intent.position),
        'Invalid typed object.',
      );
      break;
    case 'editSelection':
      validateSelectionEdit(intent.ids, intent.edit);
      break;
    case 'assignType':
      invariant(
        isId(intent.id) &&
          (intent.typeId === undefined || isTypeId(intent.typeId)),
        'Invalid type assignment.',
      );
      break;
    case 'operation':
      validateOperation(intent.operation);
      invariant(
        intent.operation.type !== 'setFile' &&
          intent.operation.type !== 'setType' &&
          !(
            intent.operation.type === 'addObject' &&
            (intent.operation.node.file !== undefined ||
              intent.operation.node.typeId !== undefined)
          ) &&
          !(
            intent.operation.type === 'addLinkedObject' &&
            intent.operation.node.file !== undefined
          ),
        'File references and project types must be validated by the host.',
      );
      break;
    case 'dropFiles':
      invariant(isPosition(intent.position), 'Invalid position.');
      invariant(
        Array.isArray(intent.uris) &&
          intent.uris.length > 0 &&
          intent.uris.length <= 100 &&
          intent.uris.every(
            (uri: unknown) =>
              typeof uri === 'string' && uri.length > 0 && uri.length <= 16384,
          ),
        'Drop between 1 and 100 file URIs.',
      );
      break;
    case 'compactToBoard':
      invariant(
        Array.isArray(intent.ids) &&
          intent.ids.length > 0 &&
          intent.ids.length <= 10000 &&
          intent.ids.every(isId),
        'Select objects to compact.',
      );
      break;
    case 'setObjectTypeLabel':
    case 'saveObjectLabel':
      invariant(
        isId(intent.id) &&
          typeof intent.label === 'string' &&
          (!intent.label || isTypeId(intent.label)) &&
          typeof intent.legendRevision === 'string',
        'Invalid object type label.',
      );
      break;
    case 'linkFile':
      invariant(
        Array.isArray(intent.ids) &&
          intent.ids.length > 0 &&
          intent.ids.length <= 10000 &&
          intent.ids.every(isId) &&
          new Set(intent.ids).size === intent.ids.length,
        'Invalid file-link selection.',
      );
      break;
    case 'unlinkFile':
    case 'openFile':
    case 'openWebLink':
      invariant(isId(intent.id), 'Invalid file id.');
      break;
    default:
      throw new Error('Unsupported intent.');
  }
  return value as unknown as ClientMessage;
}
