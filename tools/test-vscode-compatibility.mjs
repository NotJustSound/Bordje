/* global AbortSignal, console, fetch, structuredClone */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { findFirstPassing } from './vscode-compatibility-search.mjs';

// Probe a disposable checkout: never lower the real manifest just to run a test.
const root = resolve(import.meta.dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const current = manifest.engines.vscode.replace(/^\^/, '');
const { values } = parseArgs({ options: { version: { type: 'string' } } });
if (values.version && !/^1\.\d+\.0$/.test(values.version))
  throw new Error('--version must be a stable minor version such as 1.107.0');
const reportDir = join(
  root,
  '.vscode-test',
  'compatibility',
  values.version ? `probe-${values.version}` : 'search',
);
mkdirSync(reportDir, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'bordje-compatibility-'));
const directoryLink = process.platform === 'win32' ? 'junction' : 'dir';
const results = [];
const summary = { startingMinimum: current, results };
const save = () =>
  writeFileSync(
    join(reportDir, 'results.json'),
    JSON.stringify(summary, null, 2),
  );

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

function command(cmd, args, cwd, env = process.env) {
  const result = spawnSync(cmd, args, {
    cwd,
    env,
    shell: process.platform === 'win32' && cmd === 'npm',
    encoding: 'utf8',
    timeout: 15 * 60 * 1000,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return { ok: result.status === 0, output: result.stdout + result.stderr };
}

try {
  const releases = await json(
    'https://update.code.visualstudio.com/api/releases/stable',
  );
  const types = await json('https://registry.npmjs.org/@types%2fvscode');
  const versions = releases
    .filter((version) => /^1\.\d+\.0$/.test(version) && types.versions[version])
    .sort((a, b) => Number(a.split('.')[1]) - Number(b.split('.')[1]));
  const start = versions.indexOf(current);
  if (start < 0)
    throw new Error(
      `Starting minimum ${current} is missing from the release/type catalogs`,
    );

  const files = command(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    root,
  );
  if (!files.ok) throw new Error(`Cannot list checkout files: ${files.output}`);
  for (const file of files.output.split('\0').filter(Boolean)) {
    mkdirSync(dirname(join(scratch, file)), { recursive: true });
    cpSync(join(root, file), join(scratch, file));
  }
  // Share downloaded editors, but keep candidate dependencies and outputs separate.
  symlinkSync(
    join(root, '.vscode-test'),
    join(scratch, '.vscode-test'),
    directoryLink,
  );

  async function probe(index) {
    const version = versions[index];
    console.log(
      `Testing VS Code ${version} (matching API types, build, extension host)…`,
    );
    const candidate = structuredClone(manifest);
    candidate.engines.vscode = `^${version}`;
    candidate.devDependencies = { '@types/vscode': version };
    candidate.dependencies = {};
    writeFileSync(
      join(scratch, 'package.json'),
      JSON.stringify(candidate, null, 2),
    );
    rmSync(join(scratch, 'node_modules'), { recursive: true, force: true });
    rmSync(join(scratch, 'package-lock.json'), { force: true });
    const installed = command(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
      scratch,
    );
    const logPath = join(reportDir, `${results.length + 1}-${version}.log`);
    writeFileSync(logPath, installed.output);
    if (!installed.ok)
      throw new Error(
        `Dependency download failed for ${version}; see ${logPath}`,
      );
    for (const entry of readdirSync(join(root, 'node_modules'))) {
      if (entry === '@types' || entry === '.package-lock.json') continue;
      symlinkSync(
        join(root, 'node_modules', entry),
        join(scratch, 'node_modules', entry),
        directoryLink,
      );
    }
    for (const entry of readdirSync(join(root, 'node_modules', '@types'))) {
      if (entry === 'vscode') continue;
      symlinkSync(
        join(root, 'node_modules', '@types', entry),
        join(scratch, 'node_modules', '@types', entry),
        directoryLink,
      );
    }
    const build = command('npm', ['run', 'build'], scratch);
    let output = installed.output + build.output;
    let status = 'build-failed';
    if (!build.ok && !/error TS\d+:/.test(build.output)) {
      writeFileSync(logPath, output);
      throw new Error(`Inconclusive build for ${version}; see ${logPath}`);
    }
    if (build.ok) {
      const test = command('npm', ['test'], scratch, {
        ...process.env,
        VSCODE_TEST_VERSION: version,
        BORDJE_VSCODE_TEST_ROOT: join(scratch, 'test-state'),
      });
      output += test.output;
      status = test.ok ? 'passed' : 'tests-failed';
      // A test assertion is incompatibility evidence. Launcher, download, display
      // and harness failures are inconclusive and must not move the boundary.
      if (!test.ok && !/\d+ failing/.test(test.output)) {
        writeFileSync(logPath, output);
        throw new Error(
          `Inconclusive extension-host run for ${version}; see ${logPath}`,
        );
      }
    }
    writeFileSync(logPath, output);
    results.push({ version, status, log: logPath });
    save();
    console.log(`${version}: ${status}; ${logPath}`);
    return status === 'passed';
  }

  if (values.version) {
    const index = versions.indexOf(values.version);
    if (index < 0)
      throw new Error(
        `Unknown stable version with matching API types: ${values.version}`,
      );
    summary.probedVersion = values.version;
    if (!(await probe(index))) process.exitCode = 1;
    save();
  } else {
    const first = await findFirstPassing(start, versions.length, probe);
    summary.recommendedMinimum = versions[first];
    summary.currentMinimumPassed = first === start;
    summary.previousFailing = first > start ? versions[first - 1] : null;
    save();
    console.log(
      first === start
        ? `Current minimum ${current} passes; keep it unchanged.`
        : `First passing VS Code: ${summary.recommendedMinimum}. Review ${join(reportDir, 'results.json')} and the feature's compatibility requirement before updating the supported minimum.`,
    );
  }
} catch (error) {
  summary.error = String(error);
  save();
  console.error(error);
  process.exitCode = 1;
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
