import * as esbuild from 'esbuild';
import { readFile } from 'node:fs/promises';
import { checkThirdPartyNotices } from './tools/third-party-notices.mjs';

const standalone = process.argv.includes('--standalone');
const production = standalone || process.argv.includes('--production');
const shared = {
  bundle: true,
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
  metafile: production,
};
const extension = {
  ...shared,
  entryPoints: ['src/extension.ts'],
  format: 'cjs',
  platform: 'node',
  // VS Code 1.82 embeds Node 18; standalone tools still require Node 22.
  target: 'node18',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  // The JSONC parser's UMD entry hides relative requires from the bundler.
  alias: { 'jsonc-parser': 'jsonc-parser/lib/esm/main.js' },
};
const cli = {
  ...extension,
  entryPoints: ['src/cli/layout.ts'],
  target: 'node22',
  outfile: 'dist/layout.js',
};
const mcp = {
  ...extension,
  entryPoints: ['src/mcp/main.ts'],
  target: 'node22',
  outfile: 'dist/bordje-mcp.js',
};
const webview = {
  ...shared,
  entryPoints: ['src/webview/main.tsx'],
  format: 'iife',
  platform: 'browser',
  // VS Code 1.82 embeds Electron 25 / Chromium 114.
  target: 'chrome114',
  outfile: 'dist/webview.js',
  tsconfig: 'tsconfig.webview.json',
  plugins: [
    {
      name: 'emoji-picker-data',
      setup(build) {
        build.onLoad(
          { filter: /emojibase-data[/\\]en[/\\]data\.json$/ },
          async ({ path }) => {
            const data = JSON.parse(await readFile(path, 'utf8'));
            const searchData = data
              .filter(({ order }) => order !== undefined)
              .map(({ emoji, label, tags, order }) => ({
                emoji,
                label,
                tags,
                order,
              }));
            return { loader: 'json', contents: JSON.stringify(searchData) };
          },
        );
      },
    },
  ],
  define: {
    'process.env.NODE_ENV': JSON.stringify(
      production ? 'production' : 'development',
    ),
  },
};

if (standalone) {
  const { buildStandalone } = await import('./tools/build-standalone.mjs');
  await buildStandalone(webview);
} else if (process.argv.includes('--watch')) {
  const contexts = await Promise.all(
    [extension, webview, cli, mcp].map((options) => esbuild.context(options)),
  );
  await Promise.all(contexts.map((context) => context.watch()));
} else {
  const results = await Promise.all(
    [extension, webview, cli, mcp].map((options) => esbuild.build(options)),
  );
  if (production) {
    await checkThirdPartyNotices(
      results,
      process.argv.includes('--write-notices'),
    );
  }
}
