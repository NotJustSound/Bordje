/** Semantic edits have no editor, renderer, filesystem, or model dependency. */
import { z } from 'zod';
import {
  boxesOverlap,
  inferredPlacement,
  oppositeSide,
  placeNear,
} from '../layout/placement';
import { routeAiConnection } from '../layout/obstacle-routing';
import { contextSnapshot } from './context';
import {
  allObjects,
  applyOperation,
  newObjectVisual,
  invariant,
  isRelativePath,
  hugsSide,
  type Side,
  validateBoard,
  type Board,
  type CanvasObject,
} from '../model';
import {
  assignGroupInstance,
  detachGroupInstance,
  findGroupType,
  groupTypeSettings,
  resolveGroupNodeVisual,
} from '../legend/templates';
import { resolveVisual, typedLayout, type TypeCatalog } from '../legend/types';
import { fitObjectText } from '../layout/auto-size';
import { respaceHuggingObjects } from '../layout/hugging-resize';
import { AiToolError } from './errors';

const ref = z.string().min(1);
const coordinate = z.number().finite();
const point = z.strictObject({ x: coordinate, y: coordinate });
const dimension = z.number().min(40).max(10000);
const fileReference = z.string().refine(isRelativePath, {
  message: 'Use a normalized workspace-relative file path.',
});
const geometry = {
  position: point.optional(),
  width: dimension.optional(),
  height: dimension.optional(),
};
const placement = z.strictObject({
  anchor: ref,
  mode: z.enum(['spaced', 'hug', 'row', 'column', 'inside']).optional(),
  side: z.enum(['auto', 'left', 'right', 'top', 'bottom']).optional(),
  gap: z.number().min(0).max(10000).optional(),
});
const fields = {
  text: z.string().optional(),
  comment: z.string().optional(),
  objectType: z.string().optional(),
  file: fileReference.nullable().optional(),
  ...geometry,
};
export const aiEditSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('addObject'),
    placement: placement.optional(),
    id: ref,
    text: z.string(),
    comment: z.string().optional(),
    objectType: z.string().optional(),
    typeId: ref.optional(),
    file: fileReference.optional(),
    ...geometry,
  }),
  z.strictObject({
    type: z.literal('addGroup'),
    id: ref,
    text: z.string(),
    comment: z.string().optional(),
    typeId: ref.optional(),
    members: z.array(ref),
    ...geometry,
  }),
  z.strictObject({
    type: z.literal('updateObject'),
    id: ref,
    changes: z.strictObject(fields),
    placement: placement.optional(),
  }),
  z.strictObject({
    type: z.literal('setType'),
    id: ref,
    typeId: ref.nullable(),
  }),
  z.strictObject({
    type: z.literal('setMembership'),
    id: ref,
    parentId: ref.nullable(),
  }),
  z.strictObject({
    type: z.literal('addRelationship'),
    id: ref,
    source: ref,
    target: ref,
    label: z.string(),
    direction: z.enum(['none', 'forward', 'both']),
    sourceSide: z.enum(['top', 'right', 'bottom', 'left']).optional(),
    targetSide: z.enum(['top', 'right', 'bottom', 'left']).optional(),
  }),
  z.strictObject({
    type: z.literal('updateRelationship'),
    id: ref,
    changes: z.strictObject({
      source: ref.optional(),
      target: ref.optional(),
      label: z.string().optional(),
      direction: z.enum(['none', 'forward', 'both']).optional(),
      sourceSide: z.enum(['top', 'right', 'bottom', 'left']).optional(),
      targetSide: z.enum(['top', 'right', 'bottom', 'left']).optional(),
    }),
  }),
  z.strictObject({ type: z.literal('delete'), ids: z.array(ref).min(1) }),
  z.strictObject({ type: z.literal('setBoardComment'), comment: z.string() }),
]);
export const aiEditInputSchema = z.strictObject({
  boardHandle: ref,
  revision: z.number().int().nonnegative(),
  legendRevision: z.string(),
  explanation: z.string().trim().min(1),
  edits: z.array(aiEditSchema).min(1),
  /** Bounds of preserved objects (and frame descendants) must remain identical. */
  preserve: z.array(ref).optional(),
  /** Optional allowlist for changes to existing bounds, including implicit reflow. */
  movable: z.array(ref).optional(),
});
export const readBoardInputSchema = z.strictObject({ boardHandle: ref });
export const readBoardSectionInputSchema = readBoardInputSchema.extend({
  ids: z.array(ref).min(1).max(20).optional(),
  revision: z.number().int().nonnegative().optional(),
  legendRevision: z.string().optional(),
});
export const inspectPlacementInputSchema = readBoardInputSchema.extend({
  revision: z.number().int().nonnegative(),
  legendRevision: z.string(),
  ids: z.array(ref).min(1).max(20),
  width: dimension.optional(),
  height: dimension.optional(),
});
export const aiEditGuidance = [
  'Read the board, then apply one coherent batch with both read revisions. Use read n/e aliases for existing entities and distinct temporary IDs for additions; reread after changes or conflicts. Match the requested style or relevant local pattern. Placement follows unambiguous local rows, columns and hugging; membership and relationships are explicit. Leave connector sides automatic unless required.',
  'Keep object and group text to the minimum keywords or short phrases needed to identify each item, usually one to five words; do not put explanatory sentences in labels. Put definitions, caveats, version notes and other useful detail in object comments, and leave comments empty when no extra explanation is needed. Use Legend types to make meaningful visual roles clear. Match the number and detail of types to the diagram: a simple visual may need only a few, while a complex visual may benefit from subtypes that clarify distinct roles. Reuse types for equivalent roles; avoid one-off types for APIs, classes or instances unless they express a useful visual distinction.',
  'Only add, replace or remove file links when the user requests linking: addObject.file or updateObject.changes.file uses an existing workspace-relative file; null removes an existing link. Linking changes board metadata only. Apply immediately with native Undo. Never write board JSON or linked source files; connector styling and global layout are outside this API.',
].join(' ');
export type AiEditInput = z.infer<typeof aiEditInputSchema>;
export interface AiChange {
  id: string;
  kind: 'board' | 'object' | 'relationship';
  action: 'added' | 'updated' | 'removed';
  before?: unknown;
  after?: unknown;
}
export interface AiEdit {
  id: string;
  revision: number;
  legendRevision: string;
  explanation: string;
  status: 'applied';
  changes: AiChange[];
  candidate: Board;
  created: Record<string, string>;
  resultingRevision?: number;
}

