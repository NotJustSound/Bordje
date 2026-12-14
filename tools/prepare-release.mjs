import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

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

function prepareRelease(publisher) {
  if (
    !publisher ||
    !/^[a-z0-9][a-z0-9-]*$/i.test(publisher) ||
    publisher === 'local-dev'
  ) {
    throw new Error('Set MARKETPLACE_PUBLISHER to the registered publisher ID');
  }
  if (git('rev-parse', '--is-shallow-repository') !== 'false') {
    throw new Error('Release preparation requires full Git history and tags');
  }

  const latest = git('tag', '--list', 'v*', '--sort=-version:refname')
    .split('\n')
    .find((tag) => versionPattern.test(tag.slice(1)));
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  prepareRelease(process.env.MARKETPLACE_PUBLISHER);
