import { pathPoints } from './path-points';
import { roundedConnectionPath } from './rounded-connection';
import type { Position } from '../../board/model';

/** One last original route and two last resolved display strings per edge. */
export function createDisplayGeometryCache() {
  let original: string | undefined;
  let points: Position[] = [];
  let paintedKey: string | undefined;
  let fullKey: string | undefined;
  let paintedShared = false;
  let fullShared = false;
  let result = { paintedPath: '', roundedFullPath: '' };
  const round = (path: string) => roundedConnectionPath(pathPoints(path));
  return {
    points(path: string) {
      if (path !== original) {
        original = path;
        points = pathPoints(path);
      }
      return points;
    },
    paths(
      shaft: string,
      fullPath: string,
      sharedPainted?: string,
      sharedFull?: string,
    ) {
      const nextPainted = sharedPainted ?? shaft;
      const nextFull = sharedFull ?? fullPath;
      const nextPaintedShared = sharedPainted !== undefined;
      const nextFullShared = sharedFull !== undefined;
      const paintedChanged =
        nextPainted !== paintedKey || nextPaintedShared !== paintedShared;
      const fullChanged = nextFull !== fullKey || nextFullShared !== fullShared;
      if (paintedChanged || fullChanged) {
        // Shared strings already include corner families: never eagerly round
        // their fallback or feed cached originals into that identity-sensitive pass.
        result = {
          paintedPath: paintedChanged
            ? (sharedPainted ?? round(shaft))
            : result.paintedPath,
          roundedFullPath: fullChanged
            ? (sharedFull ?? round(fullPath))
            : result.roundedFullPath,
        };
        paintedKey = nextPainted;
        fullKey = nextFull;
        paintedShared = nextPaintedShared;
        fullShared = nextFullShared;
      }
      return result;
    },
  };
}