export interface AiEditSummary {
  id: string;
  status: 'applied';
  explanation: string;
  changes: AiChange[];
  resultingRevision: number;
}

function semantic(
  board: Board,
): Map<string, { kind: AiChange['kind']; value: unknown }> {
  const result = new Map<string, { kind: AiChange['kind']; value: unknown }>();
  result.set(board.id, {
    kind: 'board',
    value: { name: board.name, comment: board.comment },
  });
  for (const node of allObjects(board)) {
    const { entries, ...value } = node;
    const parentId = allObjects(board).find((parent) =>
      parent.entries?.some((entry) => entry.id === node.id),
    )?.id;
    result.set(node.id, {
      kind: 'object',
      value: {
        ...value,
        parentId,
        ...(entries ? { entries: entries.map((entry) => entry.id) } : {}),
      },
    });
  }
  for (const edge of board.edges)
    result.set(edge.id, { kind: 'relationship', value: edge });
  return result;
}
export function aiEditDiff(before: Board, after: Board): AiChange[] {
  const a = semantic(before),
    b = semantic(after);
  return [...new Set([...a.keys(), ...b.keys()])].flatMap((id): AiChange[] => {
    const old = a.get(id),
      next = b.get(id);
    const oldLayout = before.layout.objects[id] ?? before.layout.connectors[id],
      nextLayout = after.layout.objects[id] ?? after.layout.connectors[id];
    if (JSON.stringify(oldLayout) !== JSON.stringify(nextLayout)) {
      if (old && old.kind !== 'board')
        old.value = { ...(old.value as object), layout: oldLayout };
      if (next && next.kind !== 'board')
        next.value = { ...(next.value as object), layout: nextLayout };
    }
    if (JSON.stringify(old?.value) === JSON.stringify(next?.value)) return [];
    return [
      {
        id,
        kind: (next ?? old)!.kind,
        action: !old ? 'added' : !next ? 'removed' : 'updated',
        ...(old ? { before: old.value } : {}),
        ...(next ? { after: next.value } : {}),
      },
    ];
  });
}
function detach(board: Board, id: string): CanvasObject {
  const remove = (entries: CanvasObject[]): CanvasObject | undefined => {
    const index = entries.findIndex((node) => node.id === id);
    if (index >= 0) return entries.splice(index, 1)[0];
    for (const node of entries) {
      const found = node.entries && remove(node.entries);
      if (found) return found;
    }
    return undefined;
  };
  const node = remove(board.nodes);
  invariant(node, 'Object no longer exists.');
  return node;
}
function setMembership(
  board: Board,
  id: string,
  parentId: string | null,
): void {
  const node = allObjects(board).find((node) => node.id === id);
  invariant(node, 'Object no longer exists.');
  const parent =
    parentId === null
      ? undefined
      : allObjects(board).find((node) => node.id === parentId);
  if (parentId !== null && parent?.kind !== 'group')
    throw new AiToolError(
      'invalid_membership',
      'Membership target must be a canvas Group.',
      'Use an existing Group alias or an addGroup ID as parentId, or null to detach.',
      { id, parentId },
    );
  if (
    parent &&
    (parent.id === id ||
      allObjects({ nodes: node.entries ?? [] }).some(
        (child) => child.id === parent.id,
      ))
  )
    throw new AiToolError(
      'membership_cycle',
      'Group membership cannot contain a cycle.',
      'Place the Group outside its own descendants; choose another parent or null.',
      { id, parentId },
    );
  const owner = allObjects(board).find((n) =>
    n.entries?.some((child) => child.id === id),
  );
  if ((owner?.id ?? null) === parentId) return;
  const moved = detach(board, id);
  if (parent) (parent.entries ??= []).push(moved);
  else board.nodes.push(moved);
}
/** Grow frames without relocating ordinary objects or shrinking existing frames. */
export function fitAiFrames(board: Board, changed: Set<string>): void {
  for (const node of allObjects(board).reverse()) {
    if (
      !node.kind ||
      !node.entries?.length ||
      (!changed.has(node.id) &&
        !node.entries.some((entry) => changed.has(entry.id)))
    )
      continue;
    changed.add(node.id);
    const v = board.layout.objects[node.id];
    const contents = node.entries.map(
      (entry) => board.layout.objects[entry.id],
    );
    const right = Math.max(
      v.x + v.width,
      ...contents.map((c) => c.x + c.width + 20),
    );
    const bottom = Math.max(
      v.y + v.height,
      ...contents.map((c) => c.y + c.height + 20),
    );
    v.x = Math.min(v.x, ...contents.map((c) => c.x - 20));
    v.y = Math.min(v.y, ...contents.map((c) => c.y - 20));
    v.width = right - v.x;
    v.height = bottom - v.y;
  }
}
export function buildAiEdit(
  original: Board,
  catalog: TypeCatalog,
  input: AiEditInput,
  allocateId: () => string,
  selection: string[] = [],
): AiEdit {
  input = aiEditInputSchema.parse(input);
  let board = structuredClone(original);
  for (const edit of input.edits) {
    if (edit.type === 'addObject' || edit.type === 'updateObject') {
      const position =
        edit.type === 'addObject' ? edit.position : edit.changes.position;
      if (position && edit.placement)
        throw new AiToolError(
          'conflicting_placement',
          'Choose position or placement, not both.',
          'Remove either the exact position or the relative placement for this object.',
          { id: edit.id },
        );
      if (edit.placement?.mode === 'hug' && edit.placement.gap)
        throw new AiToolError(
          'invalid_gap',
          'Hugging requires a zero gap.',
          'Omit gap or set it to zero for hug placement.',
          { id: edit.id, gap: edit.placement.gap },
        );
      if (edit.placement?.mode === 'inside' && edit.placement.gap !== undefined)
        throw new AiToolError(
          'invalid_gap',
          'Inside placement uses frame padding; gap applies to outside placement.',
          'Remove gap from inside placement.',
          { id: edit.id },
        );
    }
  }
  const ids = new Map<string, string>();
  const known = new Set([
    board.id,
    ...allObjects(board).map((n) => n.id),
    ...board.edges.map((e) => e.id),
  ]);
  for (const edit of input.edits) {
    if (
      !['addObject', 'addGroup', 'addRelationship'].includes(edit.type) ||
      !('id' in edit)
    )
      continue;
    if (known.has(edit.id) || ids.has(edit.id))
      throw new AiToolError(
        'duplicate_addition',
        'New entity references must be unique and absent from the board.',
        'Choose a unique temporary ID for each addition. Use updateObject/updateRelationship for existing entities.',
        { id: edit.id },
      );
    const id = allocateId();
    invariant(!known.has(id), 'Allocated identity is already in use.');
    known.add(id);
    ids.set(edit.id, id);
  }
  const resolve = (id: string): string => ids.get(id) ?? id;
  const describe = (id: string, candidate = board) => {
    const node = allObjects(candidate).find((n) => n.id === id);
    const visual = candidate.layout.objects[id];
    return {
      id: [...ids].find(([, persistent]) => persistent === id)?.[0] ?? id,
      ...(node ? { text: node.text.slice(0, 80) } : {}),
      ...(visual
        ? {
            bounds: {
              x: visual.x,
              y: visual.y,
              width: visual.width,
              height: visual.height,
            },
            ...(visual.widthMode === 'auto' || visual.heightMode === 'auto'
              ? {
                  autoSize: {
                    width: visual.widthMode === 'auto',
                    height: visual.heightMode === 'auto',
                  },
                }
              : {}),
          }
        : {}),
    };
  };
  const object = (id: string): CanvasObject => {
    const node = allObjects(board).find((n) => n.id === resolve(id));
    if (!node)
      throw new AiToolError(
        'unknown_object',
        `Unknown object: ${id}.`,
        'Use an object alias from a fresh read_board, or an addition ID in this batch. Relationship IDs cannot be used as objects.',
        { id },
      );
    return node;
  };
  const typeFor = (id: string) => {
    const type = catalog.types.find((type) => type.id === id);
    if (!type)
      throw new AiToolError(
        'unknown_type',
        `Unknown Legend type: ${id}.`,
        'Use a typeId from read_board, or omit the type for an untyped object.',
        { typeId: id },
      );
    return type;
  };
  const objects = allObjects(original);
  const focused = selection.flatMap((id) => {
    const edge = original.edges.find((e) => e.id === id);
    return edge ? [edge.source, edge.target] : [id];
  });
  const originalIds = new Set(objects.map((n) => n.id));
  const additions = input.edits.filter(
    (e) => e.type === 'addObject' || e.type === 'addGroup',
  );
  const placements = input.edits.filter(
    (
      e,
    ): e is Extract<
      AiEditInput['edits'][number],
      { type: 'addObject' | 'addGroup' | 'updateObject' }
    > =>
      e.type === 'addObject' ||
      e.type === 'addGroup' ||
      (e.type === 'updateObject' && !!(e.placement || e.changes.position)),
  );
  invariant(
    new Set(placements.map((e) => resolve(e.id))).size === placements.length,
    'Specify placement only once per object.',
  );
  const unplaced = new Set(placements.map((e) => resolve(e.id)));
  const deferredFrames = new Set(
    additions
      .filter((e) => e.type === 'addGroup' && e.members.length)
      .map((e) => resolve(e.id)),
  );
  // Allocate objects before relationships/groups so temporary references can be forward references.
  for (const edit of input.edits) {
    if (edit.type !== 'addObject' && edit.type !== 'addGroup') continue;
    const id = resolve(edit.id);
    const node: CanvasObject = {
      id,
      text: edit.text,
      ...(edit.comment !== undefined ? { comment: edit.comment } : {}),
    };
    let visual = newObjectVisual(
      { x: 0, y: 0 },
      edit.type === 'addGroup' ? 'group' : 'rounded',
    );
    if (edit.type === 'addGroup') {
      node.kind = 'group';
      node.entries = [];
      if (edit.typeId) {
        const groupType = findGroupType(board, edit.typeId);
        if (groupType) {
          const settings = groupTypeSettings(groupType);
          node.templateId = groupType.id;
          visual = {
            ...visual,
            width: settings.width,
            height: settings.height,
          };
          board.schemaVersion = 3;
        } else {
          const type = typeFor(edit.typeId);
          if (type.style.shape !== 'group')
            throw new AiToolError(
              'invalid_group_type',
              'Group types must be assigned to Group frames.',
              'Use a group type key/name from read_board or read_legend on addGroup, or omit typeId for an untyped Group.',
              { id: edit.id, typeId: edit.typeId },
            );
          node.typeId = type.id;
          visual = {
            ...visual,
            ...typedLayout({
              ...visual,
              width: type.style.width,
              height: type.style.height,
              widthOverride: false,
              heightOverride: false,
              x: 0,
              y: 0,
            }),
          };
          board.schemaVersion = 3;
        }
      }
    } else {
      if (edit.objectType !== undefined) node.objectType = edit.objectType;
      if (edit.file !== undefined) node.file = edit.file;
      if (edit.typeId) {
        if (findGroupType(board, edit.typeId))
          throw new AiToolError(
            'invalid_group_type',
            'Use addGroup to create Group frames.',
            'Use addGroup with typeId for a group type, or choose an ordinary type for addObject.',
            { id: edit.id, typeId: edit.typeId },
          );
        const type = typeFor(edit.typeId);
        invariant(
          type.style.shape !== 'group',
          'Use addGroup to create Group frames.',
        );
        node.typeId = edit.typeId;
        visual = {
          ...visual,
          ...typedLayout({
            ...visual,
            width: type.style.width,
            height: type.style.height,
            widthOverride: false,
            heightOverride: false,
            x: 0,
            y: 0,
          }),
        };
        board.schemaVersion = 3;
      }
    }
    board.nodes.push(node);
    board.layout.objects[id] = node.typeId ? typedLayout(visual) : visual;
    if (node.templateId) resolveGroupNodeVisual(board, node, board.layout);
    for (const axis of ['width', 'height'] as const)
      if (edit[axis] !== undefined) {
        board.layout.objects[id][axis] = edit[axis];
        board.layout.objects[id][`${axis}Override`] = true;
        board.layout.objects[id][`${axis}Mode`] = 'fixed';
      }
    fitObjectText(node, board.layout.objects[id], catalog);
  }
  const visiting = new Set<string>();
  const ownerOf = (id: string) =>
    allObjects(board).find((n) => n.entries?.some((e) => e.id === id));
  const explicitMembership = new Set(
    input.edits
      .filter((e) => e.type === 'setMembership' || e.type === 'addGroup')
      .flatMap((e) =>
        e.type === 'setMembership'
          ? [resolve(e.id)]
          : e.type === 'addGroup'
            ? e.members.map(resolve)
            : [],
      ),
  );
  const move = (id: string, point: { x: number; y: number }) => {
    const node = object(id),
      v = board.layout.objects[id];
    const dx = point.x - v.x,
      dy = point.y - v.y;
    for (const child of allObjects({ nodes: node.entries ?? [] })) {
      board.layout.objects[child.id].x += dx;
      board.layout.objects[child.id].y += dy;
    }
    Object.assign(v, point);
  };
  const position = (id: string): void => {
    if (!unplaced.has(id)) return;
    if (visiting.has(id))
      throw new AiToolError(
        'placement_cycle',
        'Placement intentions cannot contain a cycle.',
        'Give one object an exact position or anchor it to an existing object outside this dependency cycle.',
        {
          object: describe(id),
          cycle: [...visiting].slice(0, 12).map((item) => describe(item)),
        },
      );
    visiting.add(id);
    const edit = placements.find((e) => resolve(e.id) === id)!;
    const exact =
      edit.type === 'updateObject'
        ? edit.changes.position
        : edit.type === 'addObject' || edit.type === 'addGroup'
          ? edit.position
          : undefined;
    if (exact) {
      if (edit.type === 'addGroup')
        Object.assign(board.layout.objects[id], exact);
      else move(id, exact);
      unplaced.delete(id);
      visiting.delete(id);
      return;
    }
    // Nonempty frames acquire their geometry from members after membership is applied.
    if (edit.type === 'addGroup' && edit.members.length) {
      unplaced.delete(id);
      visiting.delete(id);
      return;
    }
    let explicit =
      edit.type === 'addObject' || edit.type === 'updateObject'
        ? edit.placement
        : undefined;
    let anchor = explicit ? resolve(explicit.anchor) : undefined;
    if (!anchor) {
      const endpoints = input.edits.flatMap((e) =>
        e.type === 'addRelationship'
          ? resolve(e.source) === id
            ? [resolve(e.target)]
            : resolve(e.target) === id
              ? [resolve(e.source)]
              : []
          : [],
      );
      anchor =
        endpoints.find(
          (other) => originalIds.has(other) && board.layout.objects[other],
        ) ??
        endpoints.find(
          (other) => !visiting.has(other) && !deferredFrames.has(other),
        ) ??
        focused.find(
          (other) => originalIds.has(other) && board.layout.objects[other],
        ) ??
        [...originalIds].find((other) => board.layout.objects[other]) ??
        additions
          .map((e) => resolve(e.id))
          .find(
            (other) =>
              other !== id &&
              !unplaced.has(other) &&
              !visiting.has(other) &&
              !deferredFrames.has(other),
          );
    }
    if (anchor) {
      invariant(anchor !== id, 'An object cannot anchor its own placement.');
      const anchorEdit = additions.find((e) => resolve(e.id) === anchor);
      invariant(
        !(anchorEdit?.type === 'addGroup' && anchorEdit.members.length),
        'Place members inside a new Group, or anchor to one of its members.',
      );
      invariant(
        allObjects(board).some((n) => n.id === anchor),
        'Placement anchor no longer exists.',
      );
      if (unplaced.has(anchor)) position(anchor);
      const ignored = new Set([...unplaced, ...deferredFrames]);
      if (edit.type === 'addObject') {
        // Inside a coherent touching sequence, append to its tail using native
        // hugging insertion rather than searching for an unrelated empty slot.
        if (explicit?.mode === 'inside') {
          const owner = object(anchor);
          invariant(
            owner.kind === 'group',
            'Inside placement requires a canvas Group.',
          );
          const members = owner.entries ?? [];
          const placed = members.filter((n) => !ignored.has(n.id));
          if (
            placed.length >= 2 &&
            placed.every((n) => !n.kind && !board.layout.objects[n.id].drawing)
          ) {
            for (const side of ['right', 'bottom'] as const) {
              const axis = side === 'right' ? 'x' : 'y';
              const ordered = [...placed].sort(
                (a, b) =>
                  board.layout.objects[a.id][axis] -
                  board.layout.objects[b.id][axis],
              );
              if (
                ordered
                  .slice(1)
                  .every((n, i) =>
                    hugsSide(
                      board.layout.objects[ordered[i].id],
                      board.layout.objects[n.id],
                      side,
                    ),
                  )
              ) {
                anchor = ordered[ordered.length - 1].id;
                explicit = { anchor, mode: 'hug', side };
                break;
              }
            }
          }
        } else if (
          !explicit?.mode &&
          !explicit?.side &&
          explicit?.gap === undefined &&
          (!explicitMembership.has(id) ||
            ownerOf(id)?.id === ownerOf(anchor)?.id)
        ) {
          const inferred = inferredPlacement(board, anchor, ignored);
          if (inferred.mode) {
            // An inferred predecessor belongs upstream of its target.
            const predecessor =
              !edit.placement &&
              input.edits.some(
                (e) =>
                  e.type === 'addRelationship' &&
                  resolve(e.source) === id &&
                  resolve(e.target) === anchor,
              );
            const side =
              inferred.side ??
              (inferred.mode === 'column' ? 'bottom' : 'right');
            explicit = {
              anchor,
              ...inferred,
              side: predecessor && side !== 'auto' ? oppositeSide(side) : side,
            };
          }
        }
      }
      const visual = board.layout.objects[id];
      if (explicit?.mode === 'hug') {
        const source = object(anchor);
        invariant(!source.kind, 'Hugging requires an ordinary anchor.');
        invariant(!object(id).kind, 'Hugging requires an ordinary object.');
        invariant(
          (edit.type === 'addObject' &&
            (!explicitMembership.has(id) ||
              (edit.placement?.mode === 'inside' &&
                resolve(edit.placement.anchor) === ownerOf(anchor)?.id))) ||
            ownerOf(id)?.id === ownerOf(anchor)?.id,
          'Hugging must preserve frame membership; use setMembership explicitly.',
        );
        // Use the same insertion/reflow operation as the canvas + handles.
        const node = detach(board, id);
        const pending = [...unplaced]
          .filter(
            (other) =>
              other !== id && additions.some((e) => resolve(e.id) === other),
          )
          .filter(
            (other) =>
              !allObjects({ nodes: object(other).entries ?? [] }).some(
                (n) => !unplaced.has(n.id),
              ),
          )
          .map((other) => ({
            parent: allObjects(board).find((n) =>
              n.entries?.some((e) => e.id === other),
            )?.id,
            node: object(other),
          }));
        for (const { node } of [...pending].sort(
          (a, b) =>
            allObjects({ nodes: a.node.entries ?? [] }).length -
            allObjects({ nodes: b.node.entries ?? [] }).length,
        ))
          detach(board, node.id);
        // The native sibling operation validates a complete board. Temporarily
        // hide edges to deferred additions, then restore their original ordering.
        const pendingIds = new Set(pending.map(({ node }) => node.id));
        const pendingBounds = pending.map(
          ({ node }) => [node.id, board.layout.objects[node.id]] as const,
        );
        for (const [id] of pendingBounds) delete board.layout.objects[id];
        const edgeOrder = new Map(
          board.edges.map((edge, index) => [edge.id, index]),
        );
        const deferredEdges = board.edges.filter(
          (edge) => pendingIds.has(edge.source) || pendingIds.has(edge.target),
        );
        const deferredRoutes = deferredEdges.map(
          (edge) => [edge.id, board.layout.connectors[edge.id]] as const,
        );
        board.edges = board.edges.filter(
          (edge) => !deferredEdges.includes(edge),
        );
        for (const [id] of deferredRoutes) delete board.layout.connectors[id];
        const before = board;
        const owners = new Map(
          allObjects(before).map((n) => [
            n.id,
            allObjects(before).find((parent) =>
              parent.entries?.some((e) => e.id === n.id),
            )?.id ?? null,
          ]),
        );
        const inferred = inferredPlacement(board, anchor);
        const preferred: Side[] =
          inferred.mode === 'hug'
            ? inferred.side === 'right'
              ? ['right', 'left']
              : ['bottom', 'top']
            : ['bottom', 'top', 'right', 'left'];
        const choices: Side[] =
          explicit.side && explicit.side !== 'auto'
            ? [explicit.side]
            : preferred;
        const candidates: { board: Board; score: number }[] = [];
        for (const [order, side] of choices.entries()) {
          const candidate = applyOperation(before, {
            type: 'addSiblingObject',
            source: anchor,
            side,
            node,
            visual,
          });
          const members = allObjects(candidate).filter((n) => !n.kind);
          const moved = members.filter(
            (n) =>
              n.id === node.id ||
              JSON.stringify(before.layout.objects[n.id]) !==
                JSON.stringify(candidate.layout.objects[n.id]),
          );
          const collision = moved.some((n) =>
            members.some(
              (other) =>
                n.id !== other.id &&
                boxesOverlap(
                  candidate.layout.objects[n.id],
                  candidate.layout.objects[other.id],
                ),
            ),
          );
          if (!collision)
            candidates.push({
              board: candidate,
              score: order + (order >= 2 ? 1000 : 0) + moved.length * 10,
            });
        }
        candidates.sort((a, b) => a.score - b.score);
        if (!candidates.length)
          throw new AiToolError(
            'hugging_overlap',
            'Hugging insertion would overlap another object.',
            'Inspect placement at the anchor, choose another side or allow room for sibling reflow. Hugging must stay in the same owner.',
            {
              object: describe(id),
              anchor: describe(anchor),
              attemptedSides: choices,
            },
          );
        board = candidates[0].board;
        // Native canvas insertion can capture objects geometrically. AI frame
        // membership is explicit, so restore ownership of every other object.
        for (const [id, parentId] of owners) setMembership(board, id, parentId);
        // Reattach parents before children; detached frames no longer contain pending children.
        board.nodes.push(...pending.map(({ node }) => node));
        for (const [id, visual] of pendingBounds)
          board.layout.objects[id] = visual;
        for (const { node, parent } of pending)
          if (parent) setMembership(board, node.id, parent);
        board.edges.push(...deferredEdges);
        board.edges.sort((a, b) => edgeOrder.get(a.id)! - edgeOrder.get(b.id)!);
        for (const [id, visual] of deferredRoutes)
          board.layout.connectors[id] = visual;
      } else {
        let next;
        try {
          next = placeNear(
            board,
            anchor,
            visual,
            explicit ?? {},
            new Set([...unplaced, ...deferredFrames]),
          );
        } catch (error) {
          throw new AiToolError(
            'placement_failed',
            'No free placement fits this intention.',
            'Use inspect_placement with the proposed dimensions. Choose another side, reduce dimensions, enlarge the owning frame, or use spaced placement.',
            {
              object: describe(id),
              anchor: describe(anchor),
              placement: explicit ?? {},
              reason:
                error instanceof Error ? error.message : 'Placement failed.',
            },
          );
        }
        move(id, next);
        const owner = allObjects(board).find((n) =>
          n.entries?.some((e) => e.id === anchor),
        );
        const parent =
          explicit?.mode === 'inside'
            ? anchor
            : owner?.kind === 'group'
              ? owner.id
              : undefined;
        if (
          parent &&
          (explicit?.mode === 'inside' ||
            (edit.type === 'addObject' && !explicitMembership.has(id)))
        )
          setMembership(board, id, parent);
      }
    } else {
      board.layout.objects[id].x = 0;
      board.layout.objects[id].y = 0;
    }
    unplaced.delete(id);
    visiting.delete(id);
  };
  for (const edit of input.edits) {
    switch (edit.type) {
      case 'addObject':
        break;
      case 'addGroup':
        for (const member of edit.members)
          setMembership(board, resolve(member), resolve(edit.id));
        break;
      case 'setMembership':
        setMembership(
          board,
          resolve(edit.id),
          edit.parentId === null ? null : resolve(edit.parentId),
        );
        break;
      case 'updateObject': {
        const {
          position: _position,
          width,
          height,
          file,
          ...semantic
        } = edit.changes;
        void _position;
        const node = object(edit.id);
        Object.assign(node, semantic);
        if (file !== undefined && file !== node.file) delete node.fileTarget;
        if (file === null) delete node.file;
        else if (file !== undefined) node.file = file;
        const visual = board.layout.objects[node.id];
        for (const [axis, value] of [
          ['width', width],
          ['height', height],
        ] as const)
          if (value !== undefined) {
            visual[axis] = value;
            visual[`${axis}Mode`] = 'fixed';
          }
        if (
          semantic.text !== undefined ||
          semantic.objectType !== undefined ||
          file !== undefined ||
          width !== undefined ||
          height !== undefined
        )
          fitObjectText(node, visual, catalog);
        break;
      }
      case 'setBoardComment':
        board.comment = edit.comment;
        break;
      case 'setType': {
        const node = object(edit.id);
        if (edit.typeId === null) {
          if (node.templateId) {
            resolveGroupNodeVisual(board, node, board.layout);
            detachGroupInstance(board, node, board.layout);
          } else {
            const visual = resolveVisual(
              node,
              board.layout.objects[node.id],
              catalog,
            );
            delete node.typeId;
            board.layout.objects[node.id] = visual;
          }
        } else {
          const groupType = findGroupType(board, edit.typeId);
          if (groupType) {
            if (node.kind !== 'group')
              throw new AiToolError(
                'invalid_group_type',
                'Group types must be assigned to Group frames.',
                'Use addGroup or target an existing Group frame for a group type.',
                { id: edit.id, typeId: edit.typeId },
              );
            assignGroupInstance(board, node, groupType.id);
            resolveGroupNodeVisual(board, node, board.layout);
            board.schemaVersion = 3;
          } else {
            const visual = resolveVisual(
              node,
              board.layout.objects[node.id],
              catalog,
            );
            const type = catalog.types.find((type) => type.id === edit.typeId);
            if (!type)
              throw new AiToolError(
                'unknown_type',
                `Unknown Legend type: ${edit.typeId}.`,
                'Use a type key/name from read_board or read_legend.',
                { typeId: edit.typeId },
              );
            invariant(
              node.kind === 'group'
                ? type.style.shape === 'group'
                : type.style.shape !== 'group',
              'Group types must be assigned to Group frames.',
            );
            if (node.templateId) {
              delete node.templateId;
              delete board.layout.objects[node.id].groupOverrides;
            }
            node.typeId = edit.typeId;
            board.schemaVersion = 3;
            board.layout.objects[node.id] = {
              ...typedLayout(visual),
              width: visual.width,
              height: visual.height,
            };
          }
        }
        break;
      }
      case 'addRelationship': {
        const edge = {
          id: resolve(edit.id),
          source: object(edit.source).id,
          target: object(edit.target).id,
          label: edit.label,
          direction: edit.direction,
        };
        board.edges.push(edge);
        board.layout.connectors[edge.id] = {
          routing: 'elbow',
          sourceSide: 'right',
          targetSide: 'left',
          colourMode: 'source',
        };
        break;
      }
      case 'updateRelationship': {
        const edge = board.edges.find((e) => e.id === resolve(edit.id));
        if (!edge)
          throw new AiToolError(
            'unknown_relationship',
            'Relationship no longer exists.',
            'Read the board again and use an existing e alias or persistent relationship ID.',
            { id: edit.id },
          );
        const {
          sourceSide: _sourceSide,
          targetSide: _targetSide,
          ...semantic
        } = edit.changes;
        void _sourceSide;
        void _targetSide;
        Object.assign(
          edge,
          semantic,
          ...(edit.changes.source
            ? [{ source: object(edit.changes.source).id }]
            : []),
          ...(edit.changes.target
            ? [{ target: object(edit.changes.target).id }]
            : []),
        );
        if (edit.changes.direction !== undefined) {
          delete board.layout.connectors[edge.id].startMarker;
          delete board.layout.connectors[edge.id].endMarker;
        }
        break;
      }
      case 'delete': {
        const selected = edit.ids.map(resolve);
        invariant(
          selected.every(
            (id) =>
              allObjects(board).some((n) => n.id === id) ||
              board.edges.some((e) => e.id === id),
          ),
          'Deletion references an unknown entity.',
        );
        board = applyOperation(board, { type: 'delete', ids: selected });
        break;
      }
    }
  }
  // Resolve geometry after semantic changes; anchors see updated sizes and membership.
  for (const edit of placements) {
    invariant(
      allObjects(board).some((n) => n.id === resolve(edit.id)),
      'Cannot place a deleted object.',
    );
    position(resolve(edit.id));
  }
  const newGroups = new Set(
    input.edits
      .filter((edit) => edit.type === 'addGroup')
      .map((edit) => resolve(edit.id)),
  );
  for (const node of allObjects(board).reverse())
    if (newGroups.has(node.id)) {
      if (!node.entries?.length) continue;
      const contents = node.entries.map(
        (child) => board.layout.objects[child.id],
      );
      const v = board.layout.objects[node.id];
      const edit = additions.find((e) => resolve(e.id) === node.id)!;
      if (!('position' in edit) || !edit.position) {
        v.x = Math.min(...contents.map((c) => c.x)) - 20;
        v.y = Math.min(...contents.map((c) => c.y)) - 20;
      }
      if (edit.type === 'addGroup' && edit.width === undefined)
        v.width = Math.max(...contents.map((c) => c.x + c.width)) - v.x + 20;
      if (edit.type === 'addGroup' && edit.height === undefined)
        v.height = Math.max(...contents.map((c) => c.y + c.height)) - v.y + 20;
    }
  respaceHuggingObjects(
    board,
    original,
    new Set(
      input.edits.flatMap((edit) =>
        edit.type === 'updateObject' && edit.changes.position
          ? [resolve(edit.id)]
          : [],
      ),
    ),
  );
  const affected = new Set(ids.values());
  for (const edit of input.edits) {
    if (edit.type === 'setMembership') affected.add(resolve(edit.id));
    if (edit.type === 'updateObject') {
      const id = resolve(edit.id),
        before = original.layout.objects[id],
        after = board.layout.objects[id];
      if (
        after &&
        (!before ||
          (['x', 'y', 'width', 'height'] as const).some(
            (axis) => before[axis] !== after[axis],
          ))
      )
        affected.add(id);
    }
  }
  fitAiFrames(board, affected);
  for (const edit of input.edits) {
    if (
      edit.type !== 'addObject' &&
      edit.type !== 'addGroup' &&
      edit.type !== 'updateObject'
    )
      continue;
    const requested = edit.type === 'updateObject' ? edit.changes : edit;
    const v = board.layout.objects[resolve(edit.id)];
    if (!v) continue;
    if (
      (requested.position &&
        (v.x !== requested.position.x || v.y !== requested.position.y)) ||
      (requested.width !== undefined && v.width !== requested.width) ||
      (requested.height !== undefined && v.height !== requested.height)
    )
      throw new AiToolError(
        'frame_bounds_conflict',
        'Frame contents do not fit the requested bounds.',
        'Enlarge the frame to contain its members with 20 units of padding, move the members, or omit exact frame bounds.',
        {
          object: describe(resolve(edit.id)),
          requested: {
            position: requested.position,
            width: requested.width,
            height: requested.height,
          },
        },
      );
  }
  const bounds = (v: Board['layout']['objects'][string]) => [
    v.x,
    v.y,
    v.width,
    v.height,
  ];
  const changedBounds = new Set(
    allObjects(board)
      .filter(
        (n) =>
          !original.layout.objects[n.id] ||
          JSON.stringify(bounds(original.layout.objects[n.id])) !==
            JSON.stringify(bounds(board.layout.objects[n.id])),
      )
      .map((n) => n.id),
  );
  const expand = (refs: string[] | undefined) =>
    new Set(
      refs?.flatMap((ref) => {
        const id = resolve(ref);
        const node = allObjects(original).find((n) => n.id === id);
        invariant(node, `Unknown preservation object: ${ref}`);
        return [
          id,
          ...allObjects({ nodes: node.entries ?? [] }).map((n) => n.id),
        ];
      }),
    );
  const preserved = expand(input.preserve),
    movable = input.movable ? expand(input.movable) : undefined;
  for (const id of originalIds) {
    const exists = allObjects(board).some((n) => n.id === id);
    if (preserved.has(id) && (!exists || changedBounds.has(id)))
      throw new AiToolError(
        'preserved_bounds',
        'Edit would change preserved object bounds.',
        'Keep this object fixed, choose another placement, or explicitly remove it from preserve. Frame preservation includes descendants.',
        {
          object: describe(id),
          before: describe(id, original),
          deleted: !exists,
        },
      );
    if (changedBounds.has(id) && movable && !movable.has(id))
      throw new AiToolError(
        'outside_movable',
        'Edit would move or resize an object outside movable scope.',
        'Choose a placement without reflow, or explicitly include the affected object/frame in movable.',
        { object: describe(id), before: describe(id, original) },
      );
  }
  const nodes = allObjects(board);
  for (const node of nodes) {
    if (
      !changedBounds.has(node.id) ||
      node.kind ||
      board.layout.objects[node.id].drawing
    )
      continue;
    const blocker = nodes.find(
      (other) =>
        other.id !== node.id &&
        !other.kind &&
        !board.layout.objects[other.id].drawing &&
        boxesOverlap(
          board.layout.objects[node.id],
          board.layout.objects[other.id],
        ),
    );
    if (blocker)
      throw new AiToolError(
        'object_overlap',
        'Placement would overlap another object.',
        'Move or resize the reported object, shorten its text if auto-sized, or use inspect_placement to choose another slot. The batch was not applied.',
        {
          object: describe(node.id),
          blocker: describe(blocker.id),
          before: original.layout.objects[node.id]
            ? describe(node.id, original)
            : undefined,
        },
      );
  }
  for (const edge of board.edges) {
    const edits = input.edits.filter(
      (e) =>
        (e.type === 'addRelationship' || e.type === 'updateRelationship') &&
        resolve(e.id) === edge.id,
    );
    const ports: { sourceSide?: Side; targetSide?: Side } = {};
    let retargeted = false;
    for (const edit of edits) {
      const changes =
        edit.type === 'addRelationship'
          ? edit
          : edit.type === 'updateRelationship'
            ? edit.changes
            : undefined;
      if (changes?.sourceSide) ports.sourceSide = changes.sourceSide;
      if (changes?.targetSide) ports.targetSide = changes.targetSide;
      if (changes?.source || changes?.target) retargeted = true;
    }
    const moved =
      changedBounds.has(edge.source) || changedBounds.has(edge.target);
    if (retargeted || moved || ports?.sourceSide || ports?.targetSide) {
      try {
        const visual = board.layout.connectors[edge.id];
        delete visual.bendPoints;
        Object.assign(
          visual,
          routeAiConnection(board, edge.source, edge.target, {
            sourceSide:
              ports?.sourceSide ??
              (!retargeted && moved && visual.bendOrigin !== 'automatic'
                ? visual.sourceSide
                : undefined),
            targetSide:
              ports?.targetSide ??
              (!retargeted && moved && visual.bendOrigin !== 'automatic'
                ? visual.targetSide
                : undefined),
          }),
        );
        visual.bendOrigin = 'automatic';
      } catch (error) {
        throw new AiToolError(
          'routing_failed',
          `No clear connector route was found for ${edge.id}.`,
          'Leave more space between endpoints, move obstructions, or omit/change explicit sourceSide/targetSide. Use inspect_placement around the endpoints.',
          {
            relationship:
              [...ids].find(([, persistent]) => persistent === edge.id)?.[0] ??
              edge.id,
            source: describe(edge.source),
            target: describe(edge.target),
            requestedSides: ports,
            reason: error instanceof Error ? error.message : 'Routing failed.',
          },
        );
      }
    }
  }

  validateBoard(board);
  const changes = aiEditDiff(original, board);
  if (!changes.length)
    throw new AiToolError(
      'no_change',
      'The edit does not change the board.',
      'No retry is needed if the requested state already exists. Otherwise read_board and submit the intended differences.',
    );
  return {
    id: allocateId(),
    revision: input.revision,
    legendRevision: input.legendRevision,
    explanation: input.explanation,
    status: 'applied',
    candidate: board,
    created: Object.fromEntries(ids),
    changes,
  };
}
export function planningContext(board: Board, catalog: TypeCatalog) {
  return contextSnapshot(board, catalog, [], 'connections', {
    actionable: true,
    allTypes: true,
  });
}
