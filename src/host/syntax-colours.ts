import * as vscode from 'vscode';
import { parse, type ParseError } from 'jsonc-parser';
import {
  defaultSyntaxColours,
  palette,
  type SyntaxPaletteId,
  type SyntaxPaletteValues,
} from '../board/rendering/colours';

type Values = Record<string, unknown>;
const record = (value: unknown): value is Values =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface Rule {
  scope?: string | string[];
  settings: Values;
}
interface Theme {
  rules: Rule[];
  semantic: [string, unknown][];
  semanticHighlighting: boolean;
  foreground?: string;
}
const emptyTheme = (): Theme => ({
  rules: [],
  semantic: [],
  semanticHighlighting: false,
});
const roles: Record<
  SyntaxPaletteId,
  { scope: string; token: string; modifiers?: string[] }
> = {
  function: { scope: 'entity.name.function', token: 'function' },
  type: { scope: 'entity.name.type.class', token: 'class' },
  string: { scope: 'string.quoted.double', token: 'string' },
  keyword: { scope: 'keyword.control', token: 'keyword' },
  variable: { scope: 'variable.other.readwrite', token: 'variable' },
  constant: {
    scope: 'variable.other.constant',
    token: 'variable',
    modifiers: ['readonly'],
  },
  comment: { scope: 'comment.line.double-slash', token: 'comment' },
  number: { scope: 'constant.numeric', token: 'number' },
};
const groups: Record<string, string[]> = {
  comments: ['comment', 'punctuation.definition.comment'],
  strings: ['string', 'meta.embedded.assembly'],
  keywords: [
    'keyword - keyword.operator',
    'keyword.control',
    'storage',
    'storage.type',
  ],
  numbers: ['constant.numeric'],
  types: [
    'entity.name.type',
    'entity.name.class',
    'support.type',
    'support.class',
  ],
  functions: ['entity.name.function', 'support.function'],
  variables: ['variable', 'entity.name.variable'],
};

function hex(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.exec(value);
  if (!match) return undefined;
  const digits = match[1];
  return `#${digits.length <= 4 ? [...digits.slice(0, 3)].map((part) => part + part).join('') : digits.slice(0, 6)}`.toLowerCase();
}
const foreground = (value: unknown) =>
  hex(record(value) ? value.foreground : value);

function tokenRules(value: unknown): Rule[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (rule): rule is Rule =>
      record(rule) &&
      record(rule.settings) &&
      (typeof rule.scope === 'string' ||
        (Array.isArray(rule.scope) &&
          rule.scope.every((part: unknown) => typeof part === 'string'))),
  );
}

/** Theme scoping supports [Name], [Name*] and several bracketed names. */
function customizations(value: unknown, themeName: string): Values[] {
  if (!record(value)) return [];
  const matching = Object.entries(value)
    .filter(
      ([key, scoped]) =>
        record(scoped) &&
        [...key.matchAll(/\[([^\]]+)\]/g)].some((match) => {
          const pattern = match[1]
            .split('*')
            .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('.*');
          return new RegExp(`^${pattern}$`).test(themeName);
        }),
    )
    .map(([, scoped]) => scoped as Values);
  return [value, ...matching];
}

/** Representative, language-independent scopes: the board is not tied to a source file. */
function scopeScore(selector: string, scope: string): number {
  // Alternatives and exclusions cover the syntax roles and common theme selectors.
  return Math.max(
    -1,
    ...selector.split(/[,|]/).map((alternative) => {
      const [positive, ...negative] = alternative.trim().split(/\s+-\s+/);
      const matches = (part: string) => {
        const name = part
          .trim()
          .replace(/^[LR]:/, '')
          .trim();
        return name === '*' || scope === name || scope.startsWith(`${name}.`);
      };
      if (negative.some(matches) || !matches(positive)) return -1;
      return positive.trim().length;
    }),
  );
}

function textColour(rules: Rule[], scope: string): string | undefined {
  let best = -1;
  let result: string | undefined;
  for (const rule of rules) {
    const colour = foreground(rule.settings);
    if (!colour) continue;
    const selectors =
      typeof rule.scope === 'string' ? [rule.scope] : (rule.scope ?? []);
    const score = Math.max(
      -1,
      ...selectors.map((selector) => scopeScore(selector, scope)),
    );
    if (score >= 0 && score >= best) {
      best = score;
      result = colour;
    }
  }
  return result;
}

