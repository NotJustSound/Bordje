import { Fragment, type ReactNode } from 'react';

import {
  isDivider,
  type Tool,
  type ToolbarItem,
} from '../../board/rendering/toolbar';
import {
  shapeName,
  isShape,
  type Shape,
  type ShapeLibrary,
} from '../../board/rendering/shapes';
import { ToolbarIcon } from '../controls/toolbar-icon';
import { ShapeArtwork } from '../shapes/shape-artwork';

export function DrawingTools({
  actions,
  tool,
  selectActive,
  disabled,
  library,
  choose,
  add,
  snapToGrid,
  toggleSnap,
  importImage,
  penColour,
  setPenColour,
  penWidth,
  setPenWidth,
}: {
  actions: Record<
    Exclude<Tool, 'select' | 'magnet' | 'image' | 'pen'>,
    ReactNode
  >;
  tool?: Shape | 'pen';
  selectActive: boolean;
  disabled: boolean;
  library: ShapeLibrary;
  choose(tool?: Shape | 'pen'): void;
  add(shape: Shape): void;
  snapToGrid: boolean;
  toggleSnap(): void;
  importImage(): void;
  penColour: string;
  setPenColour(colour: string): void;
  penWidth: number;
  setPenWidth(width: number): void;
}) {
  const controls: Record<Tool, ReactNode> = {
    ...actions,
    select: (
      <button
        className="toolbar-button"
        type="button"
        aria-label="Select"
        title="Select"
        aria-pressed={selectActive}
        onClick={() => choose(undefined)}
      >
        <ToolbarIcon name="select" />
      </button>
    ),
    magnet: (
      <button
        className="toolbar-button"
        type="button"
        aria-label="Snap to grid"
        title="Snap to grid: align movement and resize edges to the background dots."
        aria-pressed={snapToGrid}
        onClick={toggleSnap}
      >
        <ToolbarIcon name="magnet" />
      </button>
    ),
    image: (
      <button
        className="toolbar-button"
        type="button"
        disabled={disabled}
        aria-label="Import image"
        title="Import local PNG, JPEG or WebP image"
        onClick={importImage}
      >
        <ToolbarIcon name="image" />
      </button>
    ),
    pen: (
      <>
        <button
          className="toolbar-button"
          type="button"
          disabled={disabled}
          aria-label="Pen"
          aria-pressed={tool === 'pen'}
          title="Pen. Drag on the canvas to draw. Escape cancels."
          onClick={() => choose('pen')}
        >
          <ToolbarIcon name="pen" />
        </button>
        {tool === 'pen' && (
          <>
            <input
              type="color"
              aria-label="Pen colour"
              value={penColour}
              onChange={(event) => setPenColour(event.target.value)}
            />
            <select
              aria-label="Pen width"
              value={penWidth}
              onChange={(event) => setPenWidth(Number(event.target.value))}
            >
              <option value={1}>Thin</option>
              <option value={3}>Medium</option>
              <option value={6}>Thick</option>
              <option value={10}>Extra thick</option>
            </select>
          </>
        )}
      </>
    ),
  };
  const shapeShortcut = new Map<ToolbarItem, number>();
  let shapeIndex = 0;
  for (const item of library.toolbar) {
    if (isShape(item) && shapeIndex < 10) shapeShortcut.set(item, ++shapeIndex);
  }
  function render(shape: ToolbarItem) {
    if (isDivider(shape))
      return (
        <span
          key={shape}
          className="toolbar-separator"
          role="separator"
          aria-orientation="vertical"
        />
      );
    if (!isShape(shape))
      return <Fragment key={shape}>{controls[shape]}</Fragment>;
    const slot = shapeShortcut.get(shape);
    const shortcutHint =
      slot !== undefined ? ` Shortcut: a ${slot === 10 ? 0 : slot}.` : '';
    return (
      <button
        key={shape}
        className="toolbar-button"
        type="button"
        disabled={disabled}
        aria-label={shapeName(shape, library.shapes)}
        aria-pressed={tool === shape}
        onClick={() => choose(shape)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            add(shape);
          }
        }}
        title={`${shapeName(shape, library.shapes)}. Choose, then click the canvas. Shift+Enter adds at center.${shortcutHint}`}
      >
        <ShapeToolIcon shape={shape} />
      </button>
    );
  }
  // Keep trailing utility buttons together at the right edge when wrapping.
  let split = library.toolbar.length;
  while (
    split &&
    ['heart', 'json', 'legend', 'comment'].includes(library.toolbar[split - 1])
  )
    split--;
  return (
    <>
      {library.toolbar.slice(0, split).map(render)}
      {split < library.toolbar.length && (
        <div className="toolbar-utilities">
          {library.toolbar.slice(split).map(render)}
        </div>
      )}
    </>
  );
}
export function ShapeToolIcon({ shape }: { shape: Shape }) {
  return shape === 'rounded' || shape === 'sticky' || shape === 'group' ? (
    <ToolbarIcon name={shape} />
  ) : (
    <ShapeArtwork className="toolbar-shape" shape={shape} />
  );
}
