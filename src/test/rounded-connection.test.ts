import * as assert from 'node:assert/strict';
import { connectionBands } from '../webview/connections/connection-bands';
import {
  roundedConnectionPaths,
  roundedConnectionPath,
} from '../webview/connections/rounded-connection';

suite('Rounded connection display', () => {
  test('rounds bends without moving endpoints or mutating routing points', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 40 },
    ];
    const original = structuredClone(points);
    assert.equal(
      roundedConnectionPath(points),
      'M 0 0 L 22 0 A 8 8 0 0 1 30 8 L 30 40',
    );
    assert.deepEqual(points, original);
  });

  test('limits rounding on short segments and preserves straight runs', () => {
    assert.equal(
      roundedConnectionPath([
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 2 },
        { x: 10, y: 2 },
      ]),
      'M 0 0 L 3 0 A 1 1 0 0 1 4 1 L 4 1 A 1 1 0 0 0 5 2 L 10 2',
    );
    assert.equal(
      roundedConnectionPath([
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 10, y: 0 },
      ]),
      'M 0 0 L 4 0 L 10 0',
    );
    assert.equal(
      roundedConnectionPath([
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 0, y: 10 },
      ]),
      'M 0 0 L 0 0 L 0 10',
    );
  });
});

// Recover the centre of a quarter-circle arc from its tangent endpoints.
function arcs(path: string) {
  return [
    ...path.matchAll(
      /L ([\d.e+-]+) ([\d.e+-]+) A ([\d.e+-]+) [\d.e+-]+ 0 0 ([01]) ([\d.e+-]+) ([\d.e+-]+)/g,
    ),
  ].map((match) => {
    const [sx, sy, radius, sweep, ex, ey] = match.slice(1).map(Number);
    const dx = ex - sx,
      dy = ey - sy;
    const sign = sweep ? 1 : -1;
    return {
      radius,
      x: (sx + ex - sign * dy) / 2,
      y: (sy + ey + sign * dx) / 2,
    };
  });
}

suite('Rounded connection bundles', () => {
  for (const vertical of [false, true]) {
    for (const side of [-1, 1]) {
      for (const reversed of [false, true]) {
        test(`concentric S-bends preserve spacing: vertical=${vertical}, side=${side}, reversed=${reversed}`, () => {
          let points = [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 40 * side },
            { x: 150, y: 40 * side },
          ];
          if (vertical) points = points.map(({ x, y }) => ({ x: y, y: x }));
          if (reversed) points.reverse();
          const routes = new Map(['a', 'b', 'c'].map((id) => [id, points]));
          const original = structuredClone(routes);
          const bands = connectionBands(routes);
          const paths = roundedConnectionPaths(bands);
          const curves = [...paths.values()].map(arcs);
          assert.ok(curves.every((curve) => curve.length === 2));
          for (let i = 0; i < 2; i++) {
            const radii = curves
              .map((curve) => curve[i].radius)
              .sort((a, b) => a - b);
            assert.deepEqual(radii, [6, 8, 10]);
            const centre = curves[0][i];
            for (const curve of curves) {
              assert.ok(
                Math.hypot(curve[i].x - centre.x, curve[i].y - centre.y) < 1e-6,
              );
            }
          }
          assert.deepEqual(routes, original);
          assert.deepEqual(
            roundedConnectionPaths(
              connectionBands(new Map([...routes].reverse())),
            ),
            new Map([...paths].reverse()),
          );
        });
      }
    }
  }

  test('opposite travel directions keep the same visible lanes through shared bends', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: -40 },
      { x: 150, y: -40 },
    ];
    const forward = roundedConnectionPaths(
      connectionBands(new Map(['a', 'b', 'c'].map((id) => [id, points]))),
    );
    const mixed = roundedConnectionPaths(
      connectionBands(
        new Map([
          ['a', points],
          ['b', [...points].reverse()],
          ['c', points],
        ]),
      ),
    );
    assert.equal(mixed.get('a'), forward.get('a'));
    assert.equal(mixed.get('c'), forward.get('c'));
    assert.deepEqual(arcs(mixed.get('b')!).reverse(), arcs(forward.get('b')!));
  });

  test('incoming branches keep their lane spacing around the following S-bend', () => {
    const tail = [
      { x: 100, y: 0 },
      { x: 100, y: -40 },
      { x: 150, y: -40 },
    ];
    const routes = new Map([
      ['z-top', [{ x: 0, y: -40 }, { x: 0, y: 0 }, ...tail]],
      ['a-bottom', [{ x: 0, y: 40 }, { x: 0, y: 0 }, ...tail]],
      ['m-through', [{ x: -50, y: 0 }, ...tail]],
    ]);
    const curves = [
      ...roundedConnectionPaths(connectionBands(routes)).values(),
    ].map((path) => arcs(path).slice(-2));
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(
        curves.map((curve) => curve[i].radius).sort((a, b) => a - b),
        [6, 8, 10],
      );
      assert.ok(
        curves.every(
          (curve) =>
            Math.hypot(
              curve[i].x - curves[0][i].x,
              curve[i].y - curves[0][i].y,
            ) < 1e-6,
        ),
      );
    }
  });

  test('a short shared leg reduces the whole corner family together', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 12 },
      { x: 150, y: 12 },
    ];
    const bands = connectionBands(
      new Map(['a', 'b', 'c'].map((id) => [id, points])),
    );
    assert.deepEqual(
      bands.get('b')!.points,
      points,
      'an ordinary shared jog stays in place',
    );
    const paths = roundedConnectionPaths(bands);
    const curves = [...paths.values()].map(arcs);
    for (let i = 0; i < 2; i++) {
      assert.deepEqual(
        curves.map((curve) => curve[i].radius).sort((a, b) => a - b),
        [2, 4, 6],
      );
      const centre = curves[0][i];
      assert.ok(
        curves.every(
          (curve) =>
            Math.hypot(curve[i].x - centre.x, curve[i].y - centre.y) < 1e-6,
        ),
      );
    }
  });

  test('a corner too tight for the bundle keeps its ordered polyline', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 4 },
      { x: 150, y: 4 },
    ];
    const bands = connectionBands(
      new Map(['a', 'b', 'c'].map((id) => [id, points])),
    );
    for (const [id, path] of roundedConnectionPaths(bands)) {
      assert.ok(!path.includes(' A '));
      assert.equal(
        path,
        bands
          .get(id)!
          .points.map((point, i) => `${i ? 'L' : 'M'} ${point.x} ${point.y}`)
          .join(' '),
      );
    }
  });
});

