import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function nextVersion(base, previous) {
  if (!versionPattern.test(base) || !base.endsWith('.0')) {
    throw new Error('The checked-in release series must be major.minor.0');
  }
  if (!previous) return base;
  const [major, minor] = base.split('.').map(Number);
  const [lastMajor, lastMinor, patch] = previous.split('.').map(Number);
  if (major > lastMajor || (major === lastMajor && minor > lastMinor)) {
    return base;
  }
  if (major !== lastMajor || minor !== lastMinor) {
    throw new Error('Release series is older than the latest release tag');
  }
  return `${major}.${minor}.${patch + 1}`;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function releaseTags(...filters) {
  if (git('rev-parse', '--is-shallow-repository') !== 'false') {
    throw new Error('Release preparation requires full Git history and tags');
  }

  return git('tag', '--list', 'v*', '--sort=-version:refname', ...filters)
    .split('\n')
    .filter((tag) => versionPattern.test(tag.slice(1)));
}

function generateChangelog(releaseVersion) {
  const tags = releaseTags('--merged', 'HEAD');
  const history = readFileSync('CHANGELOG.md', 'utf8');
  const baseline = history.match(/^## (\d+\.\d+\.\d+)$/m)?.[1];
  const start = tags.indexOf(`v${baseline}`);
  if (start < 0)
    throw new Error('Fetch release tags for the changelog history');

  // Each note belongs to the first published snapshot containing it.
  const published = new Set();
  const sections = [];
  function addSection(version, paths) {
    const notes = [];
    for (const path of paths) {
      if (!path || published.has(path)) continue;
      if (
        !/^\.changelog\/[a-zA-Z0-9_-]+\.md$/.test(path) ||
        !lstatSync(path).isFile()
      ) {
        throw new Error(`Invalid release note filename: ${path}`);
      }
      const note = readFileSync(path, 'utf8').trim();
      if (!note.startsWith('- ') || /^#/m.test(note)) {
        throw new Error(
          `Expected Markdown bullets without headings in ${path}`,
        );
      }
      notes.push(note);
      published.add(path);
    }
    sections.unshift(
      `## ${version}\n\n${notes.join('\n') || '- Maintenance release.'}`,
    );
  }

  const latest = tags[0];
  if (
    git(
      'diff',
      '--name-only',
      '--no-renames',
      '--diff-filter=a',
      latest,
      '--',
      '.changelog',
    )
  ) {
    throw new Error('Published release notes cannot be changed or removed');
  }
  for (const tag of tags.slice(0, start).reverse()) {
    const paths = git('ls-tree', '-r', '--name-only', tag, '--', '.changelog');
    addSection(tag.slice(1), paths.split('\n'));
  }

  const paths = git(
    'ls-files',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    '.changelog',
  ).split('\n');
  const tagged =
    git('rev-parse', `${latest}^{commit}`) === git('rev-parse', 'HEAD');
  if (!tagged || paths.some((path) => path && !published.has(path))) {
    const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
    const version =
      releaseVersion || nextVersion(manifest.version, latest.slice(1));
    if (releaseVersion && releaseVersion !== manifest.version) {
      throw new Error('Release version does not match the package');
    }
    addSection(version, paths.sort());
  }
  mkdirSync('builds', { recursive: true });
  writeFileSync(
    'builds/CHANGELOG.md',
    [
      '# Changelog',
      ...sections,
      history.slice(history.indexOf('## ')).trim(),
    ].join('\n\n') + '\n',
  );
}

function prepareRelease(publisher) {
  if (
    !publisher ||
    !/^[a-z0-9][a-z0-9-]*$/i.test(publisher) ||
    publisher === 'local-dev'
  ) {
    throw new Error('Set MARKETPLACE_PUBLISHER to the registered publisher ID');
  }
  const [latest] = releaseTags();
  if (latest) {
    const released = git('rev-parse', `refs/tags/${latest}^{commit}`);
    if (released === git('rev-parse', 'HEAD')) return;
    // Refuse to publish a rerun of an older or unrelated commit.
    git('merge-base', '--is-ancestor', released, 'HEAD');
  }

  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const version = nextVersion(manifest.version, latest?.slice(1));
  manifest.publisher = publisher;
  manifest.version = lock.version = lock.packages[''].version = version;
  writeFileSync('package.json', JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv[2] === '--changelog')
    generateChangelog(process.env.BORDJE_RELEASE_VERSION);
  else prepareRelease(process.env.MARKETPLACE_PUBLISHER);
}
