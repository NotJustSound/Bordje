import {
  detachGroupInstance,
  editTemplate,
  resolveGroupTypes,
} from './templates';
import { legendEntries, refreshLegendOrder, type LegendEntry } from './order';
import { fitObjectText } from '../layout/auto-size';
import {
  refreshGeometryRoutes,
  respaceHuggingObjects,
} from '../layout/hugging-resize';
import {
  allObjects,
  applyOperation,
  type Board,
  defaultVisual,
  deriveVisual,
  invariant,
  isIconText,
  isTypeId,
  record,
  validateVisual,
  type CanvasObject,
  type ObjectLayout,
  type ObjectVisual,
} from '../model';

export const legendFilename = 'bordje.types.json';
export interface ObjectType {
  id: string;
  name: string;
  displayName?: boolean;
  icon?: string;
  group?: string;
  description: string;
  style: Pick<
    ObjectVisual,
    | 'shape'
    | 'fill'
    | 'width'
    | 'height'
    | 'widthMode'
    | 'heightMode'
    | 'textSize'
    | 'textAlign'
    | 'bold'
    | 'italic'
    | 'underline'
  >;
  [key: string]: unknown;
}
export interface TypeCatalog {
  schemaVersion: 1;
  types: ObjectType[];
  [key: string]: unknown;
}
export interface LegendState {
  catalog: TypeCatalog;
  revision: string;
  error?: string;
}
export const emptyCatalog = (): TypeCatalog => ({
  schemaVersion: 1,
  types: [],
});
export function validateType(value: unknown): asserts value is ObjectType {
  invariant(record(value) && isTypeId(value.id), 'Invalid type key.');
  invariant(
    isTypeId(value.name),
    'A type needs a single-line name of 1–80 characters.',
  );
  invariant(
    typeof value.description === 'string',
    'A type description must be text.',
  );
  invariant(
    value.displayName === undefined || typeof value.displayName === 'boolean',
    'Type name display must be a boolean.',
  );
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
  invariant(record(value.style), 'A type needs a style.');
  invariant(
    value.icon === undefined || isIconText(value.icon),
    'A type icon must be a single line of text up to 32 characters.',
  );
  validateVisual({
    ...value.style,
    x: 0,
    y: 0,
    border: '#000000',
    color: '#000000',
  });
}
export function parseCatalog(text: string): TypeCatalog {
  const value: unknown = JSON.parse(text);
  invariant(
    record(value) && value.schemaVersion === 1 && Array.isArray(value.types),
    'Unsupported project legend. Expected schemaVersion 1 and a types array.',
  );
  const ids = new Set<string>();
  for (const type of value.types) {
    validateType(type);
    invariant(!ids.has(type.id), `Duplicate type key: ${type.id}`);
    ids.add(type.id);
  }
  return value as unknown as TypeCatalog;
}
export function resolveVisual(
  node: CanvasObject,
  layout: ObjectLayout,
  catalog: TypeCatalog,
): ObjectVisual {
  const type = catalog.types.find((item) => item.id === node.typeId);
  return deriveVisual({
    ...defaultVisual(layout),
    ...(type
      ? {
          ...Object.fromEntries(
            typeStyleKeys
              .map((key) => [key, type.style[key]])
              .filter(([, value]) => value !== undefined),
          ),
          displayName: type.displayName !== false,
        }
      : {}),
    ...Object.fromEntries(
      Object.entries(layout).filter(([, value]) => value !== undefined),
    ),
    ...(layout.icon == null && type?.icon !== undefined
      ? { icon: type.icon }
      : {}),
    ...(node.kind ? { shape: node.kind } : {}),
  });
}
export const typeStyleKeys = [
  'shape',
  'fill',
  'textSize',
  'textAlign',
  'bold',
  'italic',
  'underline',
  'widthMode',
  'heightMode',
] as const;
/** Assigning a type keeps geometry and unknown fields, and resumes shared styling. */
export function typedLayout(layout: ObjectLayout): ObjectLayout {
  const next = { ...layout };
  for (const key of [
    ...typeStyleKeys,
    'border',
    'color',
    'displayName',
  ] as const)
    delete next[key];
  return next;
}

