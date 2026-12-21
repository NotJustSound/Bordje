import { textSizePixels } from '../../board/rendering/text-formatting';
import { artworkBounds } from '../canvas/artwork-bounds';
import { useVisible, overlaps } from '../canvas/visibility';
import { oppositeSide } from '../../board/layout/placement';
import { ImageArtwork } from '../images/image-assets';
import { adjacentPosition } from '../canvas/connected-placement';
import { placeNear } from '../../board/layout/placement';
import {
  useContext,
  useEffect,
  useState,
  useLayoutEffect,
  useRef,
} from 'react';
import {
  Handle,
  NodeResizer,
  useConnection,
  useReactFlow,
  useStore,
  useUpdateNodeInternals,
  type NodeProps,
} from '@xyflow/react';
import {
  allObjects,
  defaultVisual,
  fileLabel,
  siblingPosition,
  sides,
  type Side,
} from '../../board/model';
import type { ConnectorEdge, ObjectNode } from '../canvas/graph';
import { ShapeContext } from '../shapes/shape-library';
import { ShapeArtwork } from '../shapes/shape-artwork';
import { useThemedVisual } from '../controls/theme-colours';
import { DrawingArtwork } from '../canvas/pen';
import { ActionsContext } from '../canvas/canvas-actions';
import { positions } from '../connections/connection-geometry';
import { textStyle, InlineText } from './inline-text';
import { AdjacentPreview } from './adjacent-preview';

