import {
  allObjects,
  invariant,
  newObjectVisual,
  validateBoard,
  type Board,
  type ObjectVisual,
} from '../model';
import {
  editTypes,
  resolveVisual,
  typeNameIdentity,
  type ObjectType,
  type TypeCatalog,
  typeStyleKeys,
} from './types';
import {
  editTemplate,
  groupTypeDefinition,
  groupTextFormatting,
  resolveGroupTypes,
  type GroupTypeSettings,
} from './templates';
import { legendRows, refreshLegendOrder, type LegendEntry } from './order';
import type { Shape } from '../rendering/shapes';

function styleFromVisual(visual: ObjectVisual): ObjectType['style'] {
  return {
    ...Object.fromEntries(
      typeStyleKeys
        .map((key) => [key, visual[key]])
        .filter(([, value]) => value !== undefined),
    ),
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
}

function groupSettings(type: ObjectType): GroupTypeSettings {
  return {
    name: type.name,
    key: type.name,
    description: type.description,
    group: type.group,
    icon: type.icon ?? '',
    displayName: type.displayName !== false,
    width: type.style.width,
    height: type.style.height,
    fill: type.style.fill,
    ...groupTextFormatting(type.style),
    groupOutline: type.groupOutline !== false,
    groupFill: type.groupFill === true,
    groupFillColour:
      type.groupFillColour as GroupTypeSettings['groupFillColour'],
    groupOutlineColour:
      type.groupOutlineColour as GroupTypeSettings['groupOutlineColour'],
    groupAutoColour:
      type.groupAutoColour as GroupTypeSettings['groupAutoColour'],
    groupFillOpacity:
      type.groupFillOpacity as GroupTypeSettings['groupFillOpacity'],
    groupOutlineOpacity:
      type.groupOutlineOpacity as GroupTypeSettings['groupOutlineOpacity'],
    groupOutlineStyle:
      type.groupOutlineStyle as GroupTypeSettings['groupOutlineStyle'],
  };
}

export function createLegendType(
  current: Board,
  catalog: TypeCatalog,
  sourceId: string | undefined,
  uuid: () => string,
): Board {
  const identities = new Set(
    [
      ...catalog.types.flatMap((type) => [type.name, type.id]),
      ...(current.templates ?? []).flatMap((type) => [
        type.name,
        type.key ?? 'group-' + type.id,
      ]),
    ].map(typeNameIdentity),
  );
  let name = 'New Type';
  for (let suffix = 2; identities.has(typeNameIdentity(name)); suffix++)
    name = 'New Type ' + suffix;
  const board = resolveGroupTypes(current);
  const object = sourceId
    ? allObjects(board).find((item) => item.id === sourceId)
    : undefined;
  const visual = object
    ? resolveVisual(object, board.layout.objects[object.id], catalog)
    : newObjectVisual({ x: 0, y: 0 }, 'rounded');
  const template = object
    ? board.templates?.find((item) => item.id === object.templateId)
    : undefined;
  const type: ObjectType = {
    id: name,
    name,
    description: '',
    icon: (visual.icon ?? template?.icon)?.trim() || undefined,
    displayName: visual.displayName !== false,
    style: styleFromVisual(visual),
  };
  if (visual.shape !== 'group') return editTypes(current, catalog, { type });
  return editTemplate(
    current,
    catalog,
    {
      type: 'createTemplate',
      settings: {
        ...groupSettings(type),
        groupOutline: visual.groupOutline !== false,
        groupFill: visual.groupFill === true,
        groupFillColour: visual.groupFillColour,
        groupOutlineColour: visual.groupOutlineColour,
        groupOutlineStyle: visual.groupOutlineStyle,
        groupAutoColour: visual.groupAutoColour,
        groupFillOpacity: visual.groupFillOpacity,
        groupOutlineOpacity: visual.groupOutlineOpacity,
      },
    },
    uuid,
  );
}

export function convertLegendType(
  current: Board,
  catalog: TypeCatalog,
  entry: LegendEntry,
  shape: Shape,
  uuid: () => string,
): Board {
  let after: Board;
  let replacement: LegendEntry;
  let oldName: string;
  if (entry.startsWith('template:')) {
    const template = current.templates?.find(
      (item) => item.id === entry.slice(9),
    );
    invariant(
      template && shape !== 'group',
      'Select a different shape for an existing Group type.',
    );
    invariant(
      !template.root.entries?.length,
      'Only a Group can have children.',
    );
    const { name, description, group, icon, displayName, style } =
      groupTypeDefinition(template);
    oldName = name;
    const detached = editTemplate(
      current,
      catalog,
      { type: 'deleteTemplate', templateId: template.id },
      uuid,
    );
    after = editTypes(detached, catalog, {
      type: {
        id: name,
        name,
        description,
        group,
        icon,
        displayName,
        style: { ...style, shape },
      },
    });
    replacement = ('type:' + name) as LegendEntry;
  } else {
    const ordinary = catalog.types.find((type) => type.id === entry.slice(5));
    invariant(
      ordinary && shape === 'group',
      'Select Group for an existing ordinary type.',
    );
    oldName = ordinary.name;
    const detached = editTypes(current, catalog, { removeEntries: [entry] });
    after = editTemplate(
      detached,
      detached.legend!,
      { type: 'createTemplate', settings: groupSettings(ordinary) },
      uuid,
    );
    replacement = ('template:' + after.templates!.at(-1)!.id) as LegendEntry;
  }
  for (const [before, next] of [
    [current.nodes, after.nodes],
    ...(after.templates ?? []).map((template) => [
      current.templates?.find((item) => item.id === template.id)?.root
        .entries ?? [],
      template.root.entries ?? [],
    ]),
  ]) {
    const nextById = new Map(
      allObjects({ nodes: next }).map((node) => [node.id, node]),
    );
    for (const node of allObjects({ nodes: before })) {
      if (
        (entry.startsWith('template:') ? node.templateId : node.typeId) !==
        entry.slice(entry.indexOf(':') + 1)
      )
        continue;
      const detached = nextById.get(node.id);
      if (detached) detached.objectType = oldName;
    }
  }
  refreshLegendOrder(
    {
      ...current,
      legendOrder: current.legendOrder ?? legendRows(current, catalog),
    },
    after,
    catalog,
    after.legend ?? catalog,
    new Map([[entry, replacement]]),
  );
  validateBoard(after);
  return after;
}
