import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  readdirSync,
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

const categories = new Map([
  ['breaking', 'Breaking changes'],
  ['feat', 'Features'],
  ['fix', 'Bug fixes'],
  ['perf', 'Performance'],
  ['change', 'Improvements'],
]);

function pendingNotes() {
  if (!existsSync('.changelog')) return [];
  if (!lstatSync('.changelog').isDirectory())
    throw new Error('Expected a .changelog directory');
  return readdirSync('.changelog')
    .sort()
    .map((name) => {
      const path = `.changelog/${name}`;
      if (!/^[a-zA-Z0-9_-]+\.md$/.test(name) || !lstatSync(path).isFile())
        throw new Error(`Invalid release note filename: ${path}`);
      const [header, ...lines] = readFileSync(path, 'utf8')
        .trim()
        .split(/\r?\n/);
      const type = /^Type:\s*(\w+)$/i.exec(header.trim())?.[1].toLowerCase();
      const body = lines.join('\n').trim();
      if (
        !categories.has(type) ||
        !body ||
        /^(?:\s*#|\s*Type:)|\n\s*\n/im.test(body)
      )
        throw new Error(
          `Expected Type: ${[...categories.keys()].join('|')} and one paragraph in ${path}`,
        );
      return {
        path,
        type,
        text: body.replace(/^- /, '').replace(/\s*\n\s*/g, ' '),
      };
    });
}

function section(version, notes) {
  const groups = [];
  for (const [type, heading] of categories) {
    const bullets = notes
      .filter((note) => note.type === type)
      .map((note) => '- ' + note.text);
    if (bullets.length) groups.push(`### ${heading}\n\n${bullets.join('\n')}`);
  }
  return `## ${version}\n\n${groups.join('\n\n') || '- Maintenance release.'}`;
}

// A changelog PR can land after another release. Compare the entire range
// since publication so a failed or paused feature build is never skipped.
function alreadyPublished(latest) {
  if (git('rev-parse', `${latest}^{commit}`) === git('rev-parse', 'HEAD'))
    return true;
  const changes = git(
    'diff',
    '--name-status',
    '--no-renames',
    latest,
    'HEAD',
  ).split('\n');
  return (
    changes.includes('M\tCHANGELOG.md') &&
    changes.every(
      (line) =>
        line === 'M\tCHANGELOG.md' || /^D\t\.changelog\/[\w-]+\.md$/.test(line),
    )
  );
}

function generateChangelog(releaseVersion) {
  const tags = releaseTags('--merged', 'HEAD');
  const history = readFileSync('CHANGELOG.md', 'utf8');
  const baseline = history.match(
    /^# Changelog\r?\n\r?\n## (\d+\.\d+\.\d+)\r?$/m,
  )?.[1];
  const start = tags.indexOf(`v${baseline}`);
  if (start < 0)
    throw new Error('Fetch release tags for the changelog history');

  const pending = new Map(pendingNotes().map((note) => [note.path, note]));
  const sections = [];
  // Only bridge releases whose changelog PR has not reached this checkout yet.
  for (let i = start - 1; i >= 0; i--) {
    const paths = git(
      'diff',
      '--name-only',
      '--no-renames',
      '--diff-filter=A',
      tags[i + 1],
      tags[i],
      '--',
      '.changelog',
    )
      .split('\n')
      .filter(Boolean);
    const notes = paths.map((path) => {
      const note = pending.get(path);
      if (!note || git('diff', '--name-only', tags[i], '--', path))
        throw new Error(`Published release note changed or removed: ${path}`);
      pending.delete(path);
      return note;
    });
    sections.unshift(section(tags[i].slice(1), notes));
  }

  const latest = tags[0];
  if (pending.size || !alreadyPublished(latest)) {
    const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
    const version =
      releaseVersion || nextVersion(manifest.version, latest.slice(1));
    if (releaseVersion && releaseVersion !== manifest.version)
      throw new Error('Release version does not match the package');
    sections.unshift(section(version, [...pending.values()]));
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
    // Refuse to publish a rerun of an older or unrelated commit.
    git('merge-base', '--is-ancestor', released, 'HEAD');
    if (alreadyPublished(latest)) return;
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
