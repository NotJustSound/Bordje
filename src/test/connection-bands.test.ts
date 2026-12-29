import * as assert from 'node:assert/strict';
import { connectionBands } from '../webview/connections/connection-bands';

suite('Connection colour bands', () => {
  test('three coincident routes fill three adjacent line widths, including reversed directions', () => {
    const routes = new Map([
      [
        'a',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      ],
      [
        'b',
        [
          { x: 100, y: 0 },
          { x: 0, y: 0 },
        ],
      ],
      [
        'c',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      ],
    ]);
    const original = structuredClone(routes);
    const bands = connectionBands(routes);
    assert.deepEqual(
      [...bands.values()].map((band) => band.points[0].y),
      [-2, 0, 2],
    );
    assert.ok([...bands.values()].every((band) => band.bundled));
    assert.deepEqual(routes, original);
    assert.deepEqual(
      connectionBands(new Map([...routes].reverse())).get('a'),
      bands.get('a'),
    );
  });

  test('a shorter shared section attaches beside the unchanged through line', () => {
    const routes = new Map([
      [
        'a',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      ],
      [
        'b',
        [
          { x: 20, y: 0 },
          { x: 80, y: 0 },
          { x: 80, y: 40 },
        ],
      ],
      [
        'crossing',
        [
          { x: 50, y: -20 },
          { x: 50, y: 20 },
        ],
      ],
      [
        'nearby',
        [
          { x: 0, y: 5 },
          { x: 100, y: 5 },
        ],
      ],
    ]);
    const bands = connectionBands(routes);
    assert.deepEqual(bands.get('a')!.points, [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    assert.equal(bands.get('crossing')!.bundled, false);
    assert.equal(bands.get('nearby')!.bundled, false);
    assert.deepEqual(bands.get('crossing')!.points, routes.get('crossing'));
  });

  test('diagonal lines separate perpendicular to their path and corners meet', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 200, y: 100 },
    ];
    const bands = connectionBands(
      new Map([
        ['a', points],
        ['b', points],
      ]),
    );
    const a = bands.get('a')!.points,
      b = bands.get('b')!.points;
    assert.equal(a.length, 3);
    assert.ok(
      Math.abs(Math.hypot(a[0].x - b[0].x, a[0].y - b[0].y) - 2) < 1e-6,
    );
    assert.ok(Math.abs(a[1].y - 99) < 1e-6);
    assert.ok(Math.abs(b[1].y - 101) < 1e-6);
  });

  test('incoming branches stay on their approach side of a through line in either orientation', () => {
    for (const side of [-1, 1]) {
      for (const vertical of [false, true]) {
        for (const reversed of [false, true]) {
          const transform = (point: { x: number; y: number }) =>
            vertical ? { x: point.y, y: point.x } : point;
          const red = [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ].map(transform);
          const blue = [
            { x: 30, y: side * 40 },
            { x: 30, y: 0 },
            { x: 100, y: 0 },
          ].map(transform);
          if (reversed) blue.reverse();
          // Deliberately give the incoming route the earlier lexical identity.
          const bands = connectionBands(
            new Map([
              ['z-red', red],
              ['a-blue', blue],
            ]),
          );
          const endpoint =
            bands.get('a-blue')!.points[
              reversed ? 0 : bands.get('a-blue')!.points.length - 1
            ];
          assert.equal(vertical ? endpoint.x : endpoint.y, side * 2);
          assert.deepEqual(bands.get('z-red')!.points, red);
        }
      }
    }
  });

  test('removing a peer restores the original route and zero length segments are harmless', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    assert.equal(
      connectionBands(
        new Map([
          ['a', points],
          ['b', points],
        ]),
      ).get('a')!.bundled,
      true,
    );
    assert.deepEqual(connectionBands(new Map([['a', points]])).get('a'), {
      points,
      bundled: false,
    });
  });

  test('opposing branches keep the through colour continuous across noisy stub boundaries', () => {
    const routes = new Map([
      [
        'orange',
        [
          { x: 0, y: 0 },
          { x: 30, y: 0 },
          { x: 150, y: 0.00004 },
          { x: 270, y: 0 },
          { x: 300, y: 0 },
        ],
      ],
      [
        'purple',
        [
          { x: 150, y: -100 },
          { x: 150, y: -30 },
          { x: 150, y: 0.00003 },
          { x: 120, y: 0.00003 },
          { x: 30, y: 0 },
          { x: 0, y: 0 },
        ],
      ],
      [
        'green-right',
        [
          { x: 150, y: 100 },
          { x: 150, y: 70 },
          { x: 150, y: 0.00004 },
          { x: 180, y: 0.00004 },
          { x: 270, y: 0 },
          { x: 300, y: 0 },
        ],
      ],
      [
        'green-up',
        [
          { x: 150, y: 100 },
          { x: 150, y: 70 },
          { x: 150, y: -100 },
        ],
      ],
    ]);
    const original = structuredClone(routes);
    for (const vertical of [false, true]) {
      const transform = ({ x, y }: { x: number; y: number }) =>
        vertical ? { x: y, y: x } : { x, y };
      const input = new Map(
        [...routes].map(([id, points]) => [id, points.map(transform)]),
      );
      const bands = connectionBands(input);
      assert.deepEqual(
        bands.get('orange')!.points,
        [
          { x: 0, y: 0 },
          { x: 300, y: 0 },
        ].map(transform),
      );
      assert.deepEqual(
        connectionBands(new Map([...input].reverse())).get('orange'),
        bands.get('orange'),
      );
    }
    assert.deepEqual(routes, original);
  });
});