function semanticColour(
  rules: Theme['semantic'],
  role: (typeof roles)[SyntaxPaletteId],
): string | undefined {
  let best = -1;
  let result: string | undefined;
  for (const [selector, style] of rules) {
    // Language-specific overrides have no unambiguous meaning on a general board.
    if (selector.includes(':')) continue;
    const [type, ...modifiers] = selector.split('.');
    if (
      type !== '*' &&
      type !== role.token &&
      !(role.token === 'class' && type === 'type')
    )
      continue;
    if (!modifiers.every((modifier) => role.modifiers?.includes(modifier)))
      continue;
    const colour = foreground(style);
    const score =
      (type === '*' ? 0 : type === role.token ? 100 : 99) +
      modifiers.length * 100;
    if (colour && score >= best) {
      best = score;
      result = colour;
    }
  }
  return result;
}

/** Resolve theme rules and editor overrides without scanning or editing source files. */
export function resolveSyntaxColours(
  theme: Theme,
  name: string,
  light: boolean,
  tokens: unknown,
  semantic: unknown,
  semanticEnabled?: boolean,
): SyntaxPaletteValues {
  const rules = [...theme.rules];
  const semanticRules = [...theme.semantic];
  let enabled = theme.semanticHighlighting;
  for (const custom of customizations(tokens, name)) {
    for (const [group, scopes] of Object.entries(groups)) {
      const colour = foreground(custom[group]);
      if (colour)
        rules.push({ scope: scopes, settings: { foreground: colour } });
    }
    rules.push(...tokenRules(custom.textMateRules));
    if (typeof custom.semanticHighlighting === 'boolean')
      enabled = custom.semanticHighlighting;
  }
  for (const custom of customizations(semantic, name)) {
    if (record(custom.rules))
      semanticRules.push(...Object.entries(custom.rules));
    if (typeof custom.enabled === 'boolean') enabled = custom.enabled;
  }
  enabled = semanticEnabled ?? enabled;
  const result = defaultSyntaxColours(light);
  for (const entry of palette) {
    const role = roles[entry.id];
    const semanticSymbol = [
      'function',
      'type',
      'variable',
      'constant',
    ].includes(entry.id);
    result[entry.id] =
      (enabled && semanticSymbol
        ? semanticColour(semanticRules, role)
        : undefined) ??
      textColour(rules, role.scope) ??
      theme.foreground ??
      result[entry.id];
  }
  return result;
}

/** Small non-executing plist reader for legacy .tmTheme dictionaries and arrays. */
function plist(source: string): unknown {
  const tokens =
    source.match(
      /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<[^>]+>|[^<]+/g,
    ) ?? [];
  let index = 0;
  const next = (): string | undefined => {
    while (index < tokens.length) {
      const token = tokens[index++].trim();
      if (token && !/^(?:<\?|<!|<\/?plist\b)/.test(token)) return token;
    }
    return undefined;
  };
  const decode = (value: string) =>
    value.replace(
      /&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,
      (_, entity: string) => {
        const named: Record<string, string> = {
          amp: '&',
          lt: '<',
          gt: '>',
          quot: '"',
          apos: "'",
        };
        return (
          named[entity] ??
          String.fromCodePoint(
            entity.startsWith('#x')
              ? parseInt(entity.slice(2), 16)
              : Number(entity.slice(1)),
          )
        );
      },
    );
  const read = (tag: string | undefined, depth = 0): unknown => {
    if (depth > 100) throw new Error('Theme plist is too deeply nested.');
    if (tag === '<dict>') {
      const result: Values = Object.create(null) as Values;
      let key = next();
      while (key !== '</dict>') {
        if (key !== '<key>') throw new Error('Invalid theme plist dictionary.');
        const name = read(key, depth + 1);
        if (typeof name !== 'string')
          throw new Error('Invalid theme plist key.');
        result[name] = read(next(), depth + 1);
        key = next();
      }
      return result;
    }
    if (tag === '<array>') {
      const result: unknown[] = [];
      let child = next();
      while (child !== '</array>') {
        result.push(read(child, depth + 1));
        child = next();
      }
      return result;
    }
    if (tag === '<true/>') return true;
    if (tag === '<false/>') return false;
    if (tag && /^<(string|key|integer|real|date|data)>$/.test(tag)) {
      const close = `</${tag.slice(1)}`;
      const value = next();
      if (value === close) return '';
      if (value === undefined || next() !== close)
        throw new Error('Invalid theme plist value.');
      return decode(value);
    }
    if (tag && /^<(string|array|dict)\s*\/>$/.test(tag))
      return tag.startsWith('<string')
        ? ''
        : tag.startsWith('<array')
          ? []
          : {};
    throw new Error('Invalid theme plist.');
  };
  return read(next());
}

