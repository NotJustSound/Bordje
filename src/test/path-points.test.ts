import * as assert from 'node:assert/strict';
import { pathPoints } from '../webview/connections/path-points';

suite('Connector path vertices', () => {
  test('reads signed exponents without losing near-zero coordinates', () => {
    assert.deepEqual(
      pathPoints(
        'M2049 5.684341886080802e-14L-2.5e-3,+4E+2Q 1 2 3 4L.5 -1e-10',
      ),
      [
        { x: 2049, y: Number('5.684341886080802e-14') },
        { x: -0.0025, y: 400 },
        { x: 0.5, y: -1e-10 },
      ],
    );
  });
});