suite('Through connection trajectories', () => {
  for (const orientation of ['horizontal', 'vertical', 'diagonal'] as const) {
    for (const side of [-1, 1]) {
      for (const reversed of [false, true]) {
        test(`joining and exiting leave the through line fixed: ${orientation}, side=${side}, reversed=${reversed}`, () => {
          const transform = ({ x, y }: { x: number; y: number }) =>
            orientation === 'vertical'
              ? { x: y, y: x }
              : orientation === 'diagonal'
                ? { x: (x - y) / Math.SQRT2, y: (x + y) / Math.SQRT2 }
                : { x, y };
          const through = [
            { x: 0, y: 0 },
            { x: 200, y: 0 },
          ].map(transform);
          const branch = [
            { x: 40, y: side * 40 },
            { x: 40, y: 0 },
            { x: 160, y: 0 },
            { x: 160, y: side * 40 },
          ].map(transform);
          if (reversed) branch.reverse();
          const routes = new Map([
            ['z-through', through],
            ['a-branch', branch],
          ]);
          const original = structuredClone(routes);
          const bands = connectionBands(routes);
          const points = bands.get('z-through')!.points;
          assert.equal(points.length, 2);
          for (let i = 0; i < points.length; i++)
            assert.ok(
              Math.hypot(
                points[i].x - through[i].x,
                points[i].y - through[i].y,
              ) < 1e-6,
            );
          const joining = bands.get('a-branch')!.points;
          const normal =
            orientation === 'vertical'
              ? { x: 1, y: 0 }
              : orientation === 'diagonal'
                ? { x: -1 / Math.SQRT2, y: 1 / Math.SQRT2 }
                : { x: 0, y: 1 };
          for (const point of joining.slice(1, -1))
            assert.ok(
              Math.abs(point.x * normal.x + point.y * normal.y - side * 2) <
                1e-6,
            );
          assert.deepEqual(
            connectionBands(new Map([...routes].reverse())),
            new Map([...bands].reverse()),
          );
          assert.deepEqual(routes, original);
          assert.deepEqual(
            connectionBands(new Map([['z-through', through]])).get('z-through')!
              .points,
            through,
          );
        });
      }
    }
  }
  test('the through reference continues around shared bends with a one-sided branch', () => {
    const through = [
      { x: -50, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 40 },
      { x: 150, y: 40 },
    ];
    const branch = [{ x: 0, y: -40 }, { x: 0, y: 0 }, ...through.slice(1)];
    const routes = new Map([
      ['z-through', through],
      ['a-branch', branch],
    ]);
    const bands = connectionBands(routes);
    assert.deepEqual(bands.get('z-through')!.points, through);
    assert.equal(
      bands
        .get('a-branch')!
        .corners?.filter((corner) =>
          bands
            .get('z-through')!
            .corners?.some((peer) => peer.key === corner.key),
        ).length,
      2,
    );
    assert.deepEqual(
      connectionBands(new Map([...routes].reverse())),
      new Map([...bands].reverse()),
    );
    assert.deepEqual(
      connectionBands(
        new Map([
          ['z-through', through],
          ['a-branch', [...branch].reverse()],
        ]),
      ).get('z-through'),
      bands.get('z-through'),
    );
  });

  test('joining an existing bundle preserves the through lanes at both join and exit', () => {
    const through = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ];
    const branch = [
      { x: 40, y: -40 },
      { x: 40, y: 0 },
      { x: 160, y: 0 },
      { x: 160, y: -40 },
    ];
    const routes = new Map([
      ['through-a', through],
      ['through-b', through],
    ]);
    const before = connectionBands(routes);
    routes.set('joining', branch);
    const after = connectionBands(routes);
    for (const id of ['through-a', 'through-b'])
      assert.deepEqual(after.get(id)!.points, before.get(id)!.points);
    assert.ok(
      after
        .get('joining')!
        .points.slice(1, -1)
        .every((point) => point.y === -3),
    );
  });

  test('separate branches reuse the same adjacent lane without shifting the through route', () => {
    const through = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ];
    const branch = (start: number, end: number) => [
      { x: start, y: -40 },
      { x: start, y: 0 },
      { x: end, y: 0 },
      { x: end, y: -40 },
    ];
    const bands = connectionBands(
      new Map([
        ['through', through],
        ['first', branch(20, 80)],
        ['second', branch(120, 180)],
      ]),
    );
    assert.deepEqual(bands.get('through')!.points, through);
    assert.ok(
      ['first', 'second'].every((id) =>
        bands
          .get(id)!
          .points.slice(1, -1)
          .every((point) => point.y === -2),
      ),
    );
  });

  test('dense parallel corridors produce deterministic non-overlapping lanes regardless of input order', () => {
    const routes = new Map<string, { x: number; y: number }[]>();
    for (let i = 0; i < 60; i++) {
      const y = (i % 3) * 40;
      routes.set(`e-${String(i).padStart(2, '0')}`, [
        { x: 0, y },
        { x: 40 + (i % 4) * 20, y },
        { x: 40 + (i % 4) * 20, y: 200 },
        { x: 300, y: 200 },
      ]);
    }
    const forward = connectionBands(routes);
    const reversed = connectionBands(new Map([...routes].reverse()));
    for (const [id, band] of forward) {
      assert.equal(band.bundled, true);
      assert.deepEqual(reversed.get(id), band);
    }
  });
});
