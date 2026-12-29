import { invariant, record } from '../model';

const basicHotkeys = [
  ['copy', 'Copy context', 'Mod+c'],
  ['copySelection', 'Copy selection only', 'Mod+Shift+c'],
  ['paste', 'Paste objects', 'Mod+v'],
  ['toggleGroup', 'Toggle group', 'g'],
  ['undo', 'Undo', 'Mod+z'],
  ['redo', 'Redo', 'Mod+Shift+z, Mod+y'],
  ['duplicate', 'Duplicate selection', 'Mod+d'],
  ['selectAll', 'Select all objects', 'Mod+a'],
  ['delete', 'Delete selection', 'Delete, Backspace'],
  ['editText', 'Edit object text', 'F2'],
  ['cancel', 'Cancel canvas action', 'Escape'],
] as const;
const directions = ['left', 'right', 'up', 'down'] as const;
type Direction = (typeof directions)[number];
type DirectionalAction =
  | 'move'
  | 'moveFast'
  | 'sibling'
  | 'connected'
  | 'navigate'
  | 'selectConnection';
const toolbarSlots = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
type ToolbarSlot = (typeof toolbarSlots)[number];
type ToolbarSlotAction = `addToolbar.${ToolbarSlot}`;
export type HotkeyAction =
  | (typeof basicHotkeys)[number][0]
  | `${DirectionalAction}.${Direction}`
  | ToolbarSlotAction;
export type Hotkeys = Record<HotkeyAction, string>;
const jikl: Record<Direction, string> = {
  left: 'j',
  right: 'l',
  up: 'i',
  down: 'k',
};
const arrow = (d: Direction) => `Arrow${d[0].toUpperCase()}${d.slice(1)}`;
const directionalBindings: Record<
  DirectionalAction,
  (direction: Direction) => string
> = {
  move: (d) => arrow(d),
  moveFast: (d) => `Shift+${arrow(d)}`,
  sibling: (d) => `h ${arrow(d)}, h ${jikl[d]}, Alt+Shift+${arrow(d)}`,
  connected: (d) => `c ${arrow(d)}, c ${jikl[d]}, Mod+Shift+${arrow(d)}`,
  navigate: (d) => `n ${arrow(d)}, n ${jikl[d]}, Alt+${arrow(d)}`,
  selectConnection: (d) => `r ${arrow(d)}, r ${jikl[d]}`,
};
export const hotkeyCatalog: {
  id: HotkeyAction;
  label: string;
  binding: string;
}[] = [
  ...basicHotkeys.map(([id, label, binding]) => ({ id, label, binding })),
  ...(
    [
      'move',
      'moveFast',
      'sibling',
      'connected',
      'navigate',
      'selectConnection',
    ] as const
  ).flatMap((action) =>
    directions.map((direction) => ({
      id: `${action}.${direction}` as HotkeyAction,
      label: `${
        {
          move: 'Move 5 units',
          moveFast: 'Move 20 units',
          sibling: 'Add touching object',
          connected: 'Add connected object',
          navigate: 'Select nearby object',
          selectConnection: 'Select connection',
        }[action]
      } ${direction}`,
      binding: directionalBindings[action](direction),
    })),
  ),
  ...toolbarSlots.map((slot) => ({
    id: `addToolbar.${slot}` as HotkeyAction,
    label: `Add toolbar item ${slot}`,
    binding: `a ${slot === 10 ? 0 : slot}`,
  })),
];
export const defaultHotkeys = Object.fromEntries(
  hotkeyCatalog.map(({ id, binding }) => [id, binding]),
) as Hotkeys;

const namedKeys = [
  'Enter',
  'Escape',
  'Tab',
  'Space',
  'Backspace',
  'Delete',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Plus',
  'Comma',
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
];
const modifiers = ['Mod', 'Alt', 'Shift'];

// Match Shift with the base key (Shift+1, for example, produces !).
function shiftedKey(key: string): string {
  const symbols: Record<string, string> = {
    '!': '1',
    '@': '2',
    '#': '3',
    $: '4',
    '%': '5',
    '^': '6',
    '&': '7',
    '*': '8',
    '(': '9',
    ')': '0',
    _: '-',
    '+': '=',
    Plus: '=',
    '{': '[',
    '}': ']',
    '|': '\\',
    ':': ';',
    '"': "'",
    '<': 'Comma',
    '>': '.',
    '?': '/',
    '~': '`',
  };
  return symbols[key] ?? key;
}

