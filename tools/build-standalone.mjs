import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export async function buildStandalone(webview) {
  const source = 'src/webview/standalone';
  const { outputFiles } = await build({
    ...webview,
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
    .replace('SCRIPT_HASH', hash)
    .replace('/* STYLE */', () => css)
    .replace('<!-- LICENCES -->', () =>
      notices.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
    )
    .replace('<!-- SCRIPT -->', () => '<script>' + js + '</script>');
  await mkdir('builds', { recursive: true });
  await writeFile('builds/bordje.html', html);
  process.stdout.write('Built builds/bordje.html\n');
}
