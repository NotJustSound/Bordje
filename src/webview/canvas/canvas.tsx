import { Presence } from './presence';
import {
  loadedImageLinks,
  pastedImageLinkDetails,
  probeImageLinkDimensions,
  type PastedImageLink,
} from '../images/image-links';
import { imageAssetLimits, initialImageFrame } from '../../board/images/assets';
import { BoardName } from '../toolbars/board-name';
import { DrawingTools } from '../toolbars/drawing-tools';
import { usePanGesture } from './pan-gesture';
import { CanvasContextMenu, type MenuTarget } from './context-menu';
import {
  SelectionTextEditor,
  type SelectionText,
} from './selection-text-editor';
import { oppositeSide } from '../../board/layout/placement';
import {
  prepareMovingRoutes,
  movedGeometry,
} from '../connections/moving-routes';
import { groupPaintColours } from '../../board/rendering/group-paint';
import { ImageExportDialog } from '../images/image-export-dialog';
import { exportScope, renderExport, copyPng } from '../images/image-export';
import {
  defaultImageExport,
  planImageExport,
  type ImageExportOptions,
} from '../../board/images/export';
import {
  defaultHotkeys,
  compileHotkeys,
  eventStroke,
  matchHotkey,
  type Hotkeys,
} from '../../board/protocol/hotkeys';
import { HotkeySettingsEditor } from '../settings/hotkey-settings';
import { ViewportPortal } from './portal-roots';
import {
  ObjectToolbar,
  type ToolbarHotkeyHandle,
} from '../toolbars/object-toolbar';
import {
  directionalConnections,
  navigateFromEdge,
  navigateObjects,
} from './keyboard-navigation';
import { isShape } from '../../board/rendering/shapes';
import { textSizePixels } from '../../board/rendering/text-formatting';
import { RelationshipToolbar } from '../toolbars/relationship-toolbar';
import { decodeImportedImage } from '../images/image-assets';
import { fitObjectText } from '../../board/layout/auto-size';
import type {
  PropertyOperation,
  SelectionEdit,
} from '../../board/editing/multi-edit';
import { captureBoardImage } from '../images/inspect-board';
import {
  groupTypeDefinition,
  templateKey,
  type BoardTemplate,
} from '../../board/legend/templates';
import {
  defaultUiPreferences,
  UiSettingsEditor,
} from '../settings/ui-settings';
import { AiChanges } from './ai-changes';
import type { AiEditSummary } from '../../board/ai/ai-edits';
import { GridSettingsEditor } from '../settings/grid-settings';
import {
  useCallback,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import {
  Background,
  ConnectionMode,
  ConnectionLineType,
  Controls,
  ReactFlow,
  type ReactFlowProps,
  SelectionMode,
  useEdgesState,
  useNodesState,
  useReactFlow,
  useStore,
  useStoreApi,
  type FitViewOptions,
  type NodeChange,
} from '@xyflow/react';
import {
  allObjects,
  defaultVisual,
  newObjectVisual,
  sides,
  styledColors,
  type Board,
  type Operation,
  type Position,
  type Shape,
  type Side,
} from '../../board/model';
import type { HostMessage, Intent } from '../../board/protocol/messages';
import {
  legendRows,
  type LegendEntry,
  type LegendRow,
} from '../../board/legend/order';
import { compactRoute, type MovingRoute } from '../../board/layout/routing';
import {
  getRenderedRouteIndex,
  updateCanvasIndex,
  type CanvasIndex,
} from './canvas-index';
import {
  graph,
  elevateSelection,
  type GraphSnapshot,
  reuseArray,
  reconcileEdges,
  reconcileNodes,
  type ConnectorEdge,
  type ObjectNode,
} from './graph';
import { droppedUris, hasFileDrop } from './drop';
import { typeDragMime } from '../legend/type-controls';
import { FloatingTypeEditor } from '../legend/type-editor';
import { SelectionTabs, type SelectionTab } from '../toolbars/selection-tabs';
import { BoardCommentSidebar } from './board-comment-sidebar';
import { groupLegendEntries } from '../legend/legend-reordering';
import { Legend } from '../legend/legend-list';
import {
  gridSize,
  snapDragIndexed,
  snapResizeIndexed,
  type AlignmentGuide,
  type SnapIndex,
} from './snapping';
import { AlignmentGuides } from './alignment-guides';
import {
  emptyCatalog,
  resolveVisual,
  type LegendState,
  type ObjectType,
} from '../../board/legend/types';
import { shapeName } from '../../board/rendering/shapes';
import { ShapeContext } from '../shapes/shape-library';
import { SettingsDialog } from '../settings/settings-dialog';
import { resolveThemeColour, useThemeColours } from '../controls/theme-colours';
import { PenOverlay } from './pen';
import { SelectionResizer, type ResizeObject } from './selection-resizer';
import { vscode, initial } from '../vscode-api';
import { ToolbarIcon } from '../controls/toolbar-icon';
import { type Actions, CanvasActionsProvider } from './canvas-actions';
import { type DropPreviewData, DropPreview } from './drop-preview';
import {
  containsConnectionSource,
  connectionTarget,
  ConnectionDragPreview,
  ConnectionLine,
} from '../connections/connection-preview';
import { ObjectComment } from '../objects/object-comment';
import { ObjectCard } from '../objects/object-card';
import {
  renderedConnectionRoutes,
  Relationship,
} from '../connections/relationship';

const nodeTypes = { object: memo(ObjectCard) };
const edgeTypes = { connector: memo(Relationship) };

function WarningBar({
  message,
  onClose,
}: {
  message: string;
  onClose?: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <div className="error" role="alert">
      <span>{message}</span>
      <button
        type="button"
        aria-label="Close warning"
        title="Close warning"
        onClick={onClose ?? (() => setDismissed(true))}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}

const emptyIds: ReadonlySet<string> = new Set();

export function Canvas() {
  const [live, setLive] = useState(false);
  const [gestureIds, setGestureIds] = useState<string[]>([]);
  const [peerLockedIds, setPeerLockedIds] = useState<string[]>([]);
  const gesture = useRef<number | undefined>(undefined);
  const { resolve: resolveColour } = useThemeColours();
  const themeResolver = useRef(resolveColour);
  themeResolver.current = resolveColour;
  const snapshot = useRef<GraphSnapshot>(undefined);
  const [board, setBoard] = useState<Board>();
  const [aiEdit, setAiEdit] = useState<AiEditSummary>();
  const lastAiEdit = useRef<string | undefined>(undefined);
  const [aiHighlights, setAiHighlights] = useState(
    new Map<string, 'added' | 'updated'>(),
  );
  const clearHighlight = (id: string) =>
    setAiHighlights((previous) => {
      if (!previous.has(id)) return previous;
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  const [routeDrafts, previewRoutes] = useState(
    new Map<string, { x: number; y: number }[]>(),
  );
  const originalDragEdges = useRef<ConnectorEdge[]>([]);
  const pinnedRoutes = useRef(new Map<string, MovingRoute>());
  const [legend, setLegend] = useState<LegendState>({
    catalog: emptyCatalog(),
    revision: 'missing',
  });
  const [explicitSelection, setExplicitSelection] = useState(new Set<string>());
  const updateExplicitSelection = useCallback((ids: Set<string>) => {
    setExplicitSelection((previous) =>
      previous.size === ids.size && [...previous].every((id) => ids.has(id))
        ? previous
        : ids,
    );
  }, []);
  const [nodes, setNodes, onNodesChange] = useNodesState<ObjectNode>([]);
  const keyboardSequence = useRef<
    { key: string; time: number; selection: string } | undefined
  >(undefined);
  const [snapToGrid, setSnapToGrid] = useState(initial.snapToGrid ?? true);
  const [gridWidth, setGridWidth] = useState(gridSize);
  const [hotkeys, setHotkeys] = useState<Hotkeys>(defaultHotkeys);
  const bindings = useMemo(() => compileHotkeys(hotkeys), [hotkeys]);
  const [guides, setGuides] = useState<AlignmentGuide[]>([]);
  const lastSelectedColour = useRef<string | undefined>(undefined);
  const lastSelectedObject = useRef<string | undefined>(undefined);
  const previousSelection = useRef(new Set<string>());
  const lastClickedGroup = useRef<string | undefined>(undefined);
  const enteredGroup = useRef<string | undefined>(undefined);
  const clickSelection = useRef<Set<string> | undefined>(undefined);
  useEffect(() => {
    const selected = nodes.filter((node) => node.selected && !node.hidden);
    const newlySelected = selected.filter(
      (node) => !previousSelection.current.has(node.id),
    );
    const latest = newlySelected.at(-1);
    if (latest) lastSelectedObject.current = latest.id;
    const remembered = selected.find(
      (node) => node.id === lastSelectedObject.current,
    );
    if (remembered && !remembered.data.object.kind)
      lastSelectedColour.current = remembered.data.visual.fill;
    previousSelection.current = new Set(selected.map((node) => node.id));
  }, [nodes]);
  const dragPositions = useRef<Map<string, { x: number; y: number }>>(
    new Map(),
  );
  const dragSnapIndex = useRef<SnapIndex | undefined>(undefined);
  const resizeSnapIndex = useRef<SnapIndex | undefined>(undefined);
  const lastIndex = useRef<CanvasIndex>(undefined);
  const resizePreview = useRef<
    Map<string, { x: number; y: number; width: number; height: number }>
  >(new Map());
  const [edges, setEdges, onEdgesChange] = useEdgesState<ConnectorEdge>([]);
  const canvasIndex = useMemo(
    () => updateCanvasIndex(lastIndex.current, board, nodes, edges),
    [board, nodes, edges],
  );
  useLayoutEffect(() => {
    lastIndex.current = canvasIndex;
  }, [canvasIndex]);
  const lastPresentation =
    useRef<ReturnType<typeof elevateSelection>>(undefined);
  const elevated = useMemo(() => {
    const next = elevateSelection(nodes, edges);
    return {
      nodes: reuseArray(lastPresentation.current?.nodes, next.nodes),
      edges: reuseArray(lastPresentation.current?.edges, next.edges),
    };
  }, [nodes, edges]);
  useLayoutEffect(() => {
    lastPresentation.current = elevated;
  }, [elevated]);
  const lockedGeometryIds = useMemo(() => {
    if (!peerLockedIds.length) return emptyIds;
    const locked = new Set<string>();
    for (const id of peerLockedIds) {
      locked.add(id);
      for (const related of canvasIndex.selectionIds([id])) locked.add(related);
      const ancestors = canvasIndex.ancestorsById.get(id);
      if (ancestors) for (const parent of ancestors) locked.add(parent);
      const descendants = canvasIndex.descendantsById.get(id);
      if (descendants) for (const child of descendants) locked.add(child);
    }
    return locked;
  }, [peerLockedIds, canvasIndex]);
  const activeGesture = gesture.current !== undefined || gestureIds.length > 0;
  const highlightedNodes = useMemo(() => {
    const lockPeers = !activeGesture && lockedGeometryIds.size > 0;
    if (!aiHighlights.size && !lockPeers) return elevated.nodes;
    return elevated.nodes.map((n) => {
      const highlight = aiHighlights.get(n.id);
      const locked = lockPeers && lockedGeometryIds.has(n.id);
      if (!highlight && !locked) return n;
      const classes = [n.className];
      if (highlight) classes.push(`ai-${highlight}`);
      if (locked) classes.push('peer-locked');
      return {
        ...n,
        ...(locked && { draggable: false }),
        className: classes.filter(Boolean).join(' '),
      };
    });
  }, [elevated.nodes, aiHighlights, lockedGeometryIds, activeGesture]);
  const highlightedEdges = useMemo(
    () =>
      aiHighlights.size
        ? elevated.edges.map((e) =>
            aiHighlights.has(e.id)
              ? {
                  ...e,
                  className: `${e.className ?? ''} ai-${aiHighlights.get(e.id)}`,
                }
              : e,
          )
        : elevated.edges,
    [elevated.edges, aiHighlights],
  );
  useEffect(() => {
    setEdges((previous) =>
      previous.map((edge) => {
        let data = edge.data;
        if (data?.autoOutlineSource) {
          const colour = groupPaintColours(
            data.autoOutlineSource,
            resolveColour,
          ).outline;
          data = { ...data, visual: { ...data.visual, color: colour } };
        }
        const colour = resolveColour(data?.visual.color ?? '#b8c5d8');
        return {
          ...edge,
          data,
          markerStart:
            edge.markerStart && typeof edge.markerStart !== 'string'
              ? {
                  ...edge.markerStart,
                  color: colour,
                }
              : edge.markerStart,
          markerEnd:
            edge.markerEnd && typeof edge.markerEnd !== 'string'
              ? {
                  ...edge.markerEnd,
                  color: colour,
                }
              : edge.markerEnd,
        };
      }),
    );
  }, [resolveColour, setEdges]);
  const [fatal, setFatal] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [selectionText, setSelectionText] = useState<SelectionText>();
  const [tool, setTool] = useState<Shape | 'pen'>();
  const [penColour, setPenColour] = useState('#ffffff');
  const [penWidth, setPenWidth] = useState(3);
  const [selectedType, setSelectedType] = useState<string>();
  const [typeEditor, setTypeEditor] = useState<{
    id: string;
    names: string[];
    session: string;
  }>();
  const preserveSelection = useRef(false);
  const closeTypeEditor = useCallback(() => setTypeEditor(undefined), []);
  const lastObject = useRef<string>(undefined);
  const shapeLibrary = useContext(ShapeContext);
  const [customizing, setCustomizing] = useState<'ui' | 'account'>();
  useEffect(() => {
    if (!vscode.account) return;
    const account = () => setCustomizing('account');
    window.addEventListener('bordje-account', account);
    return () => window.removeEventListener('bordje-account', account);
  }, []);
  const [uiPreferences, setUiPreferences] = useState(defaultUiPreferences);
  const labelForShape = (shape: Shape) => shapeName(shape, shapeLibrary.shapes);
  const [dropPreview, setDropPreview] = useState<DropPreviewData>();
  const [connectionPreview, setConnectionPreview] = useState<DropPreviewData>();
  const draggingType = useRef<string | false>(false);
  const [menu, setMenu] = useState<MenuTarget>();
  const pan = usePanGesture(setMenu);
  const [exportSelection, setExportSelection] = useState<string[]>();
  const [inspections, setInspections] = useState(0);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageNotice, setImageNotice] = useState<string>();
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const [sidebarVisible, setSidebarVisible] = useState(false);
  const [tabChoice, setTabChoice] = useState<{
    key: string;
    tab: SelectionTab;
  }>();
  const boardCommentToggle = useRef<HTMLButtonElement>(null);
  const closeSidebar = () => {
    closeTypeEditor();
    setSidebarVisible(false);
    boardCommentToggle.current?.focus();
  };
  const fitViewOptions: FitViewOptions = {
    padding: {
      left: uiPreferences.showLegend ? '248px' : '60px',
      right: sidebarVisible ? `${sidebarWidth + 60}px` : '60px',
      top: '60px',
      bottom: '60px',
    },
  };
  const canvasElement = useRef<HTMLDivElement>(null);
  const revision = useRef(-1);
  const pending = useRef<string | undefined>(undefined);
  const pendingTextEdit = useRef<string | true | undefined>(undefined);
  const pendingSelection = useRef<string[] | undefined>(undefined);
  const keyboardNodes = useRef<ObjectNode[] | undefined>(undefined);
  const connectionCycle = useRef<
    | { anchorId: string; side: Side; edgeIds: string[]; index: number }
    | undefined
  >(undefined);
  const objectToolbarRef = useRef<ToolbarHotkeyHandle>(null);
  const relationshipToolbarRef = useRef<ToolbarHotkeyHandle>(null);
  const wasEditing = useRef(false);
  const returnCanvasFocus = () =>
    canvasElement.current?.focus({ preventScroll: true });
  useEffect(() => {
    if (
      wasEditing.current &&
      !editing &&
      (!document.activeElement || document.activeElement === document.body)
    )
      canvasElement.current?.focus({ preventScroll: true });
    wasEditing.current = !!editing;
  }, [editing]);
  const received = useRef(false);
  const flow = useReactFlow<ObjectNode, ConnectorEdge>();
  const flowStore = useStoreApi<ObjectNode, ConnectorEdge>();
  const selectionRect = useStore((state) => state.userSelectionRect);
  const areaSelecting = useStore((state) => state.userSelectionActive);
  useLayoutEffect(() => {
    if (!areaSelecting || !selectionRect || !board) return;
    // React Flow publishes the current rectangle after its selection callbacks.
    // Resolve mixed overlap/enclosure rules from that rectangle, including zoom
    // and auto-panning, rather than using the previous pointer-move rectangle.
    const { x, y, zoom } = flow.getViewport();
    const left = (selectionRect.x - x) / zoom;
    const top = (selectionRect.y - y) / zoom;
    const right = left + selectionRect.width / zoom;
    const bottom = top + selectionRect.height / zoom;
    const box = { left, top, right, bottom };
    const hits = canvasIndex.querySelectionHits(box);
    const explicitIds = new Set(hits.map((node) => node.id));
    updateExplicitSelection(explicitIds);
    const ids = new Set(
      canvasIndex.linkedSelectionIds(hits.map((node) => node.id)),
    );
    for (const id of [...ids])
      if (canvasIndex.objectById.get(id)?.kind === 'group')
        for (const memberId of canvasIndex.selectionIds([id]))
          ids.add(memberId);
    const nodeSelected = (node: ObjectNode) => !node.hidden && ids.has(node.id);
    const { nodeLookup } = flowStore.getState();
    // React Flow also mutates internal selection before calling onNodesChange.
    // Refresh controlled nodes when that overlap result differs, even if our
    // own selection already has the right value (for example, an empty box).
    if (
      nodes.some(
        (node) =>
          !!node.selected !== nodeSelected(node) ||
          !!nodeLookup.get(node.id)?.selected !== nodeSelected(node),
      )
    )
      setNodes((current) =>
        current.map((node) => ({ ...node, selected: nodeSelected(node) })),
      );
    const edgeHitIds =
      selectionRect.width > 0 && selectionRect.height > 0
        ? new Set(
            getRenderedRouteIndex(
              renderedConnectionRoutes,
            ).queryIntersectingBox(box),
          )
        : undefined;
    const edgeSelected = (edge: ConnectorEdge) =>
      !edge.hidden &&
      edge.selectable !== false &&
      (ids.has(edge.source) ||
        ids.has(edge.target) ||
        (edgeHitIds?.has(edge.id) ?? false));
    if (edges.some((edge) => !!edge.selected !== edgeSelected(edge)))
      setEdges((current) =>
        current.map((edge) => ({ ...edge, selected: edgeSelected(edge) })),
      );
  }, [
    areaSelecting,
    selectionRect,
    updateExplicitSelection,
    board,
    canvasIndex,
    nodes,
    edges,
    flow,
    flowStore,
    setNodes,
    setEdges,
  ]);
  const warning = fatal ?? error ?? shapeLibrary.error;
  const interactive = !busy && !imageBusy && !fatal && !!board;
  const disabled = !interactive || readOnly;
  const send = useCallback((intent: Intent, expectedRevision?: number) => {
    if (pending.current || revision.current < 0) return;
    const operationId = crypto.randomUUID();
    pending.current = operationId;
    pendingSelection.current =
      intent.type === 'operation' && intent.operation.type === 'duplicate'
        ? Object.values(intent.operation.idMap)
        : undefined;
    pendingTextEdit.current =
      intent.type === 'addTypedObject'
        ? true
        : intent.type === 'operation' &&
            (intent.operation.type === 'addLinkedObject' ||
              intent.operation.type === 'addSiblingObject' ||
              (intent.operation.type === 'addObject' &&
                !intent.operation.node.image &&
                !intent.operation.visual.drawing))
          ? intent.operation.node.id
          : undefined;
    setBusy(true);
    setError(undefined);
    vscode.postMessage({
      type: 'intent',
      operationId,
      revision: expectedRevision ?? revision.current,
      intent,
    });
  }, []);
  const operate = useCallback(
    (operation: Operation, expectedRevision?: number) =>
      send({ type: 'operation', operation }, expectedRevision),
    [send],
  );
  const organizeLegend = (rows: LegendRow[]) =>
    send({ type: 'organizeLegend', legendRevision: legend.revision, rows });
  useEffect(() => {
    const receive = (event: MessageEvent<HostMessage>) => {
      const message = event.data;
      if (message.type === 'decodeImage') {
        void (async () => {
          try {
            if (revision.current !== message.revision)
              throw new Error(
                'The board changed during image import. Try again.',
              );
            const dimensions = await decodeImportedImage(message.src);
            vscode.postMessage({
              type: 'imageDecoded',
              token: message.token,
              ...dimensions,
            });
          } catch (error) {
            vscode.postMessage({
              type: 'imageDecoded',
              token: message.token,
              error: (error instanceof Error
                ? error.message
                : 'Image decoding failed.'
              ).slice(0, 500),
            });
          }
        })();
      } else if (message.type === 'viewBoard') {
        void (async () => {
          try {
            if (
              revision.current !== message.revision ||
              pending.current ||
              gesture.current !== undefined ||
              document.querySelector(
                'input:focus, textarea:focus, [contenteditable="true"]:focus',
              )
            )
              throw new Error(
                'The canvas changed or has an active edit. Finish editing and read the board again.',
              );
            flushSync(() => setInspections((count) => count + 1));
            const data = await captureBoardImage(message.plan).finally(() =>
              setInspections((count) => count - 1),
            );
            if (
              revision.current !== message.revision ||
              pending.current ||
              gesture.current !== undefined
            )
              throw new Error(
                'The board changed during capture. Read the board again.',
              );
            vscode.postMessage({
              type: 'boardImage',
              requestId: message.requestId,
              data,
            });
          } catch (error) {
            vscode.postMessage({
              type: 'boardImage',
              requestId: message.requestId,
              error: (error instanceof Error
                ? error.message
                : 'Board image capture failed.'
              ).slice(0, 1000),
            });
          }
        })();
      } else if (message.type === 'aiEdit') {
        if (!message.edit) {
          setAiEdit(undefined);
          lastAiEdit.current = undefined;
          setAiHighlights(new Map());
        } else if (lastAiEdit.current !== message.edit.id) {
          // Refreshes repeat the current edit; preserve its local dismissal.
          setAiEdit(message.edit);
          lastAiEdit.current = message.edit.id;
          setAiHighlights((previous) => {
            const next = new Map(previous);
            for (const c of message.edit!.changes) {
              if (c.action === 'removed') next.delete(c.id);
              else if (c.kind !== 'board') next.set(c.id, c.action);
            }
            return next;
          });
        }
      } else if (message.type === 'state') {
        if (message.revision < revision.current) return;
        const first = !received.current;
        received.current = true;
        revision.current = message.revision;
        setReadOnly(!!message.readOnly);
        setLive(!!message.live);
        if (!message.live) {
          setPeerLockedIds((current) => (current.length ? [] : current));
          setGestureIds((current) => (current.length ? [] : current));
        }
        setFatal(undefined);
        setLegend(message.legend);
        setGridWidth(message.gridWidth ?? gridSize);
        setHotkeys(message.hotkeys ?? defaultHotkeys);
        keyboardSequence.current = undefined;
        setUiPreferences(message.uiPreferences ?? defaultUiPreferences);
        const next = graph(
          message.board,
          message.missing,
          message.legend.catalog,
          themeResolver.current,
          snapshot.current,
        );
        snapshot.current = next;
        setBoard(next.board);
        setEditing((id) =>
          !message.readOnly &&
          id &&
          [...next.nodes, ...next.edges].some(
            (element) => element.id === id && !element.hidden,
          )
            ? id
            : undefined,
        );
        const selected = new Set<string>(initial.selected);
        const active = gesture.current !== undefined;
        setNodes((previous) =>
          reconcileNodes(
            previous,
            next.nodes,
            selected,
            active,
            flowStore.getState().nodeLookup,
          ),
        );
        setEdges((previous) => reconcileEdges(previous, next.edges, selected));
        if (first && !initial.viewport && next.nodes.length)
          requestAnimationFrame(() => {
            void flow.fitView({ padding: 0.3, maxZoom: 1 });
          });
      } else if (message.type === 'invalid') {
        if (message.revision < revision.current) return;
        revision.current = message.revision;
        setFatal(message.error);
        setEditing(undefined);
        gesture.current = undefined;
        setGestureIds((current) => (current.length ? [] : current));
        pinnedRoutes.current = new Map();
        dragPositions.current.clear();
        dragSnapIndex.current = undefined;
        resizeSnapIndex.current = undefined;
        setGuides([]);
      } else if (
        message.type === 'result' &&
        pending.current === message.operationId
      ) {
        pending.current = undefined;
        setBusy(false);
        setError(message.error);
        const editId =
          pendingTextEdit.current === true
            ? message.focusId
            : pendingTextEdit.current;
        pendingTextEdit.current = undefined;
        const focusId = message.focusId ?? editId;
        if (focusId && !message.error)
          setNodes((items) =>
            items.map((item) =>
              item.selected === (item.id === focusId)
                ? item
                : { ...item, selected: item.id === focusId },
            ),
          );
        const selectionIds = message.selectionIds ?? pendingSelection.current;
        pendingSelection.current = undefined;
        if (selectionIds && !message.error) {
          const ids = new Set(selectionIds);
          setNodes((items) =>
            items.map((item) =>
              item.selected === ids.has(item.id)
                ? item
                : { ...item, selected: ids.has(item.id) },
            ),
          );
          setEdges((items) =>
            items.map((item) =>
              item.selected === ids.has(item.id)
                ? item
                : { ...item, selected: ids.has(item.id) },
            ),
          );
        }
        if (editId && !message.error) {
          setEditing(editId);
        }
      }
    };
    window.addEventListener('message', receive);
    vscode.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', receive);
  }, [flow, flowStore, setNodes, setEdges]);
  const rawSelected = nodes.filter((n) => n.selected && !n.hidden);
  const selected = rawSelected.length
    ? rawSelected.filter((n) => {
        const ancestors = canvasIndex.ancestorsById.get(n.id);
        return (
          !ancestors ||
          !ancestors.some((parentId) => {
            const parent = canvasIndex.nodeById.get(parentId);
            return parent?.selected && parent.data.object.kind === 'group';
          })
        );
      })
    : rawSelected;
  const selectedEdges = edges.filter((e) => e.selected && !e.hidden);
  const selectionKey = JSON.stringify(
    [...selected, ...selectedEdges].map((n) => n.id).sort(),
  );
  useEffect(() => {
    vscode.postMessage({
      type: 'selection',
      ids: JSON.parse(selectionKey) as string[],
    });
  }, [selectionKey]);
  const selectedIds = new Set(selected.map((node) => node.id));
  const resizeIds = new Set(
    board && selected.length
      ? selected.flatMap((node) =>
          node.data.object.kind === 'group'
            ? [node.id]
            : canvasIndex.selectionIds([node.id]),
        )
      : [],
  );
  if (explicitSelection.size) {
    for (const node of nodes)
      if (node.selected && explicitSelection.has(node.id))
        resizeIds.add(node.id);
  }
  const needRects =
    selected.length > 1 ||
    selected[0]?.data.object.kind === 'group' ||
    (live && activeGesture);
  const rectangles = needRects ? canvasIndex.rects : [];
  const resizeObjects: ResizeObject[] = needRects
    ? rectangles.filter((rect) => resizeIds.has(rect.id))
    : [];
  const objects = selected.map((node) => node.data.object);
  const object = objects[0];
  const toolbarItems = objects.map((node) => {
    const visual = resolveVisual(
      node,
      board!.layout.objects[node.id],
      legend.catalog,
    );
    return {
      node,
      visual: {
        ...visual,
        widthMode: visual.widthMode ?? 'fixed',
        heightMode: visual.heightMode ?? 'fixed',
        textSize: textSizePixels(visual.textSize),
        textAlign: visual.textAlign ?? (node.kind ? 'left' : 'center'),
        bold: !!visual.bold,
        italic: !!visual.italic,
        underline: !!visual.underline,
      },
    };
  });
  const editSelection = (ids: string[], edit: SelectionEdit) => {
    if (ids.length === 1 && edit.type === 'updateVisual')
      operate({ ...edit, id: ids[0] });
    else if (ids.length) send({ type: 'editSelection', ids, edit });
  };
  const objectTemplate = board?.templates?.find(
    (item) => item.id === object?.templateId,
  );
  useEffect(() => {
    if (object && objects.length === 1 && !selectedEdges.length)
      lastObject.current = object.id;
  }, [object, objects.length, selectedEdges.length]);
  const legendDefinitions = typeEditor
    ? [
        ...legend.catalog.types,
        ...(board?.templates ?? []).map(groupTypeDefinition),
      ]
    : [];
  const activeDefinition = typeEditor
    ? (legendDefinitions.find(
        (definition) => definition.id === typeEditor.id,
      ) ??
      legendDefinitions.find((definition) =>
        typeEditor.names.includes(definition.name),
      ))
    : undefined;
  const editingTemplate = board?.templates?.find(
    (item) => templateKey(item.id) === activeDefinition?.id,
  );
  useEffect(() => {
    if (
      typeEditor &&
      !disabled &&
      (!uiPreferences.showLegend || !activeDefinition)
    )
      closeTypeEditor();
  }, [
    typeEditor,
    disabled,
    uiPreferences.showLegend,
    activeDefinition,
    closeTypeEditor,
  ]);
  const openTypeEditor = (definition: ObjectType) => {
    setTool(undefined);
    setSelectedType(undefined);
    setDropPreview(undefined);
    setSidebarVisible(false);
    if (!uiPreferences.showLegend)
      send({ type: 'setLegendVisibility', visible: true });
    setTypeEditor({
      id: definition.id,
      names: [definition.name],
      session: crypto.randomUUID(),
    });
  };
  const openTemplateEditor = (template: BoardTemplate) =>
    openTypeEditor(groupTypeDefinition(template));
  const showToolbar =
    !typeEditor && !selectionRect && !editing && !tool && !selectedType;
  const activeTab = !selected.length
    ? 'relationships'
    : selectedEdges.length && tabChoice?.key === selectionKey
      ? tabChoice.tab
      : 'objects';
  const tabs = selected.length > 0 && selectedEdges.length > 0 && (
    <SelectionTabs
      active={activeTab}
      objects={!!selected.length}
      relationships={!!selectedEdges.length}
      change={(tab) => setTabChoice({ key: selectionKey, tab })}
    />
  );
  const objectType = legend.catalog.types.find(
    (type) => type.id === object?.typeId,
  );
  const connectors = selectedEdges.map((edge) =>
    canvasIndex.connectorById.get(edge.id)!,
  );
  const connector = connectors[0];
  const imageSelection = (id: string) => {
    const ids = [...selected, ...selectedEdges].map((item) => item.id);
    return ids.includes(id) ? ids : [id];
  };
  const editConnectors = ({ id, ...edit }: PropertyOperation, rev?: number) => {
    if (connectors.length === 1) operate({ ...edit, id }, rev);
    else {
      send(
        { type: 'editSelection', ids: connectors.map((edge) => edge.id), edit },
        rev,
      );
    }
  };
  const copyContext = (mode: 'connections' | 'selection') =>
    send({
      type: 'copyContext',
      ids: [...selected, ...selectedEdges].map((item) => item.id),
      mode,
    });
  const createExport = async (ids: string[], settings: ImageExportOptions) => {
    const expected = revision.current;
    if (!board || pending.current || gesture.current !== undefined)
      throw new Error('Finish the current edit before exporting.');
    const data = await renderExport(
      exportScope(board, legend.catalog, ids),
      settings,
    );
    if (
      expected !== revision.current ||
      pending.current ||
      gesture.current !== undefined
    )
      throw new Error('The board changed during export. Please try again.');
    return data;
  };
  const pasteImage = async (file: File, position: Position) => {
    if (!file.size || file.size > imageAssetLimits.bytes) {
      setError('Paste a non-empty image no larger than 8 MiB.');
      return;
    }
    const expected = revision.current;
    setImageBusy(true);
    try {
      const clipboardBytes = new Uint8Array(await file.arrayBuffer());
      send({ type: 'importImage', position, clipboardBytes }, expected);
    } catch {
      setError('Could not read the clipboard image. Try copying it again.');
    } finally {
      setImageBusy(false);
    }
  };
  const pasteImageLink = async (link: PastedImageLink, position: Position) => {
    const expected = revision.current;
    setImageBusy(true);
    try {
      const probed = await probeImageLinkDimensions(link.url);
      if (revision.current !== expected) return;
      const size = probed ?? link.fallback ?? { width: 320, height: 200 };
      loadedImageLinks.add(link.url);
      operate(
        {
          type: 'addObject',
          node: { id: crypto.randomUUID(), text: '', image: link.url },
          visual: {
            ...defaultVisual(position, 'rectangle'),
            ...initialImageFrame(size.width, size.height, position),
            widthMode: 'fixed',
            heightMode: 'fixed',
          },
        },
        expected,
      );
    } finally {
      setImageBusy(false);
    }
  };
  const copyImage = (ids: string[]) => {
    flushSync(() => setImageBusy(true));
    setError(undefined);
    setImageNotice(undefined);
    const data = createExport(ids, defaultImageExport);
    // Observe capture failures even if clipboard access is unavailable.
    void data.catch(() => undefined);
    void copyPng(data)
      .then(() => setImageNotice('PNG copied to clipboard.'))
      .catch((error: unknown) =>
        setError(error instanceof Error ? error.message : String(error)),
      )
      .finally(() => setImageBusy(false));
  };
  const linkGroup = () => {
    if (!selected.length) return;
    operate({
      type: 'createGroup',
      ids: selected.map((node) => node.id),
      groupId: crypto.randomUUID(),
    });
  };
  const unlinkGroup = () =>
    operate({ type: 'unlinkGroup', ids: selected.map((node) => node.id) });
  const hasLinkedGroup = selected.some(
    (node) =>
      node.data.object.groupId ||
      node.data.object.kind === 'group' ||
      canvasIndex.parentById.has(node.id),
  );
  const remove = () =>
    operate({
      type: 'delete',
      ids: [...selected, ...selectedEdges].map((n) => n.id),
    });
  const duplicate = () => {
    if (!board || !selected.length) return;
    const ids = canvasIndex.selectionIds(selected.map((n) => n.id)),
      included = new Set(ids);
    const internal = canvasIndex.internalEdges(included);
    const idMap = Object.fromEntries(
      [...ids, ...internal.map((e) => e.id)].map((id) => [
        id,
        crypto.randomUUID(),
      ]),
    );
    operate({ type: 'duplicate', ids, idMap });
  };
  const startGesture = (ids?: string[]) => {
    canvasElement.current?.focus({ preventScroll: true });
    gesture.current ??= revision.current;
    if (live && ids?.length) setGestureIds([...new Set(ids)].slice(0, 100));
  };
  const startMoveGesture = (moved: ObjectNode[]) => {
    dragSnapIndex.current = canvasIndex.snapIndex;
    originalDragEdges.current = edges;
    const { movingIds, pinnedRoutes: routes } = prepareMovingRoutes(
      moved,
      edges,
      renderedConnectionRoutes,
      canvasIndex,
    );
    startGesture([...movingIds]);
    pinnedRoutes.current = routes;
    setEdges((current) =>
      current.map((edge) => {
        if (
          edge.data?.visual.bendOrigin === 'automatic' &&
          (movingIds.has(edge.source) || movingIds.has(edge.target))
        ) {
          const visual = { ...edge.data.visual };
          delete visual.bendPoints;
          delete visual.bendOrigin;
          return { ...edge, data: { ...edge.data, visual } };
        }
        const route = pinnedRoutes.current.get(edge.id);
        return route && edge.data
          ? {
              ...edge,
              data: {
                ...edge.data,
                visual: {
                  ...edge.data.visual,
                  bendPoints: compactRoute(route.points).slice(2, -2),
                },
              },
            }
          : edge;
      }),
    );
  };
  const finishMove = (moved: ObjectNode[]) => {
    const expected = gesture.current;
    gesture.current = undefined;
    setGestureIds((current) => (current.length ? [] : current));
    dragSnapIndex.current = undefined;
    if (disabled || !board) return;
    const { items, connectorPositions } = movedGeometry(
      board,
      moved,
      pinnedRoutes.current,
      canvasIndex,
    );
    pinnedRoutes.current = new Map();
    if (items.length)
      operate({ type: 'transform', items, connectorPositions }, expected);
    else setEdges(originalDragEdges.current);
  };
  const handleNodesChange = (changes: NodeChange<ObjectNode>[]) => {
    if (preserveSelection.current || flowStore.getState().userSelectionActive)
      changes = changes.filter((change) => change.type !== 'select');
    const moving = changes.filter(
      (change) =>
        change.type === 'position' &&
        change.position &&
        change.dragging === true,
    );
    if (moving.length && !disabled) {
      const { nodeLookup } = flowStore.getState();
      const rectangles = moving.flatMap((change) => {
        if (change.type !== 'position' || !change.position) return [];
        const node = nodeLookup.get(change.id);
        if (!node || node.hidden) return [];
        return [
          {
            id: node.id,
            x: change.position.x,
            y: change.position.y,
            width: node.measured?.width ?? node.data.visual.width,
            height: node.measured?.height ?? node.data.visual.height,
            kind: node.data.object.kind,
          },
        ];
      });
      const carried = new Set<string>();
      for (const change of moving) {
        if (change.type !== 'position') continue;
        const descendants = canvasIndex.descendantsById.get(change.id);
        if (descendants) for (const id of descendants) carried.add(id);
      }
      const snapIndex =
        dragSnapIndex.current ??
        (dragSnapIndex.current = canvasIndex.snapIndex);
      const snapped = snapDragIndexed(
        rectangles,
        snapIndex,
        flow.getZoom(),
        snapToGrid ? gridWidth : false,
        carried,
      );
      dragPositions.current = new Map(
        rectangles.map((rect) => [
          rect.id,
          { x: rect.x + snapped.offset.x, y: rect.y + snapped.offset.y },
        ]),
      );
      setGuides(snapped.guides);
    }
    const adjusted = changes.map((change) => {
      const preview =
        'id' in change ? resizePreview.current.get(change.id) : undefined;
      if (preview && change.type === 'dimensions')
        return {
          ...change,
          dimensions: { width: preview.width, height: preview.height },
        };
      if (preview && change.type === 'position')
        return { ...change, position: { x: preview.x, y: preview.y } };
      if (change.type !== 'position') return change;
      const position = dragPositions.current.get(change.id);
      return change.dragging !== undefined && position
        ? { ...change, position }
        : change;
    });
    if (board && dragPositions.current.size) {
      const changedPositionIds = new Set<string>();
      for (const change of changes)
        if (change.type === 'position') changedPositionIds.add(change.id);
      for (const [groupId, position] of dragPositions.current) {
        const descendants = canvasIndex.descendantsById.get(groupId);
        if (!descendants) continue;
        const before = board.layout.objects[groupId];
        if (!before) continue;
        for (const entryId of descendants) {
          if (changedPositionIds.has(entryId)) continue;
          const v = board.layout.objects[entryId];
          if (!v) continue;
          adjusted.push({
            type: 'position',
            id: entryId,
            position: {
              x: v.x + position.x - before.x,
              y: v.y + position.y - before.y,
            },
          });
        }
      }
    }
    const groupSelectionChanged =
      adjusted.some((change) => change.type === 'select') &&
      !!clickSelection.current;
    if (groupSelectionChanged) {
      for (const node of nodes)
        adjusted.push({
          type: 'select',
          id: node.id,
          selected: !node.hidden && clickSelection.current!.has(node.id),
        });
    }
    // React Flow reads its selection immediately after this callback to build
    // the drag set. Commit linked selection before it captures those members.
    if (groupSelectionChanged) flushSync(() => onNodesChange(adjusted));
    else onNodesChange(adjusted);
  };
  const finishDrag = (moved: ObjectNode[]) => {
    // React Flow's drag callbacks contain raw pointer positions. Persist the
    // same snapped coordinates used for the preview and final position change.
    const snapped = moved.map((node) => ({
      ...node,
      position: dragPositions.current.get(node.id) ?? node.position,
    }));
    dragPositions.current.clear();
    setGuides([]);
    finishMove(snapped);
  };
  const previewText = (id: string, text?: string) => {
    if (!board) return;
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== id) return node;
        const visual = resolveVisual(
          node.data.object,
          board.layout.objects[id],
          legend.catalog,
        );
        if (
          node.data.object.kind ||
          node.data.object.image ||
          visual.drawing ||
          (visual.widthMode !== 'auto' && visual.heightMode !== 'auto')
        )
          return node;
        if (text !== undefined)
          fitObjectText({ ...node.data.object, text }, visual, legend.catalog);
        return {
          ...node,
          style: { ...node.style, width: visual.width, height: visual.height },
          data: { ...node.data, visual },
        };
      }),
    );
  };
  const actions: Actions = {
    board,
    cull:
      nodes.length + edges.length >= 200 &&
      !inspections &&
      !imageBusy &&
      !exportSelection,
    routeDrafts,
    movingRoutes: pinnedRoutes.current,
    previewRoutes,
    disabled,
    multipleSelected: selected.length > 1,
    editing,
    revision: () => revision.current,
    labelMenu: (id, x, y) =>
      pan.showMenu({
        id,
        ids: [id],
        x: Math.min(x, window.innerWidth - 190),
        y: Math.min(y, window.innerHeight - 130),
        label: true,
      }),
    edit: (id) => {
      if (editing) previewText(editing);
      setEditing(id);
    },
    previewText,
    operate,
    startGesture,
    finishResize: (id, geometry) => {
      const expected = gesture.current;
      gesture.current = undefined;
      setGestureIds((current) => (current.length ? [] : current));
      resizeSnapIndex.current = undefined;
      const snapped = resizePreview.current.get(id) ?? geometry;
      resizePreview.current.delete(id);
      setGuides([]);
      operate({ type: 'transform', items: [{ id, ...snapped }] }, expected);
    },
    resize: (id, params) => {
      if (disabled) return;
      const snapIndex =
        resizeSnapIndex.current ??
        (resizeSnapIndex.current = canvasIndex.snapIndex);
      const snapped = snapResizeIndexed(
        params,
        params.direction,
        snapIndex,
        flow.getZoom(),
        snapToGrid ? gridWidth : false,
        undefined,
        new Set([id]),
      );
      resizePreview.current.set(id, snapped.geometry);
      setGuides(snapped.guides);
    },
    open: (id) => send({ type: 'openFile', id }),
  };
  const toolColours = (shape: Shape) => {
    const fill =
      shape === 'text'
        ? resolveThemeColour({
            token: '--vscode-foreground',
            fallback: '#e4e4e7',
          })
        : (lastSelectedColour.current ?? 'function');
    return {
      ...styledColors(fill),
      ...(shape === 'text' ? { color: fill } : {}),
    };
  };
  const canvasCenter = () => {
    const bounds = canvasElement.current?.getBoundingClientRect();
    return flow.screenToFlowPosition({
      x: bounds ? bounds.left + bounds.width / 2 : window.innerWidth / 2,
      y: bounds ? bounds.top + bounds.height / 2 : window.innerHeight / 2,
    });
  };
  const add = (shape: Shape, position?: { x: number; y: number }) => {
    const center = canvasCenter();
    const visual = newObjectVisual(position ?? center, shape);
    if (!position) {
      visual.x -= visual.width / 2;
      visual.y -= visual.height / 2;
    }
    Object.assign(visual, toolColours(shape));
    operate({
      type: 'addObject',
      node: {
        id: crypto.randomUUID(),
        text: '',
        ...(shape === 'group' ? { kind: shape } : {}),
      },
      visual,
    });
    setTool(undefined);
    setDropPreview(undefined);
  };
  const addType = (type: ObjectType, position?: { x: number; y: number }) => {
    const bounds = canvasElement.current?.getBoundingClientRect();
    if (!bounds) return;
    const center = flow.screenToFlowPosition({
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
    });
    send({
      type: 'addTypedObject',
      typeId: type.id,
      position: position ?? {
        x: center.x - type.style.width / 2,
        y: center.y - type.style.height / 2,
      },
    });
    setTool(undefined);
    setSelectedType(undefined);
    closeTypeEditor();
    setDropPreview(undefined);
  };
  const updateDropPreview = (clientX: number, clientY: number) => {
    if (disabled) return;
    const position = flow.screenToFlowPosition({ x: clientX, y: clientY });
    if (tool === 'pen') return;
    if (tool) {
      setDropPreview({
        position,
        visual: {
          ...newObjectVisual({ x: 0, y: 0 }, tool),
          ...toolColours(tool),
        },
        text: labelForShape(tool),
      });
      return;
    }
    if (draggingType.current || selectedType) {
      const typeId = draggingType.current || selectedType;
      const template = board?.templates?.find(
        (item) => templateKey(item.id) === typeId,
      );
      if (template) {
        const objects = allObjects({ nodes: [template.root] });
        const entries = objects.map((object) => {
          const visual = resolveVisual(
            object,
            template.layout.objects[object.id],
            legend.catalog,
          );
          return {
            position: { x: position.x + visual.x, y: position.y + visual.y },
            visual,
            text: object.id === template.root.id ? template.name : object.text,
          };
        });
        setDropPreview({
          position,
          visual: entries[0].visual,
          text: template.name,
          entries,
        });
        return;
      }
      const type = legend.catalog.types.find((item) => item.id === typeId);
      if (!type) return;
      const shape = type.style.shape;
      setDropPreview({
        position,
        visual: {
          ...styledColors(type.style.fill),
          ...type.style,
          shape,
          x: 0,
          y: 0,
        },
        text: type.name,
        icon: type.icon,
      });
    }
  };
  const addTemplate = (
    template: BoardTemplate,
    position?: { x: number; y: number },
  ) => {
    const bounds = canvasElement.current?.getBoundingClientRect();
    if (!bounds) return;
    const center = flow.screenToFlowPosition({
      x: bounds.left + bounds.width / 2,
      y: bounds.top + bounds.height / 2,
    });
    const visual = template.layout.objects[template.root.id];
    send({
      type: 'placeTemplate',
      templateId: template.id,
      position: position ?? {
        x: center.x - visual.width / 2,
        y: center.y - visual.height / 2,
      },
    });
    setTool(undefined);
    setSelectedType(undefined);
    closeTypeEditor();
    setDropPreview(undefined);
  };
  const updateConnectionPreview = (clientX: number, clientY: number) => {
    const position = flow.screenToFlowPosition({ x: clientX, y: clientY });
    setConnectionPreview((current) =>
      current
        ? {
            ...current,
            position: {
              x: position.x - current.visual.width / 2,
              y: position.y - current.visual.height / 2,
            },
          }
        : undefined,
    );
  };
  const startConnectionPreview = (
    nodeId: string,
    clientX: number,
    clientY: number,
  ) => {
    const source = canvasIndex.nodeById.get(nodeId);
    if (!source || disabled) return;
    const position = flow.screenToFlowPosition({ x: clientX, y: clientY });
    const visual = source.data.visual;
    setConnectionPreview({
      position: {
        x: position.x - visual.width / 2,
        y: position.y - visual.height / 2,
      },
      visual: { ...visual, x: 0, y: 0 },
      text: '',
      icon: visual.icon ?? source.data.definition?.icon,
    });
  };
  useEffect(() => {
    if (!connectionPreview) return;
    const move = (event: PointerEvent) => {
      const position = flow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      setConnectionPreview((current) =>
        current
          ? {
              ...current,
              position: {
                x: position.x - current.visual.width / 2,
                y: position.y - current.visual.height / 2,
              },
            }
          : undefined,
      );
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, [connectionPreview, flow]);
  const addRelationship = (
    source: string,
    target: string,
    sourceSide: Side,
    targetSide: Side,
  ) => {
    if (disabled || !canvasIndex.nodeById.get(source)?.selected) return;
    operate({
      type: 'addConnector',
      edge: {
        id: crypto.randomUUID(),
        source,
        target,
        label: '',
        direction: 'forward',
      },
      visual: {
        routing: 'elbow',
        sourceSide,
        targetSide,
        colourMode: 'source',
      },
    });
  };
  const standaloneHelp = vscode.standalone && (
    <button
      className="toolbar-button standalone-help"
      type="button"
      aria-label="Help"
      title="Help"
      onClick={() => window.dispatchEvent(new Event('bordje-standalone-help'))}
    >
      <ToolbarIcon name="help" />
    </button>
  );

  return (
    <CanvasActionsProvider
      actions={actions}
      bundleConnections={uiPreferences.bundleConnections}
    >
      <main
        onPaste={(event) => {
          const target = event.target as HTMLElement;
          if (
            disabled ||
            customizing ||
            !target.closest('.canvas') ||
            target.closest(
              'input,textarea,select,[contenteditable],[role="dialog"]',
            )
          )
            return;
          event.preventDefault();
          const position = canvasCenter();
          const imageLink = pastedImageLinkDetails(event.clipboardData);
          if (!imageLink) {
            const file = Array.from(event.clipboardData.files).find((file) =>
              file.type.startsWith('image/'),
            );
            if (file) void pasteImage(file, position);
            else send({ type: 'pasteContext', position });
            return;
          }
          void pasteImageLink(imageLink, position);
        }}
        onBlurCapture={() => {
          keyboardSequence.current = undefined;
        }}
        onKeyDownCapture={(e) => {
          if (
            (e.target as HTMLElement).closest(
              'input,textarea,select,[contenteditable]',
            )
          ) {
            keyboardSequence.current = undefined;
            return;
          }
          if (
            disabled ||
            customizing ||
            (e.target as HTMLElement).closest('[role="dialog"]')
          ) {
            keyboardSequence.current = undefined;
            return;
          }
          const selection = selected
            .map((node) => node.id)
            .sort()
            .join(',');
          const sequence = keyboardSequence.current;
          keyboardSequence.current = undefined;
          if (['Control', 'Meta', 'Alt', 'Shift'].includes(e.key)) {
            keyboardSequence.current = sequence;
            return;
          }
          const canvasFocused = !!(e.target as HTMLElement).closest('.canvas');
          const available = bindings.filter(({ action }) => {
            if (/^(sibling|connected)\./.test(action))
              return canvasFocused && selected.length === 1;
            if (/^navigate\./.test(action)) return canvasFocused;
            if (/^selectConnection\./.test(action))
              return (
                canvasFocused &&
                (selected.length === 1 || selectedEdges.length === 1)
              );
            if (/^addToolbar\./.test(action)) return canvasFocused;
            return true;
          });
          const match = matchHotkey(
            available,
            eventStroke(e),
            sequence &&
              Date.now() - sequence.time < 2000 &&
              sequence.selection === selection
              ? sequence.key
              : undefined,
          );
          if (
            (e.target as HTMLElement).closest('button,[role="menu"]') &&
            match.action !== 'cancel'
          )
            return;
          if (match.prefix && !e.repeat) {
            e.preventDefault();
            e.stopPropagation();
            keyboardSequence.current = {
              key: match.prefix,
              time: Date.now(),
              selection,
            };
            return;
          }
          const action = match.action;
          if (!action) {
            if (canvasFocused && showToolbar && !e.repeat) {
              const handle =
                activeTab === 'objects'
                  ? objectToolbarRef.current
                  : relationshipToolbarRef.current;
              if (handle?.handleHotkey(eventStroke(e))) {
                e.preventDefault();
                e.stopPropagation();
              }
            }
            return;
          }
          // Native paste exposes clipboard files and HTML even when the text is empty.
          if (
            action === 'paste' &&
            (e.ctrlKey || e.metaKey) &&
            e.key.toLowerCase() === 'v' &&
            !e.shiftKey &&
            !e.altKey
          )
            return;
          // Let focused controls and native dialogs also handle cancellation.
          if (action !== 'cancel') {
            e.preventDefault();
            e.stopPropagation();
          }
          const [kind, direction] = action.split('.');
          if (kind === 'addToolbar') {
            if (e.repeat) return;
            const slot = Number(direction) - 1;
            const shape = shapeLibrary.toolbar.filter(isShape)[slot];
            if (shape) add(shape);
            return;
          }
          const side = (
            { left: 'left', right: 'right', up: 'top', down: 'bottom' } as const
          )[direction as 'left' | 'right' | 'up' | 'down'];
          if (
            kind === 'sibling' ||
            kind === 'connected' ||
            kind === 'navigate' ||
            kind === 'selectConnection'
          ) {
            if (e.repeat) return;
            if (kind === 'selectConnection') {
              const cycle = connectionCycle.current;
              if (
                selectedEdges.length === 1 &&
                cycle &&
                cycle.side === side &&
                cycle.edgeIds[cycle.index] === selectedEdges[0].id
              ) {
                const index = (cycle.index + 1) % cycle.edgeIds.length;
                cycle.index = index;
                const nextEdgeId = cycle.edgeIds[index];
                setEdges((items) =>
                  items.map((item) => ({
                    ...item,
                    selected: item.id === nextEdgeId,
                  })),
                );
                return;
              }
              if (selected.length === 1) {
                const edgeIds = directionalConnections(
                  nodes,
                  edges,
                  selected[0].id,
                  side,
                );
                if (edgeIds.length) {
                  connectionCycle.current = {
                    anchorId: selected[0].id,
                    side,
                    edgeIds,
                    index: 0,
                  };
                  setNodes((items) =>
                    items.map((item) => ({ ...item, selected: false })),
                  );
                  setEdges((items) =>
                    items.map((item) => ({
                      ...item,
                      selected: item.id === edgeIds[0],
                    })),
                  );
                }
              }
              return;
            }
            connectionCycle.current = undefined;
            const source = selected[0];
            if (kind === 'navigate') {
              const childrenById = new Map<string, string[]>();
              for (const [childId, parentId] of canvasIndex.parentById) {
                const list = childrenById.get(parentId) ?? [];
                list.push(childId);
                childrenById.set(parentId, list);
              }
              const nextId =
                selectedEdges.length === 1 && !selected.length
                  ? navigateFromEdge(nodes, selectedEdges[0], side)
                  : navigateObjects(
                      nodes,
                      edges,
                      canvasIndex.parentById,
                      childrenById,
                      source?.id,
                      side,
                      canvasCenter(),
                    );
              const next = nextId
                ? nodes.find((node) => node.id === nextId)
                : undefined;
              if (next) {
                setNodes((items) =>
                  items.map((item) => ({
                    ...item,
                    selected: item.id === next.id,
                  })),
                );
                setEdges((items) =>
                  items.map((item) => ({ ...item, selected: false })),
                );
                void flow.setCenter(
                  next.position.x + next.data.visual.width / 2,
                  next.position.y + next.data.visual.height / 2,
                  { duration: 200 },
                );
              }
            } else {
              window.dispatchEvent(
                new CustomEvent('bordje-keyboard-create', {
                  detail: {
                    id: source.id,
                    side,
                    sibling: kind === 'sibling',
                  },
                }),
              );
            }
            return;
          }
          connectionCycle.current = undefined;
          if (action === 'copy' || action === 'copySelection') {
            if (action === 'copy' || selected.length || selectedEdges.length)
              copyContext(
                action === 'copySelection' ? 'selection' : 'connections',
              );
          } else if (action === 'paste') {
            send({ type: 'pasteContext', position: canvasCenter() });
          } else if (action === 'toggleGroup') {
            if (selected.length === 1 && hasLinkedGroup) unlinkGroup();
            else linkGroup();
          } else if (action === 'undo' || action === 'redo') {
            vscode.postMessage({ type: action });
          } else if (action === 'duplicate') {
            duplicate();
          } else if (action === 'selectAll') {
            setNodes((ns) => ns.map((n) => ({ ...n, selected: true })));
          } else if (action === 'delete') {
            remove();
          } else if (action === 'editText') {
            if (object && selected.length === 1 && !selectedEdges.length)
              setEditing(object.id);
            else if (
              connector &&
              selectedEdges.length === 1 &&
              !selected.length
            )
              setEditing(connector.id);
          } else if (action === 'cancel') {
            enteredGroup.current = undefined;
            lastClickedGroup.current = undefined;
            setTool(undefined);
            setSelectedType(undefined);
            closeTypeEditor();
            setDropPreview(undefined);
            setMenu(undefined);
          } else if (
            (kind === 'move' || kind === 'moveFast') &&
            selected.length
          ) {
            if (!keyboardNodes.current)
              startMoveGesture(flow.getNodes().filter((node) => node.selected));
            const step = kind === 'moveFast' ? 20 : 5;
            keyboardNodes.current = (
              keyboardNodes.current ?? flow.getNodes()
            ).map((n) =>
              n.selected
                ? {
                    ...n,
                    position: {
                      x:
                        n.position.x +
                        (direction === 'right'
                          ? step
                          : direction === 'left'
                            ? -step
                            : 0),
                      y:
                        n.position.y +
                        (direction === 'down'
                          ? step
                          : direction === 'up'
                            ? -step
                            : 0),
                    },
                  }
                : n,
            );
            const moved = new Map(
              keyboardNodes.current.map((node) => [node.id, node.position]),
            );
            setNodes((current) =>
              current.map((node) =>
                moved.has(node.id)
                  ? { ...node, position: moved.get(node.id)! }
                  : node,
              ),
            );
          }
        }}
        onKeyUpCapture={() => {
          if (keyboardNodes.current) {
            const moved = keyboardNodes.current;
            keyboardNodes.current = undefined;
            finishMove(moved.filter((n) => n.selected));
          }
        }}
      >
        <header className="toolbar" role="toolbar" aria-label="Drawing tools">
          {vscode.standalone && !vscode.account && (
            <div className="standalone-file-actions">
              <button
                className="toolbar-button"
                type="button"
                aria-label="Save board"
                title="Download a copy (Ctrl/Cmd+S)"
                onClick={() =>
                  window.dispatchEvent(new Event('bordje-standalone-save'))
                }
              >
                <ToolbarIcon name="save" />
              </button>
              <button
                className="toolbar-button"
                type="button"
                aria-label="Open board"
                title="Open board"
                onClick={() =>
                  window.dispatchEvent(new Event('bordje-standalone-open'))
                }
              >
                <ToolbarIcon name="folder" />
              </button>
              <button
                className="toolbar-button"
                type="button"
                aria-label="New board"
                title="New board"
                onClick={() =>
                  window.dispatchEvent(new Event('bordje-standalone-new'))
                }
              >
                <ToolbarIcon name="plus" />
              </button>
            </div>
          )}
          <BoardName
            name={board?.name ?? 'Bordje'}
            revision={revision.current}
            disabled={disabled}
            rename={(name, expected) =>
              send({ type: 'renameBoard', name }, expected)
            }
          />
          <DrawingTools
            tool={tool}
            selectActive={!tool && !selectedType}
            disabled={disabled}
            library={shapeLibrary}
            choose={(next) => {
              setTool(next);
              setSelectedType(undefined);
              closeTypeEditor();
              setDropPreview(undefined);
            }}
            add={add}
            snapToGrid={snapToGrid}
            toggleSnap={() => {
              const enabled = !snapToGrid;
              setSnapToGrid(enabled);
              setGuides([]);
              vscode.setState({ ...vscode.getState(), snapToGrid: enabled });
            }}
            importImage={() => {
              setTool(undefined);
              setSelectedType(undefined);
              send({ type: 'importImage', position: canvasCenter() });
            }}
            penColour={penColour}
            setPenColour={setPenColour}
            penWidth={penWidth}
            setPenWidth={setPenWidth}
            actions={{
              undo: (
                <button
                  className="toolbar-button"
                  type="button"
                  disabled={disabled}
                  aria-label="Undo"
                  title="Undo"
                  onClick={() => vscode.postMessage({ type: 'undo' })}
                >
                  <ToolbarIcon name="undo" />
                </button>
              ),
              redo: (
                <button
                  className="toolbar-button"
                  type="button"
                  disabled={disabled}
                  aria-label="Redo"
                  title="Redo"
                  onClick={() => vscode.postMessage({ type: 'redo' })}
                >
                  <ToolbarIcon name="redo" />
                </button>
              ),
              duster: (
                <details className="board-actions">
                  <summary
                    className="toolbar-button"
                    aria-label={
                      selected.length ? 'Clean selection' : 'Clean board'
                    }
                    title="Clean layout: arrange selected objects, or the whole board with no selection. Choose left to right or top to bottom; Undo restores the previous layout."
                  >
                    <ToolbarIcon name="duster" />
                  </summary>
                  <div className="board-actions-menu">
                    <select
                      aria-label="Clean layout direction"
                      disabled={disabled}
                      value=""
                      title="Arrange selected objects, or the whole board with no selection. Replaces manual routes; Undo restores the previous layout."
                      onChange={(event) => {
                        const direction = event.target.value;
                        if (direction === 'right' || direction === 'down')
                          send({
                            type: 'cleanLayout',
                            direction,
                            ids: selected.map((node) => node.id),
                          });
                      }}
                    >
                      <option value="" disabled>
                        {selected.length ? 'Clean selection…' : 'Clean board…'}
                      </option>
                      <option value="right">Left to right</option>
                      <option value="down">Top to bottom</option>
                    </select>
                  </div>
                </details>
              ),
              settings: (
                <button
                  className="toolbar-button"
                  type="button"
                  disabled={!interactive}
                  aria-label="Settings"
                  title="Settings: canvas display, toolbar and hotkeys."
                  onClick={() => setCustomizing('ui')}
                >
                  <ToolbarIcon name="settings" />
                </button>
              ),
              'copy-context': (
                <button
                  className="toolbar-button"
                  type="button"
                  disabled={!interactive}
                  aria-label="Copy context"
                  title={`Copy compact context for AI with direct connections${hotkeys.copy ? ` (${hotkeys.copy})` : ''}. With no selection, copies the whole board.`}
                  onClick={() => copyContext('connections')}
                >
                  <ToolbarIcon name="copy-context" />
                </button>
              ),
              heart: (
                <button
                  className="toolbar-button"
                  type="button"
                  aria-label="Support Bordje"
                  title="Support Bordje development on GitHub Sponsors (opens in your browser)"
                  onClick={() => vscode.postMessage({ type: 'openSupport' })}
                >
                  <ToolbarIcon name="heart" />
                </button>
              ),
              json: (
                <button
                  className="toolbar-button toolbar-json"
                  type="button"
                  aria-label="Open as JSON"
                  title="Open as JSON"
                  onClick={() => vscode.postMessage({ type: 'openJson' })}
                >
                  <ToolbarIcon name="json" />
                </button>
              ),
              legend: (
                <button
                  className="toolbar-button"
                  type="button"
                  disabled={!interactive}
                  aria-pressed={uiPreferences.showLegend}
                  aria-label={
                    uiPreferences.showLegend ? 'Hide Legend' : 'Show Legend'
                  }
                  title={
                    uiPreferences.showLegend ? 'Hide Legend' : 'Show Legend'
                  }
                  onClick={() => {
                    closeTypeEditor();
                    setSelectedType(undefined);
                    setDropPreview(undefined);
                    send({
                      type: 'setLegendVisibility',
                      visible: !uiPreferences.showLegend,
                    });
                  }}
                >
                  <ToolbarIcon name="legend" />
                </button>
              ),
              comment: (
                <>
                  {!fatal && board && (
                    <button
                      className="toolbar-button board-comment-toggle"
                      type="button"
                      ref={boardCommentToggle}
                      aria-label="Board comment"
                      title={
                        sidebarVisible
                          ? 'Close board comment'
                          : 'Open board comment'
                      }
                      aria-expanded={sidebarVisible}
                      aria-controls="right-sidebar"
                      onClick={() => {
                        closeTypeEditor();
                        setSidebarVisible((value) => !value);
                      }}
                    >
                      <ToolbarIcon name="comment" />
                    </button>
                  )}
                  {standaloneHelp}
                </>
              ),
            }}
          />
          {vscode.standalone &&
            !shapeLibrary.toolbar.includes('comment') &&
            standaloneHelp}
        </header>
        {customizing && (
          <SettingsDialog
            disabled={!interactive}
            hostError={error}
            send={send}
            initialTab={customizing}
            close={() => setCustomizing(undefined)}
            hotkeys={
              <HotkeySettingsEditor hotkeys={hotkeys} disabled={!interactive} />
            }
            grid={
              <GridSettingsEditor width={gridWidth} disabled={!interactive} />
            }
            appearance={
              <UiSettingsEditor
                preferences={uiPreferences}
                disabled={!interactive}
              />
            }
          />
        )}
        {warning && (
          <WarningBar
            key={warning}
            message={warning}
            onClose={!fatal && error ? () => setError(undefined) : undefined}
          />
        )}
        <div className="workspace">
          {!fatal && board && uiPreferences.showLegend && (
            <Legend
              board={board}
              legend={legend}
              disabled={disabled}
              selectedType={selectedType}
              choose={(definition) => {
                setTool(undefined);
                setSelectedType(definition?.id);
                setDropPreview(undefined);
                closeTypeEditor();
              }}
              remove={(entries) =>
                send({
                  type: 'removeLegendEntries',
                  legendRevision: legend.revision,
                  entries,
                })
              }
              edit={openTypeEditor}
              create={() => {
                setTool(undefined);
                setSelectedType(undefined);
                setDropPreview(undefined);
                closeTypeEditor();
                send({
                  type: 'createLegendType',
                  legendRevision: legend.revision,
                  sourceId: lastObject.current,
                });
              }}
              add={(definition) => {
                const template = board.templates?.find(
                  (item) => templateKey(item.id) === definition.id,
                );
                if (template) addTemplate(template);
                else addType(definition);
              }}
              organize={organizeLegend}
              hide={() => {
                closeTypeEditor();
                setSelectedType(undefined);
                setDropPreview(undefined);
                send({ type: 'setLegendVisibility', visible: false });
              }}
              open={() => vscode.postMessage({ type: 'openLegend' })}
              copy={() => send({ type: 'copyLegend' })}
              paste={() =>
                send({ type: 'pasteLegend', legendRevision: legend.revision })
              }
            />
          )}
          {board &&
            typeEditor &&
            activeDefinition &&
            uiPreferences.showLegend &&
            !fatal && (
              <FloatingTypeEditor
                key={typeEditor.session}
                definition={activeDefinition}
                template={editingTemplate}
                names={legendDefinitions
                  .filter((type) => type !== activeDefinition)
                  .map((type) => type.name)}
                legendRevision={legend.revision}
                disabled={disabled || !!legend.error}
                send={send}
                close={closeTypeEditor}
                addToGroup={() => {
                  const rows = groupLegendEntries(
                    legendRows(board, legend.catalog),
                    new Set<LegendEntry>([
                      editingTemplate
                        ? `template:${editingTemplate.id}`
                        : `type:${activeDefinition.id}`,
                    ]),
                  );
                  if (rows) organizeLegend(rows);
                }}
                trackName={(name) =>
                  setTypeEditor(
                    (current) =>
                      current && {
                        ...current,
                        names: [...new Set([...current.names, name])],
                      },
                  )
                }
              />
            )}
          <div
            ref={canvasElement}
            className={`canvas ${tool || selectedType ? 'drawing' : ''}`}
            tabIndex={0}
            aria-label="Canvas"
            onPointerDownCapture={(e) => {
              if (
                e.button === 0 &&
                !disabled &&
                ((tool && tool !== 'pen') || selectedType)
              )
                e.stopPropagation();
            }}
            onClickCapture={(e) => {
              if (e.button !== 0 || disabled) return;
              const type = legend.catalog.types.find(
                (item) => item.id === selectedType,
              );
              const template = board?.templates?.find(
                (item) => templateKey(item.id) === selectedType,
              );
              if (!template && !type && (!tool || tool === 'pen')) return;
              e.stopPropagation();
              e.preventDefault();
              setMenu(undefined);
              closeTypeEditor();
              const position = flow.screenToFlowPosition({
                x: e.clientX,
                y: e.clientY,
              });
              if (template) addTemplate(template, position);
              else if (type) addType(type, position);
              else if (tool && tool !== 'pen') add(tool, position);
            }}
            onKeyDown={(e) => {
              if (
                e.target === e.currentTarget &&
                e.key === 'Enter' &&
                !disabled
              ) {
                if (tool && tool !== 'pen') add(tool);
                else {
                  const template = board?.templates?.find(
                    (item) => templateKey(item.id) === selectedType,
                  );
                  if (template) {
                    addTemplate(template);
                    return;
                  }
                  const type = legend.catalog.types.find(
                    (item) => item.id === selectedType,
                  );
                  if (type) addType(type);
                }
              }
            }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(typeDragMime)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                const typeId = e.dataTransfer.getData(typeDragMime);
                draggingType.current = typeId;
                updateDropPreview(e.clientX, e.clientY);
              } else if (hasFileDrop(e.dataTransfer)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'link';
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              draggingType.current = false;
              setDropPreview(undefined);
              if (disabled) return;
              try {
                if (e.dataTransfer.types.includes(typeDragMime)) {
                  const typeId = e.dataTransfer.getData(typeDragMime);
                  const template = board?.templates?.find(
                    (item) => templateKey(item.id) === typeId,
                  );
                  if (template) {
                    addTemplate(
                      template,
                      flow.screenToFlowPosition({
                        x: e.clientX,
                        y: e.clientY,
                      }),
                    );
                    return;
                  }
                  if (!legend.catalog.types.some((type) => type.id === typeId))
                    throw new Error(
                      'This type is missing from the project legend.',
                    );
                  send({
                    type: 'addTypedObject',
                    typeId,
                    position: flow.screenToFlowPosition({
                      x: e.clientX,
                      y: e.clientY,
                    }),
                  });
                  setTool(undefined);
                  setSelectedType(undefined);
                  closeTypeEditor();
                  return;
                }
                send({
                  type: 'dropFiles',
                  uris: droppedUris(e.dataTransfer),
                  position: flow.screenToFlowPosition({
                    x: e.clientX,
                    y: e.clientY,
                  }),
                });
              } catch (err) {
                setError(err instanceof Error ? err.message : String(err));
              }
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return;
              draggingType.current = false;
              setDropPreview(undefined);
            }}
            onPointerMove={(e) => {
              if (tool || selectedType) updateDropPreview(e.clientX, e.clientY);
              else if (connectionPreview)
                updateConnectionPreview(e.clientX, e.clientY);
            }}
            onPointerLeave={() => {
              if (!draggingType.current && !connectionPreview)
                setDropPreview(undefined);
            }}
          >
            <CanvasFlow
              {...pan.handlers}
              onPointerDownCapture={(event) => {
                if (pan.start(event)) return;
                const target = event.target as HTMLElement;
                if (
                  target.closest(
                    'button, input, textarea, .react-flow__handle, .selection-resizer, .react-flow__resize-control',
                  )
                )
                  return;
                const id = target
                  .closest('.react-flow__node')
                  ?.getAttribute('data-id');
                clickSelection.current = undefined;
                const explicitIds = new Set(
                  event.shiftKey ? explicitSelection : [],
                );
                if (id) explicitIds.add(id);
                if (!id || !board) {
                  updateExplicitSelection(explicitIds);
                  lastClickedGroup.current = undefined;
                  enteredGroup.current = undefined;
                  return;
                }
                const object = canvasIndex.objectById.get(id);
                if (!object) return;
                const containingGroups = (
                  canvasIndex.ancestorsById.get(id) ?? []
                ).filter(
                  (ancestorId) =>
                    canvasIndex.objectById.get(ancestorId)?.kind === 'group',
                );
                // Canvas frames target the object under the pointer. Only
                // legacy linked groups retain their member-selection cycle.
                const groupKey = object.groupId;
                const repeat =
                  !event.shiftKey &&
                  !!groupKey &&
                  lastClickedGroup.current === groupKey;
                if (groupKey && (enteredGroup.current === groupKey || repeat))
                  enteredGroup.current = groupKey;
                else enteredGroup.current = undefined;
                const individual =
                  !!groupKey && enteredGroup.current === groupKey;
                updateExplicitSelection(explicitIds);
                const ids =
                  object.kind === 'group'
                    ? canvasIndex.selectionIds([id])
                    : individual
                      ? [id]
                      : canvasIndex.linkedSelectionIds([id]);
                const grouped =
                  containingGroups.length > 0 ||
                  !!object.groupId ||
                  object.kind === 'group';
                if (grouped) {
                  clickSelection.current = new Set(
                    event.shiftKey
                      ? ids.every(
                          (memberId) =>
                            canvasIndex.nodeById.get(memberId)?.selected,
                        )
                        ? nodes
                            .filter((n) => n.selected && !ids.includes(n.id))
                            .map((n) => n.id)
                        : [
                            ...nodes.filter((n) => n.selected).map((n) => n.id),
                            ...ids,
                          ]
                      : ids,
                  );
                  // A selected frame also marks its descendants selected.
                  // Resolve a direct member target before React Flow captures
                  // those inherited selections for a drag.
                  if (
                    !event.shiftKey &&
                    containingGroups.some(
                      (groupId) => canvasIndex.nodeById.get(groupId)?.selected,
                    )
                  )
                    flushSync(() =>
                      setNodes((current) =>
                        current.map((n) => ({
                          ...n,
                          selected: clickSelection.current!.has(n.id),
                        })),
                      ),
                    );
                  lastClickedGroup.current = groupKey;
                } else {
                  lastClickedGroup.current = undefined;
                  enteredGroup.current = undefined;
                }
              }}
              nodes={highlightedNodes}
              elevateNodesOnSelect={false}
              elevateEdgesOnSelect={false}
              edges={highlightedEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={handleNodesChange}
              onEdgesChange={(changes) =>
                onEdgesChange(
                  preserveSelection.current ||
                    flowStore.getState().userSelectionActive
                    ? changes.filter((change) => change.type !== 'select')
                    : changes,
                )
              }
              defaultViewport={initial.viewport}
              minZoom={0.1}
              maxZoom={3}
              connectionMode={ConnectionMode.Loose}
              connectionLineType={ConnectionLineType.SmoothStep}
              connectionLineComponent={ConnectionLine}
              connectOnClick={false}
              deleteKeyCode={null}
              disableKeyboardA11y
              nodesDraggable={!disabled && !editing && !tool && !selectedType}
              nodesConnectable={!disabled}
              elementsSelectable={!fatal}
              selectionOnDrag
              panOnDrag={[1, 2]}
              selectionMode={SelectionMode.Partial}
              multiSelectionKeyCode="Shift"
              panActivationKeyCode="Space"
              zoomOnDoubleClick={false}
              onPaneClick={() => {
                setMenu(undefined);
                if (typeEditor) {
                  // Keep the previous selection when leaving type editing.
                  preserveSelection.current = true;
                  queueMicrotask(() => {
                    preserveSelection.current = false;
                  });
                  closeTypeEditor();
                }
              }}
              onNodeClick={(_, node) => {
                clearHighlight(node.id);
                closeTypeEditor();
                if (clickSelection.current)
                  setNodes((current) =>
                    current.map((n) => ({
                      ...n,
                      selected: clickSelection.current!.has(n.id),
                    })),
                  );
              }}
              onEdgeClick={(_, edge) => {
                clearHighlight(edge.id);
                closeTypeEditor();
              }}
              onEdgeDoubleClick={(_, edge) => {
                if (!disabled) setEditing(edge.id);
              }}
              onNodeDragStart={(_, node, moved) => {
                clearHighlight(node.id);
                startMoveGesture([node, ...moved]);
              }}
              onSelectionDragStart={(_, moved) => {
                startMoveGesture(moved);
              }}
              onSelectionDragStop={(_, moved) => finishDrag(moved)}
              onNodeDragStop={(_, __, moved) => finishDrag(moved)}
              onConnectStart={(event, params) => {
                const point =
                  'changedTouches' in event ? event.changedTouches[0] : event;
                const sourceSide = params.handleId;
                if (
                  point &&
                  params.nodeId &&
                  sourceSide &&
                  sides.some((side) => side === sourceSide)
                )
                  startConnectionPreview(
                    params.nodeId,
                    point.clientX,
                    point.clientY,
                  );
              }}
              isValidConnection={(connection) => {
                const target = canvasIndex.nodeById.get(connection.target);
                return (
                  !target ||
                  !containsConnectionSource(target, connection.source)
                );
              }}
              onConnect={(c) => {
                setConnectionPreview(undefined);
                if (!c.source || !c.target) return;
                addRelationship(
                  c.source,
                  c.target,
                  (c.sourceHandle ?? 'right') as Side,
                  (c.targetHandle ?? 'left') as Side,
                );
              }}
              onConnectEnd={(event, state) => {
                setConnectionPreview(undefined);
                if (disabled || !state.fromHandle) return;
                if (state.toHandle && state.toNode) {
                  const targetNode = canvasIndex.nodeById.get(state.toNode.id);
                  if (
                    targetNode &&
                    !containsConnectionSource(
                      targetNode,
                      state.fromHandle.nodeId,
                    )
                  )
                    return;
                }
                const point =
                  'changedTouches' in event ? event.changedTouches[0] : event;
                if (!point) return;
                const target = connectionTarget(
                  { x: point.clientX, y: point.clientY },
                  (id) => canvasIndex.nodeById.get(id),
                  state.fromHandle.nodeId,
                );
                const sourceSide = state.fromHandle.id;
                if (!sourceSide || !sides.some((side) => side === sourceSide))
                  return;
                if (!target) {
                  const source = canvasIndex.nodeById.get(
                    state.fromHandle.nodeId,
                  );
                  if (!source) return;
                  const position = flow.screenToFlowPosition({
                    x: point.clientX,
                    y: point.clientY,
                  });
                  const width = source.data.visual.width;
                  const height = source.data.visual.height;
                  const newId = crypto.randomUUID();
                  operate({
                    type: 'addLinkedObject',
                    node: {
                      id: newId,
                      text: '',
                      ...(source.data.object.typeId
                        ? { typeId: source.data.object.typeId }
                        : {}),
                      ...(source.data.object.kind
                        ? { kind: source.data.object.kind }
                        : {}),
                      ...(source.data.object.objectType
                        ? { objectType: source.data.object.objectType }
                        : {}),
                    },
                    visual: source.data.object.typeId
                      ? {
                          ...position,
                          x: position.x - width / 2,
                          y: position.y - height / 2,
                          width,
                          height,
                        }
                      : {
                          ...newObjectVisual(
                            {
                              x: position.x - width / 2,
                              y: position.y - height / 2,
                            },
                            source.data.visual.shape,
                          ),
                          width,
                          height,
                          fill: source.data.visual.fill,
                          border: source.data.visual.border,
                          color: source.data.visual.color,
                        },
                    edge: {
                      id: crypto.randomUUID(),
                      source: state.fromHandle.nodeId,
                      target: newId,
                      label: '',
                      direction: 'forward',
                    },
                    connectorVisual: {
                      routing: 'elbow',
                      sourceSide: sourceSide as Side,
                      targetSide: oppositeSide(sourceSide as Side),
                      colourMode: 'source',
                    },
                  });
                  return;
                }
                addRelationship(
                  state.fromHandle.nodeId,
                  target.id,
                  sourceSide as Side,
                  target.side,
                );
              }}
              onEdgeContextMenu={(e, edge) => {
                e.preventDefault();
                pan.showMenu({
                  id: edge.id,
                  ids: selectedEdges.some((item) => item.id === edge.id)
                    ? selectedEdges.map((item) => item.id)
                    : [edge.id],
                  x: Math.min(e.clientX, window.innerWidth - 190),
                  y: Math.max(8, Math.min(e.clientY, window.innerHeight - 200)),
                });
              }}
              onNodeContextMenu={(e, n) => {
                e.preventDefault();
                pan.showMenu({
                  id: n.id,
                  ids: selected.some((item) => item.id === n.id)
                    ? selected.map((item) => item.id)
                    : [n.id],
                  x: Math.min(e.clientX, window.innerWidth - 190),
                  y: Math.max(8, Math.min(e.clientY, window.innerHeight - 320)),
                });
              }}
              onMoveEnd={(_, viewport) =>
                vscode.setState({
                  ...vscode.getState(),
                  viewport,
                  selected: flow
                    .getNodes()
                    .filter((n) => n.selected)
                    .map((n) => n.id),
                })
              }
            >
              {live && (
                <Presence
                  readOnly={readOnly}
                  selection={selectionKey}
                  geometryLocks={gestureIds}
                  onPeerLocks={setPeerLockedIds}
                  editing={
                    editing
                      ? (board?.layout.connectors[editing]
                          ? 'label:'
                          : 'text:') + editing
                      : undefined
                  }
                  preview={
                    gesture.current === undefined
                      ? []
                      : rectangles
                          .filter(
                            (rect) =>
                              resizeIds.has(rect.id) ||
                              dragPositions.current.has(rect.id),
                          )
                          .slice(0, 100)
                  }
                />
              )}
              {/* Keep dot centers at multiples of the board grid width. */}
              <Background
                gap={gridWidth}
                size={1}
                offset={(1 - gridWidth) / 2}
              />
              <ViewportPortal>
                {(selected.length > 1 || object?.kind === 'group') &&
                  !disabled &&
                  !editing &&
                  !tool &&
                  !selected.some((node) => lockedGeometryIds.has(node.id)) && (
                    <SelectionResizer
                      grid={snapToGrid ? gridWidth : false}
                      selected={rectangles.filter((rect) =>
                        selectedIds.has(rect.id),
                      )}
                      objects={resizeObjects}
                      snapIndex={canvasIndex.snapIndex}
                      excludedIds={resizeIds}
                      start={() => startGesture([...resizeIds])}
                      preview={(items, nextGuides) => {
                        const geometries = new Map(
                          items.map((item) => [item.id, item]),
                        );
                        setNodes((current) =>
                          current.map((node) => {
                            const rect = geometries.get(node.id);
                            return rect
                              ? {
                                  ...node,
                                  position: { x: rect.x, y: rect.y },
                                  style: {
                                    ...node.style,
                                    width: rect.width,
                                    height: rect.height,
                                  },
                                }
                              : node;
                          }),
                        );
                        setGuides(nextGuides);
                      }}
                      finish={(items) => {
                        const expected = gesture.current;
                        gesture.current = undefined;
                        setGestureIds((current) =>
                          current.length ? [] : current,
                        );
                        setGuides([]);
                        if (
                          items.some((item) => {
                            const original = board?.layout.objects[item.id];
                            return (
                              original &&
                              (item.x !== original.x ||
                                item.y !== original.y ||
                                item.width !== original.width ||
                                item.height !== original.height)
                            );
                          })
                        )
                          operate({ type: 'transform', items }, expected);
                      }}
                      cancel={() => {
                        gesture.current = undefined;
                        setGestureIds((current) =>
                          current.length ? [] : current,
                        );
                        setGuides([]);
                        if (board)
                          setNodes((current) =>
                            graph(
                              board,
                              current
                                .filter((node) => node.data.missing)
                                .map((node) => node.id),
                              legend.catalog,
                            ).nodes.map((node) => ({
                              ...node,
                              selected: selectedIds.has(node.id),
                            })),
                          );
                      }}
                    />
                  )}
                {dropPreview && <DropPreview data={dropPreview} />}
                {connectionPreview && (
                  <ConnectionDragPreview data={connectionPreview} />
                )}
                <AlignmentGuides guides={guides} />
              </ViewportPortal>
              <Controls
                showInteractive={false}
                fitViewOptions={fitViewOptions}
              />
            </CanvasFlow>
            {object && showToolbar && activeTab === 'objects' && (
              <ObjectToolbar
                hotkeyRef={objectToolbarRef}
                returnFocus={returnCanvasFocus}
                linkGroup={linkGroup}
                unlinkGroup={hasLinkedGroup ? unlinkGroup : undefined}
                key={selectionKey}
                tabs={tabs}
                items={toolbarItems}
                edit={editSelection}
                definition={objectType}
                template={objectTemplate}
                templates={board?.templates}
                legend={legend}
                disabled={disabled}
                send={send}
                error={error}
                editType={() => {
                  if (objectTemplate) openTemplateEditor(objectTemplate);
                  else if (objectType) openTypeEditor(objectType);
                }}
              >
                {objects.length === 1 && (
                  <ObjectComment
                    id={object.id}
                    comment={object.comment ?? ''}
                    readOnly={readOnly}
                    onClose={returnCanvasFocus}
                    selected
                  />
                )}
              </ObjectToolbar>
            )}
            {connector && showToolbar && activeTab === 'relationships' && (
              <RelationshipToolbar
                hotkeyRef={relationshipToolbarRef}
                returnFocus={returnCanvasFocus}
                key={selectionKey}
                tabs={tabs}
                items={selectedEdges.map((edge, index) => ({
                  visual: edge.data!.visual,
                  connector: connectors[index],
                }))}
                connector={connector}
                visual={selectedEdges[0].data!.visual}
                disabled={disabled}
                update={(changes) =>
                  editConnectors({
                    type: 'updateConnectorVisual',
                    id: connector.id,
                    changes,
                  })
                }
                swap={() =>
                  editConnectors({
                    type: 'invertConnector',
                    id: connector.id,
                  })
                }
              />
            )}
            {tool === 'pen' && !disabled && (
              <PenOverlay
                colour={penColour}
                strokeWidth={penWidth}
                revision={() => revision.current}
                complete={(visual, expected) =>
                  operate(
                    {
                      type: 'addObject',
                      node: { id: crypto.randomUUID(), text: '' },
                      visual,
                    },
                    expected,
                  )
                }
              />
            )}
            {!board?.nodes.length && !fatal && (
              <div className="empty-state">
                Choose a drawing tool, then click the canvas.
                <br />
                Drag to select · Space + drag to pan · Scroll to zoom
              </div>
            )}
          </div>
          {!fatal && board && aiEdit && (
            <AiChanges
              edit={aiEdit}
              undoDisabled={
                disabled || revision.current !== aiEdit.resultingRevision
              }
              undo={() => send({ type: 'undoAiEdit', editId: aiEdit.id })}
              dismiss={() => {
                vscode.postMessage({
                  type: 'dismissAiEdit',
                  editId: aiEdit.id,
                });
                setAiEdit(undefined);
                setAiHighlights(new Map());
              }}
            />
          )}
          {!fatal && board && sidebarVisible && (
            <BoardCommentSidebar
              width={sidebarWidth}
              setWidth={setSidebarWidth}
              close={closeSidebar}
              comment={board.comment ?? ''}
            />
          )}
        </div>
        {imageNotice && (
          <div className="image-copy-notice" role="status">
            {imageNotice}
          </div>
        )}
        {exportSelection && board && (
          <ImageExportDialog
            selection={exportSelection}
            describe={(ids, settings) => {
              const plan = planImageExport(
                exportScope(board, legend.catalog, ids).bounds,
                settings.scale,
              );
              return `${plan.width} × ${plan.height} px${plan.scale < settings.scale ? ' (limited to fit image size)' : ''}`;
            }}
            submit={async (ids, settings) => {
              const expected = revision.current;
              const data = await createExport(ids, settings);
              send(
                { type: 'exportImage', format: settings.format, data },
                expected,
              );
            }}
            close={() => setExportSelection(undefined)}
          />
        )}
        {menu && board && !disabled && (
          <CanvasContextMenu
            menu={menu}
            board={board}
            selectedEdges={selectedEdges}
            close={() => setMenu(undefined)}
            send={send}
            operate={operate}
            setEditing={setEditing}
            setSelectionText={setSelectionText}
            copyImage={() => copyImage(imageSelection(menu.id))}
            exportImage={() => setExportSelection(imageSelection(menu.id))}
          />
        )}
        {selectionText && !disabled && (
          <SelectionTextEditor
            selectionText={selectionText}
            setSelectionText={setSelectionText}
            commit={(text) =>
              editSelection(selectionText.ids, {
                type: 'updateObject',
                changes: { text },
              })
            }
          />
        )}
      </main>
    </CanvasActionsProvider>
  );
}

// React Flow publishes each changed gesture handler to every store subscriber.
// Forward events to the latest committed props without replacing those handlers.
type FlowProps = ReactFlowProps<ObjectNode, ConnectorEdge>;
type FlowEvents = Required<
  Pick<
    FlowProps,
    | 'onMove'
    | 'onMoveEnd'
    | 'onConnect'
    | 'onConnectStart'
    | 'onConnectEnd'
    | 'isValidConnection'
    | 'onNodesChange'
    | 'onEdgesChange'
    | 'onNodeDragStart'
    | 'onNodeDragStop'
    | 'onSelectionDragStart'
    | 'onSelectionDragStop'
    | 'onNodeClick'
    | 'onEdgeClick'
    | 'onEdgeDoubleClick'
    | 'onNodeContextMenu'
    | 'onEdgeContextMenu'
  >
>;
function CanvasFlow(props: FlowProps & FlowEvents) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  }, [props]);
  const handlers = useMemo<FlowEvents>(
    () => ({
      onMove: (...args) => latest.current.onMove(...args),
      onMoveEnd: (...args) => latest.current.onMoveEnd(...args),
      onConnect: (...args) => latest.current.onConnect(...args),
      onConnectStart: (...args) => latest.current.onConnectStart(...args),
      onConnectEnd: (...args) => latest.current.onConnectEnd(...args),
      isValidConnection: (...args) => latest.current.isValidConnection(...args),
      onNodesChange: (...args) => latest.current.onNodesChange(...args),
      onEdgesChange: (...args) => latest.current.onEdgesChange(...args),
      onNodeDragStart: (...args) => latest.current.onNodeDragStart(...args),
      onNodeDragStop: (...args) => latest.current.onNodeDragStop(...args),
      onSelectionDragStart: (...args) =>
        latest.current.onSelectionDragStart(...args),
      onSelectionDragStop: (...args) =>
        latest.current.onSelectionDragStop(...args),
      onNodeClick: (...args) => latest.current.onNodeClick(...args),
      onEdgeClick: (...args) => latest.current.onEdgeClick(...args),
      onEdgeDoubleClick: (...args) => latest.current.onEdgeDoubleClick(...args),
      onNodeContextMenu: (...args) => latest.current.onNodeContextMenu(...args),
      onEdgeContextMenu: (...args) => latest.current.onEdgeContextMenu(...args),
    }),
    [],
  );
  return <ReactFlow<ObjectNode, ConnectorEdge> {...props} {...handlers} />;
}
