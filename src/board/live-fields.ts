// Live protocol v1. A key is scope:UUID:property. Order and frame membership
// are fields too. Never address a document by array index or walk dotted paths.
type Entry = { id: string; entries?: Entry[]; [key: string]: unknown };
interface Document {
  nodes: Entry[];
  edges: Entry[];
  layout: {
    objects: Record<string, Record<string, unknown>>;
    connectors: Record<string, Record<string, unknown>>;
  };
}
export type Change = { key: string; before?: unknown; after?: unknown };
const conflict = 'The same field or a dependency changed. Review your edits.';
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

function fields(board: Document) {
  const values = new Map<string, unknown>();
  function add(scope: string, id: string, data: object) {
    for (const [name, value] of Object.entries(data))
      if (value !== undefined) values.set(scope + ':' + id + ':' + name, value);
  }
  function visit(items: Entry[], scope: string): string[] {
    return items.map(({ entries, ...item }) => {
      add(scope, item.id, item);
      if (entries) add(scope, item.id, { entries: visit(entries, 'node') });
      return item.id;
    });
  }
  const { nodes, edges, layout, ...meta } = board;
  const { objects, connectors, ...extra } = layout;
  add('board', '', {
    ...meta,
    nodes: visit(nodes, 'node'),
    edges: visit(edges, 'edge'),
  });
  add('layout', '', extra);
  for (const [id, item] of Object.entries(objects)) add('object', id, item);
  for (const [id, item] of Object.entries(connectors))
    add('connector', id, item);
  return values;
}

export function changes(from: Document, to: Document): Change[] {
  const left = fields(from),
    right = fields(to);
  const result: Change[] = [];
  for (const key of new Set([...left.keys(), ...right.keys()])) {
    const before = left.get(key),
      after = right.get(key);
    if (!same(before, after)) result.push({ key, before, after });
  }
  return result;
}

export function applyFields<T extends Document>(board: T, edits: Change[]): T {
  const data = fields(board);
  const seen = new Set<string>();
  for (const { key, before, after } of edits) {
    if (
      typeof key !== 'string' ||
      seen.has(key) ||
      !same(data.get(key), before) ||
      same(before, after)
    )
      throw new Error(conflict);
    seen.add(key);
    if (after === undefined) data.delete(key);
    else data.set(key, after);
  }
  const rows = new Map<string, Record<string, unknown>>();
  for (const [key, value] of data) {
    const end = key.indexOf(':', key.indexOf(':') + 1);
    const id = key.slice(0, end);
    const row = rows.get(id) ?? Object.create(null);
    row[key.slice(end + 1)] = value;
    rows.set(id, row);
  }
  const used = new Set<string>();
  function restore(scope: string, ids: string[]): Entry[] {
    return ids.map((id) => {
      const row = rows.get(scope + ':' + id);
      if (!row || row.id !== id || used.has(id)) throw new Error(conflict);
      used.add(id);
      if (row.entries) row.entries = restore('node', row.entries as string[]);
      return row as Entry;
    });
  }
  const meta = rows.get('board:')!;
  const objects = Object.create(null),
    connectors = Object.create(null);
  for (const [key, value] of rows) {
    if (key.startsWith('object:')) objects[key.slice(7)] = value;
    if (key.startsWith('connector:')) connectors[key.slice(10)] = value;
  }
  const next = {
    ...meta,
    nodes: restore('node', meta.nodes as string[]),
    edges: restore('edge', meta.edges as string[]),
    layout: { ...rows.get('layout:'), objects, connectors },
  } as T;
  // Reject orphaned entities, invalid scopes and concealed changes.
  const actual = fields(next);
  if (
    actual.size !== data.size ||
    [...data].some(([key, value]) => !same(actual.get(key), value))
  )
    throw new Error(conflict);
  return next;
}

export const objectGeometryFields = new Set([
  'x',
  'y',
  'width',
  'height',
  'minWidth',
  'minHeight',
  'widthMode',
  'heightMode',
  'widthOverride',
  'heightOverride',
  'drawing',
]);

export const connectorGeometryFields = new Set([
  'bendPoints',
  'bendOrigin',
  'sourceSide',
  'targetSide',
  'labelPosition',
  'labelOffset',
]);

function splitKey(key: string) {
  const first = key.indexOf(':');
  const second = key.indexOf(':', first + 1);
  if (first < 0 || second < 0) return undefined;
  return {
    scope: key.slice(0, first),
    id: key.slice(first + 1, second),
    field: key.slice(second + 1),
  };
}

export function isPureGeometry(edits: Change[]): boolean {
  if (!edits.length) return false;
  return edits.every(({ key }) => {
    if (typeof key !== 'string') return false;
    const parts = splitKey(key);
    if (!parts || !parts.id) return false;
    return (
      (parts.scope === 'object' && objectGeometryFields.has(parts.field)) ||
      (parts.scope === 'connector' && connectorGeometryFields.has(parts.field))
    );
  });
}

export function isGeometryMove(edits: Change[]): boolean {
  if (!edits.length) return false;
  const required = leases(edits);
  if (!required.length || !required.every((l) => l.startsWith('geometry:')))
    return false;
  return edits.every(({ key }) => {
    if (typeof key !== 'string') return false;
    const parts = splitKey(key);
    if (!parts) return false;
    if (
      parts.id &&
      ((parts.scope === 'object' && objectGeometryFields.has(parts.field)) ||
        (parts.scope === 'connector' &&
          connectorGeometryFields.has(parts.field)))
    )
      return true;
    return (
      (parts.scope === 'board' && parts.id === '' && parts.field === 'nodes') ||
      (parts.scope === 'node' && parts.id !== '' && parts.field === 'entries')
    );
  });
}

export function rebaseGeometry<T extends Document>(
  board: T,
  edits: Change[],
): Change[] | undefined {
  if (!isPureGeometry(edits)) return undefined;
  for (const { key } of edits) {
    const parts = splitKey(key)!;
    if (
      parts.scope === 'object' &&
      !Object.hasOwn(board.layout.objects, parts.id)
    )
      return undefined;
    if (
      parts.scope === 'connector' &&
      !Object.hasOwn(board.layout.connectors, parts.id)
    )
      return undefined;
  }
  const current = fields(board);
  const rebased: Change[] = [];
  for (const { key, after } of edits) {
    const before = current.get(key);
    if (!same(before, after)) rebased.push({ key, before, after });
  }
  return rebased;
}

export function leases(edits: Change[]) {
  const result = new Set<string>();
  for (const { key } of edits) {
    const [scope, id, field] = key.split(':');
    if (['text', 'comment', 'label', 'name'].includes(field))
      result.add(field + ':' + id);
    if (
      (scope === 'object' || scope === 'connector') &&
      [
        'x',
        'y',
        'width',
        'height',
        'minWidth',
        'minHeight',
        'bendPoints',
        'sourceSide',
        'targetSide',
        'labelPosition',
        'labelOffset',
        'drawing',
      ].includes(field)
    )
      result.add('geometry:' + id);
  }
  return [...result];
}
