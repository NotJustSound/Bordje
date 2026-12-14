import { readContext } from './context-reader';
import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { boardContext } from '../board/ai/context';
import { huggingArrangements } from '../board/layout/hugging';
import { createBoard, type Board } from '../board/model';
import { planningContext } from '../board/ai/ai-edits';
import { emptyCatalog } from '../board/legend/types';

suite('Ordered hugging context', () => {
  function add(
    board: Board,
    text: string,
    x: number,
    y: number,
    width = 100,
    height = 60,
  ) {
    const id = randomUUID();
    board.nodes.push({ id, text });
    board.layout.objects[id] = { x, y, width, height };
    return id;
  }
  function fixture() {
    const board = createBoard(randomUUID(), 'Hugging');
    // Document order deliberately differs from spatial order.
    const walk = add(board, 'Walk', 0, 120);
    const movement = add(board, 'MovementSystem', 0, 0, 160);
    const jump = add(board, 'Jump', 0, 60);
    return { board, walk, movement, jump };
  }
  function exportedHugs(text: string) {
    return readContext(text).hugging;
  }
  function gridFixture(height = 2, width = 2) {
    const board = createBoard(randomUUID(), 'Grid');
    const rows = Array.from({ length: height }, (_, row) =>
      Array.from({ length: width }, (_, column) =>
        add(board, `${row},${column}`, column * 100, row * 60),
      ),
    );
    board.nodes.reverse();
    return { board, rows };
  }
  test('compresses a grid across copied context and edit planning without mutation', () => {
    const { board, rows } = gridFixture();
    const before = structuredClone(board);
    const expected = [{ rows }];
    assert.deepEqual(huggingArrangements(board), expected);
    const text = boardContext(board, emptyCatalog(), [], 'connections');
    assert.deepEqual(exportedHugs(text), [
      {
        rows: [
          ['n4', 'n3'],
          ['n2', 'n1'],
        ],
      },
    ]);
    assert.ok(text.includes('GridHugging:'));
    for (const id of rows.flat()) assert.ok(!text.includes(id));
    assert.deepEqual(
      planningContext(board, emptyCatalog()).hugging,
      exportedHugs(text),
    );
    assert.deepEqual(board, before);
  });
  test('orders larger rectangles spatially, independently of document order and translation', () => {
    for (const [height, width] of [
      [2, 3],
      [3, 2],
      [3, 3],
    ]) {
      const { board, rows } = gridFixture(height, width);
      for (const layout of Object.values(board.layout.objects)) {
        layout.x -= 745.5;
        layout.y += 121;
      }
      assert.deepEqual(huggingArrangements(board), [{ rows }]);
    }
  });
  test('uses the existing hugging tolerance for grids', () => {
    const { board, rows } = gridFixture();
    board.layout.objects[rows[0][1]].x += 1.5;
    board.layout.objects[rows[1][1]].x += 1.5;
    board.layout.objects[rows[1][0]].y += 1.5;
    board.layout.objects[rows[1][1]].y += 1.5;
    assert.deepEqual(huggingArrangements(board), [{ rows }]);
  });
  test('keeps irregular, gapped and branching arrangements as lists', () => {
    const { board, rows } = gridFixture();
    // An L is not a grid with an inferred empty cell.
    board.nodes = board.nodes.filter((node) => node.id !== rows[1][1]);
    assert.deepEqual(huggingArrangements(board), [
      { axis: 'horizontal', members: rows[0] },
      { axis: 'vertical', members: [rows[0][0], rows[1][0]] },
    ]);
    const gapped = gridFixture();
    for (const id of gapped.rows[1]) gapped.board.layout.objects[id].y += 4;
    assert.deepEqual(
      huggingArrangements(gapped.board),
      gapped.rows.map((members) => ({ axis: 'horizontal', members })),
    );
    const extended = gridFixture();
    const extra = add(extended.board, 'Extra', 200, 0);
    assert.deepEqual(huggingArrangements(extended.board), [
      { axis: 'horizontal', members: [...extended.rows[0], extra] },
      { axis: 'horizontal', members: extended.rows[1] },
      { axis: 'vertical', members: extended.rows.map((row) => row[0]) },
      { axis: 'vertical', members: extended.rows.map((row) => row[1]) },
    ]);
    const branched = gridFixture();
    add(branched.board, 'Wide lead', 0, -60, 200);
    const arrangements = huggingArrangements(branched.board);
    assert.equal(arrangements.length, 4);
    assert.ok(arrangements.every((arrangement) => 'axis' in arrangement));
  });
  test('compresses disconnected grids independently while retaining standalone lists', () => {
    const { board, rows } = gridFixture();
    const otherRows = [0, 60].map((y) =>
      [500, 600].map((x) => add(board, 'Other', x, y)),
    );
    const left = add(board, 'Left', 1000, 0);
    const right = add(board, 'Right', 1100, 0);
    assert.deepEqual(huggingArrangements(board), [
      { rows },
      { rows: otherRows },
      { axis: 'horizontal', members: [left, right] },
    ]);
  });
  test('respects selection scope for grids, individual rows and columns, and outside endpoints', () => {
    const { board, rows } = gridFixture();
    const context = (ids: string[]) =>
      exportedHugs(boardContext(board, emptyCatalog(), ids, 'selection'));
    assert.deepEqual(context(rows.flat()), [
      {
        rows: [
          ['n4', 'n3'],
          ['n2', 'n1'],
        ],
      },
    ]);
    assert.deepEqual(context(rows[0]), [
      { axis: 'horizontal', members: ['n2', 'n1'] },
    ]);
    assert.deepEqual(context(rows.map((row) => row[0])), [
      { axis: 'vertical', members: ['n2', 'n1'] },
    ]);
    assert.deepEqual(context([rows[0][0], rows[1][1]]), []);
    assert.deepEqual(context([rows[0][0], rows[0][1], rows[1][0]]), [
      { axis: 'horizontal', members: ['n3', 'n2'] },
      { axis: 'vertical', members: ['n3', 'n1'] },
    ]);
    board.edges.push({
      id: randomUUID(),
      source: rows[0][1],
      target: rows[1][1],
      label: '',
      direction: 'forward',
    });
    const text = boardContext(
      board,
      emptyCatalog(),
      [rows[0][0], rows[0][1], rows[1][0]],
      'connections',
    );
    assert.deepEqual(exportedHugs(text), [
      {
        rows: [
          ['n4', 'n3'],
          ['n2', 'n1'],
        ],
      },
    ]);
    assert.ok(text.includes('outside: true'));
  });
  test('exports vertical order inside frames and outside them without mutating the board', () => {
    const { board, walk, movement, jump } = fixture();
    const expected = [{ axis: 'vertical', members: [movement, jump, walk] }];
    assert.deepEqual(huggingArrangements(board), expected);
    const frame = randomUUID();
    board.nodes = [
      { id: frame, text: '', kind: 'group', entries: board.nodes },
    ];
    board.layout.objects[frame] = {
      x: -20,
      y: -20,
      width: 200,
      height: 220,
      shape: 'group',
    };
    const before = structuredClone(board);
    assert.deepEqual(huggingArrangements(board), expected);
    const text = boardContext(board, emptyCatalog(), [frame], 'selection');
    assert.deepEqual(exportedHugs(text), [
      { axis: 'vertical', members: ['n3', 'n4', 'n2'] },
    ]);
    assert.match(text, /Group n1\[""\] \{pos:/);
    assert.ok(text.includes('VerticalHugging:'));
    for (const id of [walk, movement, jump, frame])
      assert.ok(!text.includes(id));
    assert.deepEqual(
      planningContext(board, emptyCatalog()).hugging,
      exportedHugs(text),
    );
    assert.deepEqual(board, before);
  });
  test('horizontal order survives document reordering, translation and appearance changes', () => {
    const board = createBoard(randomUUID(), 'Row');
    const right = add(board, 'Right', 200, 0, 100, 100);
    const left = add(board, 'Left', 0, 0);
    const middle = add(board, 'Middle', 100, 0);
    const expected = [{ axis: 'horizontal', members: [left, middle, right] }];
    assert.deepEqual(huggingArrangements(board), expected);
    for (const layout of Object.values(board.layout.objects)) {
      layout.x += 121.5;
      layout.y -= 700;
      layout.fill = '#abcdef';
    }
    board.nodes.reverse();
    assert.deepEqual(huggingArrangements(board), expected);
  });
  test('requires touching aligned edges, with a small fixed tolerance', () => {
    const board = createBoard(randomUUID(), 'Tolerance');
    const first = add(board, 'First', 0, 0);
    const second = add(board, 'Second', 101.5, 1.5);
    assert.deepEqual(huggingArrangements(board), [
      { axis: 'horizontal', members: [first, second] },
    ]);
    for (const [x, y] of [
      [103, 0],
      [100, 60],
      [100, 20],
      [80, 0],
      [0, 0],
    ]) {
      Object.assign(board.layout.objects[second], { x, y });
      assert.deepEqual(
        huggingArrangements(board),
        [],
        `Unexpected hug at ${x}, ${y}`,
      );
    }
    Object.assign(board.layout.objects[second], {
      x: 100,
      y: -20,
      height: 100,
    });
    assert.equal(
      huggingArrangements(board).length,
      1,
      'Center alignment is supported',
    );
    board.layout.objects[second].drawing = { points: [], strokeWidth: 2 };
    assert.deepEqual(huggingArrangements(board), []);
    delete board.layout.objects[second];
    assert.deepEqual(huggingArrangements(board), []);
  });
  test('branches and merges never imply that non-touching members touch', () => {
    const board = createBoard(randomUUID(), 'Branches');
    const lead = add(board, 'Lead', 0, 0, 200);
    const left = add(board, 'Left', 0, 60);
    const right = add(board, 'Right', 100, 60);
    const tail = add(board, 'Tail', 0, 120, 200);
    const after = add(board, 'After', 0, 180, 200);
    assert.deepEqual(huggingArrangements(board), [
      { axis: 'horizontal', members: [left, right] },
      { axis: 'vertical', members: [lead, left, tail] },
      { axis: 'vertical', members: [lead, right, tail] },
      { axis: 'vertical', members: [tail, after] },
    ]);
  });
  test('selection boundaries do not expand or bridge omitted members; direct endpoints may participate', () => {
    const { board, walk, movement, jump } = fixture();
    assert.deepEqual(
      exportedHugs(
        boardContext(board, emptyCatalog(), [movement, walk], 'selection'),
      ),
      [],
    );
    assert.deepEqual(
      exportedHugs(
        boardContext(board, emptyCatalog(), [movement, jump], 'selection'),
      ),
      [{ axis: 'vertical', members: ['n1', 'n2'] }],
    );
    board.edges.push({
      id: randomUUID(),
      source: movement,
      target: jump,
      label: '',
      direction: 'forward',
    });
    const text = boardContext(board, emptyCatalog(), [movement], 'connections');
    assert.deepEqual(exportedHugs(text), [
      { axis: 'vertical', members: ['n1', 'n2'] },
    ]);
    assert.ok(text.includes('outside: true'));
    assert.ok(!text.includes('Walk'));
    assert.deepEqual(
      exportedHugs(
        boardContext(board, emptyCatalog(), [movement], 'selection'),
      ),
      [],
    );
  });
});
