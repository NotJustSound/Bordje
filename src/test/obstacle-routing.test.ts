import * as assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildAiEdit } from '../board/ai/ai-edits';
import {
  allObjects,
  createBoard,
  defaultVisual,
  type Board,
  type Position,
  type Side,
} from '../board/model';
import { routeAiConnection } from '../board/layout/obstacle-routing';
import {
  closeFacingRoute,
  connectorGap,
  customRoute,
  routeIntersectsBox,
} from '../board/layout/routing';
import { emptyCatalog } from '../board/legend/types';

suite('Obstacle-aware AI routing', () => {
  let board: Board;
  const add = (
    text: string,
    x: number,
    y: number,
    width = 200,
    height = 120,
  ) => {
    const id = randomUUID();
    board.nodes.push({ id, text });
    board.layout.objects[id] = { ...defaultVisual({ x, y }), width, height };
    return id;
  };
  const points = (source: string, target: string) => {
    const route = routeAiConnection(board, source, target);
    const attachment = (id: string, side: Side): Position => {
      const r = board.layout.objects[id];
      return {
        x:
          r.x +
          (side === 'left'
            ? -connectorGap
            : side === 'right'
              ? r.width + connectorGap
              : r.width / 2),
        y:
          r.y +
          (side === 'top'
            ? -connectorGap
            : side === 'bottom'
              ? r.height + connectorGap
              : r.height / 2),
      };
    };
    const a = attachment(source, route.sourceSide),
      b = attachment(target, route.targetSide);
    const result =
      (!route.bendPoints &&
        closeFacingRoute(a, b, route.sourceSide, route.targetSide)) ||
      customRoute(
        a,
        b,
        route.sourceSide,
        route.targetSide,
        route.bendPoints ?? [],
      );
    assert.ok(
      result
        .slice(1)
        .every((p, i) => p.x === result[i].x || p.y === result[i].y),
    );
    for (const n of allObjects(board).filter((n) => !n.kind)) {
      const r = board.layout.objects[n.id];
      assert.equal(
        routeIntersectsBox(result, {
          left: r.x + 0.01,
          right: r.x + r.width - 0.01,
          top: r.y + 0.01,
          bottom: r.y + r.height - 0.01,
        }),
        false,
        `Route intersects ${n.text}`,
      );
    }
    return result;
  };
  setup(() => {
    board = createBoard(randomUUID(), 'Routing');
  });
  test('clear facing elbows stay automatic without doubling back across narrow gaps', () => {
    const source = add('A', 0, 0);
    const target = add('B', 260, 100);
    for (const [x, y] of [
      [260, 100],
      [240, 0],
      [100, 180],
      [0, 160],
      [400, 100],
    ]) {
      Object.assign(board.layout.objects[target], { x, y });
      for (const [from, to] of [
        [source, target],
        [target, source],
      ]) {
        const route = routeAiConnection(board, from, to);
        assert.equal(Object.hasOwn(route, 'bendPoints'), false);
        const path = points(from, to);
        for (const axis of ['x', 'y'] as const) {
          const delta = path[path.length - 1][axis] - path[0][axis];
          assert.ok(
            path
              .slice(1)
              .every(
                (p, i) => (p[axis] - path[i][axis]) * Math.sign(delta) >= 0,
              ),
          );
        }
      }
    }
  });
  test('org chart branches exit below for a mostly downward relationship', () => {
    const parent = add('Lead', 200, 450, 250, 100);
    const child = add('Designer', 80, 710, 230, 90);
    const route = routeAiConnection(board, parent, child);
    assert.equal(route.sourceSide, 'bottom');
    assert.equal(route.targetSide, 'top');
    points(parent, child);
    const explicit = routeAiConnection(board, parent, child, {
      sourceSide: 'left',
      targetSide: 'right',
    });
    assert.equal(explicit.sourceSide, 'left');
    assert.equal(explicit.targetSide, 'right');
  });
  test('detours around a blocker without changing the board and is deterministic', () => {
    const source = add('Source', 0, 0),
      target = add('Target', 600, 0);
    add('Blocker', 300, -80, 200, 280);
    const before = structuredClone(board);
    const result = points(source, target);
    assert.ok(result.some((p) => p.y <= -92 || p.y >= 212));
    assert.deepEqual(points(source, target), result);
    assert.deepEqual(board, before);
  });
  test('routes between hugged stacks without using covered top or bottom ports', () => {
    add('Source top', 0, 0);
    const source = add('Source', 0, 120);
    add('Source bottom', 0, 240);
    add('Target top', 500, 150);
    const target = add('Target', 500, 270);
    add('Target bottom', 500, 390);
    const route = routeAiConnection(board, source, target);
    assert.equal(route.sourceSide, 'right');
    assert.equal(route.targetSide, 'left');
    points(source, target);
  });
  test('avoids the benchmark settings stack on the AI-to-health relationship', () => {
    const source = add('SentinelBrain', 1280, 260, 280, 100);
    add('Sentinel', 1280, 160, 280, 100);
    const target = add('Vitality', 520, 500, 280, 100);
    add('ApplyHit', 520, 600, 280, 64);
    add('DuelSettings', 880, 500, 280, 100);
    add('HitPower', 880, 600, 280, 64);
    add('Reach', 880, 664, 280, 64);
    add('Recovery', 880, 728, 280, 64);
    points(source, target);
  });
  test('ignores transparent Group frames and enclosing Groups', () => {
    const source = add('Source', 40, 80),
      target = add('Target', 640, 80);
    const group = randomUUID(),
      enclosing = randomUUID();
    board.nodes = [
      { id: group, kind: 'group', text: 'Group', entries: [board.nodes[0]] },
      {
        id: enclosing,
        kind: 'group',
        text: 'Enclosing Group',
        entries: [board.nodes[1]],
      },
    ];
    board.layout.objects[group] = {
      ...defaultVisual({ x: 0, y: 0 }, 'group'),
      width: 400,
      height: 400,
    };
    board.layout.objects[enclosing] = {
      ...defaultVisual({ x: 600, y: 0 }, 'group'),
      width: 400,
      height: 400,
    };
    const result = points(source, target);
    assert.ok(result.every((p) => p.y === 140));
  });
  test('self relationships go around their own object', () => {
    const source = add('Self', 0, 0);
    points(source, source);
  });
  test('tries another attachment when the renderer endpoint gap blocks the preferred stub', () => {
    const source = add('Source', 0, 0),
      target = add('Target', 600, 0);
    add('Close blocker', 235, 40, 80, 40);
    assert.notEqual(
      routeAiConnection(board, source, target).sourceSide,
      'right',
    );
    points(source, target);
  });
  test('ranks fallback ports towards a lower target instead of trying top first', () => {
    const source = add('Source', 0, 0),
      target = add('Target', 0, 600);
    // The renderer gap makes this block the downward stub, so a fallback is needed.
    add('Close blocker', 60, 155, 80, 80);
    const route = routeAiConnection(board, source, target);
    assert.notEqual(route.sourceSide, 'top');
    assert.notEqual(route.targetSide, 'bottom');
    points(source, target);
  });
  test('unreachable endpoints reject the complete edit without mutating input', () => {
    const source = add('Enclosed', 0, 0),
      target = add('Outside', 600, 0);
    add('Top', -100, -100, 400, 100);
    add('Bottom', -100, 120, 400, 100);
    add('Left', -100, 0, 100, 120);
    add('Right', 200, 0, 100, 120);
    const before = structuredClone(board);
    assert.throws(
      () =>
        buildAiEdit(
          board,
          emptyCatalog(),
          {
            boardHandle: 'test',
            revision: 1,
            legendRevision: 'test',
            explanation: 'Connect',
            edits: [
              {
                type: 'updateObject',
                id: source,
                changes: { comment: 'Must not leak' },
              },
              {
                type: 'addRelationship',
                id: 'new',
                source,
                target,
                label: '',
                direction: 'forward',
              },
            ],
          },
          randomUUID,
        ),
      /No clear connector route/,
    );
    assert.deepEqual(board, before);
  });
});
