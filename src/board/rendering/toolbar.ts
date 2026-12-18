import { basicShapes, isShape, type Shape } from './shapes';

export const toolNames = {
  select: 'Select',
  magnet: 'Snap to grid',
  image: 'Import image',
  pen: 'Pen',
  undo: 'Undo',
  redo: 'Redo',
  duster: 'Clean board',
  settings: 'Settings',
  'copy-context': 'Copy context',
  heart: 'Support Bordje',
  json: 'Open as JSON',
  legend: 'Show Legend',
  comment: 'Board comment',
};
export type Tool = keyof typeof toolNames;
export type ToolbarItem = Shape | Tool | `divider:${string}`;
export function isDivider(item: ToolbarItem): item is `divider:${string}` {
  return item.startsWith('divider:');
}
export function defaultToolbar(
  shapes: readonly Shape[] = basicShapes,
): ToolbarItem[] {
  return [
    'select',
    'magnet',
    'divider:1',
    'image',
    'pen',
    ...shapes,
    'divider:2',
    'undo',
    'redo',
    'duster',
    'settings',
    'copy-context',
    'heart',
    'json',
    'legend',
    'comment',
  ];
}
export function validToolbar(value: unknown): value is ToolbarItem[] {
  return (
    Array.isArray(value) &&
    value.length <= 240 &&
    value.includes('settings') &&
    new Set(value).size === value.length &&
    value.every(
      (item: unknown) =>
        typeof item === 'string' &&
        (isShape(item) ||
          Object.hasOwn(toolNames, item) ||
          /^divider:[a-z0-9-]{1,36}$/.test(item)),
    )
  );
}
// A shape-only preference selects shapes within the default toolbar.
export function configuredToolbar(value: unknown): ToolbarItem[] {
  if (validToolbar(value)) return value;
  if (Array.isArray(value) && value.length <= 200 && value.every(isShape))
    return defaultToolbar([...new Set(value)]);
  return defaultToolbar();
}
