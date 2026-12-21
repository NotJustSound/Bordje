import {
  isEmbeddedImage,
  isImageAssetPath,
  isImageLink,
} from '../images/assets';
import { validateLegendOrder } from '../legend/order';
import {
  isNumericTextSize,
  legacyTextSizes,
  textAlignments,
  type TextAlignment,
} from '../rendering/text-formatting';
import { isColour } from '../rendering/colours';
import { isShape } from '../rendering/shapes';
import { resolveGroupTypes, validateTemplates } from '../legend/templates';
import {
  sides,
  type Side,
  type CanvasObject,
  type Connector,
  type Position,
  type ObjectVisual,
  type ObjectLayout,
  type ConnectorVisual,
  connectorMarkers,
  type Board,
  type Operation,
  type ConnectorPosition,
  allObjects,
} from './document';
import { defaultVisual } from './visual';

export function isWebLink(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.length > 8192 ||
    !/^https?:\/\//i.test(value) ||
    /\s/.test(value) ||
    [...value].some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  )
    return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname
    );
  } catch {
    return false;
  }
}
function validateConnectorPositions(
  value: unknown,
): asserts value is ConnectorPosition[] {
  invariant(
    Array.isArray(value) &&
      value.length <= 10000 &&
      value.every(
        (item) =>
          record(item) &&
          isId(item.id) &&
          (item.bendPoints === undefined || validBends(item.bendPoints)),
      ),
    'Invalid connector positions.',
  );
}

export function invariant(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Error(message);
}
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function isId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
  );
}
export function isTypeId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 80 &&
    !!value.trim() &&
    [...value].every(
      (character) => character.charCodeAt(0) >= 32 && character !== '\u007f',
    )
  );
}
export function isPosition(value: unknown): value is Position {
  return (
    record(value) &&
    typeof value.x === 'number' &&
    Number.isFinite(value.x) &&
    typeof value.y === 'number' &&
    Number.isFinite(value.y)
  );
}
export function isRelativePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value === value.trim() &&
    !/[\\:]/.test(value) &&
    [...value].every((c) => c.charCodeAt(0) >= 32) &&
    value.split('/').every((p) => p !== '' && p !== '.' && p !== '..')
  );
}
function member(value: unknown, choices: readonly string[]): boolean {
  return typeof value === 'string' && choices.includes(value);
}
function size(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 40;
}
function isFileTarget(value: unknown): boolean {
  if (
    !record(value) ||
    !Object.keys(value).every((key) => key === 'line' || key === 'text')
  )
    return false;
  const { line, text } = value;
  return (
    (line !== undefined || text !== undefined) &&
    (line === undefined ||
      (typeof line === 'number' && Number.isSafeInteger(line) && line > 0)) &&
    (text === undefined ||
      (typeof text === 'string' &&
        text.length <= 512 &&
        text.trim().length > 0 &&
        !/[\r\n]/.test(text)))
  );
}

function validateObject(node: unknown): asserts node is CanvasObject {
  invariant(
    record(node) && isId(node.id) && typeof node.text === 'string',
    'Every object needs a UUID id and text.',
  );
  invariant(
    node.groupId === undefined || isId(node.groupId),
    'Group identities must be UUIDs.',
  );
  invariant(
    node.kind === undefined || node.kind === 'group',
    'Invalid object kind.',
  );
  invariant(
    node.collapsed === undefined,
    'Collapsed frames are not supported. Use a Group.',
  );
  invariant(
    node.entries === undefined ||
      (node.kind === 'group' && Array.isArray(node.entries)),
    'Only Groups can have entries.',
  );
  if (node.entries) for (const entry of node.entries) validateObject(entry);
  invariant(
    node.objectType === undefined || typeof node.objectType === 'string',
    'Object type must be text.',
  );
  invariant(
    node.comment === undefined || typeof node.comment === 'string',
    'Object comment must be text.',
  );
  invariant(
    node.url === undefined || node.url === '' || isWebLink(node.url),
    'Invalid web link. Use an HTTP or HTTPS URL.',
  );
  invariant(
    node.typeId === undefined || isTypeId(node.typeId),
    'Type names must be a single line of 1–80 characters.',
  );
  invariant(
    node.templateId === undefined ||
      (node.kind === 'group' &&
        isId(node.templateId) &&
        node.typeId === undefined),
    'Only groups can reference a group type, without an ordinary type.',
  );
  invariant(
    node.image === undefined ||
      ((isImageAssetPath(node.image) ||
        isImageLink(node.image) ||
        isEmbeddedImage(node.image)) &&
        node.kind === undefined &&
        node.typeId === undefined &&
        node.templateId === undefined),
    'Images require a managed asset reference, embedded PNG or HTTPS link on an untyped ordinary object.',
  );
  invariant(
    node.file === undefined || isRelativePath(node.file),
    'File paths must be normalized workspace-relative paths.',
  );
  invariant(
    node.fileTarget === undefined ||
      (node.file !== undefined && isFileTarget(node.fileTarget)),
    'Invalid file target or missing file link.',
  );
}
function validateTextFormatting(value: Record<string, unknown>): void {
  for (const key of ['widthMode', 'heightMode'])
    invariant(
      value[key] === undefined ||
        value[key] === 'fixed' ||
        value[key] === 'auto',
      'Invalid object sizing mode.',
    );
  invariant(
    value.textSize === undefined ||
      isNumericTextSize(value.textSize) ||
      (typeof value.textSize === 'string' &&
        Object.hasOwn(legacyTextSizes, value.textSize)),
    'Invalid text size.',
  );
  invariant(
    value.textAlign === undefined ||
      textAlignments.includes(value.textAlign as TextAlignment),
    'Invalid text alignment.',
  );
  for (const key of ['bold', 'italic', 'underline'])
    invariant(
      value[key] === undefined || typeof value[key] === 'boolean',
      'Invalid text formatting.',
    );
}
export function isIconText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 32 &&
    [...value].every(
      (character) => character.charCodeAt(0) >= 32 && character !== '\u007f',
    )
  );
}

