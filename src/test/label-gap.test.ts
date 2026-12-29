import * as assert from 'node:assert/strict';
import { clipPathAroundBox } from '../webview/connections/label-gap';
import { distanceToPolyline } from '../webview/connections/path-points';

suite('Geometric label-gap path clipping', () => {
  test('returns the exact original string when box does not intersect', () => {
    const d = 'M 0 0 L 100 0 L 100 100';
    assert.equal(
      clipPathAroundBox(d, { left: 200, top: 200, right: 260, bottom: 220 }),
      d,
    );
  });

  test('splits a horizontal line around the label gap box', () => {
    const d = 'M 0 50 L 200 50';
    const clipped = clipPathAroundBox(d, {
      left: 70,
      top: 40,
      right: 130,
      bottom: 60,
    });
    assert.equal(clipped, 'M 0 50 L 70 50 M 130 50 L 200 50');
  });

  test('splits a vertical and diagonal line around the label gap box', () => {
    assert.equal(
      clipPathAroundBox('M 50 0 L 50 200', {
        left: 30,
        top: 80,
        right: 70,
        bottom: 120,
      }),
      'M 50 0 L 50 80 M 50 120 L 50 200',
    );
    assert.equal(
      clipPathAroundBox('M 0 0 L 100 100', {
        left: 40,
        top: 40,
        right: 60,
        bottom: 60,
      }),
      'M 0 0 L 40 40 M 60 60 L 100 100',
    );
  });

  test('drops segments wholly inside the gap box', () => {
    assert.equal(
      clipPathAroundBox('M 20 50 L 80 50', {
        left: 0,
        top: 0,
        right: 100,
        bottom: 100,
      }),
      '',
    );
  });

  test('clips circular corner arcs for both sweep directions', () => {
    // Center at (0, 10), radius 10, arc from (0, 0) to (10, 10) (sweep=1).
    const cw = 'M 0 0 A 10 10 0 0 1 10 10';
    const clippedCw = clipPathAroundBox(cw, {
      left: 4,
      top: -2,
      right: 12,
      bottom: 6,
    });
    assert.ok(clippedCw !== cw);
    assert.ok(clippedCw.includes('A 10 10 0 0 1'));
    // Must leave both start (0, 0) and end (10, 10) portions outside the box.
    assert.ok(clippedCw.startsWith('M 0 0'));
    assert.ok(clippedCw.endsWith('10 10'));

    // Center at (0, 0), radius 10, arc from (0, 10) to (10, 0) (sweep=0).
    const ccw = 'M 0 10 A 10 10 0 0 0 10 0';
    const clippedCcw = clipPathAroundBox(ccw, {
      left: 4,
      top: 4,
      right: 12,
      bottom: 12,
    });
    assert.ok(clippedCcw !== ccw);
    assert.ok(clippedCcw.includes('A 10 10 0 0 0'));
    assert.ok(clippedCcw.startsWith('M 0 10'));
    assert.ok(clippedCcw.endsWith('10 0'));
  });

  test('leaves unknown commands untouched', () => {
    const cubic = 'M 0 0 C 20 0 40 40 60 40';
    assert.equal(
      clipPathAroundBox(cubic, { left: 10, top: 0, right: 50, bottom: 50 }),
      cubic,
    );
  });

  test('preserves multi-segment paths where only the middle segment intersects', () => {
    const d = 'M 0 0 L 100 0 L 100 200 L 200 200';
    const clipped = clipPathAroundBox(d, {
      left: 80,
      top: 90,
      right: 120,
      bottom: 110,
    });
    const actual = clipped.split(' ');
    const expected =
      'M 0 0 L 100 0 L 100 90 M 100 110 L 100 200 L 200 200'.split(' ');
    assert.equal(actual.length, expected.length);
    for (let i = 0; i < expected.length; i++) {
      if (['M', 'L'].includes(expected[i]))
        assert.equal(actual[i], expected[i]);
      else assert.ok(Math.abs(Number(actual[i]) - Number(expected[i])) < 1e-9);
    }
  });
});

suite('Polyline distance helper for indexed picking', () => {
  test('computes exact distance to horizontal, vertical, diagonal, and single-point polylines', () => {
    assert.equal(distanceToPolyline([{ x: 10, y: 20 }], 13, 24), 5);
    assert.equal(
      distanceToPolyline(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
        50,
        3,
      ),
      3,
    );
    assert.equal(
      distanceToPolyline(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
        96,
        50,
      ),
      4,
    );
    assert.equal(
      distanceToPolyline(
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
        13,
        4,
      ),
      5,
    );
  });
});
