import { nativeEdit } from './native';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  applyOperation,
  allObjects,
  createBoard,
  defaultVisual,
  styledColors,
  parseBoard,
  serializeBoard,
} from '../board/model';
import {
  emptyCatalog,
  editTypes,
  saveObjectType,
  createObjectType,
  legendFilename,
  parseCatalog,
  resolveVisual,
  typedLayout,
  type LegendChange,
  type ObjectType,
} from '../board/legend/types';
import { captureTemplate } from '../board/legend/templates';
import { parseClientMessage } from '../board/protocol/messages';
import { applyTypeIntent, ProjectLegends } from '../host/legend';
import { WorkspaceFiles } from '../host/files';
import { BoardDocument } from '../host/document';

const definition = (): ObjectType => ({
  id: 'function',
  name: 'Function',
  description: 'A callable unit of behavior.',
  style: {
    shape: 'rounded',
    fill: '#223344',
    width: 160,
    height: 80,
  },
});
suite('Project type model', () => {
  test('derives readable text and a related outline from one base colour', () => {
    const light = styledColors('#f0d080');
    const dark = styledColors('#203050');
    assert.equal(light.fill, '#f0d080');
    assert.equal(light.color, '#000000');
    assert.equal(dark.fill, '#203050');
    assert.equal(dark.color, '#ffffff');
    assert.notEqual(light.border, light.fill);
    assert.notEqual(dark.border, dark.fill);
  });
  test('outlines retain the hue of red and magenta base colours', () => {
    const border = styledColors('#cc3366').border;
    const [r, g, b] = border
      .match(/[\da-f]{2}/gi)!
      .map((part) => parseInt(part, 16));
    assert.ok(r > b && b > g, `Expected a reddish outline, got ${border}`);
  });
  test('rejects duplicate keys, unsafe styles, invalid dimensions and malformed definitions', () => {
    const type = definition();
    assert.equal(
      parseCatalog(JSON.stringify({ schemaVersion: 1, types: [type] })).types[0]
        .id,
      type.id,
    );
    for (const types of [
      [type, type],
      [{ ...type, id: 'two\nlines' }],
      [{ ...type, description: 4 }],
      [{ ...type, displayName: 'off' }],
      [{ ...type, group: 42 }],
      [{ ...type, group: '' }],
      [{ ...type, group: '   ' }],
      [{ ...type, group: 'a'.repeat(81) }],
      [{ ...type, group: 'two\nlines' }],
      [{ ...type, group: '\u007f' }],
      [{ ...type, icon: 42 }],
      [{ ...type, icon: 'a'.repeat(33) }],
      [{ ...type, icon: 'two\nlines' }],
      [{ ...type, icon: '\u0000' }],
      [{ ...type, style: { ...type.style, fill: 'url(evil)' } }],
      [{ ...type, style: { ...type.style, width: Infinity } }],
      [{ ...type, style: { ...type.style, textSize: 'huge' } }],
      [{ ...type, style: { ...type.style, bold: 'yes' } }],
      [{ ...type, style: { ...type.style, italic: 1 } }],
    ])
      assert.throws(() =>
        parseCatalog(JSON.stringify({ schemaVersion: 1, types })),
      );
  });
  test('type name visibility is optional and persists explicit on/off values', () => {
    for (const displayName of [undefined, true, false]) {
      const type = { ...definition(), displayName };
      const catalog = parseCatalog(
        JSON.stringify({ schemaVersion: 1, types: [type] }),
      );
      assert.equal(catalog.types[0].displayName, displayName);
    }
  });
  test('optional icons survive catalog parsing and message validation as plain text', () => {
    for (const icon of [undefined, '', '⚙', '👩‍💻', '<svg>']) {
      const type = { ...definition(), icon };
      const catalog = parseCatalog(
        JSON.stringify({ schemaVersion: 1, types: [type] }),
      );
      assert.equal(catalog.types[0].icon, icon);
      assert.doesNotThrow(() =>
        parseClientMessage({
          type: 'intent',
          operationId: randomUUID(),
          revision: 1,
          intent: {
            type: 'saveType',
            legendRevision: 'missing',
            definition: type,
          },
        }),
      );
    }
    assert.throws(() =>
      parseClientMessage({
        type: 'intent',
        operationId: randomUUID(),
        revision: 1,
        intent: {
          type: 'saveType',
          legendRevision: 'missing',
          definition: { ...definition(), icon: {} },
        },
      }),
    );
  });
  test('optional groups round-trip and are validated in webview messages', () => {
    for (const group of [
      undefined,
      'Operations',
      'Data & storage',
      ' Objects ',
    ]) {
      const type = { ...definition(), group };
      const catalog = parseCatalog(
        JSON.stringify({ schemaVersion: 1, types: [type] }),
      );
      assert.equal(catalog.types[0].group, group);
      assert.doesNotThrow(() =>
        parseClientMessage({
          type: 'intent',
          operationId: randomUUID(),
          revision: 1,
          intent: {
            type: 'saveType',
            legendRevision: 'missing',
            definition: type,
          },
        }),
      );
    }
    assert.throws(
      () =>
        parseClientMessage({
          type: 'intent',
          operationId: randomUUID(),
          revision: 1,
          intent: {
            type: 'saveType',
            legendRevision: 'missing',
            definition: { ...definition(), group: {} },
          },
        }),
      /group/,
    );
  });
  test('shared appearance preserves geometry, unknown data and stable references through rename', () => {
    const node = { id: randomUUID(), text: 'Move', typeId: 'function' };
    const visual = {
      ...defaultVisual({ x: 10, y: 20 }),
      width: 350,
      extra: true,
    };
    const layout = typedLayout(visual);
    assert.equal(layout.fill, undefined);
    assert.equal(layout.extra, true);
    const type = { ...definition(), name: 'Callable' };
    const rendered = resolveVisual(node, layout, {
      schemaVersion: 1,
      types: [type],
    });
    assert.equal(rendered.fill, type.style.fill);
    assert.equal(rendered.width, 350);
    assert.equal(rendered.x, 10);
    const board = applyOperation(createBoard(randomUUID(), 'Design'), {
      type: 'addObject',
      node,
      visual: layout,
    });
    assert.deepEqual(parseBoard(serializeBoard(board)), board);
    assert.equal(resolveVisual(node, layout, emptyCatalog()).width, 350);
  });
  test('object overrides promote atomically, resume inheritance and preserve other overrides', () => {
    const type = {
      ...definition(),
      id: 'Function',
      icon: '⚙',
      group: 'Logic',
      style: { ...definition().style, textSize: 'small' as const, bold: true },
    };
    let board = createBoard(randomUUID(), 'Defaults');
    board.legend = { schemaVersion: 1, types: [type] };
    const ids = Array.from({ length: 4 }, () => randomUUID());
    for (const [index, id] of ids.entries())
      board = applyOperation(board, {
        type: 'addObject',
        node: {
          id,
          text: `Object ${index}`,
          comment: 'Local meaning',
          typeId: type.id,
        },
        visual: {
          x: index * 300,
          y: 0,
          width: type.style.width,
          height: type.style.height,
          widthOverride: false,
          heightOverride: false,
        },
      });
    board = applyOperation(board, {
      type: 'updateVisual',
      id: ids[3],
      changes: { fill: '#ff0000', textSize: 'large', width: 400, bold: false },
    });
    board = applyOperation(board, {
      type: 'updateVisual',
      id: ids[0],
      changes: {
        fill: '#abcdef',
        shape: 'ellipse',
        textSize: 'extra-large',
        bold: false,
        italic: true,
        displayName: false,
        width: 260,
        height: 140,
      },
    });
    assert.equal(board.legend!.types[0].style.fill, type.style.fill);
    assert.equal(
      resolveVisual(board.nodes[1], board.layout.objects[ids[1]], board.legend!)
        .textSize,
      'small',
    );
    const promoted = saveObjectType(board, board.legend!, ids[0]);
    assert.deepEqual(promoted.nodes, board.nodes);
    assert.equal(promoted.legend!.types[0].icon, '⚙');
    assert.equal(promoted.legend!.types[0].group, 'Logic');
    for (const id of ids.slice(0, 3)) {
      const visual = resolveVisual(
        promoted.nodes.find((node) => node.id === id)!,
        promoted.layout.objects[id],
        promoted.legend!,
      );
      assert.equal(visual.fill, '#abcdef');
      assert.equal(visual.shape, 'ellipse');
      assert.equal(visual.textSize, 'extra-large');
      assert.equal(visual.bold, false);
      assert.equal(visual.italic, true);
      assert.equal(visual.displayName, false);
      assert.equal(visual.width, 260);
      assert.equal(visual.height, 140);
    }
    assert.equal(promoted.layout.objects[ids[0]].fill, undefined);
    assert.equal(promoted.layout.objects[ids[0]].textSize, undefined);
    const overridden = resolveVisual(
      promoted.nodes[3],
      promoted.layout.objects[ids[3]],
      promoted.legend!,
    );
    assert.equal(overridden.fill, '#ff0000');
    assert.equal(overridden.textSize, 'large');
    assert.equal(overridden.width, 400);
    assert.equal(overridden.bold, false);
    const changed = editTypes(promoted, promoted.legend!, {
      type: {
        ...promoted.legend!.types[0],
        style: {
          ...promoted.legend!.types[0].style,
          fill: '#112233',
          width: 300,
          bold: true,
        },
      },
    });
    assert.equal(
      resolveVisual(
        changed.nodes[0],
        changed.layout.objects[ids[0]],
        changed.legend!,
      ).fill,
      '#112233',
    );
    assert.equal(changed.layout.objects[ids[0]].width, 300);
    assert.equal(
      resolveVisual(
        changed.nodes[3],
        changed.layout.objects[ids[3]],
        changed.legend!,
      ).bold,
      false,
    );
    const detached = editTypes(changed, changed.legend!, {
      removeEntries: [`type:${type.id}`],
    });
    assert.equal(detached.nodes[0].typeId, undefined);
    assert.equal(detached.layout.objects[ids[0]].fill, '#112233');
    assert.equal(detached.layout.objects[ids[0]].displayName, false);
    assert.deepEqual(parseBoard(serializeBoard(promoted)), promoted);
  });
  test('type defaults fit inherited automatic sizing with local text and visibility overrides', () => {
    const type = {
      ...definition(),
      id: 'Function',
      style: {
        ...definition().style,
        widthMode: 'auto' as const,
        heightMode: 'auto' as const,
        textSize: 'large' as const,
        bold: true,
      },
    };
    let board = createBoard(randomUUID(), 'Fit defaults');
    board.legend = { schemaVersion: 1, types: [type] };
    const id = randomUUID();
    board = applyOperation(board, {
      type: 'addObject',
      node: { id, text: 'Hello world', typeId: type.id },
      visual: {
        x: 0,
        y: 0,
        width: 160,
        height: 80,
        widthOverride: false,
        heightOverride: false,
      },
    });
    const width = board.layout.objects[id].width;
    assert.ok(width > 160);
    board = applyOperation(board, {
      type: 'updateVisual',
      id,
      changes: { textSize: 'small', displayName: false },
    });
    assert.ok(board.layout.objects[id].width < width);
    board = applyOperation(board, {
      type: 'updateVisual',
      id,
      changes: { width: 250 },
    });
    assert.equal(board.layout.objects[id].width, 250);
    assert.equal(
      resolveVisual(board.nodes[0], board.layout.objects[id], board.legend!)
        .widthMode,
      'auto',
    );
    assert.equal(board.layout.objects[id].minWidth, 250);
    assert.equal(board.layout.objects[id].widthOverride, true);
    board = applyOperation(board, {
      type: 'transform',
      items: [
        {
          id,
          x: 10,
          y: 10,
          width: 300,
          height: board.layout.objects[id].height,
        },
      ],
    });
    assert.equal(board.layout.objects[id].heightOverride, false);
  });
  test('creating a type captures actuals, assigns it and rejects duplicate names without replacing definitions', () => {
    const id = randomUUID();
    let board = createBoard(randomUUID(), 'New type');
    board.legend = emptyCatalog();
    board = applyOperation(board, {
      type: 'addObject',
      node: {
        id,
        text: 'Local text',
        comment: 'Local comment',
        file: 'source.ts',
        url: 'https://example.com',
        custom: true,
      },
      visual: {
        ...defaultVisual({ x: 20, y: 30 }, 'ellipse'),
        fill: '#abcdef',
        textSize: 'large',
        bold: true,
        italic: true,
        displayName: false,
        width: 320,
        height: 160,
      },
    });
    const created = createObjectType(
      board,
      board.legend!,
      id,
      ' New Data ',
      randomUUID,
    );
    assert.deepEqual(created.nodes[0], {
      ...board.nodes[0],
      typeId: 'New Data',
    });
    assert.deepEqual(created.legend!.types[0], {
      id: 'New Data',
      name: 'New Data',
      description: '',
      displayName: false,
      style: {
        shape: 'ellipse',
        fill: '#abcdef',
        width: 320,
        height: 160,
        textSize: 'large',
        bold: true,
        italic: true,
      },
    });
    assert.equal(created.layout.objects[id].fill, undefined);
    assert.equal(created.layout.objects[id].textSize, undefined);
    assert.equal(created.layout.objects[id].widthOverride, false);
    assert.equal(created.layout.objects[id].x, 20);
    assert.equal(
      resolveVisual(
        created.nodes[0],
        created.layout.objects[id],
        created.legend!,
      ).bold,
      true,
    );
    assert.equal(board.nodes[0].typeId, undefined);
    assert.equal(board.legend!.types.length, 0);
    for (const name of ['New Data', 'new data', ' NEW DATA '])
      assert.throws(
        () => createObjectType(board, created.legend!, id, name, randomUUID),
        /already exists/,
      );
    for (const name of ['', ' ', 'Two\nLines'])
      assert.throws(
        () => createObjectType(board, board.legend!, id, name, randomUUID),
        /name/,
      );
    assert.throws(
      () => createObjectType(created, created.legend!, id, 'Other', randomUUID),
      /untyped/,
    );
    assert.deepEqual(parseBoard(serializeBoard(created)), created);
  });
  test('creating a type for auto-sized nested text keeps its frame fitted to the added type label', () => {
    const id = randomUUID(),
      groupId = randomUUID();
    let board = applyOperation(createBoard(randomUUID(), 'Nested'), {
      type: 'addObject',
      node: { id, text: 'A' },
      visual: {
        ...defaultVisual({ x: 20, y: 20 }),
        widthMode: 'auto',
        heightMode: 'auto',
      },
    });
    board = applyOperation(board, { type: 'createGroup', ids: [id], groupId });
    const created = createObjectType(
      board,
      emptyCatalog(),
      id,
      'A much longer type name',
      randomUUID,
    );
    const child = created.layout.objects[id],
      frame = created.layout.objects[groupId];
    assert.equal(
      created.nodes[0].entries![0].typeId,
      'A much longer type name',
    );
    assert.ok(child.width > board.layout.objects[id].width);
    assert.ok(frame.x + frame.width >= child.x + child.width + 20);
    assert.ok(frame.y + frame.height >= child.y + child.height + 20);
  });
  test('untyped group creation captures its template and reserves ordinary and group names', () => {
    const id = randomUUID();
    const board = applyOperation(createBoard(randomUUID(), 'Group'), {
      type: 'addObject',
      node: {
        id,
        text: 'Local frame',
        comment: 'Local note',
        kind: 'group',
        entries: [],
      },
      visual: {
        ...defaultVisual({ x: 0, y: 0 }, 'group'),
        fill: '#abcdef',
        bold: true,
      },
    });
    const created = createObjectType(
      board,
      emptyCatalog(),
      id,
      'Frame',
      randomUUID,
    );
    assert.equal(created.templates![0].name, 'Frame');
    assert.equal(created.nodes[0].templateId, created.templates![0].id);
    assert.equal(created.nodes[0].text, 'Local frame');
    assert.equal(created.nodes[0].comment, 'Local note');
    assert.equal(created.templates![0].layout.objects[id].fill, '#abcdef');
    assert.equal(created.templates![0].layout.objects[id].bold, true);
    assert.throws(
      () =>
        createObjectType(
          { ...board, templates: created.templates },
          emptyCatalog(),
          id,
          ' frame ',
          randomUUID,
        ),
      /already exists/,
    );
  });
  test('version 2 boards upgrade only when project types are used', () => {
    const board = createBoard(randomUUID(), 'Old');
    board.schemaVersion = 2;
    assert.equal(parseBoard(serializeBoard(board)).schemaVersion, 2);
    const added = applyOperation(board, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'Old object' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    assert.equal(added.schemaVersion, 2);
    const typed = applyOperation(added, {
      type: 'setType',
      id: added.nodes[0].id,
      typeId: 'function',
      visual: typedLayout(added.layout.objects[added.nodes[0].id]),
    });
    assert.equal(typed.schemaVersion, 3);
    assert.equal(typed.nodes[0].id, added.nodes[0].id);
  });
  test('validates legend messages and rejects forged typed operations', () => {
    const envelope = (intent: unknown) => ({
      type: 'intent',
      operationId: randomUUID(),
      revision: 1,
      intent,
    });
    const remove = (entries: unknown) =>
      parseClientMessage(
        envelope({ type: 'removeLegendEntries', legendRevision: '1', entries }),
      );
    assert.doesNotThrow(() =>
      remove(['type:Task', `template:${randomUUID()}`]),
    );
    for (const entries of [
      [],
      ['Task'],
      ['template:invalid'],
      ['type:Task', 'type:Task'],
      [{ id: randomUUID(), name: 'Tasks', entries: ['type:Task'] }],
    ])
      assert.throws(() => remove(entries));
    assert.doesNotThrow(() =>
      parseClientMessage(
        envelope({
          type: 'createObjectType',
          id: randomUUID(),
          name: 'New Data',
          legendRevision: 'missing',
        }),
      ),
    );
    for (const name of ['', 'Two\nLines', 42])
      assert.throws(() =>
        parseClientMessage(
          envelope({
            type: 'createObjectType',
            id: randomUUID(),
            name,
            legendRevision: 'missing',
          }),
        ),
      );
    assert.throws(() =>
      parseClientMessage(
        envelope({
          type: 'addTypedObject',
          typeId: 'two\nlines',
          position: { x: 1, y: 2 },
        }),
      ),
    );
    assert.throws(() =>
      parseClientMessage(
        envelope({
          type: 'saveType',
          legendRevision: 'missing',
          definition: { ...definition(), style: {} },
        }),
      ),
    );
    assert.throws(
      () =>
        parseClientMessage(
          envelope({
            type: 'operation',
            operation: {
              type: 'setType',
              id: randomUUID(),
              typeId: 'function',
              visual: { x: 1, y: 2, width: 100, height: 100 },
            },
          }),
        ),
      /host/,
    );
  });
});
suite('VS Code board legends', () => {
  let directory: string;
  let files: WorkspaceFiles;
  let legends: ProjectLegends;
  async function open(name: string, legacy = false): Promise<BoardDocument> {
    const board = createBoard(randomUUID(), name);
    if (!legacy) board.legend = emptyCatalog();
    await files.create(`${name}.bordje.json`, serializeBoard(board));
    const text = await vscode.workspace.openTextDocument(
      vscode.Uri.file(path.join(directory, `${name}.bordje.json`)),
    );
    return new BoardDocument(text, () => true);
  }
  async function update(document: BoardDocument, change: LegendChange) {
    return document.run(async () => {
      const state = await legends.read(files, document);
      await legends.update(files, state.revision, change, document);
    });
  }
  setup(async () => {
    directory = await fs.mkdtemp(
      path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, 'legend-'),
    );
    files = new WorkspaceFiles(directory);
    legends = new ProjectLegends();
  });
  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await fs.rm(directory, { recursive: true, force: true });
  });
  test('embeds definitions, isolates boards and rejects stale revisions', async () => {
    const one = await open('one'),
      two = await open('two');
    const initial = await legends.read(files, one);
    await update(one, {
      type: { ...definition(), icon: '⚙', group: 'Operations', custom: true },
    });
    assert.deepEqual((await legends.read(files, two)).catalog, emptyCatalog());
    await assert.rejects(
      legends.update(
        files,
        initial.revision,
        { removeEntries: ['type:function'] },
        one,
      ),
      /legend changed/,
    );
    const persisted = parseBoard(
      await fs.readFile(one.text.uri.fsPath, 'utf8'),
    );
    assert.equal(persisted.legend!.types[0].icon, '⚙');
    assert.equal(persisted.legend!.types[0].custom, true);
    assert.deepEqual((await fs.readdir(directory)).sort(), [
      'one.bordje.json',
      'two.bordje.json',
    ]);
    const before = await legends.read(files, one);
    const outcomes = await Promise.allSettled([
      one.run(() =>
        legends.update(
          files,
          before.revision,
          { type: { ...definition(), name: 'Callable' } },
          one,
        ),
      ),
      one.run(() =>
        legends.update(
          files,
          before.revision,
          { removeEntries: ['type:function'] },
          one,
        ),
      ),
    ]);
    assert.equal(outcomes[0].status, 'fulfilled');
    assert.equal(outcomes[1].status, 'rejected');
  });
  test('mixed Legend removal detaches nested and captured instances in one native Undo step', async () => {
    const document = await open('mixed-removal');
    const board = parseBoard(document.text.getText());
    const catalog = { ...emptyCatalog(), types: [definition()] };
    board.legend = catalog;
    const outer = randomUUID(),
      frame = randomUUID(),
      child = randomUUID();
    board.nodes = [
      {
        id: outer,
        kind: 'group',
        text: 'Outer',
        entries: [
          {
            id: frame,
            kind: 'group',
            text: 'Frame',
            entries: [{ id: child, text: 'Child', typeId: 'function' }],
          },
        ],
      },
    ];
    board.layout.objects[outer] = defaultVisual({ x: 0, y: 0 }, 'group');
    board.layout.objects[frame] = defaultVisual({ x: 20, y: 20 }, 'group');
    board.layout.objects[child] = typedLayout(defaultVisual({ x: 40, y: 40 }));
    const group = captureTemplate(board, catalog, frame, 'Frame', randomUUID());
    group.icon = '★';
    group.layout.objects[frame].fill = '#abcdef';
    board.nodes[0].entries![0].templateId = group.id;
    const kept = captureTemplate(board, catalog, outer, 'Outer', randomUUID());
    board.templates = [group, kept];
    board.legendOrder = [
      {
        id: randomUUID(),
        name: 'Types',
        entries: ['type:function', `template:${group.id}`],
      },
      `template:${kept.id}`,
    ];
    const groupsOnly = editTypes({ ...board, legend: undefined }, catalog, {
      removeEntries: [`template:${group.id}`],
    });
    assert.equal(groupsOnly.legend, undefined);
    assert.equal(
      groupsOnly.nodes[0].entries![0].entries![0].typeId,
      'function',
    );
    assert.equal(groupsOnly.nodes[0].entries![0].templateId, undefined);
    await document.replace(document.text.version, board);
    await vscode.window.showTextDocument(document.text);
    const before = document.text.getText();
    await assert.rejects(
      update(document, { removeEntries: ['type:function', 'type:missing'] }),
      /entries changed/,
    );
    assert.equal(document.text.getText(), before);
    await update(document, {
      removeEntries: ['type:function', `template:${group.id}`],
    });
    const after = document.text.getText();
    const next = parseBoard(after);
    assert.deepEqual(next.legend!.types, []);
    assert.deepEqual(
      next.templates!.map((item) => item.id),
      [kept.id],
    );
    assert.deepEqual(next.legendOrder, [`template:${kept.id}`]);
    for (const { root, layout } of [
      { root: next.nodes[0], layout: next.layout },
      next.templates![0],
    ]) {
      const instance = root.entries![0];
      assert.equal(instance.templateId, undefined);
      assert.equal(layout.objects[frame].icon, '★');
      assert.equal(layout.objects[frame].fill, '#abcdef');
      assert.equal(instance.entries![0].typeId, undefined);
      assert.equal(instance.entries![0].text, 'Child');
      assert.equal(layout.objects[child].fill, '#223344');
    }
    await nativeEdit(document.text, 'undo');
    assert.equal(document.text.getText(), before);
    await nativeEdit(document.text, 'redo');
    assert.equal(document.text.getText(), after);
  });
  test('creates and assigns a type from actuals with one native Undo/Redo step', async () => {
    const document = await open('create-from-object');
    const id = randomUUID();
    await document.apply(document.text.version, {
      type: 'addObject',
      node: { id, text: 'Local text', comment: 'Local comment' },
      visual: {
        ...defaultVisual({ x: 30, y: 40 }),
        fill: '#abcdef',
        textSize: 'large',
        bold: true,
        italic: true,
        displayName: false,
        width: 280,
      },
    });
    await vscode.window.showTextDocument(document.text);
    const before = document.text.getText();
    const state = await legends.read(files, document);
    await document.run(() =>
      legends.createObject(files, state.revision, id, 'New Data', document),
    );
    const after = document.text.getText();
    const board = parseBoard(after);
    assert.equal(board.nodes[0].typeId, 'New Data');
    assert.equal(board.nodes[0].text, 'Local text');
    assert.equal(board.legend!.types[0].style.fill, '#abcdef');
    assert.equal(board.legend!.types[0].style.textSize, 'large');
    assert.equal(board.layout.objects[id].fill, undefined);
    await assert.rejects(
      legends.createObject(files, state.revision, id, 'Other', document),
      /legend changed/,
    );
    await nativeEdit(document.text, 'undo');
    assert.equal(document.text.getText(), before);
    await nativeEdit(document.text, 'redo');
    assert.equal(document.text.getText(), after);
  });
  test('promotes object overrides and resets them in one native Undo/Redo step', async () => {
    const document = await open('promote');
    await update(document, { type: { ...definition(), name: 'Function' } });
    const catalog = (await legends.read(files, document)).catalog;
    const ids: string[] = [];
    for (const x of [0, 400])
      ids.push(
        (await applyTypeIntent(document, document.text.version, catalog, {
          type: 'addTypedObject',
          typeId: 'Function',
          position: { x, y: 0 },
        }))!,
      );
    await document.apply(document.text.version, {
      type: 'updateVisual',
      id: ids[0],
      changes: {
        fill: '#abcdef',
        textSize: 'large',
        bold: true,
        displayName: false,
        width: 280,
      },
    });
    await vscode.window.showTextDocument(document.text);
    const before = document.text.getText();
    const state = await legends.read(files, document);
    await document.run(() =>
      legends.saveObject(files, state.revision, ids[0], document),
    );
    const after = document.text.getText();
    const board = parseBoard(after);
    assert.equal(board.legend!.types[0].style.fill, '#abcdef');
    assert.equal(board.layout.objects[ids[0]].fill, undefined);
    assert.equal(board.layout.objects[ids[0]].widthOverride, false);
    assert.equal(board.layout.objects[ids[1]].width, 280);
    assert.equal(
      resolveVisual(board.nodes[1], board.layout.objects[ids[1]], board.legend!)
        .bold,
      true,
    );
    await assert.rejects(
      legends.saveObject(files, state.revision, ids[0], document),
      /legend changed/,
    );
    await nativeEdit(document.text, 'undo');
    assert.equal(document.text.getText(), before);
    await nativeEdit(document.text, 'redo');
    assert.equal(document.text.getText(), after);
  });
  test('renaming a legacy key updates all references in one native undoable edit', async () => {
    const document = await open('rename');
    const board = parseBoard(document.text.getText());
    const id = randomUUID();
    board.legend = { schemaVersion: 1, types: [definition()] };
    board.nodes.push({ id, text: 'Local text', typeId: 'function' });
    board.layout.objects[id] = defaultVisual({ x: 20, y: 40 });
    await document.replace(document.text.version, board);
    await vscode.window.showTextDocument(document.text);
    const before = document.text.getText();
    const state = await legends.read(files, document);
    await document.run(() =>
      legends.update(
        files,
        state.revision,
        {
          type: { ...definition(), name: 'Player data ⚙' },
          previousTypeId: 'function',
        },
        document,
      ),
    );
    assert.equal(
      parseBoard(document.text.getText()).nodes[0].typeId,
      'Player data ⚙',
    );
    assert.equal(
      parseBoard(document.text.getText()).legend!.types[0].id,
      'Player data ⚙',
    );
    await nativeEdit(document.text, 'undo');
    assert.equal(document.text.getText(), before);
    await nativeEdit(document.text, 'redo');
    assert.equal(
      parseBoard(document.text.getText()).nodes[0].typeId,
      'Player data ⚙',
    );
  });
  test('imports legacy catalogs without changing them; embedded and new legends stay independent', async () => {
    const legacy = {
      ...emptyCatalog(),
      custom: 'preserved',
      types: [definition()],
    };
    await files.create(legendFilename, JSON.stringify(legacy));
    const old = await open('old', true),
      fresh = await open('fresh');
    assert.deepEqual((await legends.read(files, old)).catalog, legacy);
    assert.deepEqual(
      (await legends.read(files, fresh)).catalog,
      emptyCatalog(),
    );
    await update(old, { type: { ...definition(), name: 'Local' } });
    assert.equal(parseBoard(old.text.getText()).legend!.custom, 'preserved');
    assert.equal(
      (await legends.read(files, old)).catalog.types[0].name,
      'Local',
    );
    assert.deepEqual(
      JSON.parse(
        await fs.readFile(path.join(directory, legendFilename), 'utf8'),
      ),
      legacy,
    );
  });
  test('copies and merges legends through the native clipboard with board undo and redo', async () => {
    const one = await open('one'),
      two = await open('two');
    await update(one, {
      type: { ...definition(), icon: '⚙', group: 'Operations' },
    });
    await update(two, {
      type: { ...definition(), description: 'Old meaning' },
    });
    await update(two, { type: { ...definition(), id: 'data', name: 'Data' } });
    await vscode.window.showTextDocument(two.text);
    const before = two.text.getText();
    const previous = await vscode.env.clipboard.readText();
    try {
      await legends.copy(files, one);
      const paste = parseCatalog(await vscode.env.clipboard.readText());
      const state = await legends.read(files, two);
      await two.run(() =>
        legends.update(files, state.revision, { paste }, two),
      );
      const types = (await legends.read(files, two)).catalog.types;
      assert.deepEqual(
        types.map((type) => type.id),
        ['Function', 'Data'],
      );
      assert.equal(types[0].group, 'Operations');
      assert.equal(types[0].icon, '⚙');
      await nativeEdit(two.text, 'undo');
      assert.equal(two.text.getText(), before);
      await nativeEdit(two.text, 'redo');
      assert.equal(
        (await legends.read(files, two)).catalog.types[0].name,
        'Function',
      );
      await update(two, { removeEntries: ['type:Function'] });
      assert.equal((await legends.read(files, one)).catalog.types.length, 1);
    } finally {
      await vscode.env.clipboard.writeText(previous);
    }
  });
  test('reads unsaved board definitions and recovers malformed legends without blocking canvas edits', async () => {
    const document = await open('one');
    const board = parseBoard(document.text.getText());
    board.legend = {
      schemaVersion: 1,
      types: [{ ...definition(), description: 'Unsaved draft' }],
    };
    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      document.text.uri,
      new vscode.Range(
        document.text.positionAt(0),
        document.text.positionAt(document.text.getText().length),
      ),
      serializeBoard(board),
    );
    await vscode.workspace.applyEdit(edit);
    assert.equal(
      (await legends.read(files, document)).catalog.types[0].description,
      'Unsaved draft',
    );
    assert.equal(
      parseBoard(await fs.readFile(document.text.uri.fsPath, 'utf8')).legend!
        .types.length,
      0,
    );
    board.legend = { schemaVersion: 1, types: [definition(), definition()] };
    await document.replace(document.text.version, board);
    assert.match((await legends.state(files, document)).error!, /Duplicate/);
    await assert.rejects(update(document, { type: definition() }));
    await document.apply(document.text.version, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'Still editable' },
      visual: defaultVisual({ x: 0, y: 0 }),
    });
    board.legend = emptyCatalog();
    await document.replace(document.text.version, board);
    assert.equal((await legends.state(files, document)).error, undefined);
  });
  test('typed objects use board-local styles and detach undoably without changing source', async () => {
    const document = await open('one');
    await files.create('source.ts', 'export const value = 1;');
    await update(document, { type: definition() });
    const { catalog } = await legends.read(files, document);
    await applyTypeIntent(document, document.text.version, catalog, {
      type: 'addTypedObject',
      typeId: 'Function',
      position: { x: 70, y: 90 },
    });
    const board = parseBoard(document.text.getText()),
      id = board.nodes[0].id;
    assert.equal(board.layout.objects[id].fill, undefined);
    await vscode.window.showTextDocument(document.text);
    await applyTypeIntent(document, document.text.version, catalog, {
      type: 'assignType',
      id,
    });
    assert.equal(
      parseBoard(document.text.getText()).layout.objects[id].fill,
      definition().style.fill,
    );
    await nativeEdit(document.text, 'undo');
    assert.equal(
      parseBoard(document.text.getText()).nodes[0].typeId,
      'Function',
    );
    await nativeEdit(document.text, 'redo');
    assert.equal(
      parseBoard(document.text.getText()).nodes[0].typeId,
      undefined,
    );
    assert.equal(
      await fs.readFile(path.join(directory, 'source.ts'), 'utf8'),
      'export const value = 1;',
    );
  });
  for (const legacy of [false, true]) {
    test(`deleting a ${legacy ? 'legacy' : 'board-local'} type detaches all matching objects with settings and native undo intact`, async () => {
      const document = await open('deletion', legacy);
      const catalog = {
        ...emptyCatalog(),
        types: [
          {
            ...definition(),
            style: {
              ...definition().style,
              shape: 'diamond' as const,
              fill: 'keyword',
            },
          },
          { ...definition(), id: 'data', name: 'Data' },
        ],
      };
      const board = parseBoard(document.text.getText());
      if (legacy) await files.create(legendFilename, JSON.stringify(catalog));
      else board.legend = catalog;
      await files.create('source.ts', 'export const value = 1;');
      const typed = (text: string) => ({
        id: randomUUID(),
        text,
        typeId: 'function',
        comment: 'Keep this comment.',
        custom: { retained: true },
      });
      const root = { ...typed('Root'), file: 'source.ts' };
      const member = typed('Nested member');
      const nested = {
        ...typed('Nested group'),
        kind: 'group' as const,
        entries: [member],
      };
      const group = {
        ...typed('Group'),
        kind: 'group' as const,
        entries: [nested],
      };
      const hidden = typed('Hidden member');
      const frame = {
        ...typed('Nested group'),
        kind: 'group' as const,
        entries: [hidden],
      };
      const other = { ...typed('Other type'), typeId: 'data' };
      const untyped = { id: randomUUID(), text: 'Untyped' };
      board.nodes = [root, group, frame, other, untyped];
      for (const [index, node] of allObjects(board).entries()) {
        const visual = {
          ...defaultVisual({ x: index * 500, y: 100 }),
          width: 300 + index * 10,
          height: 200 + index * 10,
          textSize: 'large' as const,
          bold: true,
          italic: true,
          underline: true,
          zIndex: index,
          custom: { layout: true },
          ...(node.kind === 'group'
            ? { groupOutline: false, groupFill: true }
            : {}),
        };
        board.layout.objects[node.id] = node.typeId
          ? typedLayout(visual)
          : visual;
      }
      await document.replace(document.text.version, board);
      await vscode.window.showTextDocument(document.text);
      const before = document.text.getText();
      const expected = structuredClone(board);
      expected.legend = { ...catalog, types: [catalog.types[1]] };
      for (const node of allObjects(expected)) {
        if (node.typeId !== 'function') continue;
        expected.layout.objects[node.id] = resolveVisual(
          node,
          board.layout.objects[node.id],
          catalog,
        );
        delete node.typeId;
      }

      await update(document, { removeEntries: ['type:function'] });

      const after = document.text.getText();
      assert.deepEqual(parseBoard(after), expected);
      assert.deepEqual(
        parseBoard(await fs.readFile(document.text.uri.fsPath, 'utf8')),
        expected,
      );
      assert.equal(expected.layout.objects[root.id].shape, 'diamond');
      assert.equal(expected.layout.objects[root.id].fill, 'keyword');
      assert.equal(expected.layout.objects[root.id].width, 300);
      assert.equal(expected.layout.objects[group.id].shape, 'group');
      assert.equal(expected.layout.objects[frame.id].shape, 'group');
      await nativeEdit(document.text, 'undo');
      assert.equal(document.text.getText(), before);
      await nativeEdit(document.text, 'redo');
      assert.equal(document.text.getText(), after);
      assert.equal(
        await fs.readFile(path.join(directory, 'source.ts'), 'utf8'),
        'export const value = 1;',
      );
      if (legacy)
        assert.deepEqual(
          JSON.parse(
            await fs.readFile(path.join(directory, legendFilename), 'utf8'),
          ),
          catalog,
        );
    });
  }
  test('rejects legacy catalogs escaping the workspace', async () => {
    const outside = await fs.mkdtemp(
      path.join(path.dirname(directory), 'outside-'),
    );
    try {
      await fs.writeFile(
        path.join(outside, legendFilename),
        JSON.stringify(emptyCatalog()),
      );
      await fs.symlink(
        path.join(outside, legendFilename),
        path.join(directory, legendFilename),
      );
      const document = await open('old', true);
      assert.match((await legends.state(files, document)).error!, /outside/);
      await assert.rejects(update(document, { type: definition() }), /outside/);
    } finally {
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
});
