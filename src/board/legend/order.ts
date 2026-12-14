import { invariant, isId, isTypeId, record, type Board } from '../model';
import type { TypeCatalog } from './types';

export type LegendEntry = `type:${string}` | `template:${string}`;
export interface LegendSection {
  id: string;
  name: string;
  entries: LegendEntry[];
}
export type LegendRow = LegendEntry | LegendSection;

export function legendEntries(
  board: Pick<Board, 'templates'>,
  catalog: TypeCatalog,
) {
  return new Map<LegendEntry, string>([
    ...catalog.types.map(
      (type) => [`type:${type.id}`, type.group?.trim() ?? ''] as const,
    ),
    ...(board.templates ?? []).map(
      (type) => [`template:${type.id}`, type.group?.trim() ?? ''] as const,
    ),
  ]);
}

export function validateLegendOrder(
  value: unknown,
): asserts value is LegendRow[] {
  invariant(
    Array.isArray(value) && value.length <= 10000,
    'Invalid Legend order.',
  );
  const sections = new Set<string>();
  const entries = new Set<string>();
  const entry = (key: unknown) => {
    invariant(
      typeof key === 'string' &&
        ((key.startsWith('type:') && isTypeId(key.slice(5))) ||
          (key.startsWith('template:') && isId(key.slice(9)))) &&
        !entries.has(key),
      'Invalid or duplicate Legend entry.',
    );
    entries.add(key);
  };
  for (const row of value) {
    if (typeof row === 'string') {
      entry(row);
      continue;
    }
    invariant(
      record(row) &&
        typeof row.id === 'string' &&
        (isId(row.id) || /^legacy:\d+$/.test(row.id)) &&
        !sections.has(row.id) &&
        typeof row.name === 'string' &&
        (row.name === '' || isTypeId(row.name)) &&
        Array.isArray(row.entries) &&
        row.entries.length > 0 &&
        row.entries.length <= 10000,
      'Invalid Legend group.',
    );
    sections.add(row.id);
    row.entries.forEach(entry);
  }
}

export function orderEntries(rows: LegendRow[]) {
  return rows.flatMap((row) => (typeof row === 'string' ? [row] : row.entries));
}

/** Reconcile the presentation with the current ordinary and Group type catalogs. */
export function legendRows(
  board: Pick<Board, 'legendOrder' | 'templates'>,
  catalog: TypeCatalog,
): LegendRow[] {
  const available = legendEntries(board, catalog);
  const sections = new Map<string, LegendSection>();
  const rows: LegendRow[] = [];
  for (const row of board.legendOrder ?? []) {
    if (typeof row === 'string') {
      if (available.delete(row)) rows.push(row);
    } else {
      const entries = row.entries.filter((key) => available.delete(key));
      if (!entries.length) continue;
      const section = { ...row, entries };
      rows.push(section);
      if (section.name && !sections.has(section.name))
        sections.set(section.name, section);
    }
  }
  let index = 0;
  for (const [key, name] of available) {
    if (!name) {
      rows.push(key);
      continue;
    }
    let section = sections.get(name);
    if (!section) {
      while (
        rows.some(
          (row) => typeof row !== 'string' && row.id === `legacy:${index}`,
        )
      )
        index++;
      section = { id: `legacy:${index++}`, name, entries: [] };
      sections.set(name, section);
      rows.push(section);
    }
    section.entries.push(key);
  }
  return rows;
}

export function refreshLegendOrder(
  before: Board,
  after: Board,
  previous: TypeCatalog,
  next: TypeCatalog,
  renames: ReadonlyMap<LegendEntry, LegendEntry> = new Map(),
) {
  if (!before.legendOrder) return;
  const old = legendEntries(before, previous);
  const now = legendEntries(after, next);
  const replace = (key: LegendEntry) => {
    const target = renames.get(key) ?? key;
    return now.has(target) && old.get(key) === now.get(target) ? [target] : [];
  };
  const order: LegendRow[] = [];
  for (const row of before.legendOrder) {
    if (typeof row === 'string') order.push(...replace(row));
    else {
      const entries = row.entries.flatMap(replace);
      if (entries.length) order.push({ ...row, entries });
    }
  }
  after.legendOrder = legendRows({ ...after, legendOrder: order }, next);
}
