import { createHash, randomUUID } from 'node:crypto';
import { allObjects, invariant, parseBoard, record } from '../../board/model';
import {
  buildAiEdit,
  planningContext,
  aiEditDiff,
  aiEditInputSchema,
  inspectPlacementInputSchema,
  readBoardSectionInputSchema,
  type AiEdit,
  type AiEditSummary,
} from '../../board/ai/ai-edits';
import { contextSnapshot, serializeContext } from '../../board/ai/context';
import { inspectPlacement } from '../../board/layout/placement';
import type { LegendState, TypeCatalog } from '../../board/legend/types';
import { BoardDocument } from '../document';
import { WorkspaceFiles } from '../files';
import { AiToolError } from '../../board/ai/errors';
import {
  viewBoardInputSchema,
  planBoardImage,
} from '../../board/ai/inspection';
import {
  equalJson,
  replaceLegend,
  replaceLegendInputSchema,
} from '../../board/legend/edits';

function changeCounts(edit: AiEdit) {
  const counts = { added: 0, updated: 0, removed: 0 };
  for (const change of edit.changes) counts[change.action]++;
  return counts;
}

/** Full before/after records stay local to the canvas; tools receive a small receipt. */
export function aiEditReceipt(edit: AiEdit) {
  return {
    id: edit.id,
    status: edit.status,
    resultingRevision: edit.resultingRevision!,
    counts: changeCounts(edit),
    ...(Object.keys(edit.created).length ? { created: edit.created } : {}),
  };
}

/** Applied changes include requested geometry; candidate documents stay in the host. */
export function aiEditSummary(edit: AiEdit): AiEditSummary {
  return {
    id: edit.id,
    status: edit.status,
    explanation: edit.explanation,
    changes: edit.changes,
    resultingRevision: edit.resultingRevision!,
  };
}

