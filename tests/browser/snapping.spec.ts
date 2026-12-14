import { expect, test } from '@playwright/test';
import {
  snapDrag,
  snapResize,
  type SnapRect,
} from '../../src/webview/canvas/snapping';

const rect = (id: string, x: number, y: number, width = 200, height = 120) =>
  ({ id, x, y, width, height }) satisfies SnapRect;

const distances = (result: ReturnType<typeof snapDrag>) =>
  result.guides.filter((guide) => guide.distance !== undefined);

for (const axis of ['x', 'y'] as const) {
  for (const movingIndex of [0, 1, 2]) {
    test(`equal ${axis} gaps use visible edges with moving object ${movingIndex}`, () => {
      // Unequal dimensions distinguish edge gaps from centre distances.
      const row = [
        rect('a', -400, 100, 100),
        rect('b', -180, 100, 160),
        rect('c', 100, 100, 80),
      ];
      const transpose = (r: SnapRect): SnapRect =>
        axis === 'x'
          ? r
          : { ...r, x: r.y, y: r.x, width: r.height, height: r.width };
      const objects = row.map(transpose);
      const moving = { ...objects[movingIndex] };
      moving[axis] += 3;
      const result = snapDrag([moving], [...objects].reverse(), 1);
      expect(result.offset[axis]).toBe(-3);
      expect(distances(result)).toEqual([
        { axis, position: 160, from: -300, to: -180, distance: 120 },
        { axis, position: 160, from: -20, to: 100, distance: 120 },
      ]);
    });
  }
}

test('distance guides use selection bounds without changing its internal spacing', () => {
  const moving = [rect('a', 640, 100, 80), rect('b', 760, 100, 80)];
  const result = snapDrag(
    moving,
    [rect('left', 0, 100), rect('middle', 320, 100), ...moving],
    0.5,
  );
  expect(result.offset).toEqual({ x: 0, y: 0 });
  expect(distances(result).map((guide) => guide.distance)).toEqual([120, 120]);
});

test('equal spacing excludes unrelated rows, intervening objects, overlaps and touching edges', () => {
  const moving = rect('moving', 640, 100);
  const targets = [rect('a', 0, 100), rect('b', 320, 100)];
  expect(
    distances(snapDrag([moving], [targets[0], { ...targets[1], y: 400 }], 1)),
  ).toEqual([]);
  expect(
    distances(
      snapDrag([moving], [...targets, rect('blocker', 580, 100, 40)], 1),
    ),
  ).toEqual([]);
  for (const step of [180, 200])
    expect(
      distances(
        snapDrag(
          [rect('moving', step * 2, 100)],
          [targets[0], rect('b', step, 100)],
          1,
        ),
      ),
    ).toEqual([]);
});

test('equal spacing ignores enclosing frames and follows the magnet and custom grid', () => {
  const moving = rect('moving', 525, 100, 100);
  const targets = [
    rect('a', 25, 100, 100),
    rect('b', 275, 100, 100),
    { ...rect('frame', 0, 0, 800, 400), kind: 'group' },
  ];
  expect(
    distances(snapDrag([moving], targets, 2, 25)).map((g) => g.distance),
  ).toEqual([150, 150]);
  expect(distances(snapDrag([moving], targets, 2, 20))).toEqual([]);
  expect(
    distances(snapDrag([moving], targets, 2, false)).map((g) => g.distance),
  ).toEqual([150, 150]);
});

test('a longer evenly spaced row does not duplicate gap measurements', () => {
  const row = [0, 320, 640, 960].map((x, i) => rect(String(i), x, 100));
  expect(distances(snapDrag([row[1]], row, 1))).toHaveLength(3);
});

test('grid snapping handles negative coordinates and preserves selection spacing', () => {
  const moving = [rect('a', -33, -71), rect('b', 174, 102)];
  expect(snapDrag(moving, moving, 1)).toEqual({
    offset: { x: -7, y: -9 },
    guides: [],
  });
});

test('object centres can override the grid or align with the grid disabled', () => {
  const moving = rect('moving', 11, 200, 120, 100);
  const target = rect('target', 20, 0, 100, 100);
  for (const spacing of [20, false] as const) {
    const result = snapDrag([moving], [target], 1, spacing);
    expect(result.offset.x).toBe(-1);
    expect(result.guides).toContainEqual({
      axis: 'x',
      position: 70,
      from: 0,
      to: 300,
    });
  }
});

test('grid disabled retains precision away from object anchors', () => {
  const moving = rect('moving', 303, -193);
  const target = rect('target', 510, 400, 170, 186);
  expect(snapDrag([moving], [target], 1, false)).toEqual({
    offset: { x: 0, y: 0 },
    guides: [],
  });
  const geometry = { x: 103, y: 83, width: 193, height: 177 };
  expect(snapResize(geometry, [-1, 1], [target], 1, false)).toEqual({
    geometry,
    guides: [],
  });
});

