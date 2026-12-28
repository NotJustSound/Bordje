import { readContext } from './context-reader';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  boardContext,
  contextSnapshot,
  describeGroupType,
  serializeContext,
} from '../board/ai/context';
import { applyOperation, createBoard, defaultVisual } from '../board/model';
import { captureTemplate, editTemplate } from '../board/legend/templates';
import { emptyCatalog } from '../board/legend/types';
import { parseClientMessage } from '../board/protocol/messages';

suite('Semantic context export', () => {
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID(),
    frame = randomUUID();
  function fixture() {
    const board = createBoard(randomUUID(), 'Test');
    board.nodes = [
      {
        id: frame,
        text: 'Group',
        kind: 'group',
        entries: [
          {
            id: a,
            text: 'Same name',
            comment: 'Full\ncomment "quoted"',
            file: 'src/a.ts',
            typeId: 'context',
          },
        ],
      },
      { id: b, text: 'Same name', comment: 'Outside comment' },
      { id: c, text: 'Distant' },
    ];
    board.edges = [
      {
        id: randomUUID(),
        source: a,
        target: b,
        label: 'uses',
        direction: 'forward',
      },
      { id: randomUUID(), source: b, target: c, label: '', direction: 'both' },
      { id: randomUUID(), source: a, target: a, label: '', direction: 'none' },
      {
        id: randomUUID(),
        source: a,
        target: b,
        label: 'parallel',
        direction: 'both',
      },
    ];
    return board;
  }
  test('exports exceptional compass ports and omits inferable ports', () => {
    const board = fixture(),
      edge = board.edges[0];
    board.layout.connectors[edge.id] = {
      routing: 'elbow',
      sourceSide: 'top',
      targetSide: 'bottom',
    };
    const text = boardContext(board, emptyCatalog(), [], 'connections');
    assert.ok(text.includes('ports: ["N","S"]'));
    const withPorts = boardContext(board, emptyCatalog(), [], 'connections', {
      includePorts: true,
    });
    assert.ok(withPorts.includes('ports: ["N","S"]'));
    board.layout.objects[a] = { x: 0, y: 0, width: 100, height: 80 };
    board.layout.objects[b] = { x: 300, y: 0, width: 100, height: 80 };
    board.layout.connectors[edge.id].sourceSide = 'right';
    board.layout.connectors[edge.id].targetSide = 'left';
    assert.equal(
      contextSnapshot(board, emptyCatalog(), [], 'connections').relationships[0]
        .sourceSide,
      undefined,
    );
    assert.ok(text.includes('-->|"uses"|'));
  });
  test('includes nested contents, direct boundaries, and every parallel/self relationship', () => {
    const board = fixture();
    const text = boardContext(board, emptyCatalog(), [frame], 'connections');
    assert.ok(text.includes('Full\\ncomment \\"quoted\\"'));
    assert.ok(text.includes('src/a.ts'));
    assert.ok(text.includes('missing: true'));
    assert.ok(text.includes('outside: true'));
    assert.ok(text.includes('Group n1["Group"]'));
    assert.ok(text.includes('  n2["Same name"]'));
    assert.ok(text.includes('n2 --- n2'));
    assert.ok(text.includes('parallel'));
    assert.ok(!text.includes('Distant'));
    assert.ok(!text.includes('Outside comment'));
    assert.ok(!text.includes(a));
    const isolated = boardContext(board, emptyCatalog(), [frame], 'selection');
    assert.ok(!isolated.includes('uses'));
    assert.ok(isolated.includes('n2 --- n2'));
  });
  test('nested outlined groups export names, comments and membership without persistent identities', () => {
    const inner = randomUUID(),
      outer = randomUUID(),
      member = randomUUID();
    const board = createBoard(randomUUID(), 'Groups');
    board.nodes = [
      {
        id: outer,
        text: 'Outer',
        kind: 'group',
        comment: 'Explanation',
        entries: [
          {
            id: inner,
            text: 'Inner',
            kind: 'group',
            entries: [{ id: member, text: 'Member' }],
          },
        ],
      },
    ];
    const text = boardContext(board, emptyCatalog(), [outer], 'selection');
    assert.ok(text.includes('Group n1["Outer"]'));
    assert.ok(text.includes('comment: "Explanation"'));
    assert.ok(text.includes('  Group n2["Inner"]:'));
    assert.ok(text.includes('    n3["Member"]'));
    for (const id of [outer, inner, member]) assert.ok(!text.includes(id));
  });
  test('whole-board export includes positions while semantic-only requests omit geometry', () => {
    const board = fixture();
    const first = boardContext(board, emptyCatalog(), [], 'connections');
    board.layout.objects[a] = { x: 100, y: 200, width: 180, height: 100 };
    assert.notEqual(
      boardContext(board, emptyCatalog(), [], 'connections'),
      first,
    );
    assert.equal(
      boardContext(board, emptyCatalog(), [], 'connections', {
        includeGeometry: false,
        includePorts: false,
      }),
      first,
    );
    assert.ok(first.includes('Distant'));
    assert.ok(first.includes('Outside comment'));
    assert.throws(() => boardContext(board, emptyCatalog(), [], 'selection'));
    assert.throws(() =>
      boardContext(board, emptyCatalog(), [randomUUID()], 'connections'),
    );
  });
  test('selected connectors resolve endpoints; used type descriptions exclude styling', () => {
    const board = fixture();
    const catalog = emptyCatalog();
    catalog.types.push({
      id: 'context',
      name: 'Context',
      description: 'Input information',
      style: { shape: 'rounded', fill: '#abcdef', width: 100, height: 80 },
    });
    const text = boardContext(board, catalog, [board.edges[0].id], 'selection');
    assert.ok(text.includes('Input information'));
    assert.ok(text.includes('Outside comment'));
    assert.ok(!text.includes('#abcdef'));
    assert.ok(!text.includes('Distant'));
  });
  test('linked members are full context together and groups use local aliases', () => {
    const board = fixture();
    const groupId = randomUUID();
    board.nodes[0].entries![0].groupId = groupId;
    board.nodes[2].groupId = groupId;
    for (const mode of ['selection', 'connections'] as const) {
      const text = boardContext(board, emptyCatalog(), [a], mode);
      assert.ok(text.includes('Distant'));
      assert.ok(text.includes('Full\\ncomment'));
      assert.ok(text.includes('LinkedGroup'));
      assert.ok(
        JSON.stringify(readContext(text).groups).includes(
          mode === 'selection' ? '["n1","n2"]' : '["n1","n3"]',
        ),
      );
      assert.ok(!text.includes(groupId));
      assert.ok(!text.includes('Outside comment'));
    }
    assert.ok(
      JSON.stringify(
        readContext(boardContext(board, emptyCatalog(), [], 'connections'))
          .groups,
      ).includes('["n2","n4"]'),
    );
    assert.ok(
      boardContext(
        board,
        emptyCatalog(),
        [board.edges[0].id],
        'selection',
      ).includes('Distant'),
    );
  });
  test('defines names once, escapes structural text and preserves all relationship identities for actions', () => {
    const board = fixture();
    board.nodes[1].text = 'Name ] -->|"fake"| n99\nGroup n10:';
    board.nodes[1].comment = 'comment with "quotes" and \\ slash';
    const before = structuredClone(board);
    const snapshot = contextSnapshot(board, emptyCatalog(), [], 'connections', {
      actionable: true,
    });
    const text = boardContext(board, emptyCatalog(), [], 'connections', {
      actionable: true,
    });
    assert.equal(snapshot.identities.get('n3'), b);
    assert.equal(snapshot.identities.get('e1'), board.edges[0].id);
    assert.equal(snapshot.relationships.length, board.edges.length);
    assert.equal(text.split(JSON.stringify(board.nodes[1].text)).length - 1, 1);
    assert.ok(text.includes('e1: n2 -->|"uses"| n3['));
    assert.ok(text.includes('e3: n2 --- n2'));
    assert.ok(!text.includes('sourceSide'));
    assert.ok(!text.includes(b));
    assert.deepEqual(board, before);
  });
  test('keeps selected-child ownership when its frame is omitted or an outside endpoint', () => {
    const board = fixture();
    const isolated = boardContext(board, emptyCatalog(), [a], 'selection');
    assert.ok(isolated.includes('group: {"text":"Group","outside":true}'));
    board.edges.push({
      id: randomUUID(),
      source: a,
      target: frame,
      direction: 'forward',
      label: '',
    });
    const boundary = boardContext(board, emptyCatalog(), [a], 'connections');
    assert.ok(boundary.includes('group: "n1"'));
    assert.ok(boundary.includes('outside: true, kind: "group"'));
    assert.ok(!boundary.includes('Group n1'));
    assert.ok(!boundary.includes('Outside comment'));
  });
  test('quotes unusual type keys and records marker/style notation and exceptional ports', () => {
    const board = fixture();
    const typed = board.nodes[0].entries![0];
    typed.typeId = 'group:example';
    typed.objectType = 'free form';
    const edge = board.edges[0];
    board.layout.connectors[edge.id] = {
      routing: 'elbow',
      sourceSide: 'left',
      targetSide: 'right',
      startMarker: 'triangle',
      lineStyle: 'dotted',
    };
    const text = boardContext(board, emptyCatalog(), [], 'connections');
    assert.ok(text.includes('type "group:example" {missing: true}'));
    assert.ok(text.includes('@"group:example" {typeLabel: "free form"'));
    assert.ok(
      text.includes('markers: ["triangle","arrow"], lineStyle: "dotted"'),
    );
    assert.ok(text.includes('ports:'));
  });
  test('validates copy requests at the host boundary', () => {
    const envelope = {
      type: 'intent',
      operationId: randomUUID(),
      revision: 1,
      intent: { type: 'copyContext', ids: [a], mode: 'selection' },
    };
    assert.deepEqual(parseClientMessage(envelope), envelope);
    assert.throws(() =>
      parseClientMessage({
        ...envelope,
        intent: { ...envelope.intent, ids: ['bad'] },
      }),
    );
    assert.throws(() =>
      parseClientMessage({
        ...envelope,
        intent: { ...envelope.intent, mode: 'unknown' },
      }),
    );
  });
});

