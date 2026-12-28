/** Portable shape identifiers and geometry; independent of the editor and renderer. */
export const basicShapes = [
  'rectangle',
  'rounded',
  'group',
  'ellipse',
  'diamond',
  'cylinder',
  'sticky',
  'text',
] as const;
export const flowchartShapes = [
  'start-end',
  'process',
  'document',
  'multiple-documents',
  'decision',
  'input-output',
  'manual-input',
  'preparation',
  'connector',
  'or',
  'summing-junction',
  'merge',
  'collate',
  'sort',
  'subroutine',
  'manual-loop',
  'loop-limit',
  'delay',
  'stored-data',
  'database',
  'internal-storage',
  'display',
  'off-page',
] as const;
export type BuiltinShape =
  (typeof basicShapes)[number] | (typeof flowchartShapes)[number];
export type Shape = BuiltinShape | `custom:${string}`;
/** Initial proportions only; saved bounds and Legend dimensions remain explicit. */
export function defaultShapeSize(shape: Shape): {
  width: number;
  height: number;
} {
  switch (shape) {
    case 'group':
      return { width: 480, height: 320 };
    case 'connector':
    case 'or':
    case 'summing-junction':
      return { width: 60, height: 60 };
    case 'start-end':
      return { width: 160, height: 60 };
    case 'decision':
      return { width: 160, height: 160 };
    case 'sort':
    case 'internal-storage':
      return { width: 120, height: 120 };
    case 'merge':
      return { width: 80, height: 60 };
    case 'collate':
    case 'off-page':
      return { width: 80, height: 100 };
    case 'database':
      return { width: 120, height: 160 };
    default:
      return { width: 160, height: 90 };
  }
}
export const shapes: readonly BuiltinShape[] = [
  ...basicShapes,
  ...flowchartShapes,
];
export const shapeNames: Record<BuiltinShape, string> = {
  rectangle: 'Rectangle',
  rounded: 'Rounded rectangle',
  group: 'Group',
  ellipse: 'Ellipse',
  diamond: 'Diamond',
  cylinder: 'Cylinder',
  sticky: 'Sticky note',
  text: 'Text',
  'start-end': 'Start/End',
  process: 'Action or Process',
  document: 'Document',
  'multiple-documents': 'Multiple Documents',
  decision: 'Decision',
  'input-output': 'Input/Output',
  'manual-input': 'Manual Input',
  preparation: 'Preparation',
  connector: 'Connector',
  or: 'Or',
  'summing-junction': 'Summing Junction',
  merge: 'Merge',
  collate: 'Collate',
  sort: 'Sort',
  subroutine: 'Subroutine',
  'manual-loop': 'Manual Loop',
  'loop-limit': 'Loop Limit',
  delay: 'Delay',
  'stored-data': 'Data Storage / Stored Data',
  database: 'Database',
  'internal-storage': 'Internal Storage',
  display: 'Display',
  'off-page': 'Off Page',
};
export const flowchartDescriptions: Record<
  (typeof flowchartShapes)[number],
  string
