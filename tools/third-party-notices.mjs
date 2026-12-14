import { readFile, readdir, writeFile } from 'node:fs/promises';
import { format } from 'prettier';

// Use actual production bundle inputs, including CSS, rather than the entire
// development dependency tree. Upstream prebundled MCP dependencies need their
// own notices even though npm and esbuild cannot resolve them individually.
export async function checkThirdPartyNotices(results, write = false) {
  const inputs = [
    ...new Set(
      results.flatMap((result) => Object.keys(result.metafile.inputs)),
    ),
  ];
  const roots = [
    ...new Set(
      inputs.flatMap((input) => {
        const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
        return match ? [match[1]] : [];
      }),
    ),
  ].sort();
  const embedded = JSON.parse(
    await readFile('tools/third-party-embedded.json', 'utf8'),
  );
  const usedEmbedded = new Set();
  const sections = [];
  for (const root of roots) {
    const pkg = JSON.parse(await readFile(`${root}/package.json`, 'utf8'));
    const files = (await readdir(root))
      .filter((name) =>
        /^(licen[cs]e|copying|notice|copyright)(\.|$)/i.test(name),
      )
      .sort();
    if (!files.some((name) => /^(licen[cs]e|copying)(\.|$)/i.test(name))) {
      throw new Error(`Missing upstream licence text: ${pkg.name}`);
    }
    const texts = await Promise.all(
      files.map(async (name) =>
        verbatim(name, await readFile(`${root}/${name}`, 'utf8')),
      ),
    );
    let extra = '';
    if (pkg.name === 'elkjs') {
      if (pkg.version !== '0.12.2') {
        throw new Error(
          'Review ELK source locations before updating its version.',
        );
      }
      extra = `
Bordje distributes ELK under EPL-2.0. Its corresponding source is available
under EPL-2.0 at the following version-specific locations:

- elkjs 0.12.2 source and build instructions: https://github.com/kieler/elkjs/tree/0.12.2
- Downloadable elkjs source: https://github.com/kieler/elkjs/archive/refs/tags/0.12.2.tar.gz
- Upstream ELK 0.12.2 Java sources: https://github.com/eclipse-elk/elk/tree/v0.12.2
- Original npm distribution: https://registry.npmjs.org/elkjs/-/elkjs-0.12.2.tgz

Bordje does not edit upstream ELK sources; the shipped JavaScript is bundled
and minified by esbuild. The upstream copyright and secondary-licence notices
from the bundled entry point follow.
`;
      const source = await readFile(`${root}/lib/elk.bundled.js`, 'utf8');
      const comments = source.match(/\/\*[\s\S]*?\*\//g) ?? [];
      extra += comments
        .filter((comment) => /copyright/i.test(comment))
        .map((comment) => verbatim('Upstream source notice', comment))
        .join('\n');
    }
    for (const input of inputs.filter((input) =>
      input.startsWith(`${root}/`),
    )) {
      const source = await readFile(input, 'utf8');
      for (const match of source.matchAll(
        /node_modules\/\.pnpm\/([^/]+)\/node_modules\/([^\s]+)/g,
      )) {
        const key = match[1].split('_')[0];
        const notice = embedded[key];
        if (!notice)
          throw new Error(`Missing embedded dependency notice: ${key}`);
        usedEmbedded.add(key);
      }
    }
    sections.push(
      `## ${pkg.name} ${pkg.version}\n\nLicence metadata: ${pkg.license}.\n${extra}\n${texts.join('\n')}`,
    );
  }
  for (const key of [...usedEmbedded].sort()) {
    const notice = embedded[key];
    sections.push(
      `## ${key} (embedded in MCP SDK)\n\nOriginal distribution: ${notice.source}\n\n${verbatim('LICENSE', notice.text)}`,
    );
  }
  const document = await format(
    `# Third-party notices

Bordje's Apache-2.0 licence does not replace the licences below. These
notices cover packages present in its production extension, webview, layout CLI,
and MCP server bundles, including dependencies prebundled by the MCP SDK.
Licence and notice texts are reproduced verbatim from the pinned distributions.
Development-only tools and type declarations are not shipped.

Generated with \`npm run notices\`. Production packaging checks this file against
the current bundle inputs and installed licence texts; review and commit updates
when changing dependencies. Embedded SDK notices are maintained in
\`tools/third-party-embedded.json\` from the linked package archives.

${sections.join('\n\n')}`,
    { parser: 'markdown' },
  );
  if (write) {
    await writeFile('THIRD_PARTY_NOTICES.md', document);
  } else if ((await readFile('THIRD_PARTY_NOTICES.md', 'utf8')) !== document) {
    throw new Error(
      'Third-party notices are stale. Run npm run notices and review the diff.',
    );
  }
}

function verbatim(label, text) {
  // Some upstream Markdown licences contain fenced examples themselves.
  const longest = Math.max(
    0,
    ...[...text.matchAll(/`+/g)].map((m) => m[0].length),
  );
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `### ${label}\n\n${fence}text\n${text.trimEnd()}\n${fence}\n`;
}
