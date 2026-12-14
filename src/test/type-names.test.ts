import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  allObjects,
  createBoard,
  defaultVisual,
  isTypeId,
  parseBoard,
  serializeBoard,
} from '../board/model';
import {
  editTypes,
  parseCatalog,
  type ObjectType,
} from '../board/legend/types';
import { catalogInputSchema } from '../board/legend/edits';
import { editTemplate, groupTypeSettings } from '../board/legend/templates';

const definition = (id = 'legacy', name = 'Old name'): ObjectType => ({
  id,
  name,
  description: 'Meaning',
  style: { shape: 'rounded', fill: '#123456', width: 180, height: 90 },
});
function fixture() {
  const board = createBoard(randomUUID(), 'Types');
  board.schemaVersion = 3;
  const member = {
    id: randomUUID(),
    text: 'Local text',
    typeId: 'legacy',
    comment: 'Keep this',
  };
  const frame = {
    id: randomUUID(),
    kind: 'group' as const,
    text: 'Frame',
    entries: [member],
  };
  const templateRoot = {
    id: randomUUID(),
    kind: 'group' as const,
    text: '',
    entries: [{ ...member, id: randomUUID() }],
  };
  board.nodes = [frame];
  for (const node of allObjects(board))
    board.layout.objects[node.id] = defaultVisual(
      { x: 20, y: 40 },
      node.kind ?? 'rounded',
    );
  board.templates = [
    {
      id: randomUUID(),
      name: 'Group type',
      key: 'group-type',
      root: templateRoot,
      edges: [],
      layout: { objects: {}, connectors: {} },
    },
  ];
  for (const node of allObjects({ nodes: [templateRoot] }))
    board.templates[0].layout.objects[node.id] = defaultVisual(
      { x: 0, y: 0 },
      node.kind ?? 'rounded',
    );
  board.legend = { schemaVersion: 1, types: [definition()] };
  return board;
}

suite('Type names as identifiers', () => {
  test('published ID and name constraints match runtime names, including embedded and bundled catalogs', () => {
    const schemas = [
      JSON.parse(
        readFileSync(
          resolve(__dirname, '../../schemas/bordje-types.schema.json'),
          'utf8',
        ),
      ),
      JSON.parse(
        readFileSync(
          resolve(
            __dirname,
            '../../skills/bordje-create-types/references/bordje-types.schema.json',
          ),
          'utf8',
        ),
      ),
      JSON.parse(
        readFileSync(
          resolve(__dirname, '../../schemas/bordje.schema.json'),
          'utf8',
        ),
      ).properties.legend,
    ];
    for (const schema of schemas) {
      for (const key of ['id', 'name']) {
        const field = schema.properties.types.items.properties[key];
        const pattern = new RegExp(field.pattern);
        for (const value of [
          'Player data',
          'Input/Output',
          'État ⚙',
          '__proto__',
          '123',
          'x'.repeat(80),
          '',
          '   ',
          'Line\nbreak',
          'x'.repeat(81),
          '\u007f',
        ]) {
          const accepted =
            pattern.test(value) &&
            value.length >= field.minLength &&
            value.length <= field.maxLength;
          assert.equal(
            accepted,
            isTypeId(value),
            `${key}: ${JSON.stringify(value)}`,
          );
        }
      }
      const style = schema.properties.types.items.properties.style;
      const type = definition('Step', 'Step');
      const catalog = { schemaVersion: 1, types: [type] };
      assert.ok(
        style.required.every((key: string) => Object.hasOwn(type.style, key)),
      );
      assert.doesNotThrow(() => parseCatalog(JSON.stringify(catalog)));
      assert.ok(catalogInputSchema.safeParse(catalog).success);
      for (const key of [
        'shape',
        'fill',
        'width',
        'height',
        'border',
        'color',
      ]) {
        const changed = structuredClone(catalog);
        Reflect.deleteProperty(changed.types[0].style, key);
        assert.equal(
          catalogInputSchema.safeParse(changed).success,
          !style.required.includes(key),
          key,
        );
      }
    }
  });
  test('renames nested instances and captured templates atomically without changing local data', () => {
    const board = fixture();
    const before = structuredClone(board);
    const next = editTypes(board, board.legend!, {
      type: { ...definition(), name: 'Player data ⚙' },
      previousTypeId: 'legacy',
    });
    assert.equal(next.legend!.types[0].id, 'Player data ⚙');
    assert.equal(next.legend!.types[0].name, 'Player data ⚙');
    for (const node of [
      ...allObjects(next),
      ...allObjects({ nodes: [next.templates![0].root] }),
    ])
      if (node.typeId) assert.equal(node.typeId, 'Player data ⚙');
    assert.deepEqual(next.layout, before.layout);
    assert.deepEqual(next.templates![0].layout, before.templates![0].layout);
    assert.deepEqual(board, before);
    assert.doesNotThrow(() => parseBoard(serializeBoard(next)));
  });
  test('rejects duplicate names across regular and group types without partial edits', () => {
    const board = fixture();
    board.legend!.types.push(definition('other', 'Existing type'));
    const before = structuredClone(board);
    for (const name of ['existing TYPE', '  Existing type  ', 'group TYPE'])
      assert.throws(
        () =>
          editTypes(board, board.legend!, {
            type: { ...definition(), name },
            previousTypeId: 'legacy',
          }),
        /already exists/,
      );
    assert.deepEqual(board, before);
    assert.throws(
      () =>
        editTypes(board, board.legend!, {
          type: definition('missing', 'Unique'),
          previousTypeId: 'missing',
        }),
      /no longer available/,
    );
  });
  test('pasting matches legacy names and remaps references while preserving unrelated types', () => {
    const board = fixture();
    board.legend!.types.push(definition('other', 'Other'));
    const next = editTypes(board, board.legend!, {
      paste: {
        schemaVersion: 1,
        types: [
          {
            ...definition('Old name', 'Old name'),
            description: 'Updated meaning',
          },
        ],
      },
    });
    assert.deepEqual(
      next.legend!.types.map((type) => type.id),
      ['Old name', 'other'],
    );
    assert.equal(next.nodes[0].entries![0].typeId, 'Old name');
    assert.equal(next.templates![0].root.entries![0].typeId, 'Old name');
    assert.throws(
      () =>
        editTypes(board, board.legend!, {
          paste: {
            schemaVersion: 1,
            types: [definition('one', 'Same'), definition('two', ' SAME ')],
          },
        }),
      /already exists/,
    );
  });
  test('group type renames use the name as key while preserving linked instance identities', () => {
    const board = fixture();
    const template = board.templates![0];
    board.nodes[0].templateId = template.id;
    const next = editTemplate(
      board,
      board.legend!,
      {
        type: 'updateTemplate',
        templateId: template.id,
        expected: groupTypeSettings(template),
        settings: { ...groupTypeSettings(template), name: 'Renamed group' },
      },
      randomUUID,
    );
    assert.equal(next.templates![0].key, 'Renamed group');
    assert.equal(next.nodes[0].templateId, template.id);
    assert.throws(
      () =>
        editTemplate(
          board,
          board.legend!,
          {
            type: 'renameTemplate',
            templateId: template.id,
            name: ' OLD NAME ',
          },
          randomUUID,
        ),
      /already exists/,
    );
  });
});
