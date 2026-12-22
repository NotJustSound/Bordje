import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cleanup, confirmsMerge, localReason } from './cleanup-worktrees.mjs';

test('requires a merged main PR at the precise remote branch tip and no open PR', () => {
  const repo = 'NotJustSound/Bordje';
  const pr = {
    state: 'closed',
    merged_at: '2026-01-01',
    base: { ref: 'main' },
    head: { ref: 'feat/example', sha: 'abc', repo: { full_name: repo } },
  };
  const check = (...pulls) => confirmsMerge(pulls, repo, 'feat/example', 'abc');
  assert.equal(check(pr), true);
  assert.equal(check(pr, { ...pr, state: 'open' }), false);
  assert.equal(check({ ...pr, merged_at: null }), false);
  assert.equal(check({ ...pr, head: { ...pr.head, sha: 'def' } }), false);
  assert.equal(check({ ...pr, base: { ref: 'other' } }), false);
});

test(
  'preview, local protections, recheck and non-forced worktree removal',
  { skip: process.platform !== 'linux' },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'cleanup-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const root = join(dir, 'Bordje');
    const path = join(dir, 'bordje-test');
    const git = (...args) =>
      execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    mkdirSync(root);
    git('init', '-q', '-b', 'main');
    git(
      'remote',
      'add',
      'origin',
      'https://github.com/NotJustSound/Bordje.git',
    );
    writeFileSync(join(root, '.gitignore'), '.local/\nbuilds/\n');
    git('add', '.gitignore');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.org',
      'commit',
      '-qm',
      'initial',
    );
    git('worktree', 'add', '-q', '-b', 'feat/example', path);
    const review = (apply, verify = () => true) =>
      cleanup(root, apply, verify, (p) => localReason(p, () => false))[0][1];
    assert.match(review(true), /recent/);
    const age = () =>
      execFileSync('find', [
        path,
        git('-C', path, 'rev-parse', '--git-path', 'logs/HEAD'),
        '-exec',
        'touch',
        '-d',
        '4 days ago',
        '{}',
        '+',
      ]);
    age();
    assert.equal(
      localReason(path, () => true),
      'in use',
    );
    assert.equal(review(false), 'would remove');
    assert.match(
      review(true, () => false),
      /no confirmed/,
    );
    assert.match(
      review(true, () => {
        throw new Error('offline');
      }),
      /failed/,
    );
    git('worktree', 'lock', path);
    assert.equal(review(true), 'protected worktree');
    git('worktree', 'unlock', path);
    mkdirSync(join(path, 'builds'));
    writeFileSync(join(path, 'builds', 'probe.mjs'), '');
    age();
    assert.match(review(true), /protected/);
    rmSync(join(path, 'builds'), { recursive: true });
    age();
    assert.match(
      review(true, () => {
        mkdirSync(join(path, '.local'));
        writeFileSync(join(path, '.local', 'notes'), '');
        return true;
      }),
      /changed/,
    );
    assert.equal(review(true), 'other ignored files');
    rmSync(join(path, '.local'), { recursive: true });
    writeFileSync(join(path, '.gitignore'), '');
    assert.equal(review(true), 'local changes');
    git('-C', path, 'restore', '.gitignore');
    age();
    assert.equal(review(true), 'removed');
    assert.equal(existsSync(path), false);
    assert.ok(git('rev-parse', 'feat/example'));
  },
);
