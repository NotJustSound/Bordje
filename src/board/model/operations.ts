import { resolveVisual } from '../legend/types';
import { fitObjectText } from '../layout/auto-size';
import {
  refreshGeometryRoutes,
  respaceHuggingObjects,
} from '../layout/hugging-resize';
import { resolveGroupTypes } from '../legend/templates';
import {
  type Side,
  type CanvasObject,
  connectorMarker,
  type Board,
  type Operation,
  allObjects,
  linkedSelectionIds,
  selectionIds,
  orderedObjects,
} from './document';
import { defaultVisual, siblingPosition, hugsSide } from './visual';
import {
  invariant,
  isId,
  validateBoard,
  validateOperation,
} from './validation';
import { nestObjects } from './frame-membership';

/** Close interior holes using the original adjacency, confined to each owner. */
function closeDeletedHuggingGaps(
  board: Board,
  previous: Board,
  removed: ReadonlySet<string>,
): void {
  const visit = (siblings: CanvasObject[], parent?: CanvasObject): void => {
    if (parent && removed.has(parent.id)) return;
    for (const child of siblings)
      if (child.entries) visit(child.entries, child);
    const candidates = siblings.filter(
      (n) => !previous.layout.objects[n.id].drawing,
    );
    for (const axis of ['x', 'y'] as const) {
      const size = axis === 'x' ? 'width' : 'height';
      const forward = axis === 'x' ? 'right' : 'bottom';
      const backward = axis === 'x' ? 'left' : 'top';
      const walk = (start: CanvasObject, side: Side): CanvasObject[] => {
        const found = new Set([start.id]);
        const pending = [start];
        for (const source of pending)
          for (const target of candidates)
            if (
              !found.has(target.id) &&
              hugsSide(
                previous.layout.objects[source.id],
                previous.layout.objects[target.id],
                side,
              )
            ) {
              found.add(target.id);
              pending.push(target);
            }
        return pending.slice(1);
      };
      const affected = new Set<string>();
      for (const deleted of candidates.filter((n) => removed.has(n.id))) {
        const before = walk(deleted, backward);
        const after = walk(deleted, forward);
        if (
          !before.some((n) => !removed.has(n.id)) ||
          !after.some((n) => !removed.has(n.id))
        )
          continue;
        for (const n of [deleted, ...before, ...after]) affected.add(n.id);
        const amount = previous.layout.objects[deleted.id][size];
        for (const n of after) {
          if (removed.has(n.id)) continue;
          for (const entry of [n, ...allObjects({ nodes: n.entries ?? [] })])
            if (!removed.has(entry.id))
              board.layout.objects[entry.id][axis] -= amount;
        }
      }
      if (!parent || parent.kind !== 'group') continue;
      const oldFrame = previous.layout.objects[parent.id];
      const frame = board.layout.objects[parent.id];
      const surviving = siblings.filter((n) => !removed.has(n.id));
      if (!surviving.length) continue;
      // Shrinking a tightly fitted child can also release its ancestor's edge.
      for (const n of surviving)
        if (
          board.layout.objects[n.id][size] < previous.layout.objects[n.id][size]
        )
          affected.add(n.id);
      if (!affected.size) continue;
      const oldBounds = [...affected].map((id) => previous.layout.objects[id]);
      const start = Math.min(...oldBounds.map((v) => v[axis]));
      const end = Math.max(...oldBounds.map((v) => v[axis] + v[size]));
      if (
        Math.abs(start - oldFrame[axis] - 20) > 2 ||
        Math.abs(end + 20 - oldFrame[axis] - oldFrame[size]) > 2
      )
        continue;
      const newEnd = Math.max(
        ...[...affected]
          .filter((id) => !removed.has(id))
          .map((id) => {
            const v = board.layout.objects[id];
            return v[axis] + v[size];
          }),
      );
      const proposed = oldFrame[size] - (end - newEnd);
      if (
        proposed >= 40 &&
        proposed < frame[size] &&
        allObjects({ nodes: surviving })
          .filter((n) => !removed.has(n.id))
          .every((n) => {
            const v = board.layout.objects[n.id];
            return (
              v[axis] >= frame[axis] &&
              v[axis] + v[size] + 20 <= frame[axis] + proposed + 2
            );
          })
      )
        frame[size] = proposed;
    }
  };
  visit(previous.nodes);
}

export function applyOperation(current: Board, operation: Operation): Board {
  validateOperation(operation);
  const board = workingBoard(current);
  mutate(board, current, operation);
  return finish(board, current, operation);
}

