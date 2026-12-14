const uriListTypes = ['application/vnd.code.uri-list', 'text/uri-list'];

export function hasFileDrop(data: DataTransfer): boolean {
  return [...data.types].some((type) =>
    [...uriListTypes, 'resourceurls', 'text/plain', 'Files'].includes(type),
  );
}

/** Read references only: a browser File's name cannot identify a workspace file. */
export function droppedUris(data: DataTransfer): string[] {
  for (const type of uriListTypes) {
    const value = data.getData(type);
    if (value) return uriLines(value);
  }
  const resources = data.getData('resourceurls');
  if (resources) {
    const values: unknown = JSON.parse(resources);
    if (
      Array.isArray(values) &&
      values.every((value) => typeof value === 'string')
    )
      return values as string[];
    throw new Error('The drop did not contain valid file references.');
  }
  const text = uriLines(data.getData('text/plain'));
  if (text.length && text.every((value) => /^file:\/\//i.test(value)))
    return text;
  throw new Error(
    'Drag files from VS Code Explorer while holding Shift, or select an object and use Attach file.',
  );
}

function uriLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}
