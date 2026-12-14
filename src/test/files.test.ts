import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { WorkspaceFiles } from '../host/files';

suite('Workspace file boundary', () => {
  let root: string;
  let outside: string;
  let files: WorkspaceFiles;
  setup(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-files-'));
    outside = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-outside-'));
    files = new WorkspaceFiles(root);
  });
  teardown(async () => {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  });
  test('creates parent directories and an empty file without overwriting', async () => {
    await files.create('src/app/main.ts');
    const target = await files.requireFile('src/app/main.ts');
    assert.equal(await fs.readFile(target, 'utf8'), '');
    await fs.writeFile(target, 'keep this');
    await assert.rejects(files.create('src/app/main.ts'), { code: 'EEXIST' });
    assert.equal(await fs.readFile(target, 'utf8'), 'keep this');
    assert.equal(files.relative(target), 'src/app/main.ts');
  });
  test('two concurrent creates cannot clobber each other', async () => {
    const results = await Promise.allSettled([
      files.create('race.ts', 'one'),
      files.create('race.ts', 'two'),
    ]);
    assert.equal(
      results.filter((result) => result.status === 'fulfilled').length,
      1,
    );
    assert.ok(
      ['one', 'two'].includes(
        await fs.readFile(path.join(root, 'race.ts'), 'utf8'),
      ),
    );
  });
  test('rejects traversal and linking directories; detects missing files', async () => {
    await assert.rejects(files.create('../outside.ts'));
    await fs.mkdir(path.join(root, 'folder'));
    await assert.rejects(files.requireFile('folder'), /regular file/);
    assert.equal(await files.missing('absent.ts'), true);
    await files.create('present.ts');
    assert.equal(await files.missing('present.ts'), false);
  });
  test('rejects symlink escapes for linking and creation', async function () {
    if (process.platform === 'win32') this.skip();
    await fs.writeFile(path.join(outside, 'existing.ts'), 'outside');
    await fs.symlink(outside, path.join(root, 'escape'));
    await assert.rejects(files.requireFile('escape/existing.ts'), /outside/);
    await assert.rejects(files.create('escape/nested/new.ts'), /outside/);
    await assert.rejects(fs.stat(path.join(outside, 'nested')), {
      code: 'ENOENT',
    });
    await fs.symlink(
      path.join(outside, 'absent.ts'),
      path.join(root, 'dangling.ts'),
    );
    await assert.rejects(files.create('dangling.ts'), /Dangling/);
  });
});
