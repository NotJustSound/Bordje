import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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

function releaseRepo(t) {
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
  writeFileSync(
    join(cwd, 'CHANGELOG.md'),
    '# Changelog\n\n## 1.0.0\n\n- First.\n',
  );
  git('add', 'package.json', 'package-lock.json', 'CHANGELOG.md');
  git('commit', '-qm', 'First');
  return { cwd, git, prepare };
}

test('release preparation stamps the runner only and rejects stale reruns', (t) => {
  const { cwd, git, prepare } = releaseRepo(t);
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

test('notes follow published tags across failed builds, retries and new series', (t) => {
  const { cwd, git, prepare } = releaseRepo(t);
  const generate = (version = '') => {
    execFileSync(
      process.execPath,
      [
        fileURLToPath(import.meta.resolve('./prepare-release.mjs')),
        '--changelog',
      ],
      {
        cwd,
        env: { ...process.env, BORDJE_RELEASE_VERSION: version },
        stdio: 'pipe',
      },
    );
    return readFileSync(join(cwd, 'builds/CHANGELOG.md'), 'utf8');
  };
  const note = (name, text) =>
    writeFileSync(join(cwd, '.changelog', name + '.md'), text);
  git('tag', 'v1.0.0');
  mkdirSync(join(cwd, '.changelog'));
  note('rename', '- Rename.');
  git('add', '.changelog');
  git('commit', '-qm', 'Rename');
  assert.equal(prepare(), 'version=1.0.1\n');
  assert.match(generate('1.0.1'), /## 1\.0\.1\n\n- Rename\./);

  // The failed build left no tag. A fresh checkout includes another change.
  git('restore', 'package.json', 'package-lock.json');
  note('settings', '- Settings.');
  git('add', '.changelog');
  git('commit', '-qm', 'Settings');
  const preview = generate();
  assert.equal(
    preview,
    '# Changelog\n\n## 1.0.1\n\n- Rename.\n- Settings.\n\n## 1.0.0\n\n- First.\n',
  );
  assert.equal(prepare(), 'version=1.0.1\n');
  assert.throws(() => generate('1.0.2'), /does not match/);
  assert.equal(generate('1.0.1'), preview);
  git('tag', 'v1.0.1');
  git('restore', 'package.json', 'package-lock.json');
  assert.equal(generate(), preview);
  git('commit', '--allow-empty', '-qm', 'Tests');
  git('tag', 'v1.0.2');
  writeFileSync(join(cwd, 'package.json'), '{"version":"1.1.0"}');
  note('new', '## 1.1.0');
  assert.throws(() => generate(), /Markdown bullets/);
  note('new', '- New feature.');
  assert.equal(
    generate(),
    preview.replace(
      '## 1.0.1',
      '## 1.1.0\n\n- New feature.\n\n## 1.0.2\n\n- Maintenance release.\n\n## 1.0.1',
    ),
  );
  note('rename', '- Changed.');
  assert.throws(() => generate(), /Published release notes/);
});
