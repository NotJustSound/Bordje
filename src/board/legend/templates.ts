import {
  allObjects,
  invariant,
  isId,
  isIconText,
  isTypeId,
  validateVisual,
  record,
  validateBoard,
  type Board,
  type CanvasObject,
  type ObjectVisual,
  type GroupAppearance,
  type Position,
  deriveVisual,
  defaultVisual,
} from '../model';
import {
  resolveVisual,
  typeNameIdentity,
  type TypeCatalog,
  type ObjectType,
} from './types';
import { isColour } from '../rendering/colours';
import { refreshLegendOrder } from './order';
import type { Intent } from '../protocol/messages';

export type TemplateEdit = Extract<
  Intent,
  {
    type:
      | 'createTemplate'
      | 'assignTemplate'
      | 'saveTemplate'
      | 'updateTemplate'
      | 'renameTemplate'
      | 'deleteTemplate'
      | 'detachTemplate';
  }
>;

/** Shared group metadata with an independent starting composition. */
export interface BoardTemplate {
  id: string;
  name: string;
  key?: string;
  group?: string;
  icon?: string;
  displayName?: boolean;
  description?: string;
  root: CanvasObject;
  edges: Board['edges'];
  layout: Board['layout'];
}

export interface GroupTypeSettings
  extends
    Pick<
      ObjectVisual,
      'textSize' | 'textAlign' | 'bold' | 'italic' | 'underline'
    >,
    GroupAppearance {
  name: string;
  key: string;
  group?: string;
  icon: string;
  displayName: boolean;
  width: number;
  height: number;
  description: string;
  fill: string;
  groupOutline: boolean;
  groupFill: boolean;
}

function groupAppearance(settings: GroupTypeSettings): GroupAppearance {
  return {
    groupOutline: settings.groupOutline,
    groupFill: settings.groupFill,
    groupFillColour: settings.groupFillColour,
    groupOutlineColour: settings.groupOutlineColour,
    groupOutlineStyle: settings.groupOutlineStyle,
    groupAutoColour: settings.groupAutoColour,
    groupFillOpacity: settings.groupFillOpacity,
    groupOutlineOpacity: settings.groupOutlineOpacity,
  };
}

export function groupTextFormatting(
  visual: Pick<
    ObjectVisual,
    'textSize' | 'textAlign' | 'bold' | 'italic' | 'underline'
  >,
) {
  const { textSize, textAlign, bold, italic, underline } = visual;
  return {
    ...(textSize !== undefined ? { textSize } : {}),
    ...(textAlign !== undefined ? { textAlign } : {}),
    ...(bold !== undefined ? { bold } : {}),
    ...(italic !== undefined ? { italic } : {}),
    ...(underline !== undefined ? { underline } : {}),
  };
}

export const groupTypeKey = (
  template: Pick<BoardTemplate, 'id' | 'key'>,
): string => template.key ?? `group-${template.id}`;

export function findGroupType(
  board: Pick<Board, 'templates'>,
  ref: string,
): BoardTemplate | undefined {
  const trimmed = ref.trim();
  if (!board.templates?.length || !trimmed) return undefined;
  const exact = board.templates.find(
    (item) =>
      groupTypeKey(item) === trimmed ||
      item.id === trimmed ||
      `group:${item.id}` === trimmed ||
      item.name === trimmed,
  );
  if (exact) return exact;
  const identity = typeNameIdentity(trimmed);
  return board.templates.find(
    (item) => typeNameIdentity(item.name) === identity,
  );
}

export function groupTypeSettings(template: BoardTemplate): GroupTypeSettings {
  const visual = template.layout.objects[template.root.id];
  return {
    ...groupTextFormatting(visual),
    name: template.name,
    key: groupTypeKey(template),
    ...(template.group !== undefined ? { group: template.group } : {}),
    icon: template.icon ?? '',
    displayName: template.displayName !== false,
    width: visual.width,
    height: visual.height,
    description: template.description ?? '',
    fill: visual.fill ?? defaultVisual({ x: 0, y: 0 }, 'group').fill,
    groupOutline: visual.groupOutline !== false,
    groupFill: visual.groupFill === true,
    ...(visual.groupFillColour !== undefined
      ? { groupFillColour: visual.groupFillColour }
      : {}),
    ...(visual.groupOutlineColour !== undefined
      ? { groupOutlineColour: visual.groupOutlineColour }
      : {}),
    ...(visual.groupAutoColour !== undefined
      ? { groupAutoColour: visual.groupAutoColour }
      : {}),
    ...(visual.groupFillOpacity !== undefined
      ? { groupFillOpacity: visual.groupFillOpacity }
      : {}),
    ...(visual.groupOutlineOpacity !== undefined
      ? { groupOutlineOpacity: visual.groupOutlineOpacity }
      : {}),
    ...(visual.groupOutlineStyle !== undefined
      ? { groupOutlineStyle: visual.groupOutlineStyle }
      : {}),
  };
}

