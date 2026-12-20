import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  newObjectVisual,
  parseBoard,
  serializeBoard,
  validateOperation,
} from '../board/model';
import { fitObjectText } from '../board/layout/auto-size';
import { parseCatalog, resolveVisual } from '../board/legend/types';

suite('Auto object dimensions', () => {
  function fixture(text = '') {
    const id = randomUUID();
    const board = applyOperation(createBoard(randomUUID(), 'Auto sizes'), {
      type: 'addObject',
      node: { id, text },
      visual: {
        ...defaultVisual({ x: 0, y: 0 }),
        width: 40,
        height: 40,
        widthMode: 'auto',
        heightMode: 'auto',
      },
    });
    return { board, id };
  }
  test('new ordinary objects default to Auto height above their configured minimum', () => {
    const id = randomUUID();
    const visual = newObjectVisual({ x: 0, y: 0 });
    assert.equal(visual.width, 160);
    assert.equal(visual.height, 90);
    assert.equal(visual.heightMode, 'auto');
    assert.equal(visual.widthMode, undefined);
    const board = applyOperation(createBoard(randomUUID(), 'Defaults'), {
      type: 'addObject',
      node: { id, text: '' },
      visual,
    });
    assert.equal(board.layout.objects[id].height, visual.height);
    assert.equal(board.layout.objects[id].minHeight, visual.height);
    const grown = applyOperation(board, {
      type: 'updateObject',
      id,
      changes: { text: 'A new line\n'.repeat(20) },
    });
    assert.ok(grown.layout.objects[id].height > visual.height);
    const cleared = applyOperation(grown, {
      type: 'updateObject',
      id,
      changes: { text: '' },
    });
    assert.equal(cleared.layout.objects[id].height, visual.height);
    const stored = { ...visual };
    delete stored.heightMode;
    assert.equal(
      resolveVisual(board.nodes[0], stored, { schemaVersion: 1, types: [] })
        .heightMode,
      undefined,
    );
    assert.equal(
      newObjectVisual({ x: 0, y: 0 }, 'group').heightMode,
      undefined,
    );
  });
  test('empty text has no line height even with large formatting and shape insets', () => {
    for (const shape of [
      'rectangle',
      'cylinder',
      'diamond',
      `custom:${'a'.repeat(64)}`,
    ] as const) {
      for (const text of ['', ' \n\t']) {
        const id = randomUUID();
        const board = applyOperation(
          createBoard(randomUUID(), 'Empty height'),
          {
            type: 'addObject',
            node: { id, text },
            visual: {
              ...newObjectVisual({ x: 0, y: 0 }, shape),
              height: 110,
              textSize: 'extra-large',
            },
          },
        );
        assert.equal(board.layout.objects[id].height, 110);
        const lowered = applyOperation(board, {
          type: 'updateVisual',
          id,
          changes: { minHeight: 90 },
        });
        assert.equal(lowered.layout.objects[id].height, 90);
        const minimum = applyOperation(lowered, {
          type: 'updateVisual',
          id,
          changes: { minHeight: 40 },
        });
        assert.equal(minimum.layout.objects[id].height, 40);
      }
    }
  });
  test('empty typed objects fit visible type labels and icons without a body line', () => {
    const id = randomUUID();
    const board = createBoard(randomUUID(), 'Empty typed height');
    board.legend = {
      schemaVersion: 1,
      types: [
        {
          id: 'Auto',
          name: 'Auto',
          description: '',
          icon: 'A',
          style: {
            shape: 'cylinder',
            fill: '#ffffff',
            width: 200,
            height: 110,
            heightMode: 'auto',
            textSize: 'extra-large',
          },
        },
      ],
    };
    const added = applyOperation(board, {
      type: 'addObject',
      node: { id, typeId: 'Auto', text: '' },
      visual: { x: 0, y: 0, width: 200, height: 110, heightOverride: false },
    });
    assert.equal(added.layout.objects[id].height, 110);
    const lowered = applyOperation(added, {
      type: 'updateVisual',
      id,
      changes: { minHeight: 90 },
    });
    assert.equal(lowered.layout.objects[id].height, 90);
    const belowLabel = applyOperation(lowered, {
      type: 'updateVisual',
      id,
      changes: { minHeight: 40 },
    });
    assert.ok(belowLabel.layout.objects[id].height > 40);
  });
  test('empty objects have a minimum and modes survive serialization', () => {
    const { board, id } = fixture();
    const v = parseBoard(serializeBoard(board)).layout.objects[id];
    assert.ok(v.width >= 40 && v.height >= 40);
    assert.equal(v.widthMode, 'auto');
    assert.equal(v.heightMode, 'auto');
  });
  test('text grows and shrinks in the same operation and supports formatting', () => {
    const { board, id } = fixture('a');
    const grown = applyOperation(board, {
      type: 'updateObject',
      id,
      changes: { text: 'A much longer object title\nSecond line' },
    });
    assert.ok(grown.layout.objects[id].width > board.layout.objects[id].width);
    assert.ok(
      grown.layout.objects[id].height > board.layout.objects[id].height,
    );
    const formatted = applyOperation(grown, {
      type: 'updateVisual',
      id,
      changes: { textSize: 57, bold: true },
    });
    assert.ok(
      formatted.layout.objects[id].width > grown.layout.objects[id].width,
    );
    const cleared = applyOperation(formatted, {
      type: 'updateObject',
      id,
      changes: { text: '' },
    });
    assert.equal(cleared.layout.objects[id].width, 40);
    assert.ok(cleared.layout.objects[id].height >= 40);
    assert.equal(board.nodes[0].text, 'a');
  });
  test('each axis is independent, wrapping follows fixed width, and numeric fields set Auto minimums', () => {
    const { board, id } = fixture('Long words need to wrap over several lines');
    const narrow = applyOperation(board, {
      type: 'updateVisual',
      id,
      changes: { width: 100 },
    });
    assert.equal(narrow.layout.objects[id].widthMode, 'auto');
    assert.equal(narrow.layout.objects[id].minWidth, 100);
    assert.equal(narrow.layout.objects[id].heightMode, 'auto');
    const wrapped = applyOperation(narrow, {
      type: 'updateVisual',
      id,
      changes: { width: 100, widthMode: 'fixed' },
    });
    assert.ok(
      wrapped.layout.objects[id].height > narrow.layout.objects[id].height,
    );
    const resized = applyOperation(narrow, {
      type: 'transform',
      items: [{ id, x: 20, y: 20, height: 200 }],
    });
    assert.equal(resized.layout.objects[id].heightMode, 'fixed');
    assert.equal(resized.layout.objects[id].height, 200);
  });
  test('configured minimums survive growth, shrinkage, reload and mode changes', () => {
    const { board, id } = fixture('Short');
    const configured = applyOperation(board, {
      type: 'updateVisual',
      id,
      changes: { width: 200, height: 120 },
    });
    assert.equal(configured.layout.objects[id].width, 200);
    assert.equal(configured.layout.objects[id].height, 120);
    const grown = applyOperation(configured, {
      type: 'updateObject',
      id,
      changes: {
        text: 'A long line of text that exceeds the minimum width\n'.repeat(12),
      },
    });
    assert.ok(grown.layout.objects[id].width > 200);
    assert.ok(grown.layout.objects[id].height > 120);
    const cleared = applyOperation(parseBoard(serializeBoard(grown)), {
      type: 'updateObject',
      id,
      changes: { text: '' },
    });
    assert.equal(cleared.layout.objects[id].width, 200);
    assert.equal(cleared.layout.objects[id].height, 120);
    const fixed = applyOperation(cleared, {
      type: 'updateVisual',
      id,
      changes: { heightMode: 'fixed', height: 180 },
    });
    const auto = applyOperation(fixed, {
      type: 'updateVisual',
      id,
      changes: { heightMode: 'auto' },
    });
    assert.equal(auto.layout.objects[id].minHeight, 180);
    assert.equal(auto.layout.objects[id].height, 180);
    assert.throws(() =>
      validateOperation({
        type: 'updateVisual',
        id,
        changes: { minHeight: -1 },
      }),
    );
  });
  test('resizing one axis retains Auto on an unchanged axis', () => {
    const { board, id } = fixture('Hello');
    const v = board.layout.objects[id];
    const next = applyOperation(board, {
      type: 'transform',
      items: [{ id, x: v.x, y: v.y, width: v.width, height: v.height + 100 }],
    });
    assert.equal(next.layout.objects[id].widthMode, 'auto');
    assert.equal(next.layout.objects[id].heightMode, 'fixed');
  });
  test('type names, file links, icons and shape insets contribute to fitting', () => {
    const { board, id } = fixture('Hello');
    const object = {
      ...board.nodes[0],
      typeId: 'test',
      file: 'folder/source.ts',
    };
    const layout = { ...board.layout.objects[id] };
    fitObjectText(object, layout, {
      schemaVersion: 1,
      types: [
        {
          id: 'test',
          name: 'A descriptive type name',
          description: '',
          icon: 'X',
          style: { shape: 'diamond', fill: '#ffffff', width: 200, height: 120 },
        },
      ],
    });
    assert.ok(layout.width > board.layout.objects[id].width);
    assert.ok(layout.height > board.layout.objects[id].height);
  });
  test('Auto axes follow Legend minimums until locally overridden', () => {
    const { board, id } = fixture('Short');
    const object = { ...board.nodes[0], typeId: 'auto' };
    const layout = {
      ...board.layout.objects[id],
      widthOverride: false,
      heightOverride: false,
    };
    const catalog = {
      schemaVersion: 1 as const,
      types: [
        {
          id: 'auto',
          name: 'Auto',
          description: '',
          style: {
            shape: 'rectangle' as const,
            fill: '#ffffff',
            width: 240,
            height: 160,
          },
        },
      ],
    };
    fitObjectText(object, layout, catalog);
    assert.equal(layout.width, 240);
    assert.equal(layout.height, 160);
    catalog.types[0].style.height = 200;
    fitObjectText(object, layout, catalog);
    assert.equal(layout.height, 200);
    layout.heightOverride = true;
    layout.minHeight = 100;
    fitObjectText(object, layout, catalog);
    assert.equal(layout.height, 100);
  });
  test('drawings and group frames retain their geometry', () => {
    const v = {
      ...defaultVisual({ x: 0, y: 0 }),
      widthMode: 'auto' as const,
      heightMode: 'auto' as const,
    };
    const before = { ...v };
    fitObjectText({ id: randomUUID(), text: '', kind: 'group' }, v);
    assert.deepEqual(v, before);
    const drawing = {
      ...v,
      drawing: {
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        strokeWidth: 2,
      },
    };
    const originalDrawing = structuredClone(drawing);
    fitObjectText({ id: randomUUID(), text: 'Long drawing title' }, drawing);
    assert.deepEqual(drawing, originalDrawing);
  });
  test('growing text fits its existing group without changing membership', () => {
    const { board, id } = fixture('Small');
    const group = randomUUID();
    board.nodes = [
      { id: group, kind: 'group', text: 'Frame', entries: board.nodes },
    ];
    board.layout.objects[id].x = 20;
    board.layout.objects[id].y = 20;
    board.layout.objects[group] = {
      ...defaultVisual({ x: 0, y: 0 }, 'group'),
      width: 120,
      height: 100,
    };
    const next = applyOperation(board, {
      type: 'updateObject',
      id,
      changes: { text: 'A title that grows beyond the frame boundary' },
    });
    assert.equal(next.nodes[0].id, group);
    assert.equal(next.nodes[0].entries?.[0].id, id);
    assert.ok(next.layout.objects[group].width > 120);
    assert.ok(
      next.layout.objects[group].width >=
        next.layout.objects[id].x + next.layout.objects[id].width,
    );
  });
  test('hugging insertion uses the fitted size before shifting siblings', () => {
    const { board, id } = fixture('Source');
    const added = randomUUID();
    const next = applyOperation(board, {
      type: 'addSiblingObject',
      source: id,
      side: 'left',
      node: { id: added, text: '' },
      visual: {
        ...defaultVisual({ x: 0, y: 0 }),
        width: 40,
        height: 40,
        widthMode: 'auto',
        heightMode: 'auto',
      },
    });
    const v = next.layout.objects[added];
    assert.equal(v.width, 40);
    assert.equal(v.x + v.width, next.layout.objects[id].x);
  });
  test('invalid modes fail validation for edits and Legend defaults', () => {
    assert.throws(() =>
      validateOperation({
        type: 'updateVisual',
        id: randomUUID(),
        changes: { widthMode: 'invalid' },
      }),
    );
    assert.throws(() =>
      parseCatalog(
        JSON.stringify({
          schemaVersion: 1,
          types: [
            {
              id: 'test',
              name: 'Test',
              description: '',
              style: { ...defaultVisual({ x: 0, y: 0 }), heightMode: 4 },
            },
          ],
        }),
      ),
    );
  });
});