export async function loadSyntaxTheme(
  uri: vscode.Uri,
  seen = new Set<string>(),
): Promise<Theme> {
  if (seen.size >= 20 || seen.has(uri.toString()))
    throw new Error('Circular theme include.');
  seen.add(uri.toString());
  const bytes = await vscode.workspace.fs.readFile(uri);
  if (bytes.length > 4 * 1024 * 1024) throw new Error('Theme is too large.');
  const source = Buffer.from(bytes).toString('utf8');
  const errors: ParseError[] = [];
  const value: unknown = source.trimStart().startsWith('<')
    ? plist(source)
    : parse(source, errors, { allowTrailingComma: true });
  if (!record(value) || errors.length) throw new Error('Invalid theme.');
  const relative = (file: string) => vscode.Uri.joinPath(uri, '..', file);
  const theme =
    typeof value.include === 'string'
      ? await loadSyntaxTheme(relative(value.include), new Set(seen))
      : emptyTheme();
  if (typeof value.tokenColors === 'string') {
    const tokens = await loadSyntaxTheme(
      relative(value.tokenColors),
      new Set(seen),
    );
    theme.rules.push(...tokens.rules);
    theme.foreground ??= tokens.foreground;
  } else theme.rules.push(...tokenRules(value.tokenColors));
  theme.rules.push(...tokenRules(value.settings));
  if (record(value.colors))
    theme.foreground =
      hex(value.colors['editor.foreground']) ?? theme.foreground;
  if (Array.isArray(value.settings)) {
    for (const rule of value.settings)
      if (record(rule) && !rule.scope && record(rule.settings))
        theme.foreground = foreground(rule.settings) ?? theme.foreground;
  }
  if (record(value.semanticTokenColors))
    theme.semantic.push(...Object.entries(value.semanticTokenColors));
  theme.semanticHighlighting ||= value.semanticHighlighting === true;
  return theme;
}

export class SyntaxColours {
  private cached?: Promise<SyntaxPaletteValues>;
  invalidate(): void {
    this.cached = undefined;
  }
  read(): Promise<SyntaxPaletteValues> {
    return (this.cached ??= this.load());
  }
  private async load(): Promise<SyntaxPaletteValues> {
    const name = vscode.workspace
      .getConfiguration('workbench')
      .get<string>('colorTheme', '');
    const light = [
      vscode.ColorThemeKind.Light,
      vscode.ColorThemeKind.HighContrastLight,
    ].includes(vscode.window.activeColorTheme.kind);
    const editor = vscode.workspace.getConfiguration('editor');
    const tokens: unknown = editor.get('tokenColorCustomizations');
    const semantic: unknown = editor.get('semanticTokenColorCustomizations');
    const semanticEnabled: unknown = editor.get('semanticHighlighting.enabled');
    let theme = emptyTheme();
    const contributions = vscode.extensions.all.flatMap((extension) => {
      const manifest: unknown = extension.packageJSON;
      if (
        !record(manifest) ||
        !record(manifest.contributes) ||
        !Array.isArray(manifest.contributes.themes)
      )
        return [];
      return manifest.contributes.themes
        .filter(record)
        .map((entry) => ({ extension, entry }));
    });
    const found =
      contributions.find(({ entry }) => entry.id === name) ??
      contributions.find(({ entry }) => entry.label === name);
    if (found && typeof found.entry.path === 'string') {
      try {
        theme = await loadSyntaxTheme(
          vscode.Uri.joinPath(found.extension.extensionUri, found.entry.path),
        );
      } catch {
        // A broken or temporarily unavailable theme must not prevent board editing.
      }
    }
    const workbench: unknown = vscode.workspace
      .getConfiguration('workbench')
      .get('colorCustomizations');
    for (const custom of customizations(workbench, name))
      theme.foreground = hex(custom['editor.foreground']) ?? theme.foreground;
    return resolveSyntaxColours(
      theme,
      name,
      light,
      tokens,
      semantic,
      typeof semanticEnabled === 'boolean' ? semanticEnabled : undefined,
    );
  }
}