> = {
  'start-end': 'Marks the start or end of a process.',
  process: 'A single action or process step.',
  document: 'A printed document or report.',
  'multiple-documents': 'Multiple documents in a process.',
  decision: 'A decision with branching outcomes.',
  'input-output': 'Information or material entering or leaving a system.',
  'manual-input': 'Information entered manually by a user.',
  preparation: 'Preparation or setup for a later step.',
  connector: 'Flow continues at a matching symbol on this page.',
  or: 'Flow continues into multiple branches.',
  'summing-junction': 'Multiple branches converge into one process.',
  merge: 'Combines sub-lists or sub-processes.',
  collate: 'Arranges information into a standard format.',
  sort: 'Organizes items into an ordered sequence or sets.',
  subroutine: 'A predefined sequence described elsewhere.',
  'manual-loop': 'Repeats until stopped manually.',
  'loop-limit': 'Marks a loop boundary or stopping condition.',
  delay: 'A delay in the process.',
  'stored-data': 'Data held in storage.',
  database: 'Structured information that can be searched and sorted.',
  'internal-storage': 'Information stored in program memory.',
  display: 'Information displayed to a user.',
  'off-page': 'Flow continues on another page.',
};
export function isShape(value: unknown): value is Shape {
  return (
    typeof value === 'string' &&
    (shapes.includes(value as BuiltinShape) ||
      /^custom:[a-f0-9]{64}$/.test(value))
  );
}
export interface CustomShape {
  id: `custom:${string}`;
  name: string;
  svg: string;
  colorMode: 'original' | 'single';
  preserveAspectRatio: boolean;
  /** Percentage inset on each side for editable board text. */
  textInset: number;
}
export interface ShapeLibrary {
  shapes: CustomShape[];
  toolbar: import('./toolbar').ToolbarItem[];
  error?: string;
}
export function shapeName(shape: Shape, library: CustomShape[] = []): string {
  return (
    library.find((item) => item.id === shape)?.name ??
    shapeNames[shape as BuiltinShape] ??
    `Missing shape: ${shape}`
  );
}
const n = (value: number) => String(Math.round(value * 100) / 100 || 0);

/** Cylinder proportions that stretch vertical walls without distorting caps. */
export function cylinderGeometry(
  width: number,
  height: number,
): { body: string; ry: number; rx: number; cx: number; cy: number } {
  const p = 1;
  const iw = Math.max(1, width - 2 * p);
  const ih = Math.max(1, height - 2 * p);
  const right = p + iw;
  const bottom = p + ih;
  const rx = iw / 2;
  const ry = Math.min(16, iw * 0.14, ih / 4);
  const cx = width / 2;
  const cy = p + ry;
  const body = `M${n(p)} ${n(cy)}A${n(rx)} ${n(ry)} 0 0 1 ${n(right)} ${n(cy)}V${n(bottom - ry)}A${n(rx)} ${n(ry)} 0 0 1 ${n(p)} ${n(bottom - ry)}Z`;
  return { body, ry, rx, cx, cy };
}

