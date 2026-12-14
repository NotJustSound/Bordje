import type { LegendEntry, LegendRow } from '../../board/legend/order';

export interface Target {
  section?: string;
  index: number;
}
export type Drag = { entries: Set<LegendEntry> } | { section: string };
export function moveLegendRows(
  rows: LegendRow[],
  drag: Drag,
  target: Target,
): LegendRow[] {
  if ('section' in drag) {
    if (target.section) return rows;
    const index = rows.findIndex(
      (row) => typeof row !== 'string' && row.id === drag.section,
    );
    if (index < 0 || target.index === index || target.index === index + 1)
      return rows;
    const next = [...rows];
    const [section] = next.splice(index, 1);
    next.splice(target.index - Number(index < target.index), 0, section);
    return next;
  }
  const moving = rows
    .flatMap((row) => (typeof row === 'string' ? [row] : row.entries))
    .filter((entry) => drag.entries.has(entry));
  if (!moving.length) return rows;
  const next: LegendRow[] = [];
  for (const [index, row] of rows.entries()) {
    if (!target.section && target.index === index) next.push(...moving);
    if (typeof row === 'string') {
      if (!drag.entries.has(row)) next.push(row);
      continue;
    }
    const entries = row.entries.filter((key) => !drag.entries.has(key));
    if (row.id === target.section) {
      const removedBefore = row.entries
        .slice(0, target.index)
        .filter((key) => drag.entries.has(key)).length;
      entries.splice(target.index - removedBefore, 0, ...moving);
    }
    if (entries.length) next.push({ ...row, entries });
  }
  if (!target.section && target.index === rows.length) next.push(...moving);
  return next;
}

export function groupLegendEntries(
  rows: LegendRow[],
  entries: Set<LegendEntry>,
): LegendRow[] | undefined {
  const first = rows.findIndex((row) =>
    typeof row === 'string'
      ? entries.has(row)
      : row.entries.some((key) => entries.has(key)),
  );
  if (first < 0) return;
  const id = crypto.randomUUID();
  const seeded = [...rows];
  seeded.splice(first, 0, { id, name: '', entries: [] });
  return moveLegendRows(seeded, { entries }, { section: id, index: 0 });
}
