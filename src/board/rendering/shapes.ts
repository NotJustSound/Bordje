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
      return { width: 200, height: 120 };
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
/** Paths use the same 200 × 120 coordinates as existing board shapes. */
export const flowchartPaths: Record<
  (typeof flowchartShapes)[number],
  string[]
> = {
  'start-end': ['M60 2H140A58 58 0 0 1 140 118H60A58 58 0 0 1 60 2Z'],
  process: ['M2 2H198V118H2Z'],
  document: ['M2 2H198V98C150 60 50 136 2 98Z'],
  'multiple-documents': [
    'M26 2H198V82C150 50 70 114 26 82Z',
    'M14 14H186V94C138 62 58 126 14 94Z',
    'M2 26H174V106C126 74 46 138 2 106Z',
  ],
  decision: ['M100 2L198 60 100 118 2 60Z'],
  'input-output': ['M30 2H198L170 118H2Z'],
  'manual-input': ['M2 30L198 2V118H2Z'],
  preparation: ['M30 2H170L198 60 170 118H30L2 60Z'],
  connector: ['M158 60A58 58 0 1 1 42 60A58 58 0 1 1 158 60Z'],
  or: ['M158 60A58 58 0 1 1 42 60A58 58 0 1 1 158 60Z', 'M42 60H158M100 2V118'],
  'summing-junction': [
    'M158 60A58 58 0 1 1 42 60A58 58 0 1 1 158 60Z',
    'M59 19L141 101M59 101L141 19',
  ],
  merge: ['M2 2H198L100 118Z'],
  collate: ['M2 2H198L2 118H198Z'],
  sort: ['M100 2L198 60 100 118 2 60Z', 'M2 60H198'],
  subroutine: ['M2 2H198V118H2Z', 'M25 2V118M175 2V118'],
  'manual-loop': ['M2 2H198L160 118H40Z'],
  'loop-limit': ['M30 2H170L198 30V118H2V30Z'],
  delay: ['M2 2H140A58 58 0 0 1 140 118H2Z'],
  'stored-data': ['M25 2H198C165 30 165 90 198 118H25C-5 90-5 30 25 2Z'],
  database: [
    'M2 18A98 16 0 0 1 198 18V102A98 16 0 0 1 2 102Z',
    'M2 18A98 16 0 0 0 198 18',
  ],
  'internal-storage': ['M2 2H198V118H2Z', 'M25 2V118M2 25H198'],
  display: ['M30 2H155C212 2 212 118 155 118H30L2 60Z'],
  'off-page': ['M2 2H198V75L100 118 2 75Z'],
};
