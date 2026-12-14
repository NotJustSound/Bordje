import * as assert from 'node:assert/strict';
import { connectionBands } from '../webview/connections/connection-bands';
import {
  connectionArrows,
  trimArrowShaft,
  type ArrowEnds,
} from '../webview/connections/connection-arrows';

suite('Connection arrows', () => {
  test('one larger arrow combines colours in shaft order, regardless of registry order', () => {
    const line = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    const routes = new Map([
      ['a', line],
      ['b', line],
      ['c', line],
    ]);
    const options = new Map<string, ArrowEnds>([
      ['a', { start: false, end: true, colour: 'red' }],
      ['b', { start: false, end: true, colour: 'green' }],
      ['c', { start: false, end: true, colour: 'blue' }],
    ]);
    const { arrows, insets } = connectionArrows(
      routes,
      connectionBands(routes),
      options,
    );
    assert.equal(arrows.size, 1);
    assert.deepEqual(
      [...insets.values()],
      [{ end: 12 }, { end: 12 }, { end: 12 }],
    );
    assert.deepEqual(arrows.get('a')!.end, {
      colours: ['red', 'green', 'blue'],
      width: 16,
      length: 12,
      offset: -2,
    });
    assert.deepEqual(
      connectionArrows(
        new Map([...routes].reverse()),
        connectionBands(routes),
        new Map([...options].reverse()),
      ).arrows,
      arrows,
    );
  });

  test('start and end arrows join when pointing the same way, and bidirectional tips keep their own colours', () => {
    for (const vertical of [false, true]) {
      const points = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ].map(({ x, y }) => (vertical ? { x: y, y: x } : { x, y }));
      const routes = new Map([
        ['a', points],
        ['b', [...points].reverse()],
      ]);
      const options = new Map<string, ArrowEnds>([
        ['a', { start: true, end: true, colour: 'red' }],
        ['b', { start: true, end: false, colour: 'blue' }],
      ]);
      const { arrows } = connectionArrows(
        routes,
        connectionBands(routes),
        options,
      );
      assert.deepEqual(arrows.get('a')!.end!.colours, ['red', 'blue']);
      assert.deepEqual(arrows.get('a')!.start!.colours, ['red']);
      assert.equal(arrows.size, 1);
      assert.equal(arrows.get('a')!.start!.width, 8);
    }
  });

  test('different approach directions, different tips and undirected connections do not merge arrows', () => {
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
          { x: 100, y: -50 },
          { x: 100, y: 0 },
        ],
      ],
      [
        'c',
        [
          { x: 0, y: 10 },
          { x: 100, y: 10 },
        ],
      ],
      [
        'none',
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
      ],
    ]);
    const options = new Map<string, ArrowEnds>(
      [...routes.keys()].map((id) => [
        id,
        { start: false, end: id !== 'none', colour: id },
      ]),
    );
    const { arrows } = connectionArrows(
      routes,
      connectionBands(routes),
      options,
    );
    assert.equal(arrows.size, 3);
    for (const [id, arrow] of arrows)
      assert.deepEqual(arrow.end!.colours, [id]);
  });
  test('shafts stop at arrow bases at either end, through bends and along diagonals', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 20 },
      { x: 40, y: 20 },
    ];
    const original = structuredClone(points);
    assert.deepEqual(trimArrowShaft(points, { start: 12, end: 8 }), [
      { x: 10, y: 2 },
      { x: 10, y: 20 },
      { x: 32, y: 20 },
    ]);
    assert.deepEqual(
      trimArrowShaft(
        [
          { x: 0, y: 0 },
          { x: 30, y: 40 },
        ],
        { start: 5, end: 10 },
      ),
      [
        { x: 3, y: 4 },
        { x: 24, y: 32 },
      ],
    );
    assert.deepEqual(trimArrowShaft(points, {}), points);
    assert.deepEqual(trimArrowShaft(points, { start: 30, end: 30 }), []);
    assert.deepEqual(points, original);
  });
});
