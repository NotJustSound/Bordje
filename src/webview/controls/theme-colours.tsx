import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  deriveVisual,
  styledColors,
  type ObjectVisual,
} from '../../board/model';
import { groupPaintColours } from '../../board/rendering/group-paint';
import {
  defaultSyntaxColours,
  legacyPalette,
  paletteAliases,
  paletteReference,
  paletteShade,
  shadeColour,
  rememberPalette,
  type PaletteValues,
  type SyntaxPaletteValues,
} from '../../board/rendering/colours';
import type { HostMessage } from '../../board/protocol/messages';

interface ThemeColour {
  token: string;
  fallback: string;
}
function cssColourToHex(value: string): string | undefined {
  const match = value.match(
    /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*[\d.]+)?\s*\)$/i,
  );
  if (!match) {
    const hex = value.trim().match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1];
    return hex
      ? `#${hex.length === 3 ? [...hex].map((part) => part + part).join('') : hex}`.toLowerCase()
      : undefined;
  }
  return `#${match
    .slice(1, 4)
    .map((part) => Number(part).toString(16).padStart(2, '0'))
    .join('')}`;
}
export function resolveThemeColour(colour: ThemeColour): string {
  const probe = document.createElement('span');
  probe.style.color = `var(${colour.token}, ${colour.fallback})`;
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  document.body.append(probe);
  const resolved = cssColourToHex(getComputedStyle(probe).color);
  probe.remove();
  return resolved ?? colour.fallback;
}
function readPalette(syntax: SyntaxPaletteValues): PaletteValues {
  const legacyTokens = {
    enum: '',
    chart1: '--vscode-charts-red',
    chart2: '--vscode-charts-green',
    chart3: '--vscode-charts-orange',
  };
  return {
    ...syntax,
    ...Object.fromEntries(
      legacyPalette.map((entry) => [
        entry.id,
        legacyTokens[entry.id]
          ? resolveThemeColour({
              token: legacyTokens[entry.id],
              fallback: entry.fallback,
            })
          : entry.fallback,
      ]),
    ),
  } as PaletteValues;
}
function themeState(values: PaletteValues, aliases = paletteAliases()) {
  rememberPalette(aliases, values);
  const reference = (value: string) => paletteReference(value, aliases);
  const resolve = (value: string) => {
    const key = reference(value);
    const shade = paletteShade(key);
    return shade ? shadeColour(values[shade.id], shade.shade) : value;
  };
  return { values, aliases, reference, resolve };
}
const ThemeColours = createContext(
  themeState(readPalette(defaultSyntaxColours())),
);
export const useThemeColours = () => useContext(ThemeColours);
export function ThemeColourProvider({
  children,
  publish,
}: {
  children: ReactNode;
  publish(values: PaletteValues): void;
}) {
  const syntax = useRef(
    defaultSyntaxColours(
      document.body.classList.contains('vscode-light') ||
        document.body.classList.contains('vscode-high-contrast-light'),
    ),
  );
  const [loaded, setLoaded] = useState(false);
  const [theme, setTheme] = useState(() =>
    themeState(readPalette(syntax.current)),
  );
  useEffect(() => {
    if (loaded) publish(theme.values);
  }, [theme, publish, loaded]);
  useEffect(() => {
    const refresh = () => {
      const values = readPalette(syntax.current);
      setTheme((previous) =>
        JSON.stringify(previous.values) === JSON.stringify(values)
          ? previous
          : themeState(values, new Map(previous.aliases)),
      );
    };
    const receive = (event: MessageEvent<HostMessage>) => {
      if (event.data.type !== 'syntaxColours') return;
      syntax.current = event.data.colours;
      setLoaded(true);
      refresh();
    };
    window.addEventListener('message', receive);
    const observer = new MutationObserver(refresh);
    for (const element of [document.documentElement, document.body])
      observer.observe(element, { attributes: true });
    refresh();
    return () => {
      observer.disconnect();
      window.removeEventListener('message', receive);
    };
  }, []);
  return (
    <ThemeColours.Provider value={theme}>{children}</ThemeColours.Provider>
  );
}
export function useThemedVisual(visual: ObjectVisual): ObjectVisual {
  const { resolve } = useThemeColours();
  return deriveVisual({
    ...visual,
    fill: resolve(visual.fill),
    ...(visual.shape === 'group' ? themedGroupPaint(visual, resolve) : {}),
  });
}
export function useThemedStyle(fill: string) {
  const { resolve } = useThemeColours();
  return styledColors(resolve(fill));
}

export function themedGroupPaint(
  visual: Parameters<typeof groupPaintColours>[0],
  resolve: (value: string) => string,
) {
  const { fill, outline } = groupPaintColours(visual, resolve);
  return { groupFillColour: fill, groupOutlineColour: outline };
}
