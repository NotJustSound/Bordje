import * as assert from 'node:assert/strict';
import { createDisplayGeometryCache } from '../webview/connections/display-geometry';
import { pathPoints } from '../webview/connections/path-points';
import { roundedConnectionPath } from '../webview/connections/rounded-connection';

suite('Per-edge display geometry cache', () => {
  const straight = 'M 0 0 L 200 0';
  const elbow = 'M 0 0 L 100 0 L 100 80 L 200 80';
  const round = (path: string) => roundedConnectionPath(pathPoints(path));

  test('retains stable original vertices and replaces changed routes without mutating old arrays', () => {
    const cache = createDisplayGeometryCache();
    const before = cache.points(straight);
    before.forEach(Object.freeze);
    Object.freeze(before);
    assert.equal(cache.points(straight), before);
    const after = cache.points(elbow);
    assert.notEqual(after, before);
    assert.deepEqual(after, pathPoints(elbow));
    assert.deepEqual(before, pathPoints(straight));
    assert.notEqual(cache.points(straight), before); // A → B → A evicts A.
    assert.deepEqual(createDisplayGeometryCache().points(''), []);
  });

  test('invalidates shaft and full strings independently, including shared/fallback mode changes', () => {
    const cache = createDisplayGeometryCache();
    const first = cache.paths(straight, elbow);
    assert.deepEqual(first, {
      paintedPath: round(straight),
      roundedFullPath: round(elbow),
    });
    assert.equal(cache.paths(straight, elbow), first);
    assert.deepEqual(cache.paths(elbow, straight), {
      paintedPath: round(elbow),
      roundedFullPath: round(straight),
    });
    assert.deepEqual(cache.paths(elbow, straight, elbow, straight), {
      paintedPath: elbow,
      roundedFullPath: straight,
    });
    assert.deepEqual(cache.paths(elbow, straight), {
      paintedPath: round(elbow),
      roundedFullPath: round(straight),
    });
    assert.deepEqual(cache.paths(elbow, straight, '', ''), {
      paintedPath: '',
      roundedFullPath: '',
    });
  });

  test('shares no cache state across edges and retains supplied corner-family strings verbatim', () => {
    const a = createDisplayGeometryCache(),
      b = createDisplayGeometryCache();
    assert.notEqual(a.points(elbow), b.points(elbow));
    const shared = 'M 0 0 L 92 0 A 8 8 0 0 1 100 8 L 100 80';
    const first = a.paths(straight, straight, shared, shared);
    assert.equal(a.paths(elbow, elbow, shared, shared), first);
    assert.equal(first.paintedPath, shared);
    assert.equal(first.roundedFullPath, shared);
    assert.equal(
      a.paths(straight, straight, shared, undefined).paintedPath,
      shared,
    );
    assert.equal(
      a.paths(straight, elbow, shared, undefined).roundedFullPath,
      round(elbow),
    );
    assert.deepEqual(b.paths('', ''), { paintedPath: '', roundedFullPath: '' });
  });
});