suite('Shared-turn lane ordering', () => {
  // The two turning routes have different continuations and opposite travel
  // directions. A third route used to split them on the horizontal approach.
  const paths = [
    [
      [-100, 0],
      [0, 0],
      [0, 100],
      [100, 100],
    ],
    [
      [-100, 0],
      [0, 0],
      [0, -100],
      [100, -100],
    ],
    [
      [0, -100],
      [0, 0],
      [-100, 0],
      [-100, 100],
    ],
  ];
  for (const vertical of [false, true]) {
    for (const side of [-1, 1]) {
      test(`shared turns stay adjacent through the arc: vertical=${vertical}, side=${side}`, () => {
        for (let reversed = 0; reversed < 8; reversed++) {
          const routes = new Map(
            paths.map((path, i) => {
              const points = path.map(([x, y]) =>
                vertical ? { x: y * side, y: x } : { x, y: y * side },
              );
              if (reversed & (1 << i)) points.reverse();
              return [String.fromCharCode(97 + i), points];
            }),
          );
          const original = structuredClone(routes);
          const bands = connectionBands(routes);
          const b = bands.get('b')!,
            c = bands.get('c')!;
          const shared = b.corners!.filter((corner) =>
            c.corners?.some((peer) => peer.key === corner.key),
          );
          assert.equal(
            shared.length,
            1,
            'both legs must have matching inward offsets',
          );
          const corner = shared[0];
          const peer = c.corners!.find((peer) => peer.key === corner.key)!;
          assert.equal(
            Math.abs(corner.offset - peer.offset),
            2,
            'no unrelated lane between the shared turns',
          );
          const curves = roundedConnectionPaths(bands);
          const first = arcs(curves.get('b')!).find((arc) =>
            arcs(curves.get('c')!).some(
              (other) => Math.hypot(arc.x - other.x, arc.y - other.y) < 1e-6,
            ),
          );
          assert.ok(first, 'shared arcs must be concentric');
          const second = arcs(curves.get('c')!).find(
            (arc) => Math.hypot(arc.x - first.x, arc.y - first.y) < 1e-6,
          )!;
          assert.equal(Math.abs(first.radius - second.radius), 2);
          assert.deepEqual(
            connectionBands(new Map([...routes].reverse())),
            new Map([...bands].reverse()),
          );
          assert.deepEqual(routes, original);
        }
      });
    }
  }

  test('a shared path stays together across successive bends and a later joining branch', () => {
    const entries: [string, number[][]][] = [
      [
        'a',
        [
          [-100, 0],
          [0, 0],
          [0, 100],
          [100, 100],
        ],
      ],
      [
        'b',
        [
          [-100, 0],
          [0, 0],
          [0, -100],
          [100, -100],
          [100, -200],
          [200, -200],
        ],
      ],
      [
        'c',
        [
          [100, -200],
          [100, -100],
          [0, -100],
          [0, 0],
          [-100, 0],
          [-100, 100],
        ],
      ],
      [
        'd',
        [
          [0, -200],
          [0, -100],
          [100, -100],
          [100, 0],
        ],
      ],
    ];
    const routes = new Map(
      entries.map(([id, path]) => [id, path.map(([x, y]) => ({ x, y }))]),
    );
    const bands = connectionBands(routes);
    const b = bands.get('b')!,
      c = bands.get('c')!;
    const shared = b.corners!.filter((corner) =>
      c.corners?.some((peer) => peer.key === corner.key),
    );
    assert.equal(shared.length, 3);
    for (const corner of shared) {
      const peer = c.corners!.find((peer) => peer.key === corner.key)!;
      assert.equal(Math.abs(corner.offset - peer.offset), 2);
    }
    const curves = roundedConnectionPaths(bands);
    for (const first of arcs(curves.get('b')!).slice(0, 3)) {
      const second = arcs(curves.get('c')!).find(
        (arc) => Math.hypot(first.x - arc.x, first.y - arc.y) < 1e-6,
      );
      assert.ok(second);
      assert.equal(Math.abs(first.radius - second.radius), 2);
    }
    // The later incoming branch occupies the outside lane, beyond BOTH shared
    // turns, rather than crossing through or splitting their horizontal section.
    const sharedYs = [b.points[2].y, c.points[2].y];
    assert.ok(bands.get('d')!.points[1].y < Math.min(...sharedYs));
  });

  test('four-way junctions keep each turning family separate and through lanes fixed', () => {
    const routes = new Map<string, { x: number; y: number }[]>();
    for (const x of [-100, 100])
      for (const y of [-100, 100])
        for (const id of ['a', 'b'])
          routes.set(`${x},${y},${id}`, [
            { x, y: 0 },
            { x: 0, y: 0 },
            { x: 0, y },
          ]);
    routes.set('horizontal', [
      { x: -150, y: 0 },
      { x: 150, y: 0 },
    ]);
    routes.set('vertical', [
      { x: 0, y: -150 },
      { x: 0, y: 150 },
    ]);
    const bands = connectionBands(routes);
    for (const id of ['horizontal', 'vertical'])
      assert.deepEqual(bands.get(id)!.points, routes.get(id));
    const families = new Set<string>();
    for (const x of [-100, 100])
      for (const y of [-100, 100]) {
        const a = bands.get(`${x},${y},a`)!,
          b = bands.get(`${x},${y},b`)!;
        assert.equal(a.corners?.length, 1);
        assert.equal(b.corners?.length, 1);
        assert.equal(a.corners![0].key, b.corners![0].key);
        assert.equal(Math.abs(a.corners![0].offset - b.corners![0].offset), 2);
        families.add(a.corners![0].key);
        for (const band of [a, b]) {
          assert.equal(Math.sign(band.points[1].x), Math.sign(x));
          assert.equal(Math.sign(band.points[1].y), Math.sign(y));
        }
      }
    assert.equal(families.size, 4);
    assert.deepEqual(
      connectionBands(new Map([...routes].reverse())),
      new Map([...bands].reverse()),
    );
  });

  test('large already ordered bundles retain every shared corner', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 500, y: 0 },
      { x: 500, y: -500 },
      { x: 1000, y: -500 },
    ];
    const bands = connectionBands(
      new Map(
        Array.from({ length: 80 }, (_, i) => [
          String(i).padStart(3, '0'),
          i % 2 ? [...points].reverse() : points,
        ]),
      ),
    );
    for (const band of bands.values()) assert.equal(band.corners?.length, 2);
    for (let i = 1; i < 80; i++) {
      const previous = bands.get(String(i - 1).padStart(3, '0'))!;
      const current = bands.get(String(i).padStart(3, '0'))!;
      assert.equal(
        Math.abs(
          previous.corners![0].offset -
            current.corners!.find(
              (corner) => corner.key === previous.corners![0].key,
            )!.offset,
        ),
        2,
      );
    }
  });
});