/** Numeric geometry stays available to every layout/routing consumer. */
export function refreshTypeLayouts(board: Board, catalog: TypeCatalog): void {
  for (const scope of [
    board,
    ...(board.templates ?? []).map((template) => ({
      nodes: [template.root],
      layout: template.layout,
      edges: template.edges,
    })),
  ]) {
    const previous = {
      nodes: scope.nodes,
      layout: structuredClone(scope.layout),
    };
    for (const node of allObjects(scope))
      fitObjectText(node, scope.layout.objects[node.id], catalog);
    respaceHuggingObjects(scope, previous);
    refreshGeometryRoutes(scope, previous);
  }
}

/** Promote the selected object's actuals and clear its overrides in the same edit. */
export function saveObjectType(
  current: Board,
  catalog: TypeCatalog,
  id: string,
): Board {
  const node = allObjects(current).find((node) => node.id === id);
  const type = catalog.types.find((type) => type.id === node?.typeId);
  invariant(node && type, 'Select an object with an existing type.');
  const visual = resolveVisual(node, current.layout.objects[id], catalog);
  const style = {
    ...type.style,
    width:
      visual.widthMode === 'auto'
        ? (visual.minWidth ?? visual.width)
        : visual.width,
    height:
      visual.heightMode === 'auto'
        ? (visual.minHeight ?? visual.height)
        : visual.height,
  };
  for (const key of typeStyleKeys) {
    if (visual[key] === undefined) delete style[key];
    else Object.assign(style, { [key]: visual[key] });
  }
  const definition: ObjectType = {
    ...type,
    displayName: visual.displayName !== false,
    style,
  };
  if (visual.icon?.trim()) definition.icon = visual.icon.trim();
  else delete definition.icon;
  const board = editTypes(current, catalog, {
    type: definition,
    previousTypeId: type.id,
  });
  board.layout.objects[id] = {
    ...typedLayout(board.layout.objects[id]),
    widthOverride: false,
    heightOverride: false,
  };
  delete board.layout.objects[id].icon;
  refreshTypeLayouts(board, board.legend!);
  return board;
}

/** Create and assign from actual properties in one edit; the host supplies identities. */
export function createObjectType(
  current: Board,
  catalog: TypeCatalog,
  id: string,
  name: string,
  uuid: () => string,
): Board {
  const node = allObjects(current).find((node) => node.id === id);
  invariant(
    node && !node.typeId && !node.templateId,
    'Select an untyped object to create a type.',
  );
  const visual = resolveVisual(node, current.layout.objects[id], catalog);
  invariant(
    !node.image && !visual.drawing,
    'This object cannot become a type.',
  );
  invariant(
    isTypeId(name),
    'A type needs a single-line name of 1–80 characters.',
  );
  name = name.trim();
  const identity = typeNameIdentity(name);
  invariant(
    !catalog.types.some(
      (type) => type.id === name || typeNameIdentity(type.name) === identity,
    ) &&
      !current.templates?.some(
        (template) =>
          (template.key ?? `group-${template.id}`) === name ||
          typeNameIdentity(template.name) === identity,
      ),
    `A type named “${name}” already exists.`,
  );
  if (node.kind === 'group')
    return editTemplate(
      { ...current, legend: structuredClone(catalog) },
      catalog,
      { type: 'saveTemplate', id, name },
      uuid,
    );
  const style: ObjectType['style'] = {
    shape: visual.shape,
    fill: visual.fill,
    width:
      visual.widthMode === 'auto'
        ? (visual.minWidth ?? visual.width)
        : visual.width,
    height:
      visual.heightMode === 'auto'
        ? (visual.minHeight ?? visual.height)
        : visual.height,
  };
  for (const key of typeStyleKeys)
    if (visual[key] !== undefined) Object.assign(style, { [key]: visual[key] });
  const board = editTypes(current, catalog, {
    type: {
      id: name,
      name,
      description: '',
      ...(visual.icon?.trim() ? { icon: visual.icon.trim() } : {}),
      displayName: visual.displayName !== false,
      style,
    },
  });
  const layout = typedLayout(board.layout.objects[id]);
  delete layout.icon;
  return applyOperation(board, {
    type: 'setType',
    id,
    typeId: name,
    visual: {
      ...layout,
      widthOverride: false,
      heightOverride: false,
    },
  });
}