const sideArrow: Record<Side, string> = {
  top: '↑',
  right: '→',
  bottom: '↓',
  left: '←',
};
export function ObjectCard({
  id,
  data,
  selected: rawSelected,
  dragging,
  positionAbsoluteX: x,
  positionAbsoluteY: y,
  width,
  height,
}: NodeProps<ObjectNode>) {
  const a = useContext(ActionsContext);
  const flow = useReactFlow<ObjectNode, ConnectorEdge>();
  const selected =
    rawSelected &&
    !flow
      .getNodes()
      .some(
        (n) =>
          n.selected &&
          n.data.object.kind === 'group' &&
          allObjects({ nodes: n.data.object.entries ?? [] }).some(
            (child) => child.id === id,
          ),
      );
  const v = useThemedVisual(data.visual);
  const needsHandleMeasurement = useStore((state) => {
    const node = state.nodeLookup.get(id);
    return !!(
      node?.measured.width &&
      node.measured.height &&
      !node.internals.handleBounds
    );
  });
  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => {
    // A host refresh can adopt controlled nodes between DOM measurement and
    // its onNodesChange callback. Recover lost handles even when the element's
    // dimensions stayed unchanged and ResizeObserver has nothing new to report.
    // Initial measurements stay with the shared observer so Fit View sees the
    // complete board rather than the first individually measured node.
    if (needsHandleMeasurement) updateNodeInternals(id);
  }, [needsHandleMeasurement, id, updateNodeInternals]);
  const library = useContext(ShapeContext);
  const linkLabel = data.object.file && fileLabel(data.object);
  const customShape = library.shapes.find((shape) => shape.id === v.shape);
  const connection = useConnection<ObjectNode>();
  const [hoveredSide, setHoveredSide] = useState<Side>();
  const [addingSibling, setAddingSibling] = useState(false);
  const previewSide =
    selected && !a.disabled && !connection.inProgress ? hoveredSide : undefined;
  const connectedPosition = (side: Side) =>
    a.board ? placeNear(a.board, id, v, { side }) : adjacentPosition(v, side);
  const createAdjacent = (side: Side, sibling = false) => {
    if (!selected || a.disabled) return;
    const initialPosition = sibling
      ? siblingPosition(v, v, side)
      : adjacentPosition(v, side);
    const position = sibling ? initialPosition : connectedPosition(side);
    const newId = crypto.randomUUID();
    const objectDraft = {
      node: {
        id: newId,
        text: '',
        ...(data.object.typeId ? { typeId: data.object.typeId! } : {}),
        ...(data.object.kind ? { kind: data.object.kind } : {}),
        ...(data.object.objectType
          ? { objectType: data.object.objectType }
          : {}),
      },
      visual: data.object.typeId
        ? {
            ...position,
            width: v.width,
            height: v.height,
            minWidth: v.minWidth,
            minHeight: v.minHeight,
            widthOverride:
              v.widthOverride ?? v.width !== data.definition?.style.width,
            heightOverride:
              v.heightOverride ?? v.height !== data.definition?.style.height,
          }
        : {
            ...defaultVisual(position, v.shape),
            width: v.width,
            height: v.height,
            minWidth: v.minWidth,
            minHeight: v.minHeight,
            widthMode: v.widthMode,
            heightMode: v.heightMode,
            fill: data.visual.fill,
            border: data.visual.border,
            color: data.visual.color,
          },
    };
    a.operate(
      sibling
        ? { type: 'addSiblingObject', source: id, side, ...objectDraft }
        : {
            type: 'addLinkedObject',
            ...objectDraft,
            edge: {
              id: crypto.randomUUID(),
              source: id,
              target: newId,
              label: '',
              direction: 'forward',
            },
            connectorVisual: {
              routing: 'elbow',
              sourceSide: side,
              targetSide: oppositeSide(side),
              colourMode: 'source',
            },
          },
    );
    setHoveredSide(undefined);
  };
  useEffect(() => {
    const create = (event: Event) => {
      const detail = (
        event as CustomEvent<{ id: string; side: Side; sibling: boolean }>
      ).detail;
      if (
        detail.id === id &&
        (!detail.sibling || (!data.object.kind && !v.drawing))
      )
        createAdjacent(detail.side, detail.sibling);
    };
    window.addEventListener('bordje-keyboard-create', create);
    return () => window.removeEventListener('bordje-keyboard-create', create);
  });
  const article = useRef<HTMLElement>(null);
  const [ink, setInk] = useState<{
    data: typeof data;
    shape: typeof customShape;
    left: number;
    top: number;
    right: number;
    bottom: number;
  }>();
  const measured = ink?.data === data && ink.shape === customShape;
  const visible = useVisible(id, (view) => {
    if (dragging) return true;
    const w = width ?? v.width,
      h = height ?? v.height;
    if (!measured) {
      // Text wraps anywhere. Allow a wide glyph and even one line per
      // character before the first measurement. A faraway object then
      // needs only its frame and handles until it approaches the viewport.
      const font = Math.max(16, textSizePixels(v.textSize));
      const label =
        data.definition?.name ??
        data.object.objectType ??
        (data.object.typeId ? 'Missing type: ' + data.object.typeId : '');
      const dx = font * 4;
      const dy = 2 * font * (data.object.text.length + label.length + 4);
      return overlaps(view, x - dx, y - dy, w + dx * 2, h + dy * 2);
    }
    return overlaps(
      view,
      x - ink.left,
      y - ink.top,
      w + ink.left + ink.right,
      h + ink.top + ink.bottom,
    );
  });
  // Cache actual overflow relative to the frame, including group headings.
  // Position changes and viewport transforms need no additional DOM reads.
  useLayoutEffect(() => {
    const element = article.current;
    if (!element || !a.cull || measured) return;
    const frame = element.getBoundingClientRect();
    const bounds = artworkBounds(element);
    const zoom = flow.getZoom();
    setInk({
      data,
      shape: customShape,
      left: (frame.left - bounds.left) / zoom,
      top: (frame.top - bounds.top) / zoom,
      right: (bounds.right - frame.right) / zoom,
      bottom: (bounds.bottom - frame.bottom) / zoom,
    });
  }, [data, a.cull, customShape, flow, visible, measured]);
  return (
    <>
      <NodeResizer
        lineStyle={{ zIndex: 1 }}
        handleStyle={{ zIndex: 3 }}
        isVisible={
          !!selected &&
          !a.multipleSelected &&
          !a.disabled &&
          data.object.kind !== 'group'
        }
        minWidth={40}
        minHeight={40}
        onResizeStart={a.startGesture}
        onResize={(_, p) => a.resize(id, p)}
        onResizeEnd={(_, p) => a.finishResize(id, p)}
      />
      {visible && (
        <article
          ref={article}
          aria-label={`Object ${data.object.text || 'Untitled'}`}
          className={`object shape-${v.shape} ${data.object.image ? 'has-image' : ''} ${selected ? 'selected' : ''} ${(v.icon ?? data.definition?.icon)?.trim() ? 'has-type-icon' : ''}`}
          style={{ color: v.shape === 'group' ? v.fill : v.color }}
          onDoubleClick={() => {
            if (!a.disabled) a.edit(id);
          }}
          onClick={(e) => {
            if ((e.ctrlKey || e.metaKey) && data.object.file) a.open(id);
          }}
        >
          {data.object.groupId && (
            <span
              className="linked-group-badge"
              title="Linked group: select one member to select all"
              aria-label="Linked group"
            >
              🔗
            </span>
          )}
          {data.object.image && (
            <ImageArtwork
              reference={data.object.image}
              caption={data.object.text}
            />
          )}
          {v.drawing && <DrawingArtwork visual={v} />}
          {!data.object.image && !v.drawing && v.shape !== 'text' && (
            <ShapeArtwork
              className="object-shape"
              shape={v.shape}
              fill={v.fill}
              border={v.border}
              width={v.width}
              height={v.height}

              groupOutline={v.groupOutline}
              groupFill={v.groupFill}
              groupFillColour={v.groupFillColour}
              groupOutlineColour={v.groupOutlineColour}
              groupFillOpacity={v.groupFillOpacity}
              groupOutlineOpacity={v.groupOutlineOpacity}
              groupOutlineStyle={v.groupOutlineStyle}
            />
          )}
          {(v.icon ?? data.definition?.icon)?.trim() && (
            <span className="object-type-icon" aria-hidden="true">
              {v.icon ?? data.definition?.icon}
            </span>
          )}
          <div
            className="object-content"
            style={
              customShape
                ? { inset: `${customShape.textInset}%`, padding: 0 }
                : undefined
            }
          >
            {v.shape.startsWith('custom:') && !customShape && (
              <small className="missing">Missing custom shape</small>
            )}
            {v.displayName !== false &&
              (data.definition ||
                data.object.typeId ||
                data.object.objectType) && (
                <small
                  className={`object-type ${data.missingType ? 'missing' : ''}`}
                  title={data.definition?.description}
                >
                  {data.missingType
                    ? `Missing type: ${data.object.typeId}`
                    : (data.definition?.name ?? data.object.objectType)}
                </small>
              )}
            {a.editing === id ? (
              <InlineText id={id} text={data.object.text} visual={v} />
            ) : (
              (!data.object.image || data.object.text.trim()) && (
                <div
                  className="object-text"
                  data-text-align={v.textAlign}
                  hidden={!data.object.text.trim()}
                  style={textStyle(v)}
                >
                  {data.object.text}
                </div>
              )
            )}
            {data.object.file && (
              <small
                className={`file-link ${data.missing ? 'missing' : ''}`}
                title={linkLabel}
              >
                {data.missing ? 'Missing: ' : '↗ '}
                {linkLabel}
              </small>
            )}
          </div>
        </article>
      )}
      {sides.map((side) => (
        <Handle
          key={side}
          id={side}
          type="source"
          position={positions[side]}
          className={`relationship-handle ${selected ? 'active' : ''}`}
          isConnectable={!a.disabled}
          isConnectableStart={!!selected && !a.disabled}
          isConnectableEnd={!!selected && !a.disabled}
          aria-label={`${side} connector for ${data.object.text || 'Untitled'}`}
          aria-hidden={!selected}
          onMouseEnter={() => {
            setAddingSibling(false);
            setHoveredSide(side);
          }}
          onMouseLeave={() => setHoveredSide(undefined)}
          onClick={(event) => {
            event.stopPropagation();
            createAdjacent(side);
          }}
        >
          {selected && <span aria-hidden="true">{sideArrow[side]}</span>}
        </Handle>
      ))}
      {selected &&
        !data.object.kind &&
        !v.drawing &&
        sides.map((side) => (
          <button
            key={`add-${side}`}
            className={`relationship-handle sibling-handle sibling-${side} active nodrag nopan`}
            aria-label={`${side} add object for ${data.object.text || 'Untitled'}`}
            disabled={a.disabled}
            onMouseEnter={() => {
              setAddingSibling(true);
              setHoveredSide(side);
            }}
            onMouseLeave={() => setHoveredSide(undefined)}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              createAdjacent(side, true);
            }}
          >
            <span aria-hidden="true">+</span>
          </button>
        ))}
      {previewSide && (
        <AdjacentPreview
          visual={data.visual}
          position={
            addingSibling
              ? siblingPosition(v, v, previewSide)
              : connectedPosition(previewSide)
          }
          sibling={addingSibling}
          side={previewSide}
          text=""
          icon={v.icon ?? data.definition?.icon}
        />
      )}
    </>
  );
}