/** Smart flowchart paths in board coordinates so straight sections stretch cleanly. */
export function flowchartShapePaths(
  shape: (typeof flowchartShapes)[number],
  width: number,
  height: number,
): string[] {
  const p = 1;
  const iw = Math.max(1, width - 2 * p);
  const ih = Math.max(1, height - 2 * p);
  const right = p + iw;
  const bottom = p + ih;
  const cx = width / 2;
  const cy = height / 2;
  switch (shape) {
    case 'process':
      return [`M${n(p)} ${n(p)}H${n(right)}V${n(bottom)}H${n(p)}Z`];
    case 'start-end': {
      const r = Math.min(iw / 2, ih / 2);
      return [
        `M${n(p + r)} ${n(p)}H${n(right - r)}A${n(r)} ${n(r)} 0 0 1 ${n(right)} ${n(p + r)}V${n(bottom - r)}A${n(r)} ${n(r)} 0 0 1 ${n(right - r)} ${n(bottom)}H${n(p + r)}A${n(r)} ${n(r)} 0 0 1 ${n(p)} ${n(bottom - r)}V${n(p + r)}A${n(r)} ${n(r)} 0 0 1 ${n(p + r)} ${n(p)}Z`,
      ];
    }
    case 'document': {
      const band = Math.min(22, ih * 0.25);
      const dip = band / 2;
      const waveY = bottom - dip;
      const amp = dip / 0.288675;
      return [
        `M${n(p)} ${n(p)}H${n(right)}V${n(waveY)}C${n(p + iw * 0.75)} ${n(waveY - amp)} ${n(p + iw * 0.25)} ${n(waveY + amp)} ${n(p)} ${n(waveY)}Z`,
      ];
    }
    case 'multiple-documents': {
      const step = Math.min(10, iw * 0.08, ih * 0.1);
      const sw = iw - 2 * step;
      const sh = ih - 2 * step;
      const band = Math.min(18, sh * 0.25);
      const dip = band / 2;
      const amp = dip / 0.288675;
      return [0, 1, 2].map((i) => {
        const x0 = p + (2 - i) * step;
        const y0 = p + i * step;
        const xr = x0 + sw;
        const waveY = y0 + sh - dip;
        return `M${n(x0)} ${n(y0)}H${n(xr)}V${n(waveY)}C${n(x0 + sw * 0.75)} ${n(waveY - amp)} ${n(x0 + sw * 0.25)} ${n(waveY + amp)} ${n(x0)} ${n(waveY)}Z`;
      });
    }
    case 'decision':
      return [
        `M${n(cx)} ${n(p)}L${n(right)} ${n(cy)} ${n(cx)} ${n(bottom)} ${n(p)} ${n(cy)}Z`,
      ];
    case 'input-output': {
      const slant = Math.min(ih * (28 / 116), iw * 0.3);
      return [
        `M${n(p + slant)} ${n(p)}H${n(right)}L${n(right - slant)} ${n(bottom)}H${n(p)}Z`,
      ];
    }
    case 'manual-input': {
      const drop = Math.min(24, ih * 0.35);
      return [
        `M${n(p)} ${n(p + drop)}L${n(right)} ${n(p)}V${n(bottom)}H${n(p)}Z`,
      ];
    }
    case 'preparation': {
      const tip = Math.min(ih * (28 / 116), iw * 0.35);
      return [
        `M${n(p + tip)} ${n(p)}H${n(right - tip)}L${n(right)} ${n(cy)} ${n(right - tip)} ${n(bottom)}H${n(p + tip)}L${n(p)} ${n(cy)}Z`,
      ];
    }
    case 'connector': {
      const cp = Math.min(1, Math.min(width, height) / 60);
      const rx = Math.max(0.5, width / 2 - cp);
      const ry = Math.max(0.5, height / 2 - cp);
      return [
        `M${n(cx + rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx - rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx + rx)} ${n(cy)}Z`,
      ];
    }
    case 'or': {
      const cp = Math.min(1, Math.min(width, height) / 60);
      const rx = Math.max(0.5, width / 2 - cp);
      const ry = Math.max(0.5, height / 2 - cp);
      return [
        `M${n(cx + rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx - rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx + rx)} ${n(cy)}Z`,
        `M${n(cx - rx)} ${n(cy)}H${n(cx + rx)}M${n(cx)} ${n(cy - ry)}V${n(cy + ry)}`,
      ];
    }
    case 'summing-junction': {
      const cp = Math.min(1, Math.min(width, height) / 60);
      const rx = Math.max(0.5, width / 2 - cp);
      const ry = Math.max(0.5, height / 2 - cp);
      const dx = rx / Math.SQRT2;
      const dy = ry / Math.SQRT2;
      return [
        `M${n(cx + rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx - rx)} ${n(cy)}A${n(rx)} ${n(ry)} 0 1 1 ${n(cx + rx)} ${n(cy)}Z`,
        `M${n(cx - dx)} ${n(cy - dy)}L${n(cx + dx)} ${n(cy + dy)}M${n(cx - dx)} ${n(cy + dy)}L${n(cx + dx)} ${n(cy - dy)}`,
      ];
    }
    case 'merge':
      return [`M${n(p)} ${n(p)}H${n(right)}L${n(cx)} ${n(bottom)}Z`];
    case 'collate':
      return [`M${n(p)} ${n(p)}H${n(right)}L${n(p)} ${n(bottom)}H${n(right)}Z`];
    case 'sort':
      return [
        `M${n(cx)} ${n(p)}L${n(right)} ${n(cy)} ${n(cx)} ${n(bottom)} ${n(p)} ${n(cy)}Z`,
        `M${n(p)} ${n(cy)}H${n(right)}`,
      ];
    case 'subroutine': {
      const inset = Math.min(20, iw * 0.16);
      return [
        `M${n(p)} ${n(p)}H${n(right)}V${n(bottom)}H${n(p)}Z`,
        `M${n(p + inset)} ${n(p)}V${n(bottom)}M${n(right - inset)} ${n(p)}V${n(bottom)}`,
      ];
    }
    case 'manual-loop': {
      const slant = Math.min(ih * (38 / 116), iw * 0.45);
      return [
        `M${n(p)} ${n(p)}H${n(right)}L${n(right - slant)} ${n(bottom)}H${n(p + slant)}Z`,
      ];
    }
    case 'loop-limit': {
      const cut = Math.min(24, iw * 0.3, ih * 0.4);
      return [
        `M${n(p + cut)} ${n(p)}H${n(right - cut)}L${n(right)} ${n(p + cut)}V${n(bottom)}H${n(p)}V${n(p + cut)}Z`,
      ];
    }
    case 'delay': {
      const rx = Math.min(ih / 2, iw);
      return [
        `M${n(p)} ${n(p)}H${n(right - rx)}A${n(rx)} ${n(ih / 2)} 0 0 1 ${n(right - rx)} ${n(bottom)}H${n(p)}Z`,
      ];
    }
    case 'stored-data': {
      const curve = Math.min(22, iw * 0.22);
      const ctrl = curve * (4 / 3);
      return [
        `M${n(p + curve)} ${n(p)}H${n(right)}C${n(right - ctrl)} ${n(p + ih * 0.25)} ${n(right - ctrl)} ${n(p + ih * 0.75)} ${n(right)} ${n(bottom)}H${n(p + curve)}C${n(p + curve - ctrl)} ${n(p + ih * 0.75)} ${n(p + curve - ctrl)} ${n(p + ih * 0.25)} ${n(p + curve)} ${n(p)}Z`,
      ];
    }
    case 'database': {
      const { body, ry, rx, cy: topY } = cylinderGeometry(width, height);
      return [
        body,
        `M${n(p)} ${n(topY)}A${n(rx)} ${n(ry)} 0 0 0 ${n(right)} ${n(topY)}`,
      ];
    }
    case 'internal-storage': {
      const insetX = Math.min(20, iw * 0.2);
      const insetY = Math.min(20, ih * 0.2);
      return [
        `M${n(p)} ${n(p)}H${n(right)}V${n(bottom)}H${n(p)}Z`,
        `M${n(p + insetX)} ${n(p)}V${n(bottom)}M${n(p)} ${n(p + insetY)}H${n(right)}`,
      ];
    }
    case 'display': {
      const leftTip = Math.min(ih * (28 / 116), iw * 0.28);
      const rightCap = Math.min(ih * 0.38, iw * 0.35);
      return [
        `M${n(p + leftTip)} ${n(p)}H${n(right - rightCap)}A${n(rightCap)} ${n(ih / 2)} 0 0 1 ${n(right - rightCap)} ${n(bottom)}H${n(p + leftTip)}L${n(p)} ${n(cy)}Z`,
      ];
    }
    case 'off-page': {
      const tipH = Math.min(iw * 0.3, ih * 0.4);
      return [
        `M${n(p)} ${n(p)}H${n(right)}V${n(bottom - tipH)}L${n(cx)} ${n(bottom)} ${n(p)} ${n(bottom - tipH)}Z`,
      ];
    }
  }
}

/** Default preview paths derived from smart geometry at canonical preview sizes. */
export const flowchartPaths: Record<
  (typeof flowchartShapes)[number],
  string[]
> = Object.fromEntries(
  flowchartShapes.map((shape) => {
    const square =
      shape === 'connector' || shape === 'or' || shape === 'summing-junction';
    return [shape, flowchartShapePaths(shape, square ? 120 : 200, 120)];
  }),
) as Record<(typeof flowchartShapes)[number], string[]>;