suite('Unequal bundle splits', () => {
  for (const vertical of [false, true]) {
    for (const side of [-1, 1]) {
      for (const reversed of [false, true]) {
        test(`both branches curve around a centered trunk: vertical=${vertical}, side=${side}, reversed=${reversed}`, () => {
          for (const counts of [
            [1, 10],
            [10, 5],
            [80, 20],
          ]) {
            const routes = new Map<string, { x: number; y: number }[]>();
            for (const [branch, count] of counts.entries()) {
              for (let i = 0; i < count; i++) {
                const points = [
                  { x: 0, y: -500 },
                  { x: 0, y: 0 },
                  { x: (branch ? 800 : -700) * side, y: 0 },
                ].map(({ x, y }) => (vertical ? { x: y, y: x } : { x, y }));
                if (reversed) points.reverse();
                routes.set(`${branch}-${String(i).padStart(3, '0')}`, points);
              }
            }
            const original = structuredClone(routes);
            const bands = connectionBands(routes);
            const paths = roundedConnectionPaths(bands);
            const departures = [...paths.values()].map((path) => {
              const curve = arcs(path)[0];
              return vertical ? curve.x : curve.y;
            });
            assert.ok(
              Math.max(...departures) - Math.min(...departures) < 1e-6,
              'opposite branches must leave the trunk at the same position',
            );
            const offsets = [...bands.values()].map((band) => {
              const start = band.points[reversed ? band.points.length - 1 : 0];
              return vertical ? start.y : start.x;
            });
            assert.equal(Math.min(...offsets) + Math.max(...offsets), 0);
            for (const branch of [0, 1]) {
              const curves = [...paths]
                .filter(([id]) => id.startsWith(`${branch}-`))
                .map(([, path]) => arcs(path));
              assert.ok(curves.every((curve) => curve.length === 1));
              const ordered = curves
                .map(([curve]) => curve)
                .sort((a, b) => a.radius - b.radius);
              for (const [i, curve] of ordered.entries()) {
                assert.ok(curve.radius >= 2 - 1e-6);
                assert.ok(
                  Math.hypot(curve.x - ordered[0].x, curve.y - ordered[0].y) <
                    1e-6,
                );
                if (i)
                  assert.ok(
                    Math.abs(curve.radius - ordered[i - 1].radius - 2) < 1e-6,
                  );
              }
            }
            assert.deepEqual(routes, original);
            assert.deepEqual(
              roundedConnectionPaths(
                connectionBands(new Map([...routes].reverse())),
              ),
              new Map([...paths].reverse()),
            );
          }
        });
      }
    }
  }
});

