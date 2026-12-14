import {
  shapeName,
  type Shape,
  type ShapeLibrary,
} from '../../board/rendering/shapes';
import { ToolbarIcon } from '../controls/toolbar-icon';
import { ShapeArtwork } from '../shapes/shape-artwork';

export function DrawingTools({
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
  return (
    <>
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
      <span
        className="toolbar-separator"
        role="separator"
        aria-orientation="vertical"
      />
      <button
        className="toolbar-button"
        type="button"
        disabled={disabled}
        aria-label="Import image"
        title="Import local PNG, JPEG or WebP image"
        onClick={importImage}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="8" cy="8" r="2" />
          <path d="m3 18 6-6 4 4 3-3 5 5" />
        </svg>
      </button>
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
      {library.toolbar.map((shape) => (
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
          title={`${shapeName(shape, library.shapes)}. Choose, then click the canvas. Shift+Enter adds at center.`}
        >
          {shape === 'rounded' || shape === 'sticky' || shape === 'group' ? (
            <ToolbarIcon name={shape} />
          ) : (
            <ShapeArtwork className="toolbar-shape" shape={shape} />
          )}
        </button>
      ))}
    </>
  );
}
