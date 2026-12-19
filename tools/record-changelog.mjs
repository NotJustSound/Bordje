import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Build a commit from the published artifact without checking out or running
// code from a newer main. Only the dedicated PR branch receives this commit.
const temp = mkdtempSync(join(tmpdir(), 'bordje-changelog-'));
function git(...args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    env: { ...process.env, GIT_INDEX_FILE: join(temp, 'index') },
  }).trim();
}

function record(version) {
  const tag = `v${version}`;
  if (
    !/^v\d+\.\d+\.\d+$/.test(tag) ||
    git('rev-parse', `${tag}^{commit}`) !== git('rev-parse', 'HEAD')
  )
    throw new Error('Expected the published checkout and its release tag');
  const main = 'refs/remotes/origin/main';
  git('merge-base', '--is-ancestor', 'HEAD', main);
  const latest = git('tag', '--merged', main, '--sort=-version:refname')
    .split('\n')
    .find((name) => /^v\d+\.\d+\.\d+$/.test(name));
  if (latest !== tag) return; // A newer release owns the PR.

  const path = 'builds/CHANGELOG.md';
  const published = readFileSync(path, 'utf8').trim();
  const current = git('show', main + ':CHANGELOG.md');
  if (current === published) return;
  if (
    !published.startsWith(`# Changelog\n\n## ${version}\n\n`) ||
    !published.endsWith('\n\n' + current.slice('# Changelog\n\n'.length))
  )
    throw new Error('Published changelog does not extend main');

  git('read-tree', main);
  git(
    'update-index',
    '--add',
    '--cacheinfo',
    '100644',
    git('hash-object', '-w', path),
    'CHANGELOG.md',
  );
  const files = (ref) =>
    git('ls-tree', '-r', ref, '--', '.changelog').split('\n').filter(Boolean);
  const remaining = new Set(files(main));
  for (const entry of files('HEAD')) {
    // Match mode, blob and path. Leave later additions and edits alone.
    if (remaining.has(entry))
      git('update-index', '--force-remove', '--', entry.split('\t')[1]);
  }

  const tree = git('write-tree');
  const branch = 'refs/remotes/origin/automation/release-changelog';
  const parents = ['-p', main];
  if (git('branch', '-r', '--list', 'origin/automation/release-changelog')) {
    if (git('rev-parse', branch + '^{tree}') === tree)
      return git('rev-parse', branch);
    // Retain the previous PR tip so updates are fast-forwards even after squash merges.
    parents.push('-p', branch);
  }
  return git(
    'commit-tree',
    tree,
    ...parents,
    '-m',
    `docs: record releases through ${version}`,
  );
}

try {
  const commit = record(process.argv[2]);
  if (commit) process.stdout.write(commit + '\n');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