export function validateGroupTypeSettings(
  value: unknown,
): asserts value is GroupTypeSettings {
  invariant(record(value), 'Invalid group type settings.');
  validateTemplateName(value.name);
  invariant(isTypeId(value.key), 'Invalid group type key.');
  invariant(
    value.group === undefined ||
      (typeof value.group === 'string' &&
        !!value.group.trim() &&
        value.group.length <= 80 &&
        [...value.group].every(
          (character) =>
            character.charCodeAt(0) >= 32 && character !== '\u007f',
        )),
    'A type group must be a non-empty single line of text up to 80 characters.',
  );
  invariant(isIconText(value.icon), 'Invalid group type icon.');
  invariant(
    typeof value.displayName === 'boolean',
    'Invalid type name display.',
  );
  validateVisual({
    ...defaultVisual({ x: 0, y: 0 }, 'group'),
    ...groupTextFormatting(value as unknown as GroupTypeSettings),
    width: value.width,
    height: value.height,
    groupFillColour: value.groupFillColour,
    groupOutlineColour: value.groupOutlineColour,
    groupOutlineStyle: value.groupOutlineStyle,
    groupAutoColour: value.groupAutoColour,
    groupFillOpacity: value.groupFillOpacity,
    groupOutlineOpacity: value.groupOutlineOpacity,
  });
  invariant(
    typeof value.description === 'string',
    'A group type description must be text.',
  );
  invariant(isColour(value.fill), 'Invalid group type colour.');
  invariant(
    typeof value.groupOutline === 'boolean' &&
      typeof value.groupFill === 'boolean',
    'Invalid group type appearance.',
  );
}

export function resolveGroupNodeVisual(
  board: Pick<Board, 'templates'>,
  node: CanvasObject,
  layout: Board['layout'],
): void {
  const template = board.templates?.find((item) => item.id === node.templateId);
  if (!template) return;
  const settings = groupTypeSettings(template);
  layout.objects[node.id] = deriveVisual({
    ...defaultVisual(layout.objects[node.id], 'group'),
    ...layout.objects[node.id],
    shape: 'group',
    fill: settings.fill,
    ...groupAppearance(settings),
    displayName: settings.displayName,
    ...Object.fromEntries(
      ['textSize', 'textAlign', 'bold', 'italic', 'underline'].map((key) => [
        key,
        template.layout.objects[template.root.id][key] ??
          layout.objects[node.id][key],
      ]),
    ),
    ...layout.objects[node.id].groupOverrides,
  });
}

/** Resolve shared metadata without changing instance geometry, comments or children. */
export function resolveGroupTypes(current: Board): Board {
  if (!current.templates?.length) return current;
  const board = structuredClone(current);
  for (const node of allObjects(board))
    resolveGroupNodeVisual(board, node, board.layout);
  for (const template of board.templates!)
    for (const node of allObjects({ nodes: [template.root] }))
      resolveGroupNodeVisual(board, node, template.layout);
  return board;
}

export function detachGroupType(board: Board, templateId: string): void {
  for (const scope of [
    { nodes: board.nodes, layout: board.layout },
    ...(board.templates ?? []).map((template) => ({
      nodes: [template.root],
      layout: template.layout,
    })),
  ])
    for (const node of allObjects(scope))
      if (node.templateId === templateId)
        detachGroupInstance(board, node, scope.layout);
}

export function detachGroupInstance(
  board: Board,
  node: CanvasObject,
  layout: Board['layout'],
) {
  const icon = board.templates?.find(
    (template) => template.id === node.templateId,
  )?.icon;
  if (layout.objects[node.id].icon == null && icon?.trim())
    layout.objects[node.id].icon = icon;
  delete layout.objects[node.id].groupOverrides;
  delete node.templateId;
}

export function assignGroupInstance(
  board: Board,
  node: CanvasObject,
  templateId: string,
) {
  node.templateId = templateId;
  delete node.objectType;
  delete board.layout.objects[node.id].groupOverrides;
  delete node.typeId;
}