suite('Small through corrections at bundle splits', () => {
  for (const vertical of [false, true]) {
    for (const side of [-1, 1]) {
      for (const reversed of [false, true]) {
        test(`corrects after leaving the bundle: vertical=${vertical}, side=${side}, reversed=${reversed}`, () => {
          const transform = ({ x, y }: { x: number; y: number }) =>
            vertical ? { x: y * side || 0, y: x } : { x, y: y * side || 0 };
          const routes = new Map<string, { x: number; y: number }[]>();
          for (const branch of [-1, 1]) {
            for (let i = 0; i < 10; i++) {
              const points = [
                { x: -500, y: 0 },
                { x: 0, y: 0 },
                { x: 0, y: branch * 500 },
              ].map(transform);
              if (reversed !== Boolean(i % 2)) points.reverse();
              routes.set(`${branch}-${i}`, points);
            }
          }
          const through = [
            { x: -500, y: 0 },
            { x: 0, y: 0 },
            { x: 0, y: 2 },
            { x: 500, y: 2 },
          ].map(transform);
          if (reversed) through.reverse();
          routes.set('through', through);
          const original = structuredClone(routes);
          const bands = connectionBands(routes);
          const paths = roundedConnectionPaths(bands);
          const center = bands.get('through')!.points;
          const ordered = reversed ? [...center].reverse() : center;
          const along = (point: { x: number; y: number }) =>
            vertical ? point.y : point.x;
          const across = (point: { x: number; y: number }) =>
            vertical ? point.x : point.y;
          assert.equal(center.length, 4);
          assert.deepEqual(ordered[0], transform({ x: -500, y: 0 }));
          assert.deepEqual(ordered[3], transform({ x: 500, y: 2 }));
          assert.equal(across(ordered[1]), 0);
          assert.equal(across(ordered[2]), side * 2);
          const departures: number[] = [];
          for (const branch of [-1, 1]) {
            const curves = [...paths]
              .filter(([id]) => id.startsWith(`${branch}-`))
              .map(([, path]) => {
                const curves = arcs(path);
                assert.equal(
                  curves.length,
                  1,
                  'no shortened or sharp branch arcs',
                );
                return curves[0];
              });
            const ordered = curves.sort((a, b) => a.radius - b.radius);
            for (let i = 0; i < ordered.length; i++) {
              assert.ok(
                Math.hypot(
                  ordered[i].x - ordered[0].x,
                  ordered[i].y - ordered[0].y,
                ) < 1e-6,
              );
              if (i)
                assert.ok(
                  Math.abs(ordered[i].radius - ordered[i - 1].radius - 2) <
                    1e-6,
                );
            }
            departures.push(along(curves[0]));
          }
          assert.ok(Math.abs(departures[0] - departures[1]) < 1e-6);
          assert.ok(along(ordered[1]) > Math.abs(departures[0]) + 8);
          assert.deepEqual(
            connectionBands(new Map([...routes].reverse())),
            new Map([...bands].reverse()),
          );
          assert.deepEqual(routes, original);
        });
      }
    }
  }
});
