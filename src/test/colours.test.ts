import {
  changeGroupPaint,
  groupPaintColours,
  type GroupPaint,
} from '../board/rendering/group-paint';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  parseBoard,
  serializeBoard,
  styledColors,
} from '../board/model';
import {
  isColour,
  linkPaletteColours,
  palette,
  paletteEntries,
  legacyPalette,
  paletteAliases,
  rememberPalette,
  paletteShade,
  shadeColour,
  fallbackColour,
  outlineColour,
  type PaletteValues,
} from '../board/rendering/colours';
import { parseCatalog } from '../board/legend/types';
import { parseClientMessage } from '../board/protocol/messages';

suite('Palette colour references', () => {
  test('theme shades validate and resolve around the original colour', () => {
    for (const value of [
      'function0',
      'function35',
      'function50',
      'function100',
      'chart110',
    ])
      assert.ok(isColour(value));
    for (const value of ['function101', 'function01', 'function-1', 'type1.5'])
      assert.equal(isColour(value), false);
    assert.deepEqual(paletteShade('function'), { id: 'function', shade: 50 });
    assert.equal(shadeColour('#4ec9b0', 0), '#000000');
    assert.equal(shadeColour('#4ec9b0', 50), '#4ec9b0');
    assert.equal(shadeColour('#4ec9b0', 100), '#ffffff');
    assert.equal(fallbackColour('type35'), shadeColour('#4ec9b0', 35));
    assert.equal(
      outlineColour({ fill: 'type35', border: '#000000' }),
      'type35',
    );
  });
  test('automatic group paint follows theme brightness and transfers the visible colour', () => {
    const frame: GroupPaint = {
      fill: 'type',
      groupFill: true,
      groupAutoColour: 'fill',
    };
    for (const source of ['#120d21', '#f7eaff']) {
      const resolve = (value: string) => (value === 'type' ? source : value);
      const before = groupPaintColours(frame, resolve);
      assert.equal(before.fill, styledColors(source).border);
      const swapped = {
        ...frame,
        ...changeGroupPaint(frame, 'outline', 'auto', resolve),
      };
      assert.equal(swapped.groupFillColour, before.fill);
      assert.equal(
        groupPaintColours(swapped, resolve).outline,
        styledColors(before.fill).border,
      );
      const cleared = {
        ...swapped,
        ...changeGroupPaint(swapped, 'fill', 'none', resolve),
      };
      assert.equal(cleared.groupAutoColour, 'none');
      assert.equal(
        cleared.groupOutlineColour,
        groupPaintColours(swapped, resolve).outline,
      );
    }
  });
  test('all entries round-trip through object, connector and Legend validation', () => {
    let board = createBoard(randomUUID(), 'Palette');
    const ids = palette.map(() => randomUUID());
    for (const [index, entry] of palette.entries()) {
      board = applyOperation(board, {
        type: 'addObject',
        node: { id: ids[index], text: entry.name },
        visual: {
          ...defaultVisual({ x: index * 240, y: 0 }),
          ...styledColors(entry.id),
        },
      });
      assert.deepEqual(styledColors(entry.id), {
        ...styledColors(entry.fallback),
        fill: entry.id,
      });
      board = applyOperation(board, {
        type: 'addConnector',
        edge: {
          id: randomUUID(),
          source: ids[0],
          target: ids[index],
          label: '',
          direction: 'forward',
        },
        visual: {
          routing: 'elbow',
          sourceSide: 'right',
          targetSide: 'left',
          color: entry.id,
        },
      });
    }
    board.legend = parseCatalog(
      JSON.stringify({
        schemaVersion: 1,
        types: palette.map((entry) => ({
          id: entry.id,
          name: entry.name,
          description: '',
          style: {
            shape: 'rectangle',
            fill: entry.id,
            width: 200,
            height: 120,
          },
        })),
      }),
    );
    assert.deepEqual(parseBoard(serializeBoard(board)), board);
    for (const value of [
      'p1',
      'Function',
      'var(--vscode-foreground)',
      '#fff',
      '#nothex',
    ])
      assert.equal(isColour(value), false);
  });

  test('exact legacy matches migrate across every colour field without touching text or unknown metadata', () => {
    const board = createBoard(randomUUID(), '#dcdcaa');
    const id = randomUUID();
    board.nodes.push({ id, text: '#dcdcaa', metadata: { fill: '#dcdcaa' } });
    board.layout.objects[id] = {
      ...defaultVisual({ x: 10, y: 20 }),
      fill: '#DCDCAA',
      border: '#4ec9b0',
      color: '#b180d7',
      custom: '#dcdcaa',
    };
    const edge = randomUUID();
    board.edges.push({
      id: edge,
      source: id,
      target: id,
      label: '#f14c4c',
      direction: 'forward',
    });
    board.layout.connectors[edge] = {
      routing: 'elbow',
      sourceSide: 'right',
      targetSide: 'left',
      color: '#F14C4C',
    };
    board.legend = {
      schemaVersion: 1,
      types: [
        {
          id: 'legacy',
          name: '#dcdcaa',
          description: '',
          style: {
            shape: 'text',
            fill: '#89d185',
            width: 160,
            height: 80,
            ...{ border: '#cca700', color: '#123456' },
          },
        },
      ],
    };
    const before = structuredClone(board);
    const next = linkPaletteColours(board);
    assert.deepEqual(next.layout.objects[id], {
      ...board.layout.objects[id],
      fill: 'function',
      border: 'type',
      color: 'enum',
    });
    assert.equal(next.layout.connectors[edge].color, 'chart1');
    assert.deepEqual(next.legend!.types[0].style, {
      ...board.legend!.types[0].style,
      fill: 'chart2',
      border: 'chart3',
    });
    assert.equal(next.name, board.name);
    assert.deepEqual(next.nodes, board.nodes);
    assert.deepEqual(next.edges, board.edges);
    assert.deepEqual(board, before);
    assert.deepEqual(linkPaletteColours(next), next);
  });

  test('legacy palette references remain valid without appearing in the new picker', () => {
    assert.equal(palette.length, 8);
    for (const entry of legacyPalette) {
      assert.equal(isColour(entry.id), true);
      assert.equal(
        palette.some((item) => (item.id as string) === entry.id),
        false,
      );
      assert.equal(styledColors(entry.id).fill, entry.id);
    }
  });

  test('observed theme values retain their identity after switching themes and reject malformed messages', () => {
    const aliases = paletteAliases();
    const colours = Object.fromEntries(
      paletteEntries.map((entry) => [entry.id, '#112233']),
    ) as PaletteValues;
    assert.deepEqual(parseClientMessage({ type: 'palette', colours }), {
      type: 'palette',
      colours,
    });
    rememberPalette(aliases, colours);
    rememberPalette(aliases, { ...colours, function: '#abcdef' });
    assert.equal(aliases.get('#112233'), 'function');
    assert.equal(aliases.get('#abcdef'), 'function');
    assert.equal(aliases.get('#dcdcaa'), 'function');
    for (const invalid of [
      {},
      { ...colours, function: 'type' },
      { ...colours, p1: '#123456' },
      { ...colours, enum: null },
    ])
      assert.throws(
        () => parseClientMessage({ type: 'palette', colours: invalid }),
        /Invalid theme palette/,
      );
  });
});