export function assignGroupTypeSelection(
  current: Board,
  ids: string[],
  templateId?: string,
): Board {
  const board = structuredClone(resolveGroupTypes(current));
  invariant(
    !templateId ||
      board.templates?.some((template) => template.id === templateId),
    'This group type is no longer available.',
  );
  const nodes = new Map(allObjects(board).map((node) => [node.id, node]));
  for (const id of ids) {
    const node = nodes.get(id);
    invariant(node?.kind === 'group', 'Select a group to assign a group type.');
    if (templateId) assignGroupInstance(board, node, templateId);
    else detachGroupInstance(board, node, board.layout);
  }
  const next = resolveGroupTypes(board);
  validateBoard(next);
  return next;
}

export function editTemplate(
  current: Board,
  catalog: TypeCatalog,
  intent: TemplateEdit,
  uuid: () => string,
): Board {
  const board = structuredClone(resolveGroupTypes(current));
  if (intent.type === 'createTemplate') {
    validateGroupTypeSettings(intent.settings);
    const rootId = uuid();
    const settings = intent.settings;
    (board.templates ??= []).push({
      id: uuid(),
      key: settings.name.trim(),
      name: settings.name.trim(),
      group: settings.group,
      icon: settings.icon,
      displayName: settings.displayName,
      description: settings.description,
      root: { id: rootId, kind: 'group', text: '', entries: [] },
      edges: [],
      layout: {
        objects: {
          [rootId]: {
            ...defaultVisual({ x: 0, y: 0 }, 'group'),
            ...groupTextFormatting(settings),
            width: settings.width,
            height: settings.height,
            fill: settings.fill,
            ...groupAppearance(settings),
            shape: 'group',
          },
        },
        connectors: {},
      },
    });
    board.schemaVersion = 3;
  } else if (intent.type === 'assignTemplate') {
    const node = allObjects(board).find((item) => item.id === intent.id);
    invariant(node?.kind === 'group', 'Select a group to assign a group type.');
    invariant(
      board.templates?.some((item) => item.id === intent.templateId),
      'This group type is no longer available.',
    );
    assignGroupInstance(board, node, intent.templateId);
  } else if (intent.type === 'detachTemplate') {
    const node = allObjects(board).find((item) => item.id === intent.id);
    invariant(node?.templateId, 'This group has no group type.');
    detachGroupInstance(board, node, board.layout);
  } else if (intent.type === 'saveTemplate') {
    const previous = board.templates?.find(
      (item) => item.id === intent.templateId,
    );
    invariant(
      !intent.templateId || previous,
      'This group type is no longer available.',
    );
    const template = {
      ...previous,
      ...captureTemplate(
        board,
        catalog,
        intent.id,
        intent.name,
        intent.templateId ?? uuid(),
      ),
    };
    template.description = intent.description ?? previous?.description ?? '';
    template.displayName =
      board.layout.objects[intent.id].displayName !== false;
    template.icon = board.layout.objects[intent.id].icon ?? previous?.icon;
    delete template.layout.objects[template.root.id].icon;
    delete template.layout.objects[template.root.id].groupOverrides;
    template.key = template.name;
    if (intent.settings) {
      validateGroupTypeSettings(intent.settings);
      template.key = template.name;
      template.group = intent.settings.group;
      template.icon = intent.settings.icon;
      template.displayName = intent.settings.displayName;
      Object.assign(template.layout.objects[template.root.id], {
        ...groupTextFormatting(intent.settings),
        width: intent.settings.width,
        height: intent.settings.height,
      });
    }
    if (previous)
      board.templates![board.templates!.indexOf(previous)] = template;
    else (board.templates ??= []).push(template);
    const node = allObjects(board).find((item) => item.id === intent.id)!;
    node.templateId = template.id;
    delete node.objectType;
    delete board.layout.objects[node.id].groupOverrides;
    delete board.layout.objects[node.id].icon;
    delete node.typeId;
    board.schemaVersion = 3;
  } else {
    const template = board.templates?.find(
      (item) => item.id === intent.templateId,
    );
    invariant(template, 'This group type is no longer available.');
    if (intent.type === 'deleteTemplate') {
      detachGroupType(board, template.id);
      board.templates = board.templates!.filter(
        (item) => item.id !== template.id,
      );
    } else if (intent.type === 'renameTemplate') {
      validateTemplateName(intent.name);
      template.name = intent.name.trim();
      template.key = template.name;
    } else {
      validateGroupTypeSettings(intent.settings);
      const actual = groupTypeSettings(template);
      invariant(
        !intent.expected ||
          [
            ...new Set([
              ...Object.keys(actual),
              ...Object.keys(intent.expected),
            ]),
          ].every(
            (key) =>
              actual[key as keyof GroupTypeSettings] ===
              intent.expected![key as keyof GroupTypeSettings],
          ),
        'This group type changed. Reopen it before saving.',
      );
      template.name = intent.settings.name.trim();
      template.description = intent.settings.description;
      template.key = template.name;
      template.group = intent.settings.group;
      template.icon = intent.settings.icon;
      template.displayName = intent.settings.displayName;
      Object.assign(template.layout.objects[template.root.id], {
        ...groupTextFormatting(intent.settings),
        width: intent.settings.width,
        height: intent.settings.height,
        fill: intent.settings.fill,
        ...groupAppearance(intent.settings),
      });
    }
  }
  const edited = (board.templates ?? []).filter(
    (template) =>
      !current.templates?.some(
        (old) =>
          old.id === template.id &&
          JSON.stringify(old) === JSON.stringify(template),
      ),
  );
  for (const template of edited) {
    const identity = typeNameIdentity(template.name);
    invariant(
      !board.templates!.some(
        (other) =>
          other.id !== template.id && typeNameIdentity(other.name) === identity,
      ) &&
        !catalog.types.some(
          (type) =>
            typeNameIdentity(type.name) === identity ||
            type.id === groupTypeSettings(template).key,
        ),
      `A type named “${template.name}” already exists.`,
    );
  }
  const keys = (board.templates ?? []).map(
    (item) => groupTypeSettings(item).key,
  );
  invariant(
    new Set(keys).size === keys.length &&
      keys.every((key) => !catalog.types.some((type) => type.id === key)),
    'That type name already exists. Choose another name.',
  );
  const next = resolveGroupTypes(board);
  refreshLegendOrder(current, next, catalog, catalog);
  validateBoard(next);
  return next;
}

