import { build } from 'esbuild';
import { Buffer } from 'node:buffer';
import { mkdir, writeFile } from 'node:fs/promises';

const bundle = await build({
  entryPoints: ['tests/browser/performance-boards.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const { workloads, performanceBoard } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);
const directory = 'test-results/performance-boards';
await mkdir(directory, { recursive: true });
for (const workload of workloads) {
  const path = `${directory}/${workload.name}.bordje.json`;
  await writeFile(
    path,
    `${JSON.stringify(performanceBoard(workload), null, 2)}\n`,
  );
  process.stdout.write(
    `${path}: ${workload.objects} objects, ${workload.connections} connections\n`,
  );
}
