import { main } from './server';
void main().catch(() => {
  process.stderr.write(
    'Bordje MCP could not start. Check --registry and --workspace.\n',
  );
  process.exitCode = 1;
});