suite('Group relationship context compression', () => {
  function fixture() {
    const board = createBoard(randomUUID(), 'Grouped relationships');
    const ids: string[] = Array.from({ length: 4 }, () => randomUUID());
    const groupId = randomUUID();
    board.nodes = ids.map((id, index) => ({
      id,
      text: ['A', 'GameObject', 'MonoBehaviour', 'AudioSource'][index],
      ...(index ? { groupId } : {}),
    }));
    board.edges = ids.slice(1).map((target) => ({
      id: randomUUID(),
      source: ids[0],
      target,
      label: 'initializes',
      direction: 'forward',
    }));
    return { board, ids, groupId };
  }
  function exported(text: string) {
    return readContext(text);
  }
  test('exports one group target with an explicit every-member meaning in each scope', () => {
    const { board, ids, groupId } = fixture();
    const before = structuredClone(board);
    for (const [selection, mode] of [
      [[], 'connections'],
      [[ids[0]], 'connections'],
      [[ids[0], ids[1]], 'selection'],
      [[board.edges[0].id], 'selection'],
    ] as const) {
      const text = boardContext(board, emptyCatalog(), [...selection], mode);
      const result = exported(text);
      assert.deepEqual(result.groups, [
        { id: 'g1', group: ['n2', 'n3', 'n4'] },
      ]);
      assert.deepEqual(result.relationships, [
        {
          source: 'n1',
          target: 'g1',
          label: 'initializes',
          direction: 'forward',
        },
      ]);
      assert.ok(text.includes('applies separately to every member'));
      assert.ok(!text.includes(groupId));
    }
    assert.deepEqual(board, before);
  });
  test('does not infer full membership from a partial outside group or selection boundary', () => {
    const { board, ids } = fixture();
    board.edges = board.edges.slice(0, 1);
    const outside = exported(
      boardContext(board, emptyCatalog(), [ids[0]], 'connections'),
    );
    assert.deepEqual(outside.groups, [{ id: 'g1', group: ['n2'] }]);
    assert.equal(outside.relationships[0].target, 'n2');
    assert.deepEqual(
      exported(boardContext(board, emptyCatalog(), [ids[0]], 'selection'))
        .relationships,
      [],
    );
    const whole = exported(
      boardContext(board, emptyCatalog(), [], 'connections'),
    );
    assert.equal(whole.relationships.length, 1);
    assert.equal(whole.relationships[0].target, 'n2');
  });
  test('labels, directions, sources and endpoint orientation must match across every member', () => {
    for (const change of [
      { label: 'different' },
      { direction: 'both' as const },
      { direction: 'none' as const },
      { source: randomUUID() },
    ]) {
      const { board } = fixture();
      if (change.source)
        board.nodes.push({ id: change.source, text: 'Other source' });
      Object.assign(board.edges[1], change);
      const result = exported(
        boardContext(board, emptyCatalog(), [], 'connections'),
      );
      assert.equal(result.relationships.length, 3);
      assert.ok(
        result.relationships.every((edge) => edge.target.startsWith('n')),
      );
    }
    const { board } = fixture();
    [board.edges[1].source, board.edges[1].target] = [
      board.edges[1].target,
      board.edges[1].source,
    ];
    assert.equal(
      exported(boardContext(board, emptyCatalog(), [], 'connections'))
        .relationships.length,
      3,
    );
  });
  test('preserves parallel multiplicity, extra labels, reverse connections, internal links and self-loops exactly', () => {
    const { board, ids } = fixture();
    board.edges.push(
      ...board.edges.map((edge) => ({ ...edge, id: randomUUID() })),
    );
    board.edges.push({ ...board.edges[0], id: randomUUID() });
    board.edges.push({
      ...board.edges[0],
      id: randomUUID(),
      label: 'additional',
    });
    board.edges.push({
      ...board.edges[0],
      id: randomUUID(),
      source: ids[1],
      target: ids[0],
    });
    board.edges.push({
      ...board.edges[0],
      id: randomUUID(),
      source: ids[1],
      target: ids[1],
    });
    // A complete internal fan remains explicit, even if it covers its own group.
    board.edges.push(
      ...ids.slice(1).map((target) => ({
        ...board.edges[0],
        id: randomUUID(),
        source: ids[2],
        target,
      })),
    );
    const result = exported(
      boardContext(board, emptyCatalog(), [], 'connections'),
    );
    assert.equal(
      result.relationships.filter((edge) => edge.target === 'g1').length,
      2,
    );
    const groups = new Map(
      result.groups.map((group) => [group.id, group.group]),
    );
    const expanded = result.relationships.flatMap((edge) =>
      (groups.get(edge.target) ?? [edge.target]).map((target) => ({
        ...edge,
        target,
      })),
    );
    const original = board.edges.map((edge) => ({
      source: `n${ids.indexOf(edge.source) + 1}`,
      target: `n${ids.indexOf(edge.target) + 1}`,
      label: edge.label,
      direction: edge.direction,
    }));
    assert.deepEqual(
      expanded.map((edge) => JSON.stringify(edge)).sort(),
      original.map((edge) => JSON.stringify(edge)).sort(),
    );
  });
  test('uses distinct aliases for multiple groups and checks nested members against the full board', () => {
    const { board, ids } = fixture();
    const secondGroup = randomUUID();
    const extraIds = [randomUUID(), randomUUID()];
    board.nodes.push(
      ...extraIds.map((id) => ({
        id,
        text: 'Second group member',
        groupId: secondGroup,
      })),
    );
    board.edges.push(
      ...extraIds.map((target) => ({
        ...board.edges[0],
        id: randomUUID(),
        target,
      })),
    );
    const result = exported(
      boardContext(board, emptyCatalog(), [], 'connections'),
    );
    assert.deepEqual(
      result.relationships.map((edge) => edge.target),
      ['g1', 'g2'],
    );
    assert.deepEqual(result.groups[1], { id: 'g2', group: ['n5', 'n6'] });
    const hidden = board.nodes.splice(3, 1)[0];
    board.nodes.push({
      id: randomUUID(),
      text: 'Nested group',
      kind: 'group',
      entries: [hidden],
    });
    // A nested member still participates in coverage; removing its edge prevents compression.
    board.edges = board.edges.filter((edge) => edge.target !== ids[3]);
    const partial = exported(
      boardContext(board, emptyCatalog(), [ids[0]], 'connections'),
    );
    assert.ok(partial.relationships.every((edge) => edge.target !== 'g1'));
    assert.ok(partial.relationships.some((edge) => edge.target === 'g2'));
    board.edges.push({
      ...board.edges[0],
      id: randomUUID(),
      target: hidden.id,
    });
    assert.ok(
      exported(
        boardContext(board, emptyCatalog(), [ids[0]], 'connections'),
      ).relationships.some((edge) => edge.target === 'g1'),
    );
  });
  test('supports empty labels and matching bidirectional or undirected relationships; skips singletons', () => {
    for (const direction of ['forward', 'both', 'none'] as const) {
      const { board } = fixture();
      board.edges.forEach((edge) => {
        edge.direction = direction;
        edge.label = '';
      });
      assert.deepEqual(
        exported(boardContext(board, emptyCatalog(), [], 'connections'))
          .relationships,
        [{ source: 'n1', target: 'g1', label: '', direction }],
      );
    }
    const { board, ids } = fixture();
    delete board.nodes[2].groupId;
    delete board.nodes[3].groupId;
    const text = boardContext(board, emptyCatalog(), ids, 'selection');
    assert.equal(exported(text).relationships.length, 3);
    assert.ok(!text.includes('applies separately to every member'));
  });
  test('exposes readable group types with template composition in context and describeGroupType', () => {
    const catalog = emptyCatalog();
    catalog.types.push({
      id: 'Attribute',
      name: 'Attribute',
      description: 'Class property',
      style: { shape: 'rectangle', fill: 'variable', width: 200, height: 48 },
    });
    const header = randomUUID(),
      attr = randomUUID(),
      method = randomUUID(),
      root = randomUUID();
    let board = createBoard(randomUUID(), 'UML');
    for (const [id, text, y, typeId] of [
      [header, 'Name', 0, undefined],
      [attr, 'id: string', 48, 'Attribute'],
      [method, 'run()', 96, undefined],
    ] as const) {
      board = applyOperation(board, {
        type: 'addObject',
        node: {
          id,
          text,
          ...(typeId ? { typeId } : {}),
          ...(id === method ? { comment: 'Entry point' } : {}),
        },
        visual: {
          ...defaultVisual({ x: 0, y }, 'rectangle'),
          width: 200,
          height: 48,
        },
      });
    }
    board = applyOperation(board, {
      type: 'addConnector',
      edge: {
        id: randomUUID(),
        source: header,
        target: method,
        label: 'exposes',
        direction: 'forward',
      },
      visual: { routing: 'elbow', sourceSide: 'right', targetSide: 'right' },
    });
    board = applyOperation(board, {
      type: 'createGroup',
      ids: [header, attr, method],
      groupId: root,
    });
    board = editTemplate(
      board,
      catalog,
      {
        type: 'saveTemplate',
        id: root,
        name: 'UML Class',
        description: 'Reusable class box',
      },
      randomUUID,
    );
    board = editTemplate(
      board,
      catalog,
      {
        type: 'createTemplate',
        settings: {
          name: 'Empty Frame',
          key: 'Empty Frame',
          icon: '📦',
          displayName: true,
          description: 'No starter contents',
          fill: '#224466',
          width: 300,
          height: 200,
          groupOutline: true,
          groupFill: false,
        },
      },
      randomUUID,
    );
    const uml = board.templates![0];
    const empty = board.templates![1];
    // Full-board actionable context lists both used and unused group types by readable key.
    const serialized = serializeContext(
      contextSnapshot(board, catalog, [], 'connections', {
        actionable: true,
        allTypes: true,
      }),
    );
    assert.ok(
      serialized.includes('type "UML Class" "UML Class" {kind: "group"'),
    );
    assert.ok(serialized.includes('hasTemplate: true'));
    assert.ok(serialized.includes('@"UML Class"'));
    assert.ok(!serialized.includes(uml.id));
    assert.ok(
      serialized.includes('type "Empty Frame" "Empty Frame" {kind: "group"'),
    );
    const emptyLine = serialized
      .split('\n')
      .find((line) => line.startsWith('type "Empty Frame"'))!;
    assert.ok(!emptyLine.includes('hasTemplate'));

    const umlDescription = describeGroupType(uml, board, catalog);
    assert.equal(umlDescription.id, uml.id);
    assert.equal(umlDescription.key, 'UML Class');
    assert.equal(umlDescription.name, 'UML Class');
    assert.equal(umlDescription.description, 'Reusable class box');
    assert.equal(umlDescription.style.shape, 'group');
    assert.ok(umlDescription.composition);
    assert.ok(umlDescription.composition.includes('n2["Name"]'));
    assert.ok(umlDescription.composition.includes('@"Attribute"'));
    assert.ok(umlDescription.composition.includes('comment: "Entry point"'));
    assert.ok(umlDescription.composition.includes('-->|"exposes"|'));
    assert.ok(umlDescription.composition.includes('VerticalHugging:'));

    const emptyDescription = describeGroupType(empty, board, catalog);
    assert.equal(emptyDescription.icon, '📦');
    assert.equal(emptyDescription.style.fill, '#224466');
    assert.equal(emptyDescription.composition, undefined);

    const captured = captureTemplate(
      board,
      catalog,
      root,
      'Snapshot',
      randomUUID(),
    );
    assert.ok(describeGroupType(captured, board, catalog).composition);
  });
});
