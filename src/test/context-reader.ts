/** Independent reader for assertions about exported context; never shipped in the extension. */
export function readContext(text: string) {
  const objects: {
    id: string;
    text: string;
    typeId?: string;
    [key: string]: unknown;
  }[] = [];
  const groups: { id: string; group: string[] }[] = [];
  const relationships: {
    source: string;
    target: string;
    label: string;
    direction: 'forward' | 'both' | 'none';
  }[] = [];
  const hugging: (
    { axis: string; members: string[] } | { rows: string[][] }
  )[] = [];
  let scope = '';
  let block:
    | {
        kind: string;
        id?: string;
        depth: number;
        members: string[];
        rows: string[][];
      }
    | undefined;
  const string = '"(?:[^"\\\\]|\\\\.)*"';
  const definition = new RegExp(
    `(n[0-9]+)\\[(${string})\\](?: @(${string}|[a-z][a-z0-9_-]*))?`,
    'g',
  );
  for (const line of text.split('\n')) {
    if (line.startsWith('scope ')) scope = line.slice(6);
    const depth = line.length - line.trimStart().length;
    if (block && depth <= block.depth) block = undefined;
    const heading =
      /^(\s*)(HorizontalHugging|VerticalHugging|GridHugging|LinkedGroup)(?: (g\d+))?:$/.exec(
        line,
      );
    if (heading) {
      block = {
        kind: heading[2],
        id: heading[3],
        depth,
        members: [],
        rows: [],
      };
      if (block.kind === 'LinkedGroup')
        groups.push({ id: block.id!, group: block.members });
      else if (block.kind === 'GridHugging') hugging.push({ rows: block.rows });
      else
        hugging.push({
          axis: block.kind === 'HorizontalHugging' ? 'horizontal' : 'vertical',
          members: block.members,
        });
      continue;
    }
    for (const match of line.matchAll(definition)) {
      objects.push({
        id: match[1],
        text: JSON.parse(match[2]),
        ...(match[3]
          ? {
              typeId: match[3].startsWith('"')
                ? JSON.parse(match[3])
                : match[3],
            }
          : {}),
      });
    }
    if (block && depth > block.depth) {
      const aliases = line.match(/\bn\d+(?=\[|\s|$)/g) ?? [];
      if (block.kind === 'GridHugging') block.rows.push(aliases);
      else block.members.push(...aliases);
    }
    // Replace quoted values before recognizing structure; text may contain arrows.
    let label = '';
    const labelled = new RegExp(`\\|(${string})\\|`).exec(line);
    if (labelled) label = JSON.parse(labelled[1]);
    let structure = line
      .replace(new RegExp(string, 'g'), '""')
      .replace(/\[""\]/g, '')
      .replace(/ @[^\s{]+/g, '')
      .replace(/\|""\|/g, '');
    while (/\{[^{}]*\}/.test(structure))
      structure = structure.replace(/ ?\{[^{}]*\}/g, '');
    const edge = /(?:^|: )(n\d+|g\d+) (<-->|-->|---) (n\d+|g\d+)/.exec(
      structure,
    );
    if (edge)
      relationships.push({
        source: edge[1],
        target: edge[3],
        label,
        direction:
          edge[2] === '<-->' ? 'both' : edge[2] === '---' ? 'none' : 'forward',
      });
  }
  return {
    objects,
    groups,
    relationships,
    hugging,
    scope,
  };
}