for (const axis of ['x', 'y'] as const) {
  const transpose = (r: SnapRect): SnapRect =>
    axis === 'x'
      ? r
      : { ...r, x: r.y, y: r.x, width: r.height, height: r.width };
  const moving = [rect('moving', 100, 100, 100, 100)].map(transpose);
  const guides = (result: ReturnType<typeof snapDrag>) =>
    result.guides.filter(
      (guide) => guide.axis === axis && guide.distance === undefined,
    );

  test(`${axis} centre guide wins when both edges also align`, () => {
    const result = snapDrag(
      moving,
      [transpose(rect('target', 100, 400, 100, 100))],
      1,
    );
    expect(result.offset[axis]).toBe(0);
    expect(guides(result)).toEqual([
      { axis, position: 150, from: 100, to: 500 },
    ]);
  });

  test(`${axis} centres take priority over closer edges regardless of target order or grid`, () => {
    const targets = [
      rect('centre', 96, 400, 100, 100),
      rect('edge', 100, 600, 80, 100),
    ].map(transpose);
    for (const objects of [targets, [...targets].reverse()])
      for (const spacing of [20, false] as const) {
        const result = snapDrag(moving, objects, 1, spacing);
        expect(result.offset[axis]).toBe(-4);
        expect(guides(result)).toEqual([
          { axis, position: 146, from: 100, to: 500 },
        ]);
      }
  });

  test(`${axis} centre priority uses the nearest centre and shared selection bounds`, () => {
    const selection = [
      rect('a', 100, 100, 40, 100),
      rect('b', 160, 100, 40, 100),
    ].map(transpose);
    const targets = [
      rect('near', 102, 400, 100, 100),
      rect('far', 96, 600, 100, 100),
    ].map(transpose);
    const result = snapDrag(selection, targets, 1, false);
    expect(result.offset[axis]).toBe(2);
    expect(guides(result)).toEqual([
      { axis, position: 152, from: 100, to: 500 },
    ]);
  });

  test(`${axis} edge alignment remains available when centres are outside the zoom-scaled range`, () => {
    const targets = [
      rect('centre', 96, 400, 100, 100),
      rect('edge', 100, 600, 80, 100),
    ].map(transpose);
    const result = snapDrag(moving, targets, 2, false);
    expect(result.offset[axis]).toBe(0);
    expect(guides(result)).toEqual([
      { axis, position: 100, from: 100, to: 700 },
    ]);
  });
}

test('resize alignment can override the grid and works with grid disabled', () => {
  for (const spacing of [20, false] as const) {
    const result = snapResize(
      { x: 0, y: 0, width: 108, height: 100 },
      [1, 0],
      [rect('target', 110, 200, 100, 100)],
      1,
      spacing,
    );
    expect(result.geometry.width).toBe(110);
    expect(result.guides[0]).toMatchObject({ axis: 'x', position: 110 });
  }
});

test('resize snaps the moving edge rather than the size, preserving the opposite edge', () => {
  const result = snapResize(
    { x: 103, y: 83, width: 193, height: 177 },
    [1, 1],
    [],
    1,
    25,
  );
  expect(result.geometry).toEqual({ x: 103, y: 83, width: 197, height: 167 });
  expect(
    snapResize({ x: -46, y: -71, width: 149, height: 154 }, [-1, -1], [], 1, 25)
      .geometry,
  ).toEqual({ x: -50, y: -75, width: 153, height: 158 });
});

test('large grid widths retain a valid minimum size', () => {
  expect(
    snapResize({ x: 17, y: 13, width: 41, height: 41 }, [1, 1], [], 1, 200)
      .geometry,
  ).toEqual({ x: 17, y: 13, width: 183, height: 187 });
});

test('resize snapping matches grid and another object height', () => {
  const result = snapResize(
    { x: 100, y: 80, width: 200, height: 174 },
    [0, 1],
    [rect('target', 500, 300, 160, 180)],
    1,
  );
  expect(result.geometry).toMatchObject({ x: 100, y: 80, height: 180 });
  expect(result.guides).toEqual([]);
});

test('top-left resize keeps the opposite edge fixed when snapping an axis', () => {
  const result = snapResize(
    { x: 126, y: 100, width: 194, height: 120 },
    [-1, 0],
    [rect('target', 120, 100, 100, 120)],
    1,
  );
  expect(result.geometry).toMatchObject({ x: 120, width: 200 });
  expect(result.guides[0]).toMatchObject({ axis: 'x', position: 120 });
});

test('shared resize minimums round outward while retaining grid-aligned edges', () => {
  const result = snapResize(
    { x: 3, y: 7, width: 198, height: 99 },
    [1, 0],
    [],
    1,
    25,
    { width: 198, height: 40 },
  );
  expect(result.geometry).toEqual({ x: 3, y: 7, width: 222, height: 99 });
});