export function templateBoard(template: BoardTemplate): Board {
  return {
    schemaVersion: 3,
    id: template.id,
    name: template.name,
    nodes: [template.root],
    edges: template.edges,
    layout: template.layout,
  };
}

export function validateTemplateName(name: unknown): asserts name is string {
  invariant(
    typeof name === 'string' &&
      !!name.trim() &&
      name.length <= 80 &&
      [...name].every(
        (character) => character.charCodeAt(0) >= 32 && character !== '\u007f',
      ),
    'Template names must be a single line of 1–80 characters.',
  );
}

export function validateTemplates(
  value: unknown,
): asserts value is BoardTemplate[] {
  invariant(
    Array.isArray(value) && value.length <= 200,
    'A board supports up to 200 templates.',
  );
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const template of value) {
    invariant(
      record(template) && isId(template.id) && !ids.has(template.id),
      'Invalid or duplicate template identity.',
    );
    ids.add(template.id);
    invariant(
      template.displayName === undefined ||
        typeof template.displayName === 'boolean',
      'Invalid type name display.',
    );
    const key = template.key ?? `group-${template.id}`;
    invariant(
      isTypeId(key) && !keys.has(key),
      'Invalid or duplicate group type key.',
    );
    keys.add(key);
    validateTemplateName(template.name);
    invariant(
      template.description === undefined ||
        typeof template.description === 'string',
      'A group type description must be text.',
    );
    invariant(
      record(template.root) && template.root.kind === 'group',
      'A template needs a group root.',
    );
    const board = templateBoard(template as unknown as BoardTemplate);
    validateBoard(board);
    validateGroupTypeSettings(
      groupTypeSettings(template as unknown as BoardTemplate),
    );
    invariant(
      allObjects(board).length <= 1000,
      'Templates support up to 1000 objects.',
    );
    invariant(
      allObjects(board).every((object) => object.file === undefined),
      'Templates cannot contain file links.',
    );
  }
}

