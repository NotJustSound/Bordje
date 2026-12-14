import { extensionId } from './manifest';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { LocalBridge, type BridgeRecord } from '../host/ai/bridge';
import { BoardConnection } from '../mcp/connection';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import * as vscode from 'vscode';
import { AiToolError } from '../board/ai/errors';

suite('Codex local bridge', () => {
  let root: string;
  let registry: string;
  let bridges: LocalBridge[];
  setup(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'bordje-bridge-'));
    registry = path.join(root, 'registry');
    bridges = [];
  });
  teardown(async () => {
    for (const bridge of bridges) bridge.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });
  const start = async (
    directory: string,
    roots: string[],
    dispatch: ConstructorParameters<typeof LocalBridge>[1],
  ) => {
    const bridge = new LocalBridge(directory, dispatch);
    bridges.push(bridge);
    await bridge.start(roots);
    return bridge;
  };
  test('discovers multiple windows, routes exact handles, and ignores stale/wrong-workspace records', async () => {
    const a = await start(registry, [root], async (_root, tool) =>
      tool === 'list_boards'
        ? { boards: [{ boardHandle: `${a.id}:one`, name: 'One' }] }
        : { name: 'One', unsaved: true },
    );
    const b = await start(registry, [root], async (_root, tool) =>
      tool === 'list_boards'
        ? { boards: [{ boardHandle: `${b.id}:two`, name: 'Two' }] }
        : { name: 'Two' },
    );
    const client = new BoardConnection(registry, root);
    const listed = (await client.call('list_boards', {})) as {
      boards: unknown[];
    };
    assert.equal(listed.boards.length, 2);
    assert.deepEqual(
      await client.call('read_board', { boardHandle: `${a.id}:one` }),
      { name: 'One', unsaved: true },
    );
    assert.deepEqual(
      await client.call('read_board', { boardHandle: `${b.id}:two` }),
      { name: 'Two' },
    );
    await fs.writeFile(
      path.join(registry, 'dead.json'),
      JSON.stringify({
        id: 'dead',
        port: 1,
        token: 'a'.repeat(64),
        roots: [root],
      }),
      { mode: 0o600 },
    );
    assert.equal(
      ((await client.call('list_boards', {})) as { boards: unknown[] }).boards
        .length,
      2,
    );
    await assert.rejects(
      client.call('read_board', { boardHandle: 'unknown:one' }),
      /Open Bordje/,
    );
    const other = await fs.mkdtemp(path.join(root, 'other'));
    await assert.rejects(
      new BoardConnection(registry, other).call('list_boards', {}),
      /Open Bordje/,
    );
  });
  test('requires authentication, rejects browser origins, and cleans up on shutdown', async () => {
    let count = 0;
    const bridge = await start(registry, [root], async () => {
      count++;
      return {};
    });
    const filename = path.join(registry, `${bridge.id}.json`);
    const r = JSON.parse(await fs.readFile(filename, 'utf8')) as BridgeRecord;
    if (process.platform !== 'win32') {
      assert.equal((await fs.stat(filename)).mode & 0o777, 0o600);
      assert.equal((await fs.stat(registry)).mode & 0o777, 0o700);
    }
    const endpoint = `http://127.0.0.1:${r.port}/rpc`;
    const body = JSON.stringify({
      workspace: root,
      tool: 'list_boards',
      args: {},
    });
    assert.equal((await fetch(endpoint, { method: 'POST', body })).status, 403);
    assert.equal(
      (
        await fetch(endpoint, {
          method: 'POST',
          body,
          headers: {
            Authorization: `Bearer ${r.token}`,
            Origin: 'http://malicious.test',
          },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(endpoint, {
          method: 'POST',
          body,
          headers: { Authorization: `Bearer ${r.token}` },
        })
      ).status,
      200,
    );
    assert.equal(count, 1);
    bridge.dispose();
    await assert.rejects(
      new BoardConnection(registry, root).call('list_boards', {}),
      /Open Bordje/,
    );
  });
  test('packaged MCP server initializes, exposes direct editing and targeted spatial tools, and calls the live bridge over stdio', async () => {
    const bridge = await start(registry, [root], async (_root, tool, args) =>
      tool === 'list_boards'
        ? { boards: [{ boardHandle: `${bridge.id}:board`, name: 'Planning' }] }
        : tool === 'view_board'
          ? { data: 'iVBORw0KGgo=', width: 1, height: 1, mimeType: 'image/png' }
          : (() => {
              if (tool === 'apply_edits')
                throw new AiToolError(
                  'object_overlap',
                  'Objects overlap.',
                  'Move the first object.',
                  { object: 'n1', blocker: 'n2' },
                );
              return { tool, args, unsavedComment: 'Current goal' };
            })(),
    );
    const script = vscode.Uri.joinPath(
      vscode.extensions.getExtension(extensionId)!.extensionUri,
      'dist',
      'bordje-mcp.js',
    ).fsPath;
    const child = spawn(
      'node',
      [script, '--registry', registry, '--workspace', root],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const lines = createInterface({ input: child.stdout });
    const pending = new Map<
      number,
      (response: Record<string, unknown>) => void
    >();
    let counter = 0;
    lines.on('line', (line) => {
      const message = JSON.parse(line) as Record<string, unknown>;
      if (typeof message.id === 'number') pending.get(message.id)?.(message);
    });
    const request = (method: string, params: unknown = {}) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const id = ++counter;
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error('Packaged MCP request timed out.'));
        }, 8000);
        pending.set(id, (response) => {
          pending.delete(id);
          clearTimeout(timeout);
          resolve(response);
        });
        child.stdin.write(
          JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n',
        );
      });
    try {
      const initialized = await request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'bordje-tests', version: '1.0' },
      });
      assert.ok(initialized.result);
      child.stdin.write(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'notifications/initialized',
        }) + '\n',
      );
      const listed = await request('tools/list');
      const tools = (listed.result as { tools: { name: string }[] }).tools;
      assert.deepEqual(tools.map((t) => t.name).sort(), [
        'apply_edits',
        'create_empty_board',
        'inspect_placement',
        'list_boards',
        'read_board',
        'read_board_section',
        'read_legend',
        'replace_legend',
        'view_board',
      ]);
      const called = await request('tools/call', {
        name: 'list_boards',
        arguments: {},
      });
      const result = called.result as { content: { text: string }[] };
      assert.equal(
        JSON.parse(result.content[0].text).boards[0].boardHandle,
        `${bridge.id}:board`,
      );
      const image = await request('tools/call', {
        name: 'view_board',
        arguments: {
          boardHandle: `${bridge.id}:board`,
          revision: 1,
          legendRevision: 'legend',
          bounds: { x: 0, y: 0, width: 10, height: 10 },
        },
      });
      const imageContent = (
        image.result as {
          content: { type: string; text?: string; data?: string }[];
        }
      ).content;
      const textContent = imageContent.find(
        (content) => content.type === 'text',
      );
      const imageBlock = imageContent.find(
        (content) => content.type === 'image',
      );
      assert.ok(textContent?.text);
      assert.equal(imageBlock?.data, 'iVBORw0KGgo=');
      assert.equal('data' in JSON.parse(textContent.text), false);
      const read = await request('tools/call', {
        name: 'read_board',
        arguments: { boardHandle: `${bridge.id}:board` },
      });
      assert.match(JSON.stringify(read.result), /Current goal/);
      for (const [name, arguments_] of [
        ['create_empty_board', { location: '.', name: 'Fresh' }],
        ['read_legend', { boardHandle: `${bridge.id}:board` }],
        [
          'replace_legend',
          {
            boardHandle: `${bridge.id}:board`,
            revision: 1,
            legendRevision: 'legend',
            catalog: { schemaVersion: 1, types: [], custom: true },
          },
        ],
      ] as const) {
        const response = await request('tools/call', {
          name,
          arguments: arguments_,
        });
        assert.match(JSON.stringify(response.result), new RegExp(name));
        assert.equal(
          (response.result as { isError?: boolean }).isError,
          undefined,
        );
      }
      const rejected = await request('tools/call', {
        name: 'apply_edits',
        arguments: {
          boardHandle: `${bridge.id}:board`,
          revision: 1,
          legendRevision: 'legend',
          explanation: 'Move',
          edits: [
            { type: 'updateObject', id: 'n1', changes: { text: 'Changed' } },
          ],
        },
      });
      const failure = JSON.parse(
        (rejected.result as { content: { text: string }[] }).content[0].text,
      );
      assert.equal(failure.code, 'object_overlap');
      assert.deepEqual(failure.details, { object: 'n1', blocker: 'n2' });
      const invalid = await request('tools/call', {
        name: 'apply_edits',
        arguments: {
          boardHandle: `${bridge.id}:board`,
          edits: [{ type: 'setFile' }],
        },
      });
      assert.ok(
        invalid.error || (invalid.result as { isError?: boolean }).isError,
      );
    } finally {
      lines.close();
      child.stdin.end();
      child.kill();
    }
  });
  test('creates in one live window only and never retries a failed mutation in another', async () => {
    const created: string[] = [];
    const dispatch =
      (id: () => string) => async (_root: string, tool: string) => {
        if (tool === 'list_boards') return { boards: [] };
        created.push(id());
        throw new AiToolError(
          'board_exists',
          'File exists.',
          'Choose another name.',
        );
      };
    const a = await start(
      registry,
      [root],
      dispatch(() => a.id),
    );
    const b = await start(
      registry,
      [root],
      dispatch(() => b.id),
    );
    const client = new BoardConnection(registry, root);
    const listed = (await client.call('list_boards', {})) as {
      windows: { windowId: string }[];
    };
    assert.equal(listed.windows.length, 2);
    await assert.rejects(
      client.call('create_empty_board', { location: '.', name: 'New' }),
      (error) =>
        error instanceof AiToolError && error.code === 'ambiguous_window',
    );
    assert.deepEqual(created, []);
    await assert.rejects(
      client.call('create_empty_board', {
        location: '.',
        name: 'New',
        windowId: b.id,
      }),
      (error) => error instanceof AiToolError && error.code === 'board_exists',
    );
    assert.deepEqual(created, [b.id]);
    a.dispose();
    await assert.rejects(
      client.call('create_empty_board', { location: '.', name: 'New' }),
      /File exists/,
    );
    assert.deepEqual(created, [b.id, b.id]);
  });
});
