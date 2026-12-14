import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findFirstPassing } from './vscode-compatibility-search.mjs';

test('keeps a passing current minimum without checking other versions', async () => {
  const calls = [];
  assert.equal(
    await findFirstPassing(3, 10, async (index) => {
      calls.push(index);
      return true;
    }),
    3,
  );
  assert.deepEqual(calls, [3]);
});

test('tries every newer version in order and confirms the first passing one', async () => {
  const calls = [];
  assert.equal(
    await findFirstPassing(3, 10, async (index) => {
      calls.push(index);
      return index === 6 || index === 9;
    }),
    6,
  );
  assert.deepEqual(calls, [3, 4, 5, 6, 6]);
});

test('reports when no version passes instead of recommending the newest', async () => {
  const calls = [];
  await assert.rejects(
    findFirstPassing(3, 6, async (index) => {
      calls.push(index);
      return false;
    }),
    /No tested VS Code version passed/,
  );
  assert.deepEqual(calls, [3, 4, 5]);
});

test('infrastructure errors abort instead of skipping a candidate', async () => {
  const calls = [];
  const failure = new Error('download interrupted');
  await assert.rejects(
    findFirstPassing(3, 10, async (index) => {
      calls.push(index);
      if (index === 4) throw failure;
      return false;
    }),
    (error) => error === failure,
  );
  assert.deepEqual(calls, [3, 4]);
});

test('rejects an unstable proposed minimum without searching further', async () => {
  const calls = [];
  await assert.rejects(
    findFirstPassing(3, 10, async (index) => {
      calls.push(index);
      return index === 4 && calls.length === 2;
    }),
    /repeat run/,
  );
  assert.deepEqual(calls, [3, 4, 4]);
});

test('handles a single candidate and rejects an empty range', async () => {
  assert.equal(await findFirstPassing(3, 4, async () => true), 3);
  await assert.rejects(
    findFirstPassing(3, 3, async () => true),
    /valid supported minimum/,
  );
});
