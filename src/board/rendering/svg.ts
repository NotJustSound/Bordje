import { invariant, record } from '../model';
import { isShape, type CustomShape } from './shapes';

export const maxSvgBytes = 256 * 1024;
const elements = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
]);
const numeric = new Set([
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'width',
  'height',
  'rx',
  'ry',
  'cx',
  'cy',
  'r',
  'stroke-width',
  'stroke-miterlimit',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
]);
/** Parse a deliberately small, inert SVG subset. Rejected features are never injected. */
export function sanitizeSvg(source: string): string {
  invariant(
    source.length > 0 && source.length <= maxSvgBytes,
    'SVG must be at most 256 KiB.',
  );
  source = source
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml\s[^?]*\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  invariant(!/[&]/.test(source), 'SVG entities are not supported.');
  const stack: string[] = [];
  let output = '',
    end = 0,
    root = false,
    count = 0;
  for (const match of source.matchAll(/<([^<>]+)>/g)) {
    invariant(
      source.slice(end, match.index).trim() === '',
      'SVG text and malformed markup are not supported.',
    );
    end = match.index! + match[0].length;
    const tag = match[1];
    const closing = /^\/([a-z]+)\s*$/.exec(tag);
    if (closing) {
      invariant(stack.pop() === closing[1], 'Malformed SVG nesting.');
      output += `</${closing[1]}>`;
      continue;
    }
    const opening = /^([a-z]+)(\s[\s\S]*?)?\s*(\/)?$/.exec(tag);
    invariant(
      opening && elements.has(opening[1]),
      'Use static SVG paths, groups, and geometric primitives; scripts, styles, images, text, and links are unsupported.',
    );
    const name = opening[1];
    invariant(++count <= 2000 && stack.length <= 32, 'SVG is too complex.');
    invariant(
      stack.length ? name !== 'svg' : !root && name === 'svg',
      'SVG needs one root element.',
    );
    root = true;
    const attrs = opening[2] ?? '';
    const seen = new Set<string>();
    let cursor = 0,
      normalized = '',
      hasViewBox = false;
    for (const attribute of attrs.matchAll(
      /([a-zA-Z][\w-]*)\s*=\s*(?:"([^"<>]*)"|'([^'<>]*)')/g,
    )) {
      invariant(
        attrs.slice(cursor, attribute.index).trim() === '',
        'Malformed SVG attribute.',
      );
      cursor = attribute.index! + attribute[0].length;
      const key = attribute[1],
        value = attribute[2] ?? attribute[3];
      invariant(!seen.has(key), 'Duplicate SVG attribute.');
      seen.add(key);
      let valid = false;
      if (key === 'xmlns')
        valid = name === 'svg' && value === 'http://www.w3.org/2000/svg';
      else if (key === 'viewBox') {
        const values = value
          .trim()
          .split(/[\s,]+/)
          .map(Number);
        valid =
          name === 'svg' &&
          values.length === 4 &&
          values.every(Number.isFinite) &&
          values[2] > 0 &&
          values[3] > 0;
        hasViewBox = valid;
      } else if (numeric.has(key))
        valid =
          /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(value) &&
          Number.isFinite(Number(value));
      else if (key === 'd')
        valid = /^[MmZzLlHhVvCcSsQqTtAa\d\s,.eE+-]+$/.test(value);
      else if (key === 'points') valid = /^[\d\s,.eE+-]+$/.test(value);
      else if (key === 'transform')
        valid =
          /^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([\d\s,.eE+-]+\)\s*)+$/.test(
            value,
          );
      else if (key === 'fill' || key === 'stroke')
        valid = /^(?:none|currentColor|#[\da-f]{3,8}|[a-z]{1,30})$/i.test(
          value,
        );
      else if (key === 'fill-rule')
        valid = ['nonzero', 'evenodd'].includes(value);
      else if (key === 'stroke-linecap')
        valid = ['butt', 'round', 'square'].includes(value);
      else if (key === 'stroke-linejoin')
        valid = ['miter', 'round', 'bevel'].includes(value);
      else if (key === 'preserveAspectRatio')
        valid =
          /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?)$/.test(
            value,
          );
      invariant(
        valid,
        `Unsupported SVG attribute: ${key}. Export a plain SVG with outlined text and no external resources.`,
      );
      // Root size is controlled by the board, not the imported file.
      if (!(
        name === 'svg' &&
        ['xmlns', 'width', 'height', 'preserveAspectRatio'].includes(key)
      ))
        normalized += ` ${key}="${value}"`;
    }
    invariant(attrs.slice(cursor).trim() === '', 'Malformed SVG attributes.');
    invariant(name !== 'svg' || hasViewBox, 'SVG needs a valid viewBox.');
    output += `<${name}${name === 'svg' ? ' xmlns="http://www.w3.org/2000/svg"' : ''}${normalized}${opening[3] ? '/>' : '>'}`;
    if (!opening[3]) stack.push(name);
  }
  invariant(
    root && !stack.length && source.slice(end).trim() === '',
    'Malformed SVG document.',
  );
  return output;
}
export function validateCustomShape(
  value: unknown,
): asserts value is CustomShape {
  invariant(
    record(value) && isShape(value.id) && value.id.startsWith('custom:'),
    'Invalid custom shape ID.',
  );
  invariant(
    typeof value.name === 'string' &&
      !!value.name.trim() &&
      value.name.length <= 100,
    'Shape needs a name of at most 100 characters.',
  );
  invariant(
    typeof value.svg === 'string' && sanitizeSvg(value.svg) === value.svg,
    'Shape SVG must be normalized.',
  );
  invariant(
    value.colorMode === 'original' || value.colorMode === 'single',
    'Invalid shape colour mode.',
  );
  invariant(
    typeof value.preserveAspectRatio === 'boolean',
    'Invalid shape proportions.',
  );
  invariant(
    typeof value.textInset === 'number' &&
      Number.isFinite(value.textInset) &&
      value.textInset >= 0 &&
      value.textInset <= 45,
    'Text inset must be between 0 and 45 percent.',
  );
}