export function captureTemplate(
  board: Board,
  catalog: TypeCatalog,
  rootId: string,
  name: string,
  id: string,
): BoardTemplate {
  validateTemplateName(name);
  const original = allObjects(board).find((object) => object.id === rootId);
  invariant(
    original?.kind === 'group',
    'Select one group to save as a template.',
  );
  const root = structuredClone(original);
  delete root.templateId;
  const nodes = allObjects({ nodes: [root] });
  const ids = new Set(nodes.map((object) => object.id));
  const origin = board.layout.objects[rootId];
  const layout: Board['layout'] = { objects: {}, connectors: {} };
  for (const node of nodes) {
    delete node.file;
    delete node.fileTarget;
    // Links outside the captured group never become implicit members.
    if (
      node.groupId &&
      !nodes.some(
        (other) => other.id !== node.id && other.groupId === node.groupId,
      )
    )
      delete node.groupId;
    const visual = resolveVisual(node, board.layout.objects[node.id], catalog);
    layout.objects[node.id] = {
      ...(node.typeId ? board.layout.objects[node.id] : visual),
      x: visual.x - origin.x,
      y: visual.y - origin.y,
    };
  }
  const edges = structuredClone(
    board.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
  );
  for (const edge of edges) {
    const visual = structuredClone(board.layout.connectors[edge.id]);
    if (visual.bendPoints)
      visual.bendPoints = visual.bendPoints.map((point) => ({
        ...point,
        x: point.x - origin.x,
        y: point.y - origin.y,
      }));
    layout.connectors[edge.id] = visual;
  }
  delete root.typeId;
  const template = {
    id,
    name: name.trim(),
    description: '',
    root,
    edges,
    layout,
  };
  validateTemplates([template]);
  return template;
}

export function placeTemplate(
  current: Board,
  templateId: string,
  position: Position,
  uuid: () => string,
): { board: Board; rootId: string } {
  const template = current.templates?.find((item) => item.id === templateId);
  invariant(template, 'This template is no longer available.');
  validateTemplates([template]);
  const board = structuredClone(current);
  const fragment = structuredClone(template);
  fragment.root.templateId = template.id;
  delete fragment.root.typeId;
  const objects = allObjects({ nodes: [fragment.root] });
  const ids = new Map(
    [...objects, ...fragment.edges].map((item) => [item.id, uuid()]),
  );
  const groups = new Map<string, string>();
  for (const node of objects) {
    const visual = fragment.layout.objects[node.id];
    node.id = ids.get(node.id)!;
    if (node.groupId) {
      if (!groups.has(node.groupId)) groups.set(node.groupId, uuid());
      node.groupId = groups.get(node.groupId)!;
    }
    board.layout.objects[node.id] = {
      ...visual,
      x: visual.x + position.x,
      y: visual.y + position.y,
    };
  }
  for (const edge of fragment.edges) {
    const visual = fragment.layout.connectors[edge.id];
    edge.id = ids.get(edge.id)!;
    edge.source = ids.get(edge.source)!;
    edge.target = ids.get(edge.target)!;
    if (visual.bendPoints)
      visual.bendPoints = visual.bendPoints.map((point) => ({
        ...point,
        x: point.x + position.x,
        y: point.y + position.y,
      }));
    board.layout.connectors[edge.id] = visual;
    board.edges.push(edge);
  }
  const rootVisual = board.layout.objects[fragment.root.id];
  const parent = allObjects(current)
    .filter((object) => {
      if (!object.kind) return false;
      const visual = current.layout.objects[object.id];
      return (
        rootVisual.x >= visual.x &&
        rootVisual.y >= visual.y &&
        rootVisual.x + rootVisual.width <= visual.x + visual.width &&
        rootVisual.y + rootVisual.height <= visual.y + visual.height
      );
    })
    .sort((a, b) => {
      const av = current.layout.objects[a.id],
        bv = current.layout.objects[b.id];
      return av.width * av.height - bv.width * bv.height;
    })[0];
  if (parent)
    (allObjects(board).find((object) => object.id === parent.id)!.entries ??=
      []).push(fragment.root);
  else board.nodes.push(fragment.root);
  board.schemaVersion = 3;
  validateBoard(board);
  return { board: resolveGroupTypes(board), rootId: fragment.root.id };
}

/** Ordinary Legend presentation for a group type; storage retains its composition. */
export const templateKey = (id: string) => 'template:' + id;

export function groupTypeDefinition(template: BoardTemplate): ObjectType {
  const settings = groupTypeSettings(template);
  return {
    id: templateKey(template.id),
    name: settings.name,
    description: settings.description,
    group: settings.group,
    ...groupAppearance(settings),
    icon: settings.icon,
    displayName: settings.displayName,
    style: {
      ...groupTextFormatting(settings),
      shape: 'group',
      fill: settings.fill,
      width: settings.width,
      height: settings.height,
    },
  };
}