function normalizeStroke(stroke: string): string {
  const parts = stroke.split('+');
  const input = parts.pop()!;
  const inputKey = parts.some((part) => part.toLowerCase() === 'shift')
    ? shiftedKey(input.toLowerCase() === 'plus' ? 'Plus' : input)
    : input;
  const key =
    namedKeys.find((name) => name.toLowerCase() === inputKey.toLowerCase()) ??
    (/^[a-z0-9\-=[\]\\;'./`]$/i.test(inputKey)
      ? inputKey.toLowerCase()
      : undefined);
  const mods = parts.map((part) =>
    modifiers.find((name) => name.toLowerCase() === part.toLowerCase()),
  );
  invariant(
    key && mods.every(Boolean) && new Set(mods).size === mods.length,
    `Invalid hotkey "${stroke}". Use keys such as Mod+Shift+k or h ArrowRight.`,
  );
  return [...modifiers.filter((name) => mods.includes(name)), key].join('+');
}

export function bindingSequences(binding: string): string[][] {
  invariant(
    binding.length <= 200,
    'Hotkey bindings must be at most 200 characters.',
  );
  if (!binding.trim()) return [];
  const sequences = binding.split(',').map((alternative) => {
    const strokes = alternative.trim().split(/\s+/);
    invariant(
      alternative.trim() && strokes.length <= 2,
      'Use one key combination or a two-step sequence; separate alternatives with commas.',
    );
    return strokes.map(normalizeStroke);
  });
  invariant(sequences.length <= 4, 'Use at most four alternatives per action.');
  return sequences;
}

/** Validate partial configuration and resolve omitted actions to their defaults. */
export function parseHotkeys(value: unknown): Hotkeys {
  invariant(
    record(value) &&
      Object.keys(value).every(
        (key) =>
          Object.hasOwn(defaultHotkeys, key) ||
          // Ignore retired group bindings in previously saved full mappings.
          ((key === 'linkGroup' || key === 'unlinkGroup') &&
            typeof value[key] === 'string'),
      ),
    'Invalid hotkey actions.',
  );
  const resolved = { ...defaultHotkeys };
  const used: { sequence: string; action: HotkeyAction }[] = [];
  for (const { id, label } of hotkeyCatalog) {
    const binding: unknown = Object.hasOwn(value, id)
      ? value[id]
      : defaultHotkeys[id];
    invariant(typeof binding === 'string', `Invalid hotkey for ${label}.`);
    const sequences = bindingSequences(binding);
    resolved[id] = sequences.map((sequence) => sequence.join(' ')).join(', ');
    for (const sequence of sequences) {
      const text = sequence.join(' ');
      const conflict = used.find(
        (entry) =>
          entry.sequence === text ||
          entry.sequence.startsWith(`${text} `) ||
          text.startsWith(`${entry.sequence} `),
      );
      invariant(
        !conflict,
        `${label} conflicts with ${hotkeyCatalog.find((entry) => entry.id === conflict?.action)?.label ?? label}. Choose a different hotkey or clear one binding.`,
      );
      used.push({ sequence: text, action: id });
    }
  }
  return resolved;
}

export interface KeyStroke {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}
export function eventStroke(event: KeyStroke): string {
  const key =
    event.key === ' '
      ? 'Space'
      : event.key === '+'
        ? 'Plus'
        : event.key === ','
          ? 'Comma'
          : event.key;
  const resolvedKey = event.shiftKey ? shiftedKey(key) : key;
  return [
    ...(event.ctrlKey || event.metaKey ? ['Mod'] : []),
    ...(event.altKey ? ['Alt'] : []),
    ...(event.shiftKey ? ['Shift'] : []),
    resolvedKey.length === 1 ? resolvedKey.toLowerCase() : resolvedKey,
  ].join('+');
}

export function compileHotkeys(hotkeys: Hotkeys) {
  return hotkeyCatalog.flatMap(({ id }) =>
    bindingSequences(hotkeys[id]).map((strokes) => ({ action: id, strokes })),
  );
}

export function matchHotkey(
  bindings: ReturnType<typeof compileHotkeys>,
  stroke: string,
  prefix?: string,
): { action?: HotkeyAction; prefix?: string } {
  if (prefix) {
    const match = bindings.find(
      ({ strokes }) =>
        strokes.length === 2 && strokes[0] === prefix && strokes[1] === stroke,
    );
    if (match) return { action: match.action };
  }
  const single = bindings.find(
    ({ strokes }) => strokes.length === 1 && strokes[0] === stroke,
  );
  if (single) return { action: single.action };
  return bindings.some(
    ({ strokes }) => strokes.length === 2 && strokes[0] === stroke,
  )
    ? { prefix: stroke }
    : {};
}
