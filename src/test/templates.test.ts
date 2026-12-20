import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import {
  allObjects,
  applyOperation,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
} from '../board/model';
import {
  captureTemplate,
  editTemplate,
  groupTypeSettings,
  groupTypeDefinition,
  resolveGroupTypes,
  placeTemplate,
  validateTemplates,
} from '../board/legend/templates';
import { emptyCatalog } from '../board/legend/types';
import { parseClientMessage } from '../board/protocol/messages';
import { BoardDocument } from '../host/document';
import { applyTemplateIntent } from '../host/templates';
import { nativeEdit } from './native';
import { boardContext } from '../board/ai/context';

function example() {
  let board = createBoard(randomUUID(), 'Class example');
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  for (const [index, id] of ids.entries())
    board = applyOperation(board, {
      type: 'addObject',
      node: {
        id,
        text: ['Header', 'Attributes', 'Methods'][index],
        comment: 'Editable content',
      },
      visual: {
        ...defaultVisual({ x: 100, y: 100 + index * 80 }, 'rectangle'),
        width: 200,
        height: 80,
      },
    });
  board = applyOperation(board, {
    type: 'setFile',
    id: ids[0],
    file: 'src/example.ts',
  });
  board = applyOperation(board, {
    type: 'setFileTarget',
    id: ids[0],
    target: { line: 3 },
  });
  const edge = randomUUID();
  board = applyOperation(board, {
    type: 'addConnector',
    edge: {
      id: edge,
      source: ids[0],
      target: ids[2],
      label: 'contains',
      direction: 'forward',
    },
    visual: {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'right',
      startMarker: 'diamond-filled',
      endMarker: 'none',
      bendPoints: [
        { x: 340, y: 140 },
        { x: 340, y: 300 },
      ],
    },
  });
  const root = randomUUID();
  board = applyOperation(board, { type: 'createGroup', ids, groupId: root });
  board = applyOperation(board, {
    type: 'updateVisual',
    id: root,
    changes: { groupOutline: false, groupFill: true },
  });
  return { board, ids, root, edge };
}

