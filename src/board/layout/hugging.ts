import { allObjects, hugsSide, type Board, type ObjectLayout } from '../model';

interface HuggingList {
  axis: 'horizontal' | 'vertical';
  members: string[];
}

export type HuggingArrangement = HuggingList | { rows: string[][] };

export const huggingGuidance =
  'Hugging records touching, aligned objects: horizontal lists run left to right; vertical lists run top to bottom. Grid rows run top to bottom, members left to right; adjacent cells hug horizontally/vertically. Grids are not necessarily tables; no headers are implied. The first member is a visual lead, not necessarily a semantic parent. Hugging is visual association; avoid connectors that merely repeat it. Group membership remains separate.';

/** Export only adjacency and order, never coordinates or inferred ownership. */
export function huggingArrangements(
  board: Board,
  includedIds?: ReadonlySet<string>,
): HuggingArrangement[] {
  const tolerance = 2; // Board units, independent of zoom and screen pixels.
  const objects = allObjects(board).filter(
    (node) =>
      !node.kind &&
      (!includedIds || includedIds.has(node.id)) &&
      board.layout.objects[node.id] &&
      !board.layout.objects[node.id].drawing,
  );
  const result: HuggingList[] = [];
  for (const axis of ['horizontal', 'vertical'] as const) {
    const position = axis === 'horizontal' ? 'x' : 'y';
    const size = axis === 'horizontal' ? 'width' : 'height';
    const cross = axis === 'horizontal' ? 'y' : 'x';
    const geometry = (id: string): ObjectLayout => board.layout.objects[id];
    const sorted = objects
      .map((node) => node.id)
      .sort((a, b) => {
        const first = geometry(a),
          second = geometry(b);
        return (
          first[position] - second[position] ||
          first[cross] - second[cross] ||
          a.localeCompare(b)
        );
      });
    const outgoing = new Map<string, string[]>();
    const incoming = new Map<string, string[]>();
    for (let i = 0; i < sorted.length; i++) {
      const source = sorted[i],
        a = geometry(source);
      for (let j = i + 1; j < sorted.length; j++) {
        const target = sorted[j],
          b = geometry(target);
        if (b[position] > a[position] + a[size] + tolerance) break;
        if (!hugsSide(a, b, axis === 'horizontal' ? 'right' : 'bottom'))
          continue;
        outgoing.set(source, [...(outgoing.get(source) ?? []), target]);
        incoming.set(target, [...(incoming.get(target) ?? []), source]);
      }
    }
    // Extend through unambiguous chains only. Branches remain separate paths,
    // so consecutive members always touch, even in grids and T arrangements.
    for (const source of sorted) {
      const predecessors = incoming.get(source) ?? [];
      if (predecessors.length === 1 && outgoing.get(source)?.length === 1)
        continue;
      for (const target of outgoing.get(source) ?? []) {
        const members = [source, target];
        let current = target;
        while (
          incoming.get(current)?.length === 1 &&
          outgoing.get(current)?.length === 1
        ) {
          current = outgoing.get(current)![0];
          members.push(current);
        }
        result.push({ axis, members });
      }
    }
  }
  return compactGrids(result);
}

/** Compress only complete, unambiguous rectangular components of hugging paths. */
function compactGrids(lists: HuggingList[]): HuggingArrangement[] {
  const byMember = new Map<string, number[]>();
  lists.forEach(({ members }, index) => {
    for (const id of members)
      byMember.set(id, [...(byMember.get(id) ?? []), index]);
  });
  const visited = new Set<number>();
  const replaced = new Set<number>();
  const grids = new Map<number, string[][]>();
  lists.forEach((_, start) => {
    if (visited.has(start)) return;
    const component: number[] = [start];
    visited.add(start);
    for (let i = 0; i < component.length; i++) {
      for (const id of lists[component[i]].members) {
        for (const neighbour of byMember.get(id)!) {
          if (visited.has(neighbour)) continue;
          visited.add(neighbour);
          component.push(neighbour);
        }
      }
    }
    const rows = gridRows(component.map((index) => lists[index]));
    if (!rows) return;
    grids.set(start, rows);
    for (const index of component) replaced.add(index);
  });
  return lists.flatMap((list, index): HuggingArrangement[] => {
    const rows = grids.get(index);
    return rows ? [{ rows }] : replaced.has(index) ? [] : [list];
  });
}

function gridRows(lists: HuggingList[]): string[][] | undefined {
  const horizontal = lists.filter((list) => list.axis === 'horizontal');
  const vertical = lists.filter((list) => list.axis === 'vertical');
  if (horizontal.length < 2 || vertical.length < 2) return;
  const rowByMember = new Map<string, HuggingList>();
  const columnByMember = new Map<string, HuggingList>();
  for (const list of lists) {
    const membership =
      list.axis === 'horizontal' ? rowByMember : columnByMember;
    for (const id of list.members) {
      // Multiple paths on the same axis mean a branch or merge, not a grid.
      if (membership.has(id)) return;
      membership.set(id, list);
    }
  }
  const firstColumn = columnByMember.get(horizontal[0].members[0]);
  if (!firstColumn || firstColumn.members.length !== horizontal.length) return;
  const rows: string[][] = [];
  for (const id of firstColumn.members) {
    const row = rowByMember.get(id);
    if (!row || row.members[0] !== id) return;
    rows.push(row.members);
  }
  const width = vertical.length;
  if (rows.some((row) => row.length !== width)) return;
  for (let columnIndex = 0; columnIndex < width; columnIndex++) {
    const column = columnByMember.get(rows[0][columnIndex]);
    if (
      !column ||
      column.members.length !== rows.length ||
      rows.some(
        (row, rowIndex) => row[columnIndex] !== column.members[rowIndex],
      )
    )
      return;
  }
  return rows;
}