/** Distinct property targets cannot mask an invalid intermediate value.
 * Structural edits and explicit geometry need the preceding layout as input.
 */
function independent(current: Board, operation: Operation): boolean {
  switch (operation.type) {
    case 'updateObject':
    case 'updateConnector':
    case 'updateConnectorVisual':
    case 'invertConnector':
      return true;
    case 'updateVisual':
      return !['x', 'y', 'width', 'height', 'shape'].some(
        (key) => key in operation.changes,
      );
    case 'setType': {
      const before = current.layout.objects[operation.id];
      const after = operation.visual;
      return (
        !!before &&
        !operation.kind &&
        after.shape !== 'group' &&
        before.x === after.x &&
        before.y === after.y &&
        before.width === after.width &&
        before.height === after.height
      );
    }
    default:
      return false;
  }
}

export function applyOperations(
  current: Board,
  operations: readonly Operation[],
): Board {
  if (operations.length < 2 || current.templates?.length)
    return operations.reduce(applyOperation, current);
  const targets = new Set<string>();
  for (const operation of operations) {
    validateOperation(operation);
    if (
      !('id' in operation) ||
      targets.has(operation.id) ||
      !independent(current, operation)
    )
      return operations.reduce(applyOperation, current);
    targets.add(operation.id);
  }
  const board = workingBoard(current);
  // Imported boards may still need fitting. A later text edit could otherwise
  // hide growth (and sibling movement) caused by the first operation.
  mutate(board, current, operations[0]);
  for (const node of board.nodes)
    if (targets.has(node.id) && fitChangedSize(board, node))
      return operations.reduce(applyOperation, current);
  for (let i = 1; i < operations.length; i++)
    mutate(board, current, operations[i]);
  // All compatible operations have the same default nesting and routing rules.
  return finish(board, current, operations[0], operations);
}

function workingBoard(current: Board): Board {
  const board = structuredClone(resolveGroupTypes(current));
  board.nodes = allObjects(board).map((node) => {
    const flat = { ...node };
    delete flat.entries;
    return flat;
  });
  return board;
}