suite('Group templates', () => {
  test('captures internal structure, preserves hugging and routes, and omits file links and outside relationships', () => {
    const { board, root, ids, edge } = example();
    const outside = randomUUID(),
      crossing = randomUUID();
    let current = applyOperation(board, {
      type: 'addObject',
      node: { id: outside, text: 'Outside' },
      visual: defaultVisual({ x: 700, y: 100 }),
    });
    current = applyOperation(current, {
      type: 'addConnector',
      edge: {
        id: crossing,
        source: ids[0],
        target: outside,
        label: '',
        direction: 'forward',
      },
      visual: { routing: 'straight', sourceSide: 'right', targetSide: 'left' },
    });
    const before = structuredClone(current);
    const template = captureTemplate(
      current,
      emptyCatalog(),
      root,
      'UML Class',
      randomUUID(),
    );
    assert.equal(template.root.entries?.length, 3);
    assert.deepEqual(
      template.edges.map((item) => item.id),
      [edge],
    );
    assert.equal(template.layout.objects[root].x, 0);
    assert.equal(template.layout.objects[root].groupOutline, false);
    assert.equal(template.layout.objects[root].groupFill, true);
    for (const id of ids)
      assert.equal(
        allObjects({ nodes: [template.root] }).find((node) => node.id === id)
          ?.file,
        undefined,
      );
    const first = template.layout.objects[ids[0]],
      second = template.layout.objects[ids[1]];
    assert.equal(first.y + first.height, second.y);
    assert.deepEqual(current, before);
  });

  test('instances have fresh identities, keep nested membership, and are independent of source and template', () => {
    const { board, root, ids, edge } = example();
    const nested = randomUUID();
    const grouped = applyOperation(board, {
      type: 'createGroup',
      ids: [root],
      groupId: nested,
    });
    const template = captureTemplate(
      grouped,
      emptyCatalog(),
      nested,
      'UML Class',
      randomUUID(),
    );
    grouped.templates = [template];
    const first = placeTemplate(
      grouped,
      template.id,
      { x: 800, y: 600 },
      randomUUID,
    );
    const second = placeTemplate(
      first.board,
      template.id,
      { x: 1200, y: 600 },
      randomUUID,
    );
    const originalIds = new Set(
      [...allObjects(grouped), ...grouped.edges].map((item) => item.id),
    );
    const placed = allObjects(second.board).filter(
      (node) => !originalIds.has(node.id),
    );
    assert.equal(placed.length, 10);
    assert.equal(new Set(placed.map((node) => node.id)).size, 10);
    const copy = allObjects(second.board).find(
      (node) => node.id === first.rootId,
    )!;
    assert.equal(
      copy.entries?.find((node) => node.kind === 'group')?.entries?.length,
      3,
    );
    const firstCopyVisual = second.board.layout.objects[first.rootId];
    assert.equal(firstCopyVisual.x, 800);
    assert.equal(firstCopyVisual.y, 600);
    const copiedEdge = second.board.edges.find(
      (item) => !originalIds.has(item.id),
    )!;
    assert.equal(copiedEdge.label, 'contains');
    const oldBend = template.layout.connectors[edge].bendPoints![0];
    assert.deepEqual(
      second.board.layout.connectors[copiedEdge.id].bendPoints![0],
      { x: oldBend.x + 800, y: oldBend.y + 600 },
    );
    const copiedHeader = allObjects({ nodes: [copy] }).find(
      (node) => node.text === 'Header',
    )!;
    const edited = applyOperation(second.board, {
      type: 'updateObject',
      id: copiedHeader.id,
      changes: { text: 'Changed copy' },
    });
    assert.equal(
      allObjects(grouped).find((node) => node.id === ids[0])!.text,
      'Header',
    );
    assert.equal(
      allObjects({ nodes: [template.root] }).find((node) => node.id === ids[0])!
        .text,
      'Header',
    );
    assert.equal(
      allObjects(edited).find((node) => node.id === copiedHeader.id)!.text,
      'Changed copy',
    );
    assert.deepEqual(parseBoard(serializeBoard(edited)), edited);
  });

  test('placement joins an enclosing group without capturing existing overlapping objects', () => {
    const { board, root } = example();
    const template = captureTemplate(
      board,
      emptyCatalog(),
      root,
      'Class',
      randomUUID(),
    );
    let current = applyOperation(board, {
      type: 'addObject',
      node: { id: randomUUID(), text: 'Existing overlap' },
      visual: defaultVisual({ x: 800, y: 600 }),
    });
    const outer = randomUUID();
    current = applyOperation(current, {
      type: 'addObject',
      node: { id: outer, text: 'Outer', kind: 'group' },
      visual: {
        ...defaultVisual({ x: 600, y: 400 }, 'group'),
        width: 900,
        height: 900,
      },
    });
    current.templates = [template];
    const result = placeTemplate(
      current,
      template.id,
      { x: 800, y: 600 },
      randomUUID,
    );
    const placed = allObjects(result.board).find(
      (node) => node.id === result.rootId,
    )!;
    assert.equal(placed.entries?.length, 3);
    assert.ok(
      allObjects(result.board)
        .find((node) => node.id === outer)
        ?.entries?.some((node) => node.id === result.rootId),
    );
  });

  test('group types share metadata while contents, comments and geometry remain individual', () => {
    const { board, root } = example();
    const catalog = emptyCatalog();
    let current = editTemplate(
      board,
      catalog,
      {
        type: 'saveTemplate',
        id: root,
        name: 'Class',
        description: 'A UML class',
      },
      randomUUID,
    );
    const template = current.templates![0];
    assert.equal(
      allObjects(current).find((node) => node.id === root)!.templateId,
      template.id,
    );
    const placement = placeTemplate(
      current,
      template.id,
      { x: 800, y: 600 },
      randomUUID,
    );
    current = placement.board;
    const copy = allObjects(current).find(
      (node) => node.id === placement.rootId,
    )!;
    const child = copy.entries![0];
    current = applyOperation(current, {
      type: 'updateObject',
      id: child.id,
      changes: { text: 'Custom header' },
    });
    current = applyOperation(current, {
      type: 'updateObject',
      id: copy.id,
      changes: { comment: 'Local note' },
    });
    current = applyOperation(current, {
      type: 'updateVisual',
      id: copy.id,
      changes: { width: 450, height: 500 },
    });
    const before = structuredClone(current);
    const settings = {
      ...groupTypeSettings(template),
      name: 'Entity',
      description: 'Shared description',
      fill: 'keyword',
      groupOutline: true,
      groupFill: false,
    };
    current = editTemplate(
      current,
      catalog,
      { type: 'updateTemplate', templateId: template.id, settings },
      randomUUID,
    );
    for (const id of [root, copy.id]) {
      const node = allObjects(current).find((item) => item.id === id)!;
      assert.equal(
        node.text,
        allObjects(before).find((item) => item.id === id)!.text,
      );
      const visual = current.layout.objects[id];
      assert.equal(visual.fill, 'keyword');
      assert.equal(visual.groupOutline, true);
      assert.equal(visual.groupFill, false);
      assert.equal(visual.width, before.layout.objects[id].width);
      assert.equal(visual.height, before.layout.objects[id].height);
    }
    assert.equal(
      allObjects(current).find((node) => node.id === child.id)!.text,
      'Custom header',
    );
    assert.equal(
      allObjects(current).find((node) => node.id === copy.id)!.comment,
      'Local note',
    );
    assert.ok(
      boardContext(current, catalog, [copy.id], 'selection').includes(
        'Shared description',
      ),
    );
    const named = applyOperation(current, {
      type: 'updateObject',
      id: copy.id,
      changes: { text: 'Local name' },
    });
    assert.equal(
      allObjects(resolveGroupTypes(named)).find((node) => node.id === copy.id)!
        .text,
      'Local name',
    );
    const local = applyOperation(current, {
      type: 'updateVisual',
      id: copy.id,
      changes: { fill: '#ffffff' },
    });
    assert.equal(
      local.templates![0].layout.objects[template.root.id].fill,
      current.templates![0].layout.objects[template.root.id].fill,
    );
    assert.equal(
      resolveGroupTypes(local).layout.objects[copy.id].fill,
      '#ffffff',
    );
    assert.throws(
      () =>
        editTemplate(
          current,
          catalog,
          {
            type: 'updateTemplate',
            templateId: template.id,
            settings,
            expected: groupTypeSettings(template),
          },
          randomUUID,
        ),
      /changed/,
    );
    assert.equal(
      allObjects(resolveGroupTypes(before)).find((node) => node.id === copy.id)!
        .text,
      allObjects(before).find((node) => node.id === copy.id)!.text,
    );
    const detached = editTemplate(
      current,
      catalog,
      { type: 'detachTemplate', id: copy.id },
      randomUUID,
    );
    assert.equal(
      allObjects(detached).find((node) => node.id === copy.id)!.templateId,
      undefined,
    );
    assert.deepEqual(
      detached.layout.objects[copy.id],
      current.layout.objects[copy.id],
    );
    const deleted = editTemplate(
      current,
      catalog,
      { type: 'deleteTemplate', templateId: template.id },
      randomUUID,
    );
    assert.equal(
      allObjects(deleted).find((node) => node.id === root)!.templateId,
      undefined,
    );
    assert.deepEqual(deleted.layout, current.layout);
  });

  test('overwriting starting contents affects future placements and save as new type changes only the source identity', () => {
    const { board, root } = example();
    const catalog = emptyCatalog();
    let current = editTemplate(
      board,
      catalog,
      { type: 'saveTemplate', id: root, name: 'Class' },
      randomUUID,
    );
    const templateId = current.templates![0].id;
    const placed = placeTemplate(
      current,
      templateId,
      { x: 800, y: 600 },
      randomUUID,
    );
    current = placed.board;
    const child = allObjects(current).find((node) => node.id === placed.rootId)!
      .entries![0];
    current = applyOperation(current, {
      type: 'updateObject',
      id: child.id,
      changes: { text: 'New starter' },
    });
    const sourceContents = structuredClone(
      allObjects(current).find((node) => node.id === root)!.entries,
    );
    current = editTemplate(
      current,
      catalog,
      { type: 'saveTemplate', id: placed.rootId, name: 'Class', templateId },
      randomUUID,
    );
    assert.equal(current.templates!.length, 1);
    assert.deepEqual(
      allObjects(current).find((node) => node.id === root)!.entries,
      sourceContents,
    );
    const next = placeTemplate(
      current,
      templateId,
      { x: 1500, y: 600 },
      randomUUID,
    );
    assert.equal(
      allObjects(next.board).find((node) => node.id === next.rootId)!
        .entries![0].text,
      'New starter',
    );
    current = editTemplate(
      current,
      catalog,
      { type: 'saveTemplate', id: placed.rootId, name: 'Alternative' },
      randomUUID,
    );
    assert.equal(current.templates!.length, 2);
    assert.equal(
      allObjects(current).find((node) => node.id === root)!.templateId,
      templateId,
    );
    assert.notEqual(
      allObjects(current).find((node) => node.id === placed.rootId)!.templateId,
      templateId,
    );
    assert.deepEqual(
      allObjects(current).find((node) => node.id === root)!.entries,
      sourceContents,
    );
    const legacy = captureTemplate(
      board,
      catalog,
      root,
      'Legacy',
      randomUUID(),
    );
    delete legacy.description;
    const oldBoard = { ...board, templates: [legacy] };
    const upgraded = placeTemplate(
      oldBoard,
      legacy.id,
      { x: 800, y: 600 },
      randomUUID,
    );
    assert.equal(
      allObjects(upgraded.board).find((node) => node.id === upgraded.rootId)!
        .templateId,
      legacy.id,
    );
  });

  test('empty types, local names, defaults, icons and reassignment preserve instance contents', () => {
    const { board, root } = example();
    const settings = {
      name: 'Empty frame',
      key: 'empty-frame',
      icon: '★',
      displayName: false,
      description: 'Reusable frame',
      fill: '#336699',
      width: 640,
      height: 480,
      groupOutline: false,
      groupFill: true,
    };
    let current = editTemplate(
      board,
      emptyCatalog(),
      { type: 'createTemplate', settings },
      randomUUID,
    );
    const template = current.templates![0];
    assert.deepEqual(template.root.entries, []);
    assert.equal(template.icon, '★');
    const placement = placeTemplate(
      current,
      template.id,
      { x: 1000, y: 1000 },
      randomUUID,
    );
    assert.equal(placement.board.layout.objects[placement.rootId].width, 640);
    assert.equal(
      allObjects(placement.board).find((node) => node.id === placement.rootId)!
        .text,
      '',
    );
    const original = structuredClone(
      allObjects(current).find((node) => node.id === root)!,
    );
    current = editTemplate(
      current,
      emptyCatalog(),
      { type: 'assignTemplate', id: root, templateId: template.id },
      randomUUID,
    );
    assert.deepEqual(
      allObjects(current).find((node) => node.id === root)!.entries,
      original.entries,
    );
    assert.equal(
      allObjects(current).find((node) => node.id === root)!.text,
      original.text,
    );
    assert.throws(
      () =>
        editTemplate(
          current,
          emptyCatalog(),
          { type: 'createTemplate', settings },
          randomUUID,
        ),
      /already exists/,
    );
    assert.throws(() =>
      editTemplate(
        current,
        emptyCatalog(),
        { type: 'createTemplate', settings: { ...settings, key: 'bad key' } },
        randomUUID,
      ),
    );
  });

  test('Legend sections persist through creation, editing, capture overwrite and serialization', () => {
    const { board, root } = example();
    const captured = captureTemplate(
      board,
      emptyCatalog(),
      root,
      'Class',
      randomUUID(),
    );
    const settings = { ...groupTypeSettings(captured), group: 'Architecture' };
    let current = editTemplate(
      board,
      emptyCatalog(),
      { type: 'createTemplate', settings },
      randomUUID,
    );
    const templateId = current.templates![0].id;
    assert.equal(
      groupTypeDefinition(current.templates![0]).group,
      'Architecture',
    );
    current = editTemplate(
      current,
      emptyCatalog(),
      {
        type: 'saveTemplate',
        id: root,
        name: 'Class',
        templateId,
      },
      randomUUID,
    );
    assert.equal(
      parseBoard(serializeBoard(current)).templates![0].group,
      'Architecture',
    );
    const expected = groupTypeSettings(current.templates![0]);
    current = editTemplate(
      current,
      emptyCatalog(),
      {
        type: 'updateTemplate',
        templateId,
        expected,
        settings: { ...expected, group: undefined },
      },
      randomUUID,
    );
    assert.equal(groupTypeDefinition(current.templates![0]).group, undefined);
    assert.throws(
      () =>
        editTemplate(
          current,
          emptyCatalog(),
          {
            type: 'updateTemplate',
            templateId,
            expected,
            settings: expected,
          },
          randomUUID,
        ),
      /changed/,
    );
    for (const group of ['', ' ', 'Bad\nsection', 'x'.repeat(81), 42]) {
      assert.throws(() => validateTemplates([{ ...captured, group }]));
    }
    const saved = editTemplate(
      board,
      emptyCatalog(),
      {
        type: 'saveTemplate',
        id: root,
        name: 'Class',
        settings,
      },
      randomUUID,
    );
    assert.equal(saved.templates![0].group, 'Architecture');
  });

  test('rejects malformed templates and untrusted client snapshots', () => {
    const { board, root } = example();
    const template = captureTemplate(
      board,
      emptyCatalog(),
      root,
      'Class',
      randomUUID(),
    );
    for (const change of [
      (item: typeof template) => {
        item.root.entries![0].file = '../secret';
      },
      (item: typeof template) => {
        item.edges[0].target = randomUUID();
      },
      (item: typeof template) => {
        Object.assign(item.root, { kind: 'container' });
      },
      (item: typeof template) => {
        item.name = '\n';
      },
      (item: typeof template) => {
        delete item.layout.objects[root];
      },
    ]) {
      const invalid = structuredClone(template);
      change(invalid);
      assert.throws(() => validateTemplates([invalid]));
    }
    assert.throws(() => validateTemplates([template, template]));
    assert.throws(() =>
      captureTemplate(
        board,
        emptyCatalog(),
        randomUUID(),
        'Class',
        randomUUID(),
      ),
    );
    assert.throws(() =>
      parseClientMessage({
        type: 'intent',
        operationId: randomUUID(),
        revision: 1,
        intent: {
          type: 'placeTemplate',
          templateId: template.id,
          position: { x: Infinity, y: 0 },
        },
      }),
    );
  });

  test('host save, place, rename and remove use native undo and reject stale revisions', async () => {
    const workspace = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const directory = await fs.mkdtemp(path.join(workspace, 'template-'));
    try {
      const { board, root } = example();
      const uri = vscode.Uri.file(
        path.join(directory, 'Templates.bordje.json'),
      );
      await fs.writeFile(uri.fsPath, serializeBoard(board));
      const document = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(document);
      const session = new BoardDocument(document);
      const apply = (intent: Parameters<typeof applyTemplateIntent>[3]) =>
        session.run(() =>
          applyTemplateIntent(
            session,
            document.version,
            emptyCatalog(),
            intent,
            async () => {},
          ),
        );
      await apply({ type: 'saveTemplate', id: root, name: 'Class' });
      const templateId = parseBoard(document.getText()).templates![0].id;
      const before = document.getText();
      const stale = document.version;
      const placed = await apply({
        type: 'placeTemplate',
        templateId,
        position: { x: 800, y: 600 },
      });
      assert.ok(placed);
      assert.equal(allObjects(parseBoard(document.getText())).length, 8);
      await nativeEdit(document, 'undo');
      assert.equal(document.getText(), before);
      await nativeEdit(document, 'redo');
      assert.equal(allObjects(parseBoard(document.getText())).length, 8);
      await assert.rejects(
        applyTemplateIntent(
          session,
          stale,
          emptyCatalog(),
          { type: 'deleteTemplate', templateId },
          async () => {},
        ),
        /changed/,
      );
      await apply({
        type: 'renameTemplate',
        templateId,
        name: 'Renamed class',
      });
      assert.equal(
        parseBoard(document.getText()).templates![0].name,
        'Renamed class',
      );
      const renamed = parseBoard(document.getText());
      const previous = document.getText();
      await apply({
        type: 'updateTemplate',
        templateId,
        settings: {
          ...groupTypeSettings(renamed.templates![0]),
          name: 'Shared name',
          description: 'Shared meaning',
          fill: 'keyword',
          groupFill: true,
        },
      });
      for (const node of allObjects(parseBoard(document.getText())).filter(
        (node) => node.templateId === templateId,
      ))
        assert.equal(
          node.text,
          allObjects(renamed).find((item) => item.id === node.id)!.text,
        );
      await nativeEdit(document, 'undo');
      assert.equal(document.getText(), previous);
      await nativeEdit(document, 'redo');
      await apply({ type: 'deleteTemplate', templateId });
      assert.deepEqual(parseBoard(document.getText()).templates, []);
      assert.equal(allObjects(parseBoard(document.getText())).length, 8);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});
