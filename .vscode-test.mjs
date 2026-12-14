import { defineConfig } from '@vscode/test-cli';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const version = process.env.VSCODE_TEST_VERSION || '1.82.0';
const testRoot = process.env.BORDJE_VSCODE_TEST_ROOT || resolve('.vscode-test');
const workspace = resolve(testRoot, 'test-workspace', version);
mkdirSync(workspace, { recursive: true });

export default defineConfig({
  files: 'out/test/**/*.test.js',
  version,
  launchArgs: [
    workspace,
    `--user-data-dir=${resolve(testRoot, 'profiles', version)}`,
    '--disable-extensions',
    '--disable-gpu',
    '--skip-welcome',
    '--skip-release-notes',
  ],
  mocha: { ui: 'tdd', timeout: 20000 },
});
