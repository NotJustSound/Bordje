import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
} from '../board/model';
import { editTemplate, groupTypeSettings } from '../board/legend/templates';
import {
  emptyCatalog,
  resolveVisual,
  type ObjectType,
  type TypeCatalog,
} from '../board/legend/types';
import { replaceLegend } from '../board/legend/edits';
import { createEmptyBoard } from '../host/board-creation';
import { WorkspaceFiles } from '../host/files';
import { BoardDocument } from '../host/document';
import { BoardAiEdits } from '../host/ai/ai-edits';
import { ProjectLegends } from '../host/legend';
import { BoardConnection } from '../mcp/connection';
import { AiToolError } from '../board/ai/errors';
import { nativeEdit } from './native';
import { withCodexEnvironment } from './codex';
import { setupAiTools } from './ai-setup';

const definition = (name: string): ObjectType => ({
  id: name,
  name,
  description: 'A diagram type',
  style: { shape: 'rounded', fill: '#223344', width: 160, height: 80 },
});

suite('AI board and Legend management', () => {
  let directory: string;
  setup(async () => {
    directory = await fs.mkdtemp(
      path.join(
        vscode.workspace.workspaceFolders![0].uri.fsPath,
        'management-',
      ),
    );
  });
  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await fs.rm(directory, { recursive: true, force: true });
  });
  test('creates an empty board exclusively and rejects traversal, parent files and outside symlinks', async () => {
    const files = new WorkspaceFiles(directory);
    const created = await createEmptyBoard(files, {
      location: 'plans/sub',
      name: 'Design',
    });
    assert.equal(created.path, 'plans/sub/Design.bordje.json');
    const text = await fs.readFile(path.join(directory, created.path), 'utf8');
    const board = parseBoard(text);
    assert.equal(board.name, 'Design');
    assert.equal(board.schemaVersion, 3);
    assert.deepEqual(board.nodes, []);
    assert.deepEqual(board.edges, []);
    assert.deepEqual(board.legend, emptyCatalog());
    await assert.rejects(
      createEmptyBoard(files, { location: 'plans/sub', name: 'Design' }),
      (error) => error instanceof AiToolError && error.code === 'board_exists',
    );
    assert.equal(
      await fs.readFile(path.join(directory, created.path), 'utf8'),
      text,
    );
    for (const location of ['../escape', '/tmp/escape', 'a/../escape'])
      await assert.rejects(
        createEmptyBoard(files, { location, name: 'Unsafe' }),
      );
    await assert.rejects(
      createEmptyBoard(files, { location: '.', name: '../Unsafe' }),
    );
    await files.create('parent', 'source');
    await assert.rejects(
      createEmptyBoard(files, { location: 'parent', name: 'Unsafe' }),
      /directory|ENOTDIR|EEXIST/,
    );
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-outside-'));
    try {
      await fs.symlink(outside, path.join(directory, 'outside'), 'dir');
      await assert.rejects(
        createEmptyBoard(files, { location: 'outside', name: 'Unsafe' }),
        /outside/,
      );
      assert.deepEqual(await fs.readdir(outside), []);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
    const suffix = await createEmptyBoard(files, {
      location: '.',
      name: 'Other.bordje.json',
    });
    assert.equal(suffix.path, 'Other.bordje.json');
  });
  test('replaces a catalog while preserving geometry, unknown fields, removed appearance and nested template references', () => {
    const old: TypeCatalog = {
      schemaVersion: 1,
      custom: 'kept',
      types: [definition('Old'), definition('Removed')],
    };
    const board = createBoard(randomUUID(), 'Nested');
    const frame = randomUUID(),
      a = randomUUID(),
      b = randomUUID(),
      template = randomUUID(),
      root = randomUUID(),
      child = randomUUID();
    board.nodes = [
      {
        id: frame,
        kind: 'group',
        text: 'Frame',
        entries: [
          { id: a, text: 'A', typeId: 'Old' },
          { id: b, text: 'B', typeId: 'Removed' },
        ],
      },
    ];
    board.layout.objects = {
      [frame]: defaultVisual({ x: 0, y: 0 }, 'group'),
      [a]: { x: 20, y: 20, width: 160, height: 80 },
      [b]: { x: 20, y: 120, width: 160, height: 80 },
    };
    board.templates = [
      {
        id: template,
        key: 'Bundle',
        name: 'Bundle',
        root: {
          id: root,
          kind: 'group',
          text: '',
          entries: [{ id: child, text: 'Child', typeId: 'Old' }],
        },
        edges: [],
        layout: {
          objects: {
            [root]: defaultVisual({ x: 0, y: 0 }, 'group'),
            [child]: { x: 20, y: 20, width: 160, height: 80 },
          },
          connectors: {},
        },
      },
    ];
    board.legend = old;
    board.custom = { retained: true };
    const catalog = {
      ...old,
      types: [
        { ...definition('New'), custom: { preserved: true } },
        definition('Added'),
      ],
    };
    const result = replaceLegend(board, old, catalog, [
      { from: 'Old', to: 'New' },
    ]);
    assert.equal(result.board.nodes[0].entries![0].typeId, 'New');
    assert.equal(result.board.templates![0].root.entries![0].typeId, 'New');
    assert.equal(result.board.nodes[0].entries![1].typeId, undefined);
    assert.deepEqual(result.board.layout.objects[a], board.layout.objects[a]);
    assert.deepEqual(
      result.board.layout.objects[b],
      resolveVisual(board.nodes[0].entries![1], board.layout.objects[b], old),
    );
    assert.deepEqual(result.board.custom, board.custom);
    assert.deepEqual(result.board.legend, catalog);
    assert.deepEqual(result.counts, {
      added: 1,
      updated: 1,
      removed: 1,
      renamed: 1,
    });
    assert.equal(board.nodes[0].entries![0].typeId, 'Old');
    for (const types of [
      [definition('Name'), definition(' name ')],
      [definition('Bundle')],
    ])
      assert.throws(
        () => replaceLegend(board, old, { schemaVersion: 1, types }),
        (error) =>
          error instanceof AiToolError && error.code === 'duplicate_type',
      );
    assert.throws(
      () =>
        replaceLegend(board, old, catalog, [
          { from: 'Old', to: 'New' },
          { from: 'Removed', to: 'New' },
        ]),
      /Multiple/,
    );
    assert.throws(
      () =>
        replaceLegend(board, old, catalog, [{ from: 'Missing', to: 'New' }]),
      /rename/,
    );
  });
  test('reads unsaved complete catalogs and guards both revisions including legacy changes immediately before commit', async () => {
    const files = new WorkspaceFiles(directory),
      legends = new ProjectLegends();
    const board = createBoard(randomUUID(), 'Unsaved');
    board.legend = {
      schemaVersion: 1,
      custom: true,
      types: [definition('Unused')],
    };
    await files.create('Unsaved.bordje.json', serializeBoard(board));
    const text = await vscode.workspace.openTextDocument(
      vscode.Uri.file(path.join(directory, 'Unsaved.bordje.json')),
    );
    const document = new BoardDocument(text);
    const ai = new BoardAiEdits(
      document,
      () => legends.read(files, document),
      () => undefined,
    );
    await document.apply(text.version, {
      type: 'setBoardComment',
      comment: 'Unsaved changes',
    });
    const read = await ai.readLegend();
    assert.deepEqual(read.catalog, board.legend);
    assert.equal(read.revision, text.version);
    assert.equal(text.isDirty, true);
    const args = {
      boardHandle: 'test',
      revision: read.revision,
      legendRevision: read.legendRevision,
      catalog: { ...read.catalog, types: [definition('New')] },
    };
    await document.apply(text.version, {
      type: 'setBoardComment',
      comment: 'User update',
    });
    await assert.rejects(
      ai.replaceLegend(args),
      (error) =>
        error instanceof AiToolError && error.code === 'stale_revision',
    );
    await assert.rejects(
      ai.replaceLegend({
        ...args,
        revision: text.version,
        legendRevision: 'old',
      }),
      (error) => error instanceof AiToolError && error.code === 'stale_legend',
    );
    const before = text.getText();
    let reads = 0;
    const guarded = new BoardAiEdits(
      document,
      async () => ({
        ...(await legends.read(files, document)),
        revision: ++reads === 1 ? 'legacy-before' : 'legacy-after',
      }),
      () => undefined,
    );
    await assert.rejects(
      guarded.replaceLegend({
        ...args,
        revision: text.version,
        legendRevision: 'legacy-before',
      }),
      /Legend changed/,
    );
    assert.equal(text.getText(), before);
    const fresh = await ai.readLegend();
    const unchanged = await ai.replaceLegend({
      ...args,
      revision: fresh.revision,
      legendRevision: fresh.legendRevision,
      catalog: fresh.catalog,
    });
    assert.equal(unchanged.status, 'unchanged');
    assert.deepEqual(unchanged.counts, {
      added: 0,
      updated: 0,
      removed: 0,
      renamed: 0,
    });
    assert.equal(text.getText(), before);
  });
  test('creates from an empty connected window and edits Legends over the real extension bridge with native Undo/Redo', async () => {
    await withCodexEnvironment(async () => {
      await setupAiTools('Codex');
    }, false);
    const setup = await vscode.env.clipboard.readText();
    const commandArgs = JSON.parse(
      setup.match(/^args = (.+)$/m)![1],
    ) as string[];
    const registry = commandArgs[commandArgs.indexOf('--registry') + 1];
    const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const connection = new BoardConnection(registry, root);
    const listing = (await connection.call('list_boards', {})) as {
      windows: { windowId: string }[];
    };
    const created = (await connection.call('create_empty_board', {
      location: path.relative(root, directory).split(path.sep).join('/'),
      name: 'Connected',
      windowId: listing.windows[0].windowId,
    })) as {
      path: string;
      boardHandle: string;
      revision: number;
      legendRevision: string;
    };
    assert.ok(created.boardHandle);
    const text = await vscode.workspace.openTextDocument(
      vscode.Uri.file(path.join(root, created.path)),
    );
    assert.deepEqual(parseBoard(text.getText()).nodes, []);
    const initial = (await connection.call('read_legend', {
      boardHandle: created.boardHandle,
    })) as { revision: number; legendRevision: string; catalog: TypeCatalog };
    assert.deepEqual(initial.catalog, emptyCatalog());
    const catalog = {
      schemaVersion: 1 as const,
      custom: 'roundtrip',
      types: [definition('Step')],
    };
    const receipt = (await connection.call('replace_legend', {
      boardHandle: created.boardHandle,
      ...initial,
      catalog,
    })) as { resultingRevision: number; legendRevision: string };
    assert.equal(receipt.resultingRevision, text.version);
    assert.deepEqual(parseBoard(text.getText()).legend, catalog);
    assert.ok(JSON.stringify(receipt).length < 400);
    await nativeEdit(text, 'undo');
    assert.deepEqual(parseBoard(text.getText()).legend, emptyCatalog());
    await nativeEdit(text, 'redo');
    assert.deepEqual(parseBoard(text.getText()).legend, catalog);
    const current = (await connection.call('read_legend', {
      boardHandle: created.boardHandle,
    })) as typeof initial;
    const missing = {
      ...catalog,
      types: [
        {
          ...definition('Custom'),
          style: {
            ...definition('Custom').style,
            shape: `custom:${'a'.repeat(64)}`,
          },
        },
      ],
    };
    await assert.rejects(
      connection.call('replace_legend', {
        boardHandle: created.boardHandle,
        revision: current.revision,
        legendRevision: current.legendRevision,
        catalog: missing,
      }),
      (error) => error instanceof AiToolError && error.code === 'missing_shape',
    );
    assert.deepEqual(parseBoard(text.getText()).legend, catalog);
    const snapshot = (await connection.call('read_board', {
      boardHandle: created.boardHandle,
    })) as { revision: number; legendRevision: string };
    await connection.call('apply_edits', {
      boardHandle: created.boardHandle,
      revision: snapshot.revision,
      legendRevision: snapshot.legendRevision,
      explanation: 'Add step',
      edits: [
        {
          type: 'addObject',
          id: 'step',
          text: 'Run',
          typeId: 'Step',
          position: { x: 0, y: 0 },
        },
      ],
    });
    assert.equal(parseBoard(text.getText()).nodes[0].typeId, 'Step');
    const fresh = (await connection.call('read_legend', {
      boardHandle: created.boardHandle,
    })) as typeof initial;
    await connection.call('replace_legend', {
      boardHandle: created.boardHandle,
      revision: fresh.revision,
      legendRevision: fresh.legendRevision,
      catalog: { ...catalog, types: [definition('Action')] },
      renames: [{ from: 'Step', to: 'Action' }],
    });
    assert.equal(parseBoard(text.getText()).nodes[0].typeId, 'Action');
    assert.equal(
      parseBoard(await fs.readFile(text.uri.fsPath, 'utf8')).nodes[0].typeId,
      'Action',
    );
    await assert.rejects(
      connection.call('replace_legend', {
        boardHandle: created.boardHandle,
        revision: fresh.revision,
        legendRevision: fresh.legendRevision,
        catalog,
      }),
      /changed/,
    );
  });
  test('exposes group type compositions through readLegend and supports typed group edits with native Undo/Redo', async () => {
    const header = randomUUID(),
      attr = randomUUID(),
      root = randomUUID();
    let board = createBoard(randomUUID(), 'UML');
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: header, text: 'Class' },
      visual: {
        ...defaultVisual({ x: 0, y: 0 }, 'rectangle'),
        width: 200,
        height: 48,
      },
    });
    board = applyOperation(board, {
      type: 'addObject',
      node: { id: attr, text: 'field: string' },
      visual: {
        ...defaultVisual({ x: 0, y: 48 }, 'rectangle'),
        width: 200,
        height: 48,
      },
    });
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [header, attr],
      groupId: root,
    });
    board = editTemplate(
      board,
      emptyCatalog(),
      {
        type: 'saveTemplate',
        id: root,
        name: 'UML',
        description: 'Reusable class',
      },
      randomUUID,
    );
    const template = board.templates![0];
    const files = new WorkspaceFiles(directory);
    const legends = new ProjectLegends();
    await files.create('UML.bordje.json', serializeBoard(board));
    const text = await vscode.workspace.openTextDocument(
      vscode.Uri.file(path.join(directory, 'UML.bordje.json')),
    );
    await vscode.window.showTextDocument(text);
    const document = new BoardDocument(text);
    const ai = new BoardAiEdits(
      document,
      () => legends.read(files, document),
      () => undefined,
    );
    const legendRead = await ai.readLegend();
    assert.equal(legendRead.groupTypes?.length, 1);
    assert.equal(legendRead.groupTypes![0].name, 'UML');
    assert.equal(legendRead.groupTypes![0].style.shape, 'group');
    assert.ok(legendRead.groupTypes![0].composition?.includes('field: string'));

    const read = await ai.read();
    assert.ok(read.board.includes('type "UML" "UML" {kind: "group"'));
    assert.ok(read.board.includes('hasTemplate: true'));

    const before = text.getText();
    await ai.apply({
      boardHandle: 'test',
      revision: read.revision,
      legendRevision: read.legendRevision,
      explanation: 'Add typed UML group',
      edits: [
        {
          type: 'addGroup',
          id: 'order',
          text: 'Order',
          typeId: 'UML',
          members: ['title'],
        },
        {
          type: 'addObject',
          id: 'title',
          text: 'Order',
          position: { x: 400, y: 100 },
        },
      ],
    });
    const afterBoard = parseBoard(text.getText());
    const added = afterBoard.nodes.find((n) => n.text === 'Order')!;
    assert.equal(added.templateId, template.id);
    const updated = editTemplate(
      afterBoard,
      emptyCatalog(),
      {
        type: 'updateTemplate',
        templateId: template.id,
        settings: { ...groupTypeSettings(template), fill: '#772233' },
      },
      randomUUID,
    );
    assert.equal(updated.layout.objects[added.id].fill, '#772233');

    await nativeEdit(text, 'undo');
    assert.equal(text.getText(), before);
    await nativeEdit(text, 'redo');
    assert.ok(parseBoard(text.getText()).nodes.some((n) => n.text === 'Order'));
  });
});
