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
  const record = (version) =>
    execFileSync(
      process.execPath,
      [fileURLToPath(import.meta.resolve('./record-changelog.mjs')), version],
      { cwd, encoding: 'utf8', stdio: 'pipe' },
    ).trim();
  mkdirSync(join(cwd, '.changelog'));
  const plan = (base) => {
    writeFileSync(output, '');
    execFileSync(
      process.execPath,
      [fileURLToPath(import.meta.resolve('./prepare-release.mjs')), '--plan'],
      {
        cwd,
        env: {
          ...process.env,
          BASE_SHA: base,
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: join(cwd, 'summary'),
        },
        stdio: 'pipe',
      },
    );
    return readFileSync(output, 'utf8');
  };
  return { cwd, git, prepare, generate, note, record, plan };
}

test('release preparation stamps the runner only and rejects stale reruns', (t) => {
  const { cwd, git, prepare, note } = releaseRepo(t);
  assert.throws(() => prepare('bad id'), /publisher ID/);
  assert.throws(() => prepare(), /Fetch release tags/);
  writeFileSync(join(cwd, 'CHANGELOG.md'), '# Changelog\n');
  assert.equal(prepare(), '');
  note('launch', 'Type: feat\nLaunch.');
  git('add', '.changelog', 'CHANGELOG.md');
  git('commit', '-qm', 'Launch');
  assert.equal(prepare(), 'version=1.0.0\n');
  git('tag', 'v1.0.0');
  assert.equal(prepare(), '');
  git('commit', '--allow-empty', '-qm', 'Internal');
  assert.equal(prepare(), '');
  note('next', 'Type: fix\nNext.');
  git('add', '.changelog');
  git('commit', '-qm', 'Next');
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

test('failed builds keep pending notes, grouped and sorted in the next package', (t) => {
  const { cwd, git, prepare, generate, note } = releaseRepo(t);
  git('tag', 'v1.0.0');
  note('rename', 'Type: feat\n\nRename.');
  git('add', '.changelog');
  git('commit', '-qm', 'Rename');
  assert.equal(prepare(), 'version=1.0.1\n');
  assert.match(generate('1.0.1'), /## 1\.0\.1\n\n### Features\n\n- Rename\./);

  git('restore', 'package.json', 'package-lock.json');
  note('settings', 'Type: Fix\r\n\r\nSettings\r\n  now work.');
  git('add', '.changelog');
  git('commit', '-qm', 'Settings');
  note('add', 'Type: feat\n\nAdd.');
  const preview = generate();
  assert.equal(
    preview,
    `# Changelog

## 1.0.1

### Features

- Add.
- Rename.

### Bug fixes

- Settings now work.

## 1.0.0

- First.
`,
  );
  assert.equal(prepare(), 'version=1.0.1\n');
  assert.throws(() => generate('1.0.2'), /does not match/);
  assert.equal(generate('1.0.1'), preview);
  assert.equal(
    readFileSync(join(cwd, 'CHANGELOG.md'), 'utf8'),
    '# Changelog\n\n## 1.0.0\n\n- First.\n',
  );
  assert.equal(git('diff', '--name-only', '--', '.changelog').toString(), '');
});

test('reject malformed notes and render all supported categories', (t) => {
  const { git, generate, note } = releaseRepo(t);
  git('tag', 'v1.0.0');
  for (const bad of [
    '- No type.',
    'Type: other\n\nNo.',
    'Type: feat',
    'Type: feat\n## Version',
    'Type: fix\nA.\n\nB.',
  ]) {
    note('test', bad);
    assert.throws(() => generate(), /Expected Type:/);
  }
  note('test', 'Type: change\n\nImproved.');
  note('speed', 'Type: perf\n\nFaster.');
  note('api', 'Type: breaking\n\nChanged.');
  assert.match(
    generate(),
    /### Breaking changes\n\n- Changed\.\n\n### Performance\n\n- Faster\.\n\n### Improvements\n\n- Improved\./,
  );
  note('bad name', 'Type: fix\n\nBad name.');
  assert.throws(() => generate(), /Invalid release note filename/);
});

const branch = 'refs/remotes/origin/automation/release-changelog';
const main = 'refs/remotes/origin/main';

test('record only the published snapshot, preserving later changes on main', (t) => {
  const { git, generate, note, record, prepare } = releaseRepo(t);
  git('tag', 'v1.0.0');
  note('first', 'Type: feat\nFirst feature.');
  git('add', '.changelog');
  git('commit', '-qm', 'First feature');
  const packaged = generate();
  assert.throws(() => record('1.0.1'));
  git('tag', 'v1.0.1');
  note('later', 'Type: fix\nLater fix.');
  git('add', '.changelog');
  git('commit', '-qm', 'Later fix');
  git('update-ref', main, 'HEAD');
  git('switch', '-q', '--detach', 'v1.0.1');
  const commit = record('1.0.1');
  git('update-ref', branch, commit);
  assert.equal(record('1.0.1'), commit);
  assert.equal(git('show', commit + ':CHANGELOG.md').toString(), packaged);
  assert.equal(
    git('diff', '--name-only', main, commit).toString(),
    '.changelog/first.md\nCHANGELOG.md\n',
  );
  git('switch', '-q', '--detach', commit);
  assert.equal(prepare(), 'version=1.0.2\n');
  assert.match(
    generate('1.0.2'),
    /## 1\.0\.2\n\n### Bug fixes\n\n- Later fix\./,
  );
});

test('unmerged releases roll into one PR, cleanup and reruns do not publish', (t) => {
  const {
    cwd,
    git,
    generate,
    note,
    record,
    prepare,
    plan: releasePlan,
  } = releaseRepo(t);
  git('tag', 'v1.0.0');
  note('rename', 'Type: feat\nRename.');
  git('add', '.changelog');
  git('commit', '-qm', 'Rename');
  const first = generate();
  git('tag', 'v1.0.1');
  git('update-ref', main, 'HEAD');
  assert.equal(generate(), first);
  const old = record('1.0.1');
  git('update-ref', branch, old);
  note('rename', 'Type: feat\nEdited.');
  assert.throws(() => generate(), /Published release note/);
  git('restore', '.changelog');
  git('commit', '--allow-empty', '-qm', 'Maintenance');
  assert.equal(prepare(), '');
  assert.equal(generate(), first);
  // Preserve historical maintenance releases created by older workflows.
  git('tag', 'v1.0.2');
  writeFileSync(join(cwd, 'package.json'), '{"version":"1.1.0"}');
  note('new', 'Type: feat\nNew feature.');
  git('add', 'package.json', '.changelog');
  git('commit', '-qm', 'New series');
  const combined = generate();
  assert.equal(
    combined,
    first.replace(
      '## 1.0.1',
      '## 1.1.0\n\n### Features\n\n- New feature.\n\n## 1.0.2\n\n- Maintenance release.\n\n## 1.0.1',
    ),
  );
  git('tag', 'v1.1.0');
  git('update-ref', main, 'HEAD');
  const commit = record('1.1.0');
  git('merge-base', '--is-ancestor', old, commit);
  git('merge', '--squash', commit);
  git('commit', '-qm', 'Record published changelog');
  git('update-ref', main, 'HEAD');
  assert.equal(prepare(), '');
  assert.equal(releasePlan('HEAD^'), 'docs=true\n');
  assert.equal(generate(), combined);
  assert.equal(git('ls-files', '.changelog').toString(), '');
  git('switch', '-q', '--detach', 'v1.1.0');
  assert.equal(record('1.1.0'), '');
  git('switch', '-q', '--detach', 'v1.0.1');
  assert.equal(record('1.0.1'), '');
});

test('docs use lightweight checks, internal and mixed changes validate without releasing', (t) => {
  const { cwd, git, plan, prepare, generate, note } = releaseRepo(t);
  git('tag', 'v1.0.0');
  const history = generate();
  const commit = (file) => {
    writeFileSync(join(cwd, file), 'Updated');
    git('add', file);
    git('commit', '-qm', file);
  };
  mkdirSync(join(cwd, 'docs'));
  commit('docs/guide.md');
  assert.equal(plan('HEAD^'), 'docs=true\n');
  assert.equal(plan(''), 'docs=false\n');
  assert.equal(prepare(), '');
  commit('internal.test.js');
  assert.equal(plan('HEAD^'), 'docs=false\n');
  assert.equal(plan('v1.0.0'), 'docs=false\n');
  assert.equal(prepare(), '');
  assert.equal(generate(), history);
  assert.throws(() => generate('1.0.0'), /unpublished note/);
  assert.equal(git('diff', '--name-only').toString(), '');
  note('fix', 'Type: fix\nFix.');
  git('add', '.changelog');
  git('commit', '-qm', 'Pending release');
  commit('README.md');
  assert.equal(plan('HEAD^'), 'docs=false\n');
  assert.equal(prepare(), 'version=1.0.1\n');
});