/** Identity comparisons ignore surrounding whitespace, case and Unicode composition. */
export const typeNameIdentity = (name: string): string =>
  name.trim().normalize('NFC').toLowerCase();
export const namedType = (type: ObjectType): ObjectType => ({
  ...type,
  id: type.name.trim(),
  name: type.name.trim(),
});
export type LegendChange =
  | { type: ObjectType; previousTypeId?: string }
  | { removeEntries: LegendEntry[] }
  | { paste: TypeCatalog };

/** Catalog edits and all instance references change in one renderer-independent edit. */
export function editTypes(
  current: Board,
  original: TypeCatalog,
  change: LegendChange,
): Board {
  const removeGroups =
    'removeEntries' in change &&
    change.removeEntries.some((entry) => entry.startsWith('template:'));
  const board = removeGroups
    ? resolveGroupTypes(current)
    : structuredClone(current);
  const catalog = structuredClone(original);
  const renames = new Map<LegendEntry, LegendEntry>();
  const scopes = [
    { nodes: board.nodes, layout: board.layout },
    ...(board.templates ?? []).map((template) => ({
      nodes: [template.root],
      layout: template.layout,
    })),
  ];
  if ('removeEntries' in change) {
    const removed = new Set(change.removeEntries);
    const available = legendEntries(current, original);
    for (const entry of removed)
      invariant(available.has(entry), 'The Legend entries changed. Try again.');
    for (const scope of scopes)
      for (const node of allObjects(scope)) {
        if (node.templateId && removed.has(`template:${node.templateId}`))
          detachGroupInstance(board, node, scope.layout);
        if (!node.typeId || !removed.has(`type:${node.typeId}`)) continue;
        scope.layout.objects[node.id] = resolveVisual(
          node,
          scope.layout.objects[node.id],
          catalog,
        );
        delete node.typeId;
      }
    if (removeGroups && board.templates)
      board.templates = board.templates.filter(
        ({ id }) => !removed.has(`template:${id}`),
      );
    catalog.types = catalog.types.filter(
      ({ id }) => !removed.has(`type:${id}`),
    );
    // Removing only Group types must not embed an external ordinary catalog.
    if (catalog.types.length === original.types.length) {
      refreshLegendOrder(current, board, original, original);
      return board;
    }
  } else {
    const incoming =
      'paste' in change
        ? parseCatalog(JSON.stringify(change.paste)).types
        : [change.type];
    const names = new Set<string>();
    const replacements = new Map<string, ObjectType>();
    const additions: ObjectType[] = [];
    for (const input of incoming) {
      validateType(input);
      const next = namedType(input);
      const identity = typeNameIdentity(next.name);
      invariant(
        !names.has(identity),
        `A type named “${next.name}” already exists.`,
      );
      names.add(identity);
      const previousId =
        'type' in change ? (change.previousTypeId ?? input.id) : input.id;
      let previous = catalog.types.find((type) => type.id === previousId);
      if ('paste' in change && !previous)
        previous = catalog.types.find(
          (type) => typeNameIdentity(type.name) === identity,
        );
      invariant(
        !('type' in change && change.previousTypeId !== undefined) || previous,
        'This type is no longer available.',
      );
      if (previous) {
        invariant(
          !replacements.has(previous.id),
          'The imported types refer to the same existing type.',
        );
        replacements.set(previous.id, next);
        if (previous.id !== next.id)
          renames.set(`type:${previous.id}`, `type:${next.id}`);
      } else additions.push(next);
    }
    catalog.types = catalog.types
      .map((type) => replacements.get(type.id) ?? type)
      .concat(additions);
    const ids = new Set(catalog.types.map((type) => type.id));
    invariant(
      ids.size === catalog.types.length,
      'That type name is already used as a type identifier.',
    );
    for (const next of [...replacements.values(), ...additions]) {
      const identity = typeNameIdentity(next.name);
      invariant(
        !catalog.types.some(
          (type) => type !== next && typeNameIdentity(type.name) === identity,
        ) &&
          !board.templates?.some(
            (template) =>
              typeNameIdentity(template.name) === identity ||
              template.key === next.id,
          ),
        `A type named “${next.name}” already exists.`,
      );
    }
    for (const scope of scopes)
      for (const node of allObjects(scope)) {
        const replacement = node.typeId && replacements.get(node.typeId);
        if (replacement) node.typeId = replacement.id;
      }
  }
  board.legend = catalog;
  refreshLegendOrder(current, board, original, catalog, renames);
  refreshTypeLayouts(board, catalog);
  return board;
}