function validateGroupPaint(v: Record<string, unknown>) {
  for (const key of ['groupFillColour', 'groupOutlineColour'])
    invariant(
      v[key] === undefined || isColour(v[key]),
      'Invalid group colour.',
    );
  for (const key of ['groupFillOpacity', 'groupOutlineOpacity']) {
    const opacity = v[key];
    invariant(
      opacity === undefined ||
        (typeof opacity === 'number' &&
          Number.isFinite(opacity) &&
          opacity >= 0 &&
          opacity <= 1),
      'Invalid group opacity.',
    );
  }
  invariant(
    v.groupAutoColour === undefined ||
      member(v.groupAutoColour, ['none', 'fill', 'outline']),
    'Invalid automatic group colour.',
  );
  invariant(
    v.groupOutlineStyle === undefined ||
      ['solid', 'striped', 'dotted'].includes(v.groupOutlineStyle as string),
    'Invalid group outline style.',
  );
}

export function validateVisual(v: unknown): asserts v is ObjectVisual {
  invariant(
    isPosition(v) &&
      size(v.width) &&
      size(v.height) &&
      isShape(v.shape) &&
      isColour(v.fill) &&
      isColour(v.border) &&
      isColour(v.color),
    'Invalid object geometry, shape, or colors.',
  );
  validateTextFormatting(v);
  invariant(v.icon == null || isIconText(v.icon), 'Invalid object icon.');
  for (const key of ['minWidth', 'minHeight'])
    invariant(
      v[key] === undefined || size(v[key]),
      'Invalid minimum object size.',
    );
  for (const key of [
    'groupOutline',
    'groupFill',
    'displayName',
    'widthOverride',
    'heightOverride',
  ])
    invariant(
      v[key] === undefined || typeof v[key] === 'boolean',
      'Invalid group appearance.',
    );
  validateGroupPaint(v);
  if (v.drawing !== undefined) {
    const drawing = v.drawing;
    invariant(
      record(drawing) &&
        Array.isArray(drawing.points) &&
        drawing.points.length >= 2 &&
        drawing.points.length <= 10000 &&
        drawing.points.every(
          (point) =>
            isPosition(point) &&
            point.x >= 0 &&
            point.x <= 1 &&
            point.y >= 0 &&
            point.y <= 1,
        ) &&
        typeof drawing.strokeWidth === 'number' &&
        Number.isFinite(drawing.strokeWidth) &&
        drawing.strokeWidth >= 1 &&
        drawing.strokeWidth <= 20,
      'Invalid drawing points or stroke width.',
    );
  }
}
function validateLayout(v: unknown, typed: boolean): asserts v is ObjectLayout {
  invariant(record(v), 'Invalid object layout.');
  if (v.groupOverrides !== undefined) {
    allowedChanges(v.groupOverrides, [
      'fill',
      'groupOutline',
      'groupFill',
      'groupFillColour',
      'groupOutlineColour',
      'groupOutlineStyle',
      'groupAutoColour',
      'groupFillOpacity',
      'groupOutlineOpacity',
      'displayName',
      'textSize',
      'textAlign',
      'bold',
      'italic',
      'underline',
    ]);
    validateVisual({
      ...defaultVisual({ x: 0, y: 0 }, 'group'),
      ...v.groupOverrides,
    });
  }
  invariant(
    v.zIndex === undefined || Number.isSafeInteger(v.zIndex),
    'Invalid object rendering order.',
  );
  validateVisual(typed ? { ...defaultVisual({ x: 0, y: 0 }), ...v } : v);
  invariant(
    isPosition(v) && size(v.width) && size(v.height),
    'Invalid object geometry.',
  );
}
function validateEdge(e: unknown): asserts e is Connector {
  invariant(
    record(e) &&
      isId(e.id) &&
      isId(e.source) &&
      isId(e.target) &&
      typeof e.label === 'string' &&
      member(e.direction, ['none', 'forward', 'both']),
    'Invalid connector.',
  );
}
function validBends(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= 256 &&
    value.every(isPosition) &&
    value.every(
      (point, index) =>
        index === 0 ||
        point.x === value[index - 1].x ||
        point.y === value[index - 1].y,
    )
  );
}
function validLabelPosition(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}
function validateEdgeVisual(v: unknown): asserts v is ConnectorVisual {
  invariant(record(v), 'Invalid connector style.');
  validateConnectorStyle(v);
  invariant(
    record(v) &&
      member(v.routing, ['straight', 'elbow']) &&
      (v.bendPoints === undefined || validBends(v.bendPoints)) &&
      (v.bendOrigin === undefined || v.bendOrigin === 'automatic') &&
      (v.labelPosition === undefined || validLabelPosition(v.labelPosition)) &&
      (v.labelOffset === undefined || isPosition(v.labelOffset)) &&
      (v.labelOrientation === undefined ||
        member(v.labelOrientation, ['horizontal', 'vertical'])) &&
      member(v.sourceSide, sides) &&
      member(v.targetSide, sides) &&
      (v.color === undefined || isColour(v.color)) &&
      (v.lineStyle === undefined ||
        member(v.lineStyle, ['solid', 'striped', 'dotted'])),
    'Invalid connector routing or attachment sides.',
  );
}
function validateConnectorStyle(v: Record<string, unknown>): void {
  for (const key of ['startMarker', 'endMarker'])
    invariant(
      v[key] === undefined || member(v[key], connectorMarkers),
      'Invalid connector marker.',
    );
  invariant(
    v.strokeWidth === undefined ||
      (typeof v.strokeWidth === 'number' &&
        Number.isFinite(v.strokeWidth) &&
        v.strokeWidth >= 1 &&
        v.strokeWidth <= 12),
    'Connector thickness must be between 1 and 12.',
  );
  invariant(
    v.colourMode === undefined ||
      member(v.colourMode, ['custom', 'source', 'target']),
    'Invalid connector colour mode.',
  );
}
export function validateBoard(value: unknown): asserts value is Board {
  invariant(record(value), 'The board must be a JSON object.');
  invariant(
    value.schemaVersion !== 1,
    'This is a version 1 file/function board. Open as JSON to access it, or create a new canvas. Automatic conversion is not supported.',
  );
  invariant(
    value.schemaVersion === 2 || value.schemaVersion === 3,
    'Unsupported schemaVersion. This extension supports versions 2 and 3.',
  );
  invariant(
    isId(value.id) && typeof value.name === 'string' && value.name.trim(),
    'The board needs a UUID id and a non-empty name.',
  );
  invariant(
    Array.isArray(value.nodes) && Array.isArray(value.edges),
    'nodes and edges must be arrays.',
  );
  invariant(
    record(value.layout) &&
      record(value.layout.objects) &&
      record(value.layout.connectors),
    'The board needs layout.objects and layout.connectors.',
  );
  invariant(
    value.comment === undefined || typeof value.comment === 'string',
    'Board comment must be text.',
  );
  const ids = new Set<string>([value.id]);
  const nodes = new Set<string>();
  for (const node of value.nodes) validateObject(node);
  const objects = allObjects(value as unknown as Board);
  for (const node of objects) {
    invariant(
      value.schemaVersion === 3 || node.typeId === undefined,
      'Project types require schemaVersion 3.',
    );
    invariant(!ids.has(node.id), `Duplicate id: ${node.id}`);
    ids.add(node.id);
    nodes.add(node.id);
    const layout = value.layout.objects[node.id];
    validateLayout(layout, node.typeId !== undefined);
    invariant(
      !node.image ||
        (!layout.drawing &&
          layout.widthMode !== 'auto' &&
          layout.heightMode !== 'auto'),
      'Images use fixed numeric dimensions.',
    );
    invariant(
      layout.shape !== 'group' || node.kind === 'group',
      'Group shapes require kind: group.',
    );
  }
  for (const edge of value.edges) {
    validateEdge(edge);
    invariant(!ids.has(edge.id), `Duplicate id: ${edge.id}`);
    ids.add(edge.id);
    invariant(
      nodes.has(edge.source) && nodes.has(edge.target),
      'Connectors must reference existing objects.',
    );
    validateEdgeVisual(value.layout.connectors[edge.id]);
  }
  invariant(
    Object.keys(value.layout.objects).length === objects.length &&
      Object.keys(value.layout.connectors).length === value.edges.length,
    'Layout must contain exactly the objects and connectors.',
  );
  if (value.templates !== undefined) validateTemplates(value.templates);
  if (value.legendOrder !== undefined) validateLegendOrder(value.legendOrder);
}
export function parseBoard(text: string): Board {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('Invalid JSON. Open as JSON to fix the document.');
  }
  validateBoard(value);
  return resolveGroupTypes(value);
}
export function serializeBoard(board: Board): string {
  return `${JSON.stringify(board, null, 2)}\n`;
}
function allowedChanges(
  value: unknown,
  keys: string[],
): asserts value is Record<string, unknown> {
  invariant(
    record(value) && Object.keys(value).every((k) => keys.includes(k)),
    'Unsupported changes.',
  );
}
export function validateOperation(value: unknown): asserts value is Operation {
  invariant(record(value), 'Invalid operation.');
  if (value.type === 'setBoardComment') {
    invariant(typeof value.comment === 'string', 'Board comment must be text.');
    return;
  }
  if (
    value.type === 'addObject' ||
    value.type === 'addLinkedObject' ||
    value.type === 'addSiblingObject'
  ) {
    validateObject(value.node);
    invariant(
      !value.node.entries?.length,
      'Add Group contents through separate object operations.',
    );
    validateLayout(value.visual, value.node.typeId !== undefined);
    if (value.type === 'addSiblingObject') {
      invariant(
        isId(value.source) &&
          !value.node.kind &&
          (value.side === undefined || sides.includes(value.side as Side)),
        'Invalid sibling object.',
      );
    }
    if (value.type === 'addLinkedObject') {
      validateEdge(value.edge);
      validateEdgeVisual(value.connectorVisual);
      invariant(
        value.edge.target === value.node.id,
        'The new relationship must target the new object.',
      );
    }
    return;
  }
  if (value.type === 'addConnector') {
    validateEdge(value.edge);
    validateEdgeVisual(value.visual);
    return;
  }
  if (value.type === 'setConnectorPositions') {
    validateConnectorPositions(value.items);
    return;
  }
  if (value.type === 'reconnectConnectors') {
    invariant(
      Array.isArray(value.items) &&
        value.items.length > 0 &&
        value.items.every(
          (item) =>
            record(item) &&
            isId(item.id) &&
            member(item.end, ['source', 'target']) &&
            isId(item.objectId) &&
            member(item.side, sides),
        ),
      'Invalid connector endpoints.',
    );
    return;
  }
  if (value.type === 'transform') {
    if (value.connectorPositions !== undefined)
      validateConnectorPositions(value.connectorPositions);
    invariant(
      Array.isArray(value.items) &&
        value.items.every(
          (i) =>
            record(i) &&
            isId(i.id) &&
            isPosition(i) &&
            (i.width === undefined || size(i.width)) &&
            (i.height === undefined || size(i.height)),
        ),
      'Invalid transform.',
    );
    return;
  }
  if (
    value.type === 'createGroup' ||
    value.type === 'linkGroup' ||
    value.type === 'unlinkGroup'
  ) {
    invariant(
      Array.isArray(value.ids) &&
        (value.type === 'createGroup' || value.ids.length > 0) &&
        value.ids.every(isId),
      'Invalid group selection.',
    );
    if (value.type === 'linkGroup' || value.type === 'createGroup')
      invariant(isId(value.groupId), 'Invalid group identity.');
    return;
  }
  if (value.type === 'delete' || value.type === 'duplicate') {
    invariant(
      Array.isArray(value.ids) && value.ids.every(isId),
      'Invalid selection ids.',
    );
    if (value.type === 'duplicate')
      invariant(
        record(value.idMap) &&
          Object.entries(value.idMap).every(([k, v]) => isId(k) && isId(v)),
        'Invalid duplicate identities.',
      );
    return;
  }
  invariant(isId(value.id), 'Invalid operation entity id.');
  switch (value.type) {
    case 'reorderObject':
      invariant(
        member(value.placement, ['foreground', 'background']),
        'Invalid rendering order placement.',
      );
      break;
    case 'setType':
      invariant(
        value.kind === undefined || value.kind === 'group',
        'Invalid object kind.',
      );
      invariant(
        value.typeId === undefined || isTypeId(value.typeId),
        'Invalid type key.',
      );
      validateLayout(value.visual, value.typeId !== undefined);
      break;
    case 'setFileTarget':
      invariant(
        value.target === undefined || isFileTarget(value.target),
        'Invalid file target.',
      );
      break;
    case 'setFile':
      invariant(
        value.file === undefined || isRelativePath(value.file),
        'Invalid file path.',
      );
      break;
    case 'updateObject':
      allowedChanges(value.changes, ['text', 'comment', 'objectType', 'url']);
      invariant(
        value.changes.url === undefined ||
          value.changes.url === '' ||
          isWebLink(value.changes.url),
        'Invalid web link. Use an HTTP or HTTPS URL.',
      );
      invariant(
        Object.values(value.changes).every((v) => typeof v === 'string'),
        'Object values must be text.',
      );
      break;
    case 'updateVisual':
      allowedChanges(value.changes, [
        'icon',
        'groupOutline',
        'groupFill',
        'groupFillColour',
        'groupOutlineColour',
        'groupOutlineStyle',
        'groupAutoColour',
        'groupFillOpacity',
        'groupOutlineOpacity',
        'displayName',
        'x',
        'y',
        'width',
        'height',
        'shape',
        'fill',
        'border',
        'color',
        'widthMode',
        'heightMode',
        'minWidth',
        'minHeight',
        'textSize',
        'textAlign',
        'bold',
        'italic',
        'underline',
      ]);
      validateTextFormatting(value.changes);
      validateGroupPaint(value.changes);
      invariant(
        value.changes.icon == null || isIconText(value.changes.icon),
        'Invalid object icon.',
      );
      for (const key of ['minWidth', 'minHeight'])
        invariant(
          value.changes[key] === undefined || size(value.changes[key]),
          'Invalid minimum object size.',
        );
      invariant(
        value.changes.displayName === undefined ||
          typeof value.changes.displayName === 'boolean',
        'Type name display must be a boolean.',
      );
      break;
    case 'updateConnector':
      allowedChanges(value.changes, ['label', 'direction']);
      break;
    case 'reconnectConnector':
      invariant(
        member(value.end, ['source', 'target']) &&
          isId(value.objectId) &&
          member(value.side, sides),
        'Invalid connector endpoint.',
      );
      break;
    case 'invertConnector':
      break;
    case 'updateConnectorVisual':
      allowedChanges(value.changes, [
        'startMarker',
        'endMarker',
        'strokeWidth',
        'colourMode',
        'routing',
        'sourceSide',
        'targetSide',
        'color',
        'lineStyle',
        'bendPoints',
        'labelPosition',
        'labelOffset',
        'labelOrientation',
      ]);
      validateConnectorStyle(value.changes);
      invariant(
        value.changes.labelPosition === undefined ||
          validLabelPosition(value.changes.labelPosition),
        'Invalid connector label position.',
      );
      invariant(
        value.changes.labelOffset === undefined ||
          isPosition(value.changes.labelOffset),
        'Invalid connector label offset.',
      );
      invariant(
        value.changes.labelOrientation === undefined ||
          member(value.changes.labelOrientation, ['horizontal', 'vertical']),
        'Invalid connector label orientation.',
      );
      invariant(
        value.changes.bendPoints === undefined ||
          validBends(value.changes.bendPoints),
        'Invalid connector bends.',
      );
      invariant(
        value.changes.color === undefined || isColour(value.changes.color),
        'Invalid connector colour.',
      );
      invariant(
        value.changes.lineStyle === undefined ||
          member(value.changes.lineStyle, ['solid', 'striped', 'dotted']),
        'Invalid connector line style.',
      );
      break;
    default:
      throw new Error('Unsupported operation.');
  }
}

/** Object key order is irrelevant; catalog and array ordering remains meaningful. */
export function equalJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => equalJson(item, b[index]))
    );
  return (
    record(a) &&
    record(b) &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(
      (key) => Object.hasOwn(b, key) && equalJson(a[key], b[key]),
    )
  );
}
