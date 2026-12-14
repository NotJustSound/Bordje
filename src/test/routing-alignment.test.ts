import * as assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Position } from '../board/model';
import { alignParallelRoutes } from '../board/layout/routing';

type Fixture = {
  name: string;
  gridSize: number;
  routes: { id: string; points: Position[] }[];
  expected: [string, Position[]][];
};
// Golden geometry captured from unchanged runtime 779b31e before indexing edits.
// Assert ordered entries, every coordinate and input immutability independently
// of the indexing implementation; no reference algorithm is duplicated here.
const fixtures = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../src/test/fixtures/parallel-routes.json'),
    'utf8',
  ),
) as Fixture[];
suite('Parallel route output equivalence', () => {
  for (const fixture of fixtures) {
    test(fixture.name, () => {
      const before = structuredClone(fixture.routes);
      assert.deepEqual(
        [...alignParallelRoutes(fixture.routes, fixture.gridSize)],
        fixture.expected,
      );
      assert.deepEqual(fixture.routes, before);
    });
  }
});
