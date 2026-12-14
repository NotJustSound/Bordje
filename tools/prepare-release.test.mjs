import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { nextVersion } from './prepare-release.mjs';

test('release series starts at zero and advances by patch until explicitly bumped', () => {
  assert.equal(nextVersion('1.0.0'), '1.0.0');
  assert.equal(nextVersion('1.0.0', '1.0.0'), '1.0.1');
  assert.equal(nextVersion('1.0.0', '1.0.9'), '1.0.10');
  assert.equal(nextVersion('1.1.0', '1.0.9'), '1.1.0');
  assert.equal(nextVersion('2.0.0', '1.4.3'), '2.0.0');
  assert.throws(() => nextVersion('1.0.0', '1.1.0'), /older/);
  assert.throws(() => nextVersion('1.0.1'), /series/);
});

test('release preparation stamps the runner only and rejects stale reruns', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'bordje-release-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd });
  const output = join(cwd, 'output');
  const prepare = (publisher = 'Example') => {
    writeFileSync(output, '');
    execFileSync(
      process.execPath,
      [fileURLToPath(import.meta.resolve('./prepare-release.mjs'))],
      {
        cwd,
        env: {
          ...process.env,
          GITHUB_OUTPUT: output,
          MARKETPLACE_PUBLISHER: publisher,
        },
        stdio: 'pipe',
      },
    );
    return readFileSync(output, 'utf8');
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  writeFileSync(join(cwd, 'package.json'), '{"version":"1.0.0"}');
  writeFileSync(join(cwd, 'package-lock.json'), '{"packages":{"":{}}}');
  git('add', 'package.json', 'package-lock.json');
  git('commit', '-qm', 'First');
  assert.throws(() => prepare('bad id'), /publisher ID/);
  assert.equal(prepare(), 'version=1.0.0\n');
  git('tag', 'v1.0.0');
  assert.equal(prepare(), '');
  git('commit', '--allow-empty', '-qm', 'Next');
  assert.equal(prepare(), 'version=1.0.1\n');
  const read = (file) => JSON.parse(readFileSync(join(cwd, file), 'utf8'));
  assert.equal(read('package.json').publisher, 'Example');
  assert.equal(read('package.json').version, '1.0.1');
  assert.equal(read('package-lock.json').version, '1.0.1');
  assert.equal(read('package-lock.json').packages[''].version, '1.0.1');
  git('tag', 'v1.0.1');
  git('switch', '-q', '--detach', 'v1.0.0');
  assert.throws(() => prepare(), /merge-base/);
});
