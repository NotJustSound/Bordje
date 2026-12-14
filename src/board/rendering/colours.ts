import type { Board, ObjectVisual } from '../model';

/** Stable syntax roles; resolving VS Code themes belongs to the host. */
export const palette = [
  { id: 'function', name: 'Function', fallback: '#dcdcaa', light: '#795e26' },
  { id: 'type', name: 'Type / Class', fallback: '#4ec9b0', light: '#267f99' },
  { id: 'string', name: 'String', fallback: '#ce9178', light: '#a31515' },
  {
    id: 'keyword',
    name: 'Control keyword',
    fallback: '#c586c0',
    light: '#af00db',
  },
  { id: 'variable', name: 'Variable', fallback: '#9cdcfe', light: '#001080' },
  { id: 'constant', name: 'Constant', fallback: '#4fc1ff', light: '#0070c1' },
  { id: 'comment', name: 'Comment', fallback: '#6a9955', light: '#008000' },
  { id: 'number', name: 'Number', fallback: '#b5cea8', light: '#098658' },
] as const;
/** Old references remain readable, but are no longer offered in the picker. */
export const legacyPalette = [
  { id: 'enum', fallback: '#b180d7' },
  { id: 'chart1', fallback: '#f14c4c' },
  { id: 'chart2', fallback: '#89d185' },
  { id: 'chart3', fallback: '#cca700' },
] as const;
export const paletteEntries = [...palette, ...legacyPalette];
export type SyntaxPaletteId = (typeof palette)[number]['id'];
export type PaletteId = (typeof paletteEntries)[number]['id'];
export type SyntaxPaletteValues = Record<SyntaxPaletteId, string>;
export type PaletteValues = Record<PaletteId, string>;
export const defaultSyntaxColours = (light = false): SyntaxPaletteValues =>
  Object.fromEntries(
    palette.map((entry) => [entry.id, light ? entry.light : entry.fallback]),
  ) as SyntaxPaletteValues;
export const isHexColour = (value: unknown): value is string =>
  typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
export function paletteShade(
  value: string,
): { id: PaletteId; shade: number } | undefined {
  const match =
    /^(function|type|string|keyword|variable|constant|comment|number|enum|chart1|chart2|chart3)(100|[1-9]?\d)?$/.exec(
      value,
    );
  return match
    ? {
        id: match[1] as PaletteId,
        shade: match[2] === undefined ? 50 : Number(match[2]),
      }
    : undefined;
}
/** Interpolate in OKLab toward black or white, preserving the exact base at 50. */
export function shadeColour(hex: string, shade: number): string {
  if (!isHexColour(hex) || shade === 50) return hex;
  const rgb = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const [r, g, b] = rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const amount = Math.max(0, Math.min(100, shade));
  const weight = amount < 50 ? amount / 50 : (100 - amount) / 50;
  const L =
    (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s) * weight +
    (amount > 50 ? 1 - weight : 0);
  const a = (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s) * weight;
  const bb = (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s) * weight;
  const ll = (L + 0.3963377774 * a + 0.2158037573 * bb) ** 3;
  const mm = (L - 0.1055613458 * a - 0.0638541728 * bb) ** 3;
  const ss = (L - 0.0894841775 * a - 1.291485548 * bb) ** 3;
  return (
    '#' +
    [
      4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
      -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
      -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss,
    ]
      .map((v) => Math.max(0, Math.min(1, v)))
      .map((v) =>
        Math.round(
          255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055),
        )
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
export const isColour = (value: unknown): value is string =>
  isHexColour(value) ||
  (typeof value === 'string' && paletteShade(value) !== undefined);
export const fallbackColour = (value: string): string => {
  const parsed = paletteShade(value);
  return parsed
    ? shadeColour(
        paletteEntries.find((entry) => entry.id === parsed.id)!.fallback,
        parsed.shade,
      )
    : value;
};
export const paletteAliases = (): Map<string, PaletteId> =>
  new Map(paletteEntries.map((entry) => [entry.fallback, entry.id]));
export function rememberPalette(
  aliases: Map<string, PaletteId>,
  values: PaletteValues,
): void {
  for (const entry of paletteEntries) {
    const hex = values[entry.id].toLowerCase();
    // Shared theme colours have one deterministic owner; named selections stay distinct.
    if (!aliases.has(hex)) aliases.set(hex, entry.id);
  }
}
export function paletteReference(
  value: string,
  aliases = paletteAliases(),
): string {
  return aliases.get(value.toLowerCase()) ?? value;
}
export function outlineColour(
  visual: Pick<ObjectVisual, 'fill' | 'border' | 'groupOutlineColour'>,
): string {
  if (visual.groupOutlineColour)
    return paletteReference(visual.groupOutlineColour);
  const reference = paletteReference(visual.fill);
  return paletteShade(reference) ? reference : visual.border;
}
/** Convert colour fields only, preserving text, unknown metadata and geometry. */
export function linkPaletteColours(
  board: Board,
  aliases = paletteAliases(),
): Board {
  const next = structuredClone(board);
  for (const visual of Object.values(next.layout.objects)) {
    for (const key of [
      'fill',
      'border',
      'color',
      'groupFillColour',
      'groupOutlineColour',
    ] as const) {
      const value = visual[key];
      if (value) visual[key] = paletteReference(value, aliases);
    }
  }
  for (const visual of Object.values(next.layout.connectors)) {
    if (visual.color) visual.color = paletteReference(visual.color, aliases);
  }
  // Malformed legends remain recoverable through the existing legend pipeline.
  if (Array.isArray(next.legend?.types)) {
    for (const type of next.legend.types) {
      if (!type?.style) continue;
      for (const key of ['fill', 'border', 'color'] as const) {
        const value = (type.style as Record<string, unknown>)[key];
        if (typeof value === 'string')
          (type.style as Record<string, unknown>)[key] = paletteReference(
            value,
            aliases,
          );
      }
    }
  }
  return next;
}