/** Editable labels assign a matching catalog type or retain a local free-form label. */
export function setObjectTypeLabel(
  current: Board,
  catalog: TypeCatalog,
  id: string,
  label: string,
): Board {
  invariant(
    !label || isTypeId(label),
    'Use a single-line type name of 1–80 characters.',
  );
  const board = structuredClone(current);
  const node = allObjects(board).find((item) => item.id === id);
  invariant(
    node && !node.image && !board.layout.objects[id].drawing,
    'This object cannot have a type.',
  );
  label = label.trim();
  const identity = typeNameIdentity(label);
  if (node.kind === 'group') {
    const template = board.templates?.find(
      (item) => typeNameIdentity(item.name) === identity,
    );
    if (template) {
      const assigned = editTemplate(
        board,
        catalog,
        { type: 'assignTemplate', id, templateId: template.id },
        () => {
          throw new Error('No identity needed.');
        },
      );
      delete allObjects(assigned).find((item) => item.id === id)!.objectType;
      return assigned;
    }
    invariant(
      !catalog.types.some((item) => typeNameIdentity(item.name) === identity),
      'Choose a group type for a group.',
    );
    if (node.templateId) {
      // Materialize shared appearance before detaching.
      const detached = editTemplate(
        board,
        catalog,
        { type: 'detachTemplate', id },
        () => {
          throw new Error('No identity needed.');
        },
      );
      allObjects(detached).find((item) => item.id === id)!.objectType = label;
      return detached;
    }
  } else {
    const definition = catalog.types.find(
      (item) => typeNameIdentity(item.name) === identity || item.id === label,
    );
    invariant(
      !board.templates?.some(
        (item) => typeNameIdentity(item.name) === identity,
      ),
      'Choose an ordinary type for an object.',
    );
    const visual = board.layout.objects[id];
    const next = applyOperation(board, {
      type: 'setType',
      id,
      typeId: definition?.id,
      visual: definition
        ? typedLayout({
            ...visual,
            widthOverride: visual.width !== definition.style.width,
            heightOverride: visual.height !== definition.style.height,
          })
        : resolveVisual(node, visual, catalog),
    });
    allObjects(next).find((item) => item.id === id)!.objectType = definition
      ? ''
      : label;
    return next;
  }
  node.objectType = label;
  return board;
}

/** Saving a newly edited label creates its type without an intermediate naming dialog. */
export function saveObjectLabel(
  current: Board,
  catalog: TypeCatalog,
  id: string,
  label: string,
  uuid: () => string,
): Board {
  let board = current;
  const before = allObjects(current).find((item) => item.id === id);
  const actual =
    before?.kind === 'group'
      ? current.templates?.find((item) => item.id === before.templateId)?.name
      : catalog.types.find((item) => item.id === before?.typeId)?.name;
  if (
    label.trim() !== (actual ?? before?.objectType ?? '') ||
    (!before?.typeId && !before?.templateId)
  )
    board = setObjectTypeLabel(board, catalog, id, label);
  const node = allObjects(board).find((item) => item.id === id);
  invariant(node, 'Object no longer exists.');
  if (node.typeId) return saveObjectType(board, catalog, id);
  if (node.templateId) {
    const template = board.templates!.find(
      (item) => item.id === node.templateId,
    )!;
    return editTemplate(
      board,
      catalog,
      {
        type: 'saveTemplate',
        id,
        name: template.name,
        templateId: template.id,
        description: template.description,
      },
      uuid,
    );
  }
  return createObjectType(board, catalog, id, label.trim(), uuid);
}