function mutate(board: Board, current: Board, operation: Operation): void {
  const node =
    'id' in operation
      ? board.nodes.find((n) => n.id === operation.id)
      : undefined;
  const edge =
    'id' in operation
      ? board.edges.find((e) => e.id === operation.id)
      : undefined;
  if (node?.templateId) {
    invariant(
      operation.type !== 'setType',
      'Detach this group type before assigning another type.',
    );
  }
  switch (operation.type) {
    case 'setBoardComment':
      board.comment = operation.comment;
      break;
    case 'createGroup': {
      invariant(
        !board.nodes.some((n) => n.id === operation.groupId) &&
          operation.groupId !== board.id,
        'Group identity is already in use.',
      );
      invariant(
        operation.ids.every((id) => board.nodes.some((n) => n.id === id)),
        'Group members must exist.',
      );
      const ids = new Set(linkedSelectionIds(current, operation.ids));
      // Keep selected groups intact as children of the new group.
      for (const group of allObjects(current))
        if (group.kind === 'group' && ids.has(group.id))
          for (const child of allObjects({ nodes: group.entries ?? [] }))
            ids.delete(child.id);
      const members = board.nodes.filter((n) => ids.has(n.id));
      const bounds = members.map((n) => board.layout.objects[n.id]);
      const x = bounds.length ? Math.min(...bounds.map((v) => v.x)) - 20 : 0;
      const y = bounds.length ? Math.min(...bounds.map((v) => v.y)) - 20 : 0;
      board.nodes.push({
        id: operation.groupId,
        text: '',
        kind: 'group',
        entries: members,
      });
      board.layout.objects[operation.groupId] = {
        ...defaultVisual({ x, y }, 'group'),
        width: bounds.length
          ? Math.max(...bounds.map((v) => v.x + v.width)) - x + 20
          : 480,
        height: bounds.length
          ? Math.max(...bounds.map((v) => v.y + v.height)) - y + 20
          : 320,
      };
      break;
    }
    case 'linkGroup':
    case 'unlinkGroup': {
      invariant(
        operation.ids.every((id) => board.nodes.some((n) => n.id === id)),
        'Group members must reference existing objects.',
      );
      const selected = new Set(linkedSelectionIds(current, operation.ids));
      if (operation.type === 'unlinkGroup') {
        for (const group of board.nodes.filter(
          (n) => n.kind === 'group' && selected.has(n.id),
        )) {
          board.nodes = board.nodes.filter((n) => n.id !== group.id);
          delete board.layout.objects[group.id];
          board.edges = board.edges.filter((e) => {
            if (e.source !== group.id && e.target !== group.id) return true;
            delete board.layout.connectors[e.id];
            return false;
          });
        }
      }
      if (operation.type === 'linkGroup') {
        invariant(selected.size >= 2, 'Select at least two objects to link.');
        invariant(
          !board.nodes.some(
            (n) => n.groupId === operation.groupId && !selected.has(n.id),
          ),
          'Group identity is already in use.',
        );
      }
      for (const n of board.nodes)
        if (selected.has(n.id)) {
          if (operation.type === 'linkGroup') n.groupId = operation.groupId;
          else delete n.groupId;
        }
      break;
    }
    case 'reorderObject': {
      invariant(node, 'Object no longer exists.');
      const peers = orderedObjects(board).filter(
        (object) => object.kind === node.kind && object.id !== node.id,
      );
      if (operation.placement === 'foreground') peers.push(node);
      else peers.unshift(node);
      // Compact ranks avoid overflow after repeated moves and preserve peer order.
      peers.forEach((object, index) => {
        board.layout.objects[object.id].zIndex = index;
      });
      break;
    }
    case 'setType':
      if (operation.typeId !== undefined) board.schemaVersion = 3;
      invariant(node, 'Object no longer exists.');
      if (operation.kind !== undefined) node.kind = operation.kind;
      if (operation.typeId === undefined) delete node.typeId;
      else {
        node.typeId = operation.typeId;
        delete node.objectType;
      }
      board.layout.objects[operation.id] = structuredClone(operation.visual);
      break;
    case 'addLinkedObject':
      if (operation.node.typeId !== undefined) board.schemaVersion = 3;
      invariant(
        board.nodes.some((n) => n.id === operation.edge.source),
        'Relationship source no longer exists.',
      );
      board.nodes.push(structuredClone(operation.node));
      board.layout.objects[operation.node.id] = structuredClone(
        operation.visual,
      );
      board.edges.push(structuredClone(operation.edge));
      board.layout.connectors[operation.edge.id] = structuredClone(
        operation.connectorVisual,
      );
      break;
    case 'addSiblingObject': {
      const source = board.nodes.find((n) => n.id === operation.source);
      invariant(
        source && !source.kind,
        'Sibling source must be an ordinary object.',
      );
      const parent = allObjects(current).find(
        (n) => n.kind === 'group' && n.entries?.some((e) => e.id === source.id),
      );
      const before = board.layout.objects[source.id];
      const visual = structuredClone(operation.visual);
      fitObjectText(operation.node, visual, board.legend);
      const side = operation.side ?? 'bottom';
      Object.assign(visual, siblingPosition(before, visual, side));
      const axis = side === 'left' || side === 'right' ? 'x' : 'y';
      const amount =
        (axis === 'x' ? visual.width : visual.height) *
        (side === 'left' || side === 'top' ? -1 : 1);
      // Follow the original touching sequence before moving any geometry. A gap,
      // an unrelated row/column, a drawing or a frame ends this traversal.
      const shift = new Set<string>();
      const pending = [source.id];
      const candidates = board.nodes.filter(
        (n) => !n.kind && !board.layout.objects[n.id].drawing,
      );
      for (const id of pending) {
        for (const candidate of candidates) {
          if (
            candidate.id !== source.id &&
            !shift.has(candidate.id) &&
            hugsSide(
              board.layout.objects[id],
              board.layout.objects[candidate.id],
              side,
            )
          ) {
            shift.add(candidate.id);
            pending.push(candidate.id);
          }
        }
      }
      if (parent) {
        const siblings = new Set(
          parent.entries
            ?.filter((e) => {
              if (e.id === source.id) return false;
              const geometry = board.layout.objects[e.id];
              switch (side) {
                case 'left':
                  return geometry.x + geometry.width <= before.x;
                case 'right':
                  return geometry.x >= before.x + before.width;
                case 'top':
                  return geometry.y + geometry.height <= before.y;
                case 'bottom':
                  return geometry.y >= before.y + before.height;
              }
            })
            .flatMap((e) => [
              e.id,
              ...allObjects({ nodes: e.entries ?? [] }).map((n) => n.id),
            ]),
        );
        for (const id of siblings) shift.add(id);
        const copy = structuredClone(operation.node);
        board.nodes.find((n) => n.id === parent.id)!.entries = [copy];
      }
      for (const id of shift) board.layout.objects[id][axis] += amount;
      if (operation.node.typeId !== undefined) board.schemaVersion = 3;
      board.nodes.push(structuredClone(operation.node));
      board.layout.objects[operation.node.id] = visual;
      break;
    }
    case 'addObject':
      if (operation.node.typeId !== undefined) board.schemaVersion = 3;
      board.nodes.push(structuredClone(operation.node));
      board.layout.objects[operation.node.id] = structuredClone(
        operation.visual,
      );
      break;
    case 'addConnector':
      board.edges.push(structuredClone(operation.edge));
      board.layout.connectors[operation.edge.id] = structuredClone(
        operation.visual,
      );
      break;
    case 'updateObject':
      invariant(node, 'Object no longer exists.');
      Object.assign(node, operation.changes);
      break;
    case 'setFileTarget':
      invariant(node?.file, 'Object has no file link.');
      if (operation.target === undefined) delete node.fileTarget;
      else node.fileTarget = { ...operation.target };
      break;
    case 'setFile':
      invariant(node, 'Object no longer exists.');
      delete node.fileTarget;
      if (operation.file === undefined) delete node.file;
      else node.file = operation.file;
      break;
    case 'updateVisual': {
      invariant(node, 'Object no longer exists.');
      invariant(
        node.kind !== 'group' ||
          operation.changes.shape === undefined ||
          operation.changes.shape === 'group',
        'A group must retain its group shape.',
      );
      const effective = resolveVisual(
        node,
        board.layout.objects[operation.id],
        board.legend ?? { schemaVersion: 1, types: [] },
      );
      Object.assign(board.layout.objects[operation.id], operation.changes);
      if (operation.changes.icon === null)
        delete board.layout.objects[operation.id].icon;
      if (node.templateId) {
        for (const key of [
          'fill',
          'groupOutline',
          'groupFill',
          'groupFillColour',
          'groupOutlineColour',
          'groupOutlineStyle',
          'groupAutoColour',
          'groupFillOpacity',
          'groupOutlineOpacity',
          'displayName',
          'textSize',
          'textAlign',
          'bold',
          'italic',
          'underline',
        ] as const)
          if (operation.changes[key] !== undefined) {
            const overrides = (board.layout.objects[
              operation.id
            ].groupOverrides ??= {});
            Object.assign(overrides, { [key]: operation.changes[key] });
          }
      }
      for (const axis of ['width', 'height'] as const)
        if (
          node.typeId &&
          (operation.changes[axis] !== undefined ||
            operation.changes[axis === 'width' ? 'minWidth' : 'minHeight'] !==
              undefined)
        )
          board.layout.objects[operation.id][`${axis}Override`] = true;
      for (const axis of ['width', 'height'] as const) {
        const layout = board.layout.objects[operation.id];
        const mode =
          operation.changes[`${axis}Mode`] ?? effective[`${axis}Mode`];
        const minimum = axis === 'width' ? 'minWidth' : 'minHeight';
        if (mode === 'auto' && operation.changes[axis] !== undefined)
          layout[minimum] = operation.changes[axis];
        else if (
          operation.changes[`${axis}Mode`] === 'auto' &&
          effective[`${axis}Mode`] !== 'auto'
        )
          layout[minimum] = layout[axis];
      }
      if (operation.changes.shape !== undefined) {
        if (operation.changes.shape === 'group')
          node.kind = operation.changes.shape;
        else {
          delete node.kind;
        }
      }
      break;
    }
    case 'updateConnector':
      invariant(edge, 'Connector no longer exists.');
      Object.assign(edge, operation.changes);
      if (operation.changes.direction !== undefined) {
        delete board.layout.connectors[operation.id].startMarker;
        delete board.layout.connectors[operation.id].endMarker;
      }
      break;
    case 'reconnectConnector': {
      invariant(edge, 'Connector no longer exists.');
      invariant(
        allObjects(board).some((object) => object.id === operation.objectId),
        'Object no longer exists.',
      );
      edge[operation.end] = operation.objectId;
      const visual = board.layout.connectors[operation.id];
      visual[operation.end === 'source' ? 'sourceSide' : 'targetSide'] =
        operation.side;
      delete visual.bendPoints;
      delete visual.bendOrigin;
      break;
    }
    case 'reconnectConnectors':
      for (const item of operation.items) {
        const connector = board.edges.find(
          (candidate) => candidate.id === item.id,
        );
        invariant(connector, 'Connector no longer exists.');
        invariant(
          allObjects(board).some((object) => object.id === item.objectId),
          'Object no longer exists.',
        );
        connector[item.end] = item.objectId;
        const visual = board.layout.connectors[item.id];
        visual[item.end === 'source' ? 'sourceSide' : 'targetSide'] = item.side;
        delete visual.bendPoints;
        delete visual.bendOrigin;
      }
      break;
    case 'invertConnector': {
      invariant(edge, 'Connector no longer exists.');
      [edge.source, edge.target] = [edge.target, edge.source];
      const visual = board.layout.connectors[operation.id];
      [visual.sourceSide, visual.targetSide] = [
        visual.targetSide,
        visual.sourceSide,
      ];
      visual.bendPoints?.reverse();
      if (visual.labelPosition !== undefined)
        visual.labelPosition = 1 - visual.labelPosition;
      break;
    }
    case 'updateConnectorVisual': {
      invariant(edge, 'Connector no longer exists.');
      const visual = board.layout.connectors[operation.id];
      Object.assign(visual, operation.changes);
      if (operation.changes.bendPoints !== undefined) delete visual.bendOrigin;
      if (
        operation.changes.startMarker !== undefined ||
        operation.changes.endMarker !== undefined
      ) {
        const start = connectorMarker(visual, edge.direction, 'start');
        const end = connectorMarker(visual, edge.direction, 'end');
        visual.startMarker = start;
        visual.endMarker = end;
        edge.direction =
          start !== 'none' && end !== 'none'
            ? 'both'
            : end !== 'none'
              ? 'forward'
              : 'none';
      }
      break;
    }
    case 'setConnectorPositions':
      for (const item of operation.items) {
        invariant(
          board.edges.some((edge) => edge.id === item.id),
          'Connector no longer exists.',
        );
        const visual = board.layout.connectors[item.id];
        delete visual.bendOrigin;
        if (item.bendPoints === undefined) delete visual.bendPoints;
        else visual.bendPoints = item.bendPoints;
      }
      break;
    case 'transform': {
      for (const item of operation.connectorPositions ?? []) {
        invariant(
          board.edges.some((edge) => edge.id === item.id),
          'Connector no longer exists.',
        );
        const visual = board.layout.connectors[item.id];
        if (item.bendPoints === undefined) delete visual.bendPoints;
        else visual.bendPoints = item.bendPoints;
      }
      const objects = allObjects(current);
      const carried = new Set<string>();
      // The nearest explicitly transformed frame determines a descendant's delta.
      const frames = operation.items
        .map((item) => ({
          item,
          descendants: allObjects({
            nodes: objects.find((n) => n.id === item.id)?.entries ?? [],
          }),
        }))
        .sort((a, b) => a.descendants.length - b.descendants.length);
      for (const { item, descendants } of frames) {
        const before = current.layout.objects[item.id];
        invariant(before, 'Object no longer exists.');
        if (
          objects.find((n) => n.id === item.id)?.kind === 'group' &&
          (item.width !== undefined || item.height !== undefined)
        )
          continue;
        for (const entry of descendants) {
          if (
            carried.has(entry.id) ||
            operation.items.some((i) => i.id === entry.id)
          )
            continue;
          const v = board.layout.objects[entry.id];
          v.x += item.x - before.x;
          v.y += item.y - before.y;
          carried.add(entry.id);
        }
      }
      for (const item of operation.items) {
        const v = board.layout.objects[item.id];
        invariant(v, 'Object no longer exists.');
        v.x = item.x;
        v.y = item.y;
        const effective = resolveVisual(
          objects.find((node) => node.id === item.id)!,
          v,
          board.legend ?? { schemaVersion: 1, types: [] },
        );
        if (item.width !== undefined) {
          if (
            objects.find((node) => node.id === item.id)?.typeId &&
            v.width !== item.width
          )
            v.widthOverride = true;
          if (v.width !== item.width && effective.widthMode === 'auto')
            v.widthMode = 'fixed';
          v.width = item.width;
        }
        if (item.height !== undefined) {
          if (
            objects.find((node) => node.id === item.id)?.typeId &&
            v.height !== item.height
          )
            v.heightOverride = true;
          if (v.height !== item.height && effective.heightMode === 'auto')
            v.heightMode = 'fixed';
          v.height = item.height;
        }
      }
      break;
    }
    case 'duplicate': {
      const selected = new Set(selectionIds(current, operation.ids));
      const nodes = allObjects(current).filter((n) => selected.has(n.id));
      const edges = current.edges.filter(
        (e) => selected.has(e.source) && selected.has(e.target),
      );
      invariant(
        Object.keys(operation.idMap).length === nodes.length + edges.length,
        'Duplicate identities must match the selection and its internal connectors.',
      );
      for (const n of nodes) {
        const id = operation.idMap[n.id];
        invariant(isId(id), 'Missing duplicate identity.');
        const copy = { ...n, id };
        if (n.groupId) {
          const first = nodes.find((member) => member.groupId === n.groupId)!;
          copy.groupId = operation.idMap[first.id];
        }
        delete copy.entries;
        board.nodes.push(copy);
        const v = current.layout.objects[n.id];
        board.layout.objects[id] = { ...v, x: v.x + 32, y: v.y + 32 };
      }
      for (const e of edges) {
        const id = operation.idMap[e.id];
        invariant(isId(id), 'Missing duplicate identity.');
        board.edges.push({
          ...e,
          id,
          source: operation.idMap[e.source],
          target: operation.idMap[e.target],
        });
        board.layout.connectors[id] = {
          ...current.layout.connectors[e.id],
          ...(current.layout.connectors[e.id].bendPoints
            ? {
                bendPoints: current.layout.connectors[e.id].bendPoints!.map(
                  (p) => ({ x: p.x + 32, y: p.y + 32 }),
                ),
              }
            : {}),
        };
      }
      break;
    }
    case 'delete': {
      const removed = new Set(selectionIds(current, operation.ids));
      closeDeletedHuggingGaps(board, current, removed);
      board.nodes = board.nodes.filter((n) => !removed.has(n.id));
      board.edges = board.edges.filter(
        (e) =>
          !removed.has(e.id) &&
          !removed.has(e.source) &&
          !removed.has(e.target),
      );
      for (const id of Object.keys(board.layout.objects))
        if (!board.nodes.some((n) => n.id === id))
          delete board.layout.objects[id];
      for (const id of Object.keys(board.layout.connectors))
        if (!board.edges.some((e) => e.id === id))
          delete board.layout.connectors[id];
      break;
    }
  }
}