/** Shared direct-edit stream for all views and providers of an open board. */
export class BoardAiEdits {
  current?: AiEdit;
  dismiss(editId: string): void {
    // A delayed dismissal must never hide a newer edit from another view/client.
    if (this.current?.id !== editId) return;
    this.current = undefined;
    this.changed();
  }
  private context?: {
    revision: number;
    legendRevision: string;
    identities: Map<string, string>;
  };
  private resolveReference(
    id: string,
    revision: number,
    legendRevision: string,
  ): string {
    if (!/^[ne][0-9]+$/.test(id)) return id;
    if (
      this.context?.revision !== revision ||
      this.context.legendRevision !== legendRevision
    )
      throw new AiToolError(
        'stale_alias',
        'Context aliases are stale.',
        'Read the board again; n/e aliases belong only to their matching board and Legend revisions.',
        { id, revision },
      );
    const resolved = this.context.identities.get(id);
    if (!resolved)
      throw new AiToolError(
        'unknown_alias',
        'Unknown context alias.',
        'Read the board again and use an n/e alias present in that context.',
        { id },
      );
    return resolved;
  }
  readonly history: AiEdit[] = [];
  selection: string[] = [];
  constructor(
    readonly document: BoardDocument,
    private readonly legend: () => Promise<LegendState>,
    private readonly changed: () => void,
    private readonly files?: () => WorkspaceFiles,
  ) {}
  private requireRevision(revision: number): void {
    if (this.document.text.version !== revision)
      throw new AiToolError(
        'stale_revision',
        'The board changed since this request was prepared.',
        'Read the board again and reconcile your changes before retrying.',
        { expected: revision, actual: this.document.text.version },
      );
    this.document.requireRevision(revision);
  }
  async read(input?: unknown) {
    const section =
      input === undefined
        ? undefined
        : readBoardSectionInputSchema.parse(input);
    const revision = this.document.text.version;
    this.document.rememberCloudRevision();
    const board = parseBoard(this.document.text.getText());
    const legend = await this.legend();
    this.document.requireRevision(revision);
    invariant(!legend.error, legend.error ?? 'Legend is invalid.');
    const ids = section?.ids ?? (section ? this.selection : []);
    if (section && !ids.length)
      throw new AiToolError(
        'empty_selection',
        'No objects or relationships were selected.',
        'Select objects on the canvas or provide IDs from a previous read.',
      );
    const resolved = ids.map((id) => {
      if (!/^[ne][0-9]+$/.test(id)) return id;
      if (
        section?.revision === undefined ||
        section.legendRevision === undefined
      )
        throw new AiToolError(
          'missing_revision',
          'Aliases require their original revisions.',
          'Supply revision and legendRevision from the read that issued these aliases.',
        );
      return this.resolveReference(
        id,
        section.revision,
        section.legendRevision,
      );
    });
    const context = section
      ? contextSnapshot(board, legend.catalog, resolved, 'connections', {
          actionable: true,
          objectAliases: new Map(
            allObjects(board).map((node, i) => [node.id, `n${i + 1}`]),
          ),
          edgeAliases: new Map(
            board.edges.map((edge, i) => [edge.id, `e${i + 1}`]),
          ),
        })
      : planningContext(board, legend.catalog);
    this.context = {
      revision,
      legendRevision: legend.revision,
      identities: context.identities,
    };
    return {
      revision,
      legendRevision: legend.revision,
      board: serializeContext(context),
      selection: this.selection.map(
        (id) =>
          context.aliases.get(id) ??
          [...context.identities].find(
            ([, persistent]) => persistent === id,
          )?.[0] ??
          id,
      ),
      recentEdits: this.history.slice(-3).map((edit) => ({
        id: edit.id,
        resultingRevision: edit.resultingRevision!,
        explanation: edit.explanation.slice(0, 160),
        counts: changeCounts(edit),
      })),
    };
  }
  async readLegend() {
    const revision = this.document.text.version;
    this.document.rememberCloudRevision();
    const legend = await this.legend();
    this.requireRevision(revision);
    this.requireLegend(legend);
    const board = parseBoard(this.document.text.getText());
    return {
      revision,
      legendRevision: legend.revision,
      catalog: legend.catalog,
      ...(board.templates?.length
        ? {
            groupTypes: board.templates.map((template) => ({
              id: template.id,
              name: template.name,
              key: template.key ?? `group-${template.id}`,
            })),
          }
        : {}),
    };
  }
  private requireLegend(legend: LegendState, expected?: string): void {
    if (legend.error)
      throw new AiToolError(
        'invalid_legend',
        legend.error,
        'Repair the existing Legend through Bordje or its native JSON recovery before replacing it.',
      );
    if (expected !== undefined && legend.revision !== expected)
      throw new AiToolError(
        'stale_legend',
        'The Legend changed since this request was prepared.',
        'Call read_legend again and incorporate intervening changes before retrying.',
        { expected, actual: legend.revision },
      );
  }
  async replaceLegend(
    input: unknown,
    validateShapes?: (catalog: TypeCatalog) => Promise<void>,
  ) {
    return this.document.run(async () => {
      const args = replaceLegendInputSchema.parse(input);
      this.requireRevision(args.revision);
      const legend = await this.legend();
      this.requireRevision(args.revision);
      this.requireLegend(legend, args.legendRevision);
      const before = parseBoard(this.document.text.getText());
      const { board, counts } = replaceLegend(
        before,
        legend.catalog,
        args.catalog,
        args.renames,
      );
      if (equalJson(before, board))
        return {
          status: 'unchanged' as const,
          resultingRevision: args.revision,
          legendRevision: legend.revision,
          counts,
        };
      await validateShapes?.(board.legend!);
      const verify = async () => {
        const latest = await this.legend();
        this.requireRevision(args.revision);
        this.requireLegend(latest, args.legendRevision);
      };
      const edit: AiEdit = {
        id: randomUUID(),
        revision: args.revision,
        legendRevision: args.legendRevision,
        explanation: 'Replace Legend',
        status: 'applied',
        candidate: board,
        created: {},
        changes: [
          {
            id: board.id,
            kind: 'board',
            action: 'updated',
            before: { legend: legend.catalog },
            after: { legend: board.legend },
          },
          ...aiEditDiff(before, board),
        ],
      };
      await this.document.replace(args.revision, board, verify, true);
      edit.resultingRevision = this.document.text.version;
      this.current = edit;
      this.history.push(edit);
      if (this.history.length > 10) this.history.shift();
      this.changed();
      const applied = parseBoard(this.document.text.getText()).legend!;
      return {
        id: edit.id,
        status: 'applied' as const,
        resultingRevision: edit.resultingRevision,
        legendRevision: createHash('sha256')
          .update(JSON.stringify(applied))
          .digest('hex'),
        counts,
      };
    });
  }
  async inspect(input: unknown) {
    const args = inspectPlacementInputSchema.parse(input);
    const legend = await this.legend();
    this.requireRevision(args.revision);
    invariant(
      !legend.error && legend.revision === args.legendRevision,
      'The Legend changed. Read the board again.',
    );
    return {
      revision: args.revision,
      legendRevision: legend.revision,
      anchors: inspectPlacement(
        parseBoard(this.document.text.getText()),
        args.ids.map((id) =>
          this.resolveReference(id, args.revision, args.legendRevision),
        ),
        { width: args.width, height: args.height },
      ).map((anchor) => {
        const aliases = new Map(
          [
            ...(this.context?.revision === args.revision &&
            this.context.legendRevision === args.legendRevision
              ? this.context.identities
              : []),
          ].map(([alias, id]) => [id, alias]),
        );
        const alias = (id: string) => aliases.get(id) ?? id;
        return {
          ...anchor,
          id: alias(anchor.id),
          sides: Object.fromEntries(
            Object.entries(anchor.sides).map(([side, data]) => [
              side,
              {
                ...data,
                connectorBlockedBy: data.connectorBlockedBy.map(alias),
                connected: data.connected.map(alias),
                blockedBy: data.blockedBy.map(alias),
                hugBlockedBy: data.hugBlockedBy.map(alias),
              },
            ]),
          ),
        };
      }),
    };
  }
  async imagePlan(input: unknown) {
    const args = viewBoardInputSchema.parse(input);
    this.requireRevision(args.revision);
    const legend = await this.legend();
    this.requireRevision(args.revision);
    if (legend.error || legend.revision !== args.legendRevision)
      throw new AiToolError(
        'stale_legend',
        'The Legend changed.',
        'Read the board again before inspecting its image.',
        { expected: args.legendRevision, actual: legend.revision },
      );
    return {
      revision: args.revision,
      legendRevision: legend.revision,
      plan: planBoardImage(
        parseBoard(this.document.text.getText()),
        legend.catalog,
        args.bounds,
      ),
    };
  }
  async apply(
    input: unknown,
    guard?: () => void,
    selection?: string[],
  ): Promise<AiEdit> {
    return this.document.run(async () => {
      const args = aiEditInputSchema.parse(input);
      this.requireRevision(args.revision);
      const linkedFiles = new Set(
        args.edits.flatMap((edit) => {
          const file =
            edit.type === 'addObject'
              ? edit.file
              : edit.type === 'updateObject'
                ? edit.changes.file
                : undefined;
          return typeof file === 'string' ? [file] : [];
        }),
      );
      const validateLinks = async () => {
        if (!linkedFiles.size) return;
        try {
          invariant(
            this.files,
            'File linking requires a local board workspace.',
          );
          const files = this.files();
          for (const file of linkedFiles) await files.requireFile(file);
        } catch (error) {
          throw new AiToolError(
            'invalid_file_link',
            error instanceof Error ? error.message : 'Invalid file link.',
            'Use an existing regular file inside the board workspace; escaping paths and symlinks are rejected. No board changes were applied.',
          );
        }
      };
      await validateLinks();
      this.requireRevision(args.revision);
      const resolve = (id: string) =>
        this.resolveReference(id, args.revision, args.legendRevision);
      args.preserve = args.preserve?.map(resolve);
      args.movable = args.movable?.map(resolve);
      args.edits = args.edits.map((edit) => {
        if (
          edit.type === 'addObject' ||
          edit.type === 'addGroup' ||
          edit.type === 'addRelationship'
        )
          invariant(
            !/^[ne][0-9]+$/.test(edit.id),
            'Addition IDs must not use reserved n/e context aliases.',
          );
        switch (edit.type) {
          case 'addObject':
            return {
              ...edit,
              placement: edit.placement
                ? { ...edit.placement, anchor: resolve(edit.placement.anchor) }
                : undefined,
            };
          case 'addGroup':
            return { ...edit, members: edit.members.map(resolve) };
          case 'addRelationship':
            return {
              ...edit,
              source: resolve(edit.source),
              target: resolve(edit.target),
            };
          case 'updateObject':
            return {
              ...edit,
              id: resolve(edit.id),
              placement: edit.placement
                ? { ...edit.placement, anchor: resolve(edit.placement.anchor) }
                : undefined,
            };
          case 'setType':
            return { ...edit, id: resolve(edit.id) };
          case 'setMembership':
            return {
              ...edit,
              id: resolve(edit.id),
              parentId: edit.parentId ? resolve(edit.parentId) : null,
            };
          case 'updateRelationship':
            return {
              ...edit,
              id: resolve(edit.id),
              changes: {
                ...edit.changes,
                ...(edit.changes.source
                  ? { source: resolve(edit.changes.source) }
                  : {}),
                ...(edit.changes.target
                  ? { target: resolve(edit.changes.target) }
                  : {}),
              },
            };
          case 'delete':
            return { ...edit, ids: edit.ids.map(resolve) };
          default:
            return edit;
        }
      });
      const legend = await this.legend();
      invariant(!legend.error, legend.error ?? 'Legend is invalid.');
      this.document.requireRevision(args.revision);
      invariant(
        legend.revision === args.legendRevision,
        'The Legend changed. Read the board again.',
      );
      guard?.();
      let edit: AiEdit;
      try {
        edit = buildAiEdit(
          parseBoard(this.document.text.getText()),
          legend.catalog,
          args,
          randomUUID,
          selection?.map(resolve) ?? this.selection,
        );
      } catch (error) {
        if (error instanceof AiToolError && error.details) {
          const aliases = new Map(
            [...(this.context?.identities ?? [])].map(([alias, id]) => [
              id,
              alias,
            ]),
          );
          const rewrite = (value: unknown): unknown => {
            if (typeof value === 'string') return aliases.get(value) ?? value;
            if (Array.isArray(value)) return value.map(rewrite);
            if (record(value))
              return Object.fromEntries(
                Object.entries(value).map(([key, item]) => [
                  key,
                  rewrite(item),
                ]),
              );
            return value;
          };
          throw new AiToolError(
            error.code,
            error.message,
            error.recovery,
            rewrite(error.details) as Record<string, unknown>,
          );
        }
        throw error;
      }
      const recordApplied = () => {
        edit.resultingRevision = this.document.text.version;
        this.current = edit;
        this.history.push(edit);
        if (this.history.length > 10) this.history.shift();
        this.changed();
      };
      try {
        await this.document.replace(
          args.revision,
          edit.candidate,
          async () => {
            guard?.();
            await validateLinks();
            const latest = await this.legend();
            invariant(
              !latest.error && latest.revision === args.legendRevision,
              'The Legend changed before applying the edit. Read the board again.',
            );
            guard?.();
          },
          true,
        );
      } catch (error) {
        // A native save conflict can happen after the edit landed in the buffer.
        if (
          this.document.text.version !== args.revision &&
          aiEditDiff(edit.candidate, parseBoard(this.document.text.getText()))
            .length === 0
        )
          recordApplied();
        throw error;
      }
      recordApplied();
      return edit;
    });
  }
  setSelection(ids: string[]): void {
    const board = parseBoard(this.document.text.getText());
    const known = new Set(
      [...allObjects(board), ...board.edges].map((n) => n.id),
    );
    this.selection = ids.filter((id) => known.has(id));
  }
}
export function toolArgs(value: unknown): { boardHandle: string } {
  invariant(
    record(value) && typeof value.boardHandle === 'string',
    'Invalid tool arguments.',
  );
  return value as { boardHandle: string };
}
