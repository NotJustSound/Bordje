/** Complete catalog replacement; no editor, renderer or provider dependency. */
import { z } from 'zod';
import { refreshLegendOrder, type LegendEntry } from './order';
import { legacyTextSizes, textAlignments } from '../rendering/text-formatting';
import {
  allObjects,
  isTypeId,
  record,
  type Board,
  validateBoard,
} from '../model';
import { AiToolError } from '../ai/errors';
import { basicShapes, flowchartShapes } from '../rendering/shapes';
import {
  parseCatalog,
  resolveVisual,
  refreshTypeLayouts,
  typeNameIdentity,
  type TypeCatalog,
} from './types';

const name = z
  .string()
  .min(1)
  .max(80)
  .refine(isTypeId, 'Use a non-empty single-line type name or ID.');
const colour = z
  .string()
  .regex(
    /^(#[0-9a-fA-F]{6}|(function|type|string|keyword|variable|constant|comment|number|enum|chart1|chart2|chart3)(100|[1-9]?[0-9])?)$/,
  );
export const catalogInputSchema = z.looseObject({
  schemaVersion: z.literal(1),
  types: z.array(
    z.looseObject({
      id: name,
      name,
      description: z.string(),
      displayName: z.boolean().optional(),
      icon: z.string().max(32).optional(),
      group: name.optional(),
      style: z.looseObject({
        shape: z.union([
          z.enum([...basicShapes, ...flowchartShapes]),
          z.string().regex(/^custom:[a-f0-9]{64}$/),
        ]),
        fill: colour,
        width: z.number().finite().min(40),
        height: z.number().finite().min(40),
        widthMode: z.enum(['fixed', 'auto']).optional(),
        heightMode: z.enum(['fixed', 'auto']).optional(),
        textSize: z
          .union([z.number().int().positive(), z.enum(legacyTextSizes)])
          .optional(),
        textAlign: z.enum(textAlignments).optional(),
        bold: z.boolean().optional(),
        italic: z.boolean().optional(),
        underline: z.boolean().optional(),
      }),
    }),
  ),
});
export const readLegendInputSchema = z.strictObject({
  boardHandle: z.string().min(1),
});
export const replaceLegendInputSchema = readLegendInputSchema.extend({
  revision: z.number().int().nonnegative(),
  legendRevision: z.string(),
  catalog: catalogInputSchema,
  renames: z.array(z.strictObject({ from: name, to: name })).optional(),
});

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

/** Explicit identity mapping makes a rename unambiguous when both id and name change. */
export function replaceLegend(
  current: Board,
  original: TypeCatalog,
  input: unknown,
  renames: { from: string; to: string }[] = [],
) {
  let catalog: TypeCatalog;
  try {
    catalog = parseCatalog(JSON.stringify(input));
  } catch (error) {
    throw new AiToolError(
      'invalid_legend',
      error instanceof Error ? error.message : 'Invalid Legend.',
      'Use the catalog returned by read_legend and correct its type definitions.',
    );
  }
  const old = new Map(original.types.map((type) => [type.id, type]));
  const next = new Map(catalog.types.map((type) => [type.id, type]));
  const names = new Map<string, string>();
  for (const type of catalog.types) {
    const identity = typeNameIdentity(type.name);
    if (
      names.has(identity) ||
      current.templates?.some(
        (template) =>
          typeNameIdentity(template.name) === identity ||
          (template.key ?? `group-${template.id}`) === type.id,
      )
    )
      throw new AiToolError(
        'duplicate_type',
        `A type named “${type.name}” already exists.`,
        'Use unique names, ignoring case, whitespace and Unicode composition; group-template names and keys are reserved.',
        { typeId: type.id },
      );
    names.set(identity, type.id);
    const previous = old.get(type.id);
    if (
      type.id !== type.name.trim() &&
      (!previous || previous.name !== type.name)
    )
      throw new AiToolError(
        'invalid_type_id',
        'New or renamed type IDs must match their trimmed name.',
        'Set id to the new name. Supply renames:[{from:oldId,to:newId}] when changing an existing identity.',
        { typeId: type.id, name: type.name },
      );
  }
  const explicit = new Map<string, string>();
  for (const { from, to } of renames) {
    if (!old.has(from) || !next.has(to) || explicit.has(from) || from === to)
      throw new AiToolError(
        'invalid_rename',
        'A Legend rename must map one existing ID to one replacement ID.',
        'Use IDs from read_legend for from, IDs in the replacement catalog for to, and include each source once.',
        { from, to },
      );
    explicit.set(from, to);
  }
  const mapping = new Map<string, string>();
  const targets = new Set<string>();
  for (const type of original.types) {
    const target =
      explicit.get(type.id) ??
      (next.has(type.id) ? type.id : names.get(typeNameIdentity(type.name)));
    if (!target) continue;
    if (targets.has(target))
      throw new AiToolError(
        'invalid_rename',
        'Multiple existing types map to one replacement.',
        'Give each retained type a unique destination. Type merging is not a rename.',
        { target },
      );
    targets.add(target);
    mapping.set(type.id, target);
  }
  const board = structuredClone(current);
  for (const scope of [
    { nodes: board.nodes, layout: board.layout },
    ...(board.templates ?? []).map((template) => ({
      nodes: [template.root],
      layout: template.layout,
    })),
  ])
    for (const node of allObjects(scope)) {
      if (!node.typeId || !old.has(node.typeId)) continue;
      const target = mapping.get(node.typeId);
      if (target) node.typeId = target;
      else {
        scope.layout.objects[node.id] = resolveVisual(
          node,
          scope.layout.objects[node.id],
          original,
        );
        delete node.typeId;
      }
    }
  board.legend = structuredClone(catalog);
  refreshLegendOrder(
    current,
    board,
    original,
    catalog,
    new Map<LegendEntry, LegendEntry>(
      [...mapping].map(([from, to]) => [`type:${from}`, `type:${to}`]),
    ),
  );
  board.schemaVersion = 3;
  refreshTypeLayouts(board, catalog);
  validateBoard(board);
  return {
    board,
    counts: {
      added: catalog.types.filter((type) => !targets.has(type.id)).length,
      updated: original.types.filter((type) => {
        const target = mapping.get(type.id);
        return target && !equalJson(type, next.get(target));
      }).length,
      removed: original.types.filter((type) => !mapping.has(type.id)).length,
      renamed: [...mapping].filter(([from, to]) => from !== to).length,
    },
  };
}