function fitChangedSize(board: Board, object: CanvasObject): boolean {
  const visual = board.layout.objects[object.id];
  const { width, height } = visual;
  fitObjectText(object, visual, board.legend);
  return visual.width !== width || visual.height !== height;
}

function finish(
  board: Board,
  current: Board,
  operation: Operation,
  batch?: readonly Operation[],
): Board {
  for (const object of board.nodes) {
    if (board.layout.objects[object.id].shape === 'group')
      object.kind = 'group';
  }
  const textResized = new Set<string>();
  for (const object of board.nodes)
    if (fitChangedSize(board, object)) textResized.add(object.id);
  // Text or inherited sizes can change adjacency and manual routes between edits.
  if (batch && textResized.size) return batch.reduce(applyOperation, current);
  respaceHuggingObjects(
    board,
    current,
    new Set(
      operation.type === 'transform'
        ? operation.items.map((item) => item.id)
        : operation.type === 'updateVisual' &&
            (operation.changes.x !== undefined ||
              operation.changes.y !== undefined)
          ? [operation.id]
          : [],
    ),
  );
  nestObjects(
    board,
    current,
    operation.type === 'duplicate' ? operation.idMap : undefined,
    ['addObject', 'addLinkedObject', 'addSiblingObject', 'transform'].includes(
      operation.type,
    ) ||
      (operation.type === 'updateVisual' &&
        Object.keys(operation.changes).some((key) =>
          ['x', 'y', 'width', 'height', 'shape'].includes(key),
        )),
    new Set(operation.type === 'unlinkGroup' ? operation.ids : []),
    new Set(
      operation.type === 'transform'
        ? operation.items
            .filter(
              (item) => item.width === undefined && item.height === undefined,
            )
            .map((item) => item.id)
        : [],
    ),
    new Set(
      operation.type === 'transform'
        ? operation.items
            .filter(
              (item) => item.width !== undefined || item.height !== undefined,
            )
            .map((item) => item.id)
        : operation.type === 'updateVisual' &&
            (operation.changes.width !== undefined ||
              operation.changes.height !== undefined)
          ? [operation.id]
          : [],
    ),
    textResized,
  );
  refreshGeometryRoutes(
    board,
    current,
    new Set(
      operation.type === 'transform'
        ? operation.connectorPositions?.map((item) => item.id)
        : [],
    ),
  );
  validateBoard(board);
  return board;
}
