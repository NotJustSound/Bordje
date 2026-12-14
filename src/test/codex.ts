import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

/** Connection commands must never write to the developer's Codex configuration. */
export async function withCodexEnvironment<T>(
  work: (home: string) => Promise<T>,
  available = true,
): Promise<T> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-codex-'));
  const original = {
    CODEX_HOME: process.env.CODEX_HOME,
    PATH: process.env.PATH,
  };
  try {
    process.env.CODEX_HOME = directory;
    if (!available) process.env.PATH = directory;
    return await work(directory);
  } finally {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await fs.rm(directory, { recursive: true, force: true });
  }
}
