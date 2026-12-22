import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const run = (cwd, command, args) =>
  execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
const git = (cwd, ...args) =>
  run(cwd, 'git', ['--no-optional-locks', ...args]).trimEnd();

function worktrees(root) {
  return git(root, 'worktree', 'list', '--porcelain', '-z')
    .split('\0\0')
    .filter(Boolean)
    .map((record) =>
      Object.fromEntries(
        record.split('\0').map((field) => {
          const [key, ...value] = field.split(' ');
          return [key, value.join(' ')];
        }),
      ),
    );
}

function merged(repo, branch, sha) {
  const head = encodeURIComponent('NotJustSound:' + branch);
  const pulls = JSON.parse(
    run('.', 'gh', [
      'api',
      '--hostname',
      'github.com',
      'repos/' + repo + '/pulls?state=all&per_page=100&head=' + head,
    ]),
  );
  return confirmsMerge(pulls, repo, branch, sha);
}

export function confirmsMerge(pulls, repo, branch, sha) {
  return (
    pulls.length < 100 &&
    pulls.every((pr) => pr.state === 'closed') &&
    pulls.some(
      (pr) =>
        pr.merged_at &&
        pr.base.ref === 'main' &&
        pr.head.ref === branch &&
        pr.head.repo?.full_name === repo &&
        pr.head.sha === sha,
    )
  );
}

function busy(path) {
  const files = run('.', 'lsof', [
    '-nP',
    '-u',
    String(process.getuid()),
    '-F',
    'n',
  ]);
  return files
    .split('\n')
    .some((line) => line === 'n' + path || line.startsWith('n' + path + '/'));
}

export function localReason(path, inUse = busy) {
  const admin = git(path, 'rev-parse', '--absolute-git-dir');
  if (
    [
      'MERGE_HEAD',
      'REVERT_HEAD',
      'CHERRY_PICK_HEAD',
      'BISECT_START',
      'rebase-apply',
      'rebase-merge',
      'sequencer',
      'index.lock',
    ].some((name) => existsSync(join(admin, name)))
  )
    return 'Git operation in progress';
  if (
    git(path, 'ls-files', '-v', '-z')
      .split('\0')
      .some((file) => file && !file.startsWith('H '))
  )
    return 'unverified index entries';
  const status = git(
    path,
    'status',
    '--porcelain=v1',
    '-z',
    '--ignored=matching',
    '--untracked-files=all',
    '--ignore-submodules=none',
  );
  for (const entry of status.split('\0').filter(Boolean)) {
    if (!entry.startsWith('!! ')) return 'local changes';
    if (
      !/^(node_modules|dist|out|test-results|\.vscode-test|builds)\/$/.test(
        entry.slice(3),
      )
    )
      return 'other ignored files';
  }
  // Inspect collapsed ignored directories as well. Never follow symlinks.
  const log = join(admin, 'logs/HEAD');
  const cutoff = Date.now() / 1000 - 72 * 3600;
  const files = run(path, 'find', ['.', log, '-printf', '%T@ %y%p\\0']);
  for (const record of files.split('\0').filter(Boolean)) {
    const split = record.indexOf(' ');
    const time = Number(record.slice(0, split));
    if (!Number.isFinite(time) || time >= cutoff) return 'recent activity';
    const file = record.slice(split + 2);
    if (
      /\.bordje[^/]*\.json$/i.test(file) ||
      /\/(?:\.env[^/]*|.+\/\.git)$/.test(file)
    )
      return 'protected local data';
    if (
      file.startsWith('./builds/') &&
      !/^\.\/builds\/(bordje\.html|CHANGELOG\.md|bordje-[^/]+\.vsix)$/.test(
        file,
      )
    )
      return 'protected build files';
    if (
      /^\.\/(dist|out)\//.test(file) &&
      !/\.(js|css)(\.map)?$/.test(file) &&
      file !== './dist/bordje.schema.json' &&
      record[split + 1] !== 'd'
    )
      return 'protected output files';
  }
  if (inUse(path)) return 'in use';
}

function eligibleTree(root, tree, repo) {
  const cloud = repo === 'NotJustSound/Bordje-Cloud';
  const parent =
    cloud && basename(dirname(root)) === 'Bordje'
      ? dirname(dirname(root))
      : dirname(root);
  const path = tree.worktree;
  return (
    path !== root &&
    dirname(path) === parent &&
    (!cloud || basename(path).startsWith('bordje-cloud-')) &&
    /^bordje-[\w.-]+$/.test(basename(path)) &&
    /^refs\/heads\/(feat|fix|docs|chore)\//.test(tree.branch) &&
    !('locked' in tree || 'prunable' in tree) &&
    realpathSync(path) === path
  );
}

export function cleanup(root, apply, verify = merged, inspect = localReason) {
  const [primary, ...trees] = worktrees(root);
  const repo = git(root, 'remote', 'get-url', 'origin').match(
    /^(?:https:\/\/github\.com\/|git@github\.com:)(NotJustSound\/Bordje(?:-Cloud)?)(?:\.git)?$/,
  )?.[1];
  if (!repo) throw new Error('Unknown origin');
  const results = [];
  for (const tree of trees) {
    const path = tree.worktree;
    try {
      if (!eligibleTree(primary.worktree, tree, repo)) {
        results.push([path, 'protected worktree']);
        continue;
      }
      const branch = tree.branch.slice('refs/heads/'.length);
      let reason = inspect(path);
      if (
        !reason &&
        (git(path, 'rev-parse', 'HEAD') !== tree.HEAD ||
          git(path, 'symbolic-ref', 'HEAD') !== tree.branch)
      )
        reason = 'checkout changed';
      if (!reason && !verify(repo, branch, tree.HEAD))
        reason = 'no confirmed merged PR for this exact tip';
      if (!reason && apply) {
        const current = worktrees(root).find((item) => item.worktree === path);
        if (
          !current ||
          !eligibleTree(primary.worktree, current, repo) ||
          current.HEAD !== tree.HEAD ||
          current.branch !== tree.branch ||
          inspect(path)
        ) {
          reason = 'changed during verification';
        } else {
          git(root, 'worktree', 'remove', '--', path);
        }
      }
      results.push([path, reason || (apply ? 'removed' : 'would remove')]);
    } catch (error) {
      results.push([
        path,
        'verification or removal failed: ' + error.message.split('\n')[0],
      ]);
    }
  }
  return results;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--apply'))
    throw new Error('Expected only --apply or no arguments');
  for (const [path, result] of cleanup(process.cwd(), args.length === 1)) {
    process.stdout.write(path + '  ' + result + '\n');
    if (result.startsWith('verification or removal failed'))
      process.exitCode = 1;
  }
}
