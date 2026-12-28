import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export async function buildStandalone(webview) {
  const local = process.argv.includes('--local-account');
  const origin = local ? 'http://127.0.0.1:8787' : 'https://bordje.dev';
  const output = local ? 'builds/local/index.html' : 'builds/bordje.html';
  const source = 'src/webview/standalone';
  const { outputFiles } = await build({
    ...webview,
    loader: { ...webview.loader, '.svg': 'dataurl' },
    entryPoints: [source + '/main.ts'],
    inject: [source + '/host.ts'],
    write: false,
    logLevel: 'warning',
  });
  const js = outputFiles.find((file) => file.path.endsWith('.js')).text;
  const css = outputFiles.find((file) => file.path.endsWith('.css')).text;
  const hash = createHash('sha256').update(js).digest('base64');
  const notices = await Promise.all(
    ['LICENSE.txt', 'THIRD_PARTY_NOTICES.md'].map((path) =>
      readFile(path, 'utf8'),
    ),
  );
  const template = await readFile(source + '/index.html', 'utf8');
  const html = template
    .replaceAll('ACCOUNT_ORIGIN', origin)
    .replaceAll('SOCKET_ORIGIN', origin.replace(/^http/, 'ws'))
    .replace('SCRIPT_HASH', hash)
    .replace('/* STYLE */', () => css)
    .replace('<!-- LICENCES -->', () =>
      notices.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
    )
    .replace('<!-- SCRIPT -->', () => '<script>' + js + '</script>');
  await mkdir(local ? 'builds/local' : 'builds', { recursive: true });
  await writeFile(output, html);
  process.stdout.write('Built ' + output + '\n');
}
