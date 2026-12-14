import { extensionId } from './manifest';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { realpath } from 'node:fs/promises';
import * as vscode from 'vscode';
import { parse } from 'jsonc-parser';
import {
  connectionConfig,
  codexConfiguration,
  installMcpConfiguration,
  installCodexConfiguration,
  mergeMcpConfiguration,
} from '../host/ai/ai-connection';
import { WorkspaceFiles } from '../host/files';
import * as os from 'node:os';
import { BoardConnection } from '../mcp/connection';
import { refreshMcpLauncher } from '../host/ai/mcp-launcher';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { withCodexEnvironment } from './codex';
import { setupAiTools } from './ai-setup';
import {
  CodexSetupError,
  codexCommandFailure,
  codexExecutables,
  createCodexRunner,
} from '../host/ai/codex-cli';

type StdioConfig = { type?: string; command: string; args: string[] };
suite('AI client connections', () => {
  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('stable launcher follows upgrades after the previous extension is removed and preserves MCP arguments', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-upgrade-'));
    try {
      const oldServer = path.join(root, 'previous-extension.cjs');
      const newServer = path.join(root, 'current-extension.cjs');
      await fs.writeFile(oldServer, 'console.log("old");');
      await fs.writeFile(
        newServer,
        'console.log(JSON.stringify(process.argv.slice(2)));',
      );
      const launcher = await refreshMcpLauncher(root, oldServer);
      const run = promisify(execFile);
      assert.equal((await run('node', [launcher])).stdout.trim(), 'old');
      assert.equal(await refreshMcpLauncher(root, newServer), launcher);
      await fs.rm(oldServer);
      const args = [
        '--registry',
        "registry with ' quotes",
        '--workspace',
        root,
      ];
      assert.deepEqual(
        JSON.parse((await run('node', [launcher, ...args])).stdout),
        args,
      );
      assert.equal(await refreshMcpLauncher(root, newServer), launcher);
      assert.deepEqual(await fs.readdir(path.dirname(launcher)), [
        'bordje-mcp.cjs',
      ]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('client configurations preserve exact paths, share server identity, and provide manual Codex configuration', () => {
    const root = '/projects/Team\'s board \\ "demo"';
    const registry = '/storage/Bordje registry';
    const server = '/extensions/Bordje 1.0.0/dist/bordje-mcp.js';
    const expectedArgs = [server, '--registry', registry, '--workspace', root];
    const copilot = connectionConfig('GitHub Copilot', root, registry, server);
    assert.deepEqual(copilot.stdio, {
      type: 'stdio',
      command: 'node',
      args: expectedArgs,
    });
    for (const client of ['Claude Code', 'Cursor', 'Antigravity'] as const) {
      const config = connectionConfig(client, root, registry, server);
      assert.equal(config.name, copilot.name);
      assert.deepEqual(config.stdio.args, expectedArgs);
      assert.equal(config.key, 'mcpServers');
    }
    assert.equal(copilot.filename, '.vscode/mcp.json');
    assert.equal(
      connectionConfig('Claude Code', root, registry, server).filename,
      '.mcp.json',
    );
    assert.equal(
      connectionConfig('Cursor', root, registry, server).filename,
      '.cursor/mcp.json',
    );
    const antigravity = connectionConfig('Antigravity', root, registry, server);
    assert.equal(antigravity.filename, '.agents/mcp_config.json');
    assert.deepEqual(antigravity.stdio, {
      command: 'node',
      args: expectedArgs,
    });
    const codex = codexConfiguration(root, registry, server);
    assert.ok(codex.toml.startsWith(`[mcp_servers.${copilot.name}]`));
    assert.deepEqual(
      JSON.parse(codex.toml.match(/^args = (.+)$/m)![1]),
      expectedArgs,
    );
    assert.ok(codex.cli.startsWith(`codex mcp add ${copilot.name} -- node `));
    assert.ok(codex.cli.includes("'\\''"));
  });

  test('Codex registration uses exact arguments and verifies the saved configuration', async () => {
    const root = '/projects/Team\'s board "demo" $(touch nope)';
    const registry = '/storage/Bordje registry';
    const server = '/extensions/Bordje/mcp/server.cjs';
    const { name, stdio } = connectionConfig('Codex', root, registry, server);
    const calls: string[][] = [];
    await installCodexConfiguration(root, registry, server, async (args) => {
      calls.push(args);
      return JSON.stringify({ name, enabled: true, transport: stdio });
    });
    assert.deepEqual(calls, [
      ['mcp', 'add', name, '--', 'node', ...stdio.args],
      ['mcp', 'get', name, '--json'],
    ]);
  });

  test('Codex discovery honors an explicit executable, finds native IDE binaries, and retains PATH fallback', () => {
    for (const [platform, system] of [
      ['linux', 'linux'],
      ['darwin', 'macos'],
      ['win32', 'windows'],
    ] as const) {
      for (const [arch, architecture] of [
        ['x64', 'x86_64'],
        ['arm64', 'aarch64'],
      ]) {
        assert.deepEqual(
          codexExecutables(
            '/installed extension',
            '/custom codex',
            platform,
            arch,
          ),
          [
            '/custom codex',
            path.join(
              '/installed extension',
              'bin',
              `${system}-${architecture}`,
              platform === 'win32' ? 'codex.exe' : 'codex',
            ),
            'codex',
          ],
        );
      }
    }
    assert.deepEqual(codexExecutables(undefined, 'codex'), ['codex']);
    assert.deepEqual(
      codexExecutables('/extension', undefined, 'linux', 'unsupported'),
      ['codex'],
    );
  });

  test('Codex discovery recovers from unavailable executables and uses the same working executable for verification', async () => {
    const root = '/workspace with spaces';
    const registry = '/registry',
      server = '/server';
    const { name, stdio } = connectionConfig('Codex', root, registry, server);
    const calls: { executable: string; args: string[] }[] = [];
    const run = createCodexRunner(
      root,
      ['/unavailable codex', '/bundled codex', 'codex'],
      async (executable, args, cwd) => {
        assert.equal(cwd, root);
        calls.push({ executable, args });
        if (executable === '/unavailable codex')
          throw Object.assign(new Error('Missing'), { code: 'ENOENT' });
        return JSON.stringify({ name, enabled: true, transport: stdio });
      },
    );
    await installCodexConfiguration(root, registry, server, run);
    assert.deepEqual(
      calls.map((call) => [call.executable, call.args[1]]),
      [
        ['/unavailable codex', 'add'],
        ['/bundled codex', 'add'],
        ['/bundled codex', 'get'],
      ],
    );
    assert.equal(run.executable, '/bundled codex');
    assert.ok(
      codexConfiguration(root, registry, server, run.executable).cli.startsWith(
        "'/bundled codex' mcp add ",
      ),
    );
  });

  test('Codex diagnostics explain failures without dumping configuration or credential values', () => {
    for (const [failure, expected] of [
      [{ code: 'ENOENT' }, /not found/],
      [{ code: 'EACCES' }, /permissions/],
      [
        { code: 1, stderr: 'Error: Permission denied (os error 13)' },
        /permissions/,
      ],
      [{ killed: true, signal: 'SIGTERM' }, /timed out/],
      [
        { killed: true, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' },
        /too much output/,
      ],
      [{ code: 1, stderr: 'TOML parse error at line 7' }, /config.toml/],
      [{ code: 2, stderr: 'unexpected argument --json' }, /Update Codex/],
      [{ code: 3, stderr: 'unexpected failure' }, /verification.*exit 3/],
    ] as const) {
      const result = codexCommandFailure(failure, '/bundled codex', [
        'mcp',
        'get',
        'test',
        '--json',
      ]);
      assert.match(result.message, expected);
      assert.ok(result.details.includes('/bundled codex mcp get test'));
      assert.equal(result.executable, '/bundled codex');
    }
    const details = codexCommandFailure(
      {
        code: 1,
        stderr:
          '\u001b[31mTOML parse error\napi_key = "sensitive-key"\naccess_token: secret-token\n' +
          'x'.repeat(5000),
      },
      'codex',
      ['mcp', 'add', 'test'],
    ).details;
    assert.ok(details.includes('[redacted]'));
    assert.ok(!details.includes('sensitive-key'));
    assert.ok(!details.includes('secret-token'));
    assert.ok(!details.includes('\u001b'));
    assert.ok(details.length < 4200);
  });

  test('Codex discovery retains attempted paths on failure and does not retry a configuration error with another CLI', async () => {
    const attempted: string[] = [];
    const run = createCodexRunner(
      '/workspace',
      ['/missing', 'codex'],
      async (executable) => {
        attempted.push(executable);
        throw { code: 'ENOENT' };
      },
    );
    await assert.rejects(
      run(['mcp', 'add', 'test']),
      (error) =>
        error instanceof CodexSetupError &&
        error.details.includes('/missing') &&
        error.details.includes('codex'),
    );
    assert.deepEqual(attempted, ['/missing', 'codex']);
    attempted.length = 0;
    const invalid = createCodexRunner(
      '/workspace',
      ['/bundled', 'codex'],
      async (executable) => {
        attempted.push(executable);
        throw { code: 1, stderr: 'TOML parse error' };
      },
    );
    await assert.rejects(invalid(['mcp', 'add', 'test']), /config.toml/);
    assert.deepEqual(attempted, ['/bundled']);
  });

  test('Codex registration rejects command failures and unverified or disabled configurations', async () => {
    const root = '/project';
    const { name, stdio } = connectionConfig(
      'Codex',
      root,
      '/registry',
      '/server',
    );
    const valid = { name, enabled: true, transport: stdio };
    for (const output of [
      'not json',
      'null',
      '[]',
      '1',
      '"text"',
      '{}',
      JSON.stringify({ ...valid, name: 'another-server' }),
      JSON.stringify({ ...valid, enabled: false }),
      JSON.stringify({ ...valid, transport: null }),
      JSON.stringify({ ...valid, transport: { ...stdio, type: 'http' } }),
      JSON.stringify({ ...valid, transport: { ...stdio, command: 'other' } }),
      JSON.stringify({
        ...valid,
        transport: { ...stdio, args: ['/old-server'] },
      }),
    ]) {
      await assert.rejects(
        installCodexConfiguration(
          root,
          '/registry',
          '/server',
          async () => output,
        ),
      );
    }
    for (const failure of ['add', 'get']) {
      const calls: string[][] = [];
      await assert.rejects(
        installCodexConfiguration(
          root,
          '/registry',
          '/server',
          async (args) => {
            calls.push(args);
            if (args[1] === failure)
              throw new Error('CLI unavailable, timed out or failed');
            return '';
          },
        ),
        /CLI unavailable/,
      );
      assert.equal(calls.length, failure === 'add' ? 1 : 2);
    }
  });

  test('native Codex registers and verifies without codex on PATH', async function () {
    const filename = process.platform === 'win32' ? 'codex.exe' : 'codex';
    let executable: string | undefined;
    for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
      try {
        const candidate = await fs.realpath(path.join(directory, filename));
        const file = await fs.open(candidate);
        try {
          const header = Buffer.alloc(2);
          await file.read(header, 0, 2, 0);
          if (header.toString() !== '#!') executable = candidate;
        } finally {
          await file.close();
        }
        if (executable) break;
      } catch {
        // Try the next PATH entry.
      }
    }
    if (!executable) return this.skip();
    const binary = executable;
    await withCodexEnvironment(async (home) => {
      const run = createCodexRunner(home, [binary, 'codex']);
      process.env.PATH = home;
      await installCodexConfiguration(home, '/registry', '/server.cjs', run);
      assert.equal(run.executable, binary);
      const name = connectionConfig(
        'Codex',
        home,
        '/registry',
        '/server.cjs',
      ).name;
      const saved = JSON.parse(await run(['mcp', 'get', name, '--json']));
      assert.equal(saved.name, name);
      assert.equal(saved.enabled, true);
      assert.deepEqual(saved.transport.args, [
        '/server.cjs',
        '--registry',
        '/registry',
        '--workspace',
        home,
      ]);
    });
  });

  test('real Codex reports invalid configuration without replacing it', async function () {
    const run = promisify(execFile);
    await withCodexEnvironment(async (home) => {
      try {
        await run('codex', ['--version']);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return this.skip();
        throw error;
      }
      const configuration = path.join(home, 'config.toml');
      const invalid = 'model = [broken TOML\n';
      await fs.writeFile(configuration, invalid);
      await assert.rejects(
        installCodexConfiguration(home, '/registry', '/server.cjs'),
        (error) =>
          error instanceof CodexSetupError &&
          /config.toml/.test(error.message) &&
          /TOML|parse/i.test(error.details),
      );
      assert.equal(await fs.readFile(configuration, 'utf8'), invalid);
    });
  });

  test('Codex setup registers and verifies through the real CLI without changing the clipboard or active editor', async function () {
    const run = promisify(execFile);
    const clipboard = await vscode.env.clipboard.readText();
    try {
      await withCodexEnvironment(async (home) => {
        try {
          await run('codex', ['--version']);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            return this.skip();
          throw error;
        }
        const configuration = path.join(home, 'config.toml');
        const root = await realpath(
          vscode.workspace.workspaceFolders![0].uri.fsPath,
        );
        const { name } = connectionConfig('Codex', root, '', '');
        const existing =
          '# Keep unrelated settings\nmodel = "test-model"\n[mcp_servers.other]\ncommand = "other"\n' +
          `[mcp_servers.${name}]\ncommand = "old-node"\nargs = ["/old/server.cjs"]\n`;
        await fs.writeFile(configuration, existing);
        await vscode.env.clipboard.writeText('Keep this clipboard.');
        const document = await vscode.workspace.openTextDocument({
          content: 'Keep this editor open.',
        });
        await vscode.window.showTextDocument(document);
        // Repeating setup must update the same entry and keep unrelated settings.
        for (let attempt = 0; attempt < 2; attempt++) {
          await setupAiTools('Codex');
          assert.equal(vscode.window.activeTextEditor?.document, document);
          assert.equal(
            await vscode.env.clipboard.readText(),
            'Keep this clipboard.',
          );
          const saved = JSON.parse(
            (await run('codex', ['mcp', 'get', name, '--json'])).stdout,
          );
          assert.equal(saved.enabled, true);
          assert.equal(saved.transport.command, 'node');
          const args = saved.transport.args as string[];
          assert.equal(args[args.indexOf('--workspace') + 1], root);
          const connection = new BoardConnection(
            args[args.indexOf('--registry') + 1],
            root,
          );
          assert.ok(
            (
              (await connection.call('list_boards', {})) as {
                windows: unknown[];
              }
            ).windows.length > 0,
          );
          assert.ok((await fs.stat(args[0])).isFile());
          const text = await fs.readFile(configuration, 'utf8');
          assert.ok(text.includes('# Keep unrelated settings'));
          assert.ok(text.includes('model = "test-model"'));
          assert.ok(text.includes('[mcp_servers.other]'));
          assert.equal(text.split(`[mcp_servers.${name}]`).length, 2);
        }
      });
    } finally {
      await vscode.env.clipboard.writeText(clipboard);
    }
  });

  test('Codex setup falls back to copied configuration when the CLI is unavailable without opening instructions', async () => {
    const clipboard = await vscode.env.clipboard.readText();
    try {
      const document = await vscode.workspace.openTextDocument({
        content: 'Keep this editor open.',
      });
      await vscode.window.showTextDocument(document);
      await withCodexEnvironment(async () => {
        await setupAiTools('Codex');
      }, false);
      assert.equal(vscode.window.activeTextEditor?.document, document);
      const toml = await vscode.env.clipboard.readText();
      assert.match(toml, /^\[mcp_servers\.bordje-[a-f0-9]{12}\]/);
      const args = JSON.parse(toml.match(/^args = (.+)$/m)![1]) as string[];
      const root = await realpath(
        vscode.workspace.workspaceFolders![0].uri.fsPath,
      );
      assert.equal(args[args.indexOf('--workspace') + 1], root);
      const connection = new BoardConnection(
        args[args.indexOf('--registry') + 1],
        root,
      );
      assert.ok(
        ((await connection.call('list_boards', {})) as { windows: unknown[] })
          .windows.length > 0,
      );
    } finally {
      await vscode.env.clipboard.writeText(clipboard);
    }
  });

  test('semantic merge preserves comments, other servers, extra properties and is idempotent', () => {
    const before =
      '{\r\n  // keep this comment\r\n  "mcpServers": {"other": {"command": "other"}, "bordje-test": {"command": "old", "args": [], "env": {"TOKEN": "keep"}}},\r\n  "settings": true,\r\n}\r\n';
    const expected = {
      type: 'stdio',
      command: 'node',
      args: ['new', '--workspace', '/project'],
    };
    const after = mergeMcpConfiguration(
      before,
      'mcpServers',
      'bordje-test',
      expected,
    );
    assert.ok(after.includes('// keep this comment'));
    const parsed = parse(after) as {
      mcpServers: Record<string, Record<string, unknown>>;
      settings: boolean;
    };
    assert.deepEqual(parsed.mcpServers.other, { command: 'other' });
    assert.deepEqual(parsed.mcpServers['bordje-test'], {
      ...expected,
      env: { TOKEN: 'keep' },
    });
    assert.equal(parsed.settings, true);
    assert.equal(
      mergeMcpConfiguration(after, 'mcpServers', 'bordje-test', expected),
      after,
    );
    assert.deepEqual(
      JSON.parse(
        mergeMcpConfiguration(
          '{"settings": true}',
          'mcpServers',
          'new',
          expected,
        ),
      ),
      { settings: true, mcpServers: { new: expected } },
    );
    const reordered =
      '{"mcpServers":{"test":{"args":[],"command":"node","type":"stdio"}}}';
    assert.equal(
      mergeMcpConfiguration(reordered, 'mcpServers', 'test', {
        type: 'stdio',
        command: 'node',
        args: [],
      }),
      reordered,
    );
  });

  test('ambiguous or malformed configuration is rejected', () => {
    for (const text of [
      '',
      '[]',
      '{',
      '{"mcpServers":null}',
      '{"mcpServers":[]}',
      '{"mcpServers":{"test":false}}',
      '{"mcpServers":{},"mcpServers":{}}',
      '{"mcpServers":{"test":{},"test":{}}}',
    ]) {
      assert.throws(() =>
        mergeMcpConfiguration(text, 'mcpServers', 'test', { command: 'node' }),
      );
    }
  });

  test('installation creates once, refreshes paths, preserves other servers, and refuses dirty or invalid files', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-mcp-'));
    const files = new WorkspaceFiles(root);
    const target = path.join(root, '.mcp.json');
    try {
      await installMcpConfiguration(
        'Claude Code',
        files,
        '/registry',
        '/old/server',
      );
      const first = JSON.parse(await fs.readFile(target, 'utf8')) as {
        mcpServers: Record<string, unknown>;
      };
      first.mcpServers.other = { command: 'other' };
      await fs.writeFile(target, JSON.stringify(first));
      await installMcpConfiguration(
        'Claude Code',
        files,
        '/registry',
        '/new/server',
      );
      const after = await fs.readFile(target, 'utf8');
      const config = JSON.parse(after) as {
        mcpServers: Record<string, StdioConfig>;
      };
      assert.deepEqual(config.mcpServers.other, { command: 'other' });
      assert.equal(Object.keys(config.mcpServers).length, 2);
      assert.equal(
        Object.values(config.mcpServers).find(
          (value) => value.command === 'node',
        )!.args[0],
        '/new/server',
      );
      await installMcpConfiguration(
        'Claude Code',
        files,
        '/registry',
        '/new/server',
      );
      assert.equal(await fs.readFile(target, 'utf8'), after);
      const document = await vscode.workspace.openTextDocument(
        vscode.Uri.file(target),
      );
      const edit = new vscode.WorkspaceEdit();
      edit.insert(document.uri, new vscode.Position(0, 0), ' ');
      assert.ok(await vscode.workspace.applyEdit(edit));
      await assert.rejects(
        installMcpConfiguration('Claude Code', files, '/registry', '/server'),
        /Save or revert/,
      );
      assert.equal(await fs.readFile(target, 'utf8'), after);
      await vscode.window.showTextDocument(document);
      await vscode.commands.executeCommand('workbench.action.files.revert');
      // Open a fresh file for the malformed case to avoid external-change reload timing.
      await fs.mkdir(path.join(root, '.cursor'));
      await fs.writeFile(path.join(root, '.cursor/mcp.json'), '{invalid');
      await assert.rejects(
        installMcpConfiguration('Cursor', files, '/registry', '/server'),
        /valid JSON/,
      );
      assert.equal(
        await fs.readFile(path.join(root, '.cursor/mcp.json'), 'utf8'),
        '{invalid',
      );
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  test('cancelling AI setup leaves the workspace and clipboard unchanged', async () => {
    await vscode.extensions.getExtension(extensionId)!.activate();
    const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const before = await fs.readdir(root, { recursive: true });
    const clipboard = await vscode.env.clipboard.readText();
    await setupAiTools();
    assert.deepEqual(await fs.readdir(root, { recursive: true }), before);
    assert.equal(await vscode.env.clipboard.readText(), clipboard);
  });

  test('Continue picker selection installs skills and its rule without configuring MCP', async () => {
    const root = vscode.workspace.workspaceFolders![0].uri.fsPath;
    const filenames = [
      '.vscode/mcp.json',
      '.mcp.json',
      '.cursor/mcp.json',
      '.agents/mcp_config.json',
    ];
    const read = async (name: string) =>
      fs
        .readFile(path.join(root, name), 'utf8')
        .catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return undefined;
          throw error;
        });
    const before = await Promise.all(filenames.map(read));
    await setupAiTools('Continue');
    assert.deepEqual(await Promise.all(filenames.map(read)), before);
    for (const skill of [
      'bordje-connect',
      'bordje-edit-board',
      'bordje-create-types',
    ]) {
      assert.match(
        (await read(`.continue/skills/${skill}/SKILL.md`)) ?? '',
        new RegExp(`name: ${skill}`),
      );
    }
    assert.match(
      (await read('.continue/rules/bordje.md')) ?? '',
      /alwaysApply: true/,
    );
  });

  for (const { client, directory, key } of [
    {
      client: 'GitHub Copilot',
      directory: '.github/skills',
      key: 'servers',
    },
    {
      client: 'Cursor',
      directory: '.cursor/skills',
      key: 'mcpServers',
    },
    {
      client: 'Antigravity',
      directory: '.agents/skills',
      key: 'mcpServers',
    },
    {
      client: 'Claude Code',
      directory: '.claude/skills',
      key: 'mcpServers',
    },
  ] as const) {
    test(`${client} setup installs skills, merges MCP configuration, and connects to the live extension host`, async () => {
      const extension = vscode.extensions.getExtension(extensionId)!;
      await extension.activate();
      const root = await realpath(
        vscode.workspace.workspaceFolders![0].uri.fsPath,
      );
      const filenames = [
        '.vscode/mcp.json',
        '.mcp.json',
        '.cursor/mcp.json',
        '.agents/mcp_config.json',
      ].map((name) => path.join(root, name));
      const read = async (filename: string): Promise<string | undefined> => {
        try {
          return await fs.readFile(filename, 'utf8');
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            return undefined;
          throw error;
        }
      };
      const before = await Promise.all(filenames.map(read));
      const document = await vscode.workspace.openTextDocument({
        content: 'Keep this editor open.',
      });
      await vscode.window.showTextDocument(document);
      await setupAiTools(client);
      assert.equal(vscode.window.activeTextEditor?.document, document);
      const selected =
        client === 'GitHub Copilot'
          ? 0
          : client === 'Cursor'
            ? 2
            : client === 'Antigravity'
              ? 3
              : 1;
      const after = await Promise.all(filenames.map(read));
      after.forEach((text, index) => {
        if (index !== selected) assert.equal(text, before[index]);
      });
      const saved = JSON.parse(after[selected]!) as Record<
        string,
        Record<string, StdioConfig>
      >;
      const entries = Object.entries(saved[key]).filter(([name]) =>
        /^bordje-[a-f0-9]{12}$/.test(name),
      );
      assert.equal(entries.length, 1);
      const [name, config] = entries[0];
      assert.equal(
        name,
        connectionConfig(client, root, '/registry', '/server').name,
      );
      await setupAiTools(client);
      assert.equal(await read(filenames[selected]), after[selected]);
      for (const skill of [
        'bordje-edit-board',
        'bordje-create-types',
        'bordje-connect',
      ]) {
        assert.match(
          await fs.readFile(
            path.join(root, directory, skill, 'SKILL.md'),
            'utf8',
          ),
          new RegExp(`name: ${skill}`),
        );
      }
      assert.equal(config.command, 'node');
      assert.equal(config.type, client === 'Antigravity' ? undefined : 'stdio');
      assert.equal(
        config.args[0],
        path.join(
          path.dirname(config.args[config.args.indexOf('--registry') + 1]),
          'mcp',
          'bordje-mcp.cjs',
        ),
      );
      assert.ok(
        (await fs.readFile(config.args[0], 'utf8')).includes(
          JSON.stringify(
            vscode.Uri.joinPath(extension.extensionUri, 'dist', 'bordje-mcp.js')
              .fsPath,
          ),
        ),
      );
      assert.equal(config.args[config.args.indexOf('--workspace') + 1], root);
      const registry = config.args[config.args.indexOf('--registry') + 1];
      const connection = new BoardConnection(registry, root);
      const result = (await connection.call('list_boards', {})) as {
        windows: { windowId: string }[];
      };
      assert.ok(result.windows.length > 0);
    });
  }
});
