import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  ApiError,
  Client,
  formatCloudBytes,
  type BoardRole,
} from '../board/cloud';
import {
  applyOperation,
  createBoard,
  defaultVisual,
  parseBoard,
} from '../board/model';
import { CloudStore, contents } from '../host/cloud/store';
import { CloudFiles } from '../host/cloud/provider';
import { BoardDocument } from '../host/document';
import { nativeEdit } from './native';

suite('Cloud documents', () => {
  let root: string;
  let stores: CloudStore[];
  setup(async () => {
    root = await fs.mkdtemp(path.join(tmpdir(), 'bordje-cloud-'));
    stores = [];
  });
  teardown(async () => {
    for (const store of stores) store.dispose();
    await fs.rm(root, { recursive: true, force: true });
  });
  function fixture() {
    const id = randomUUID();
    const state = {
      online: true,
      revision: 'initial',
      role: 'owner' as BoardRole | 'revoked',
      board: applyOperation(createBoard(randomUUID(), 'Browser'), {
        type: 'addObject',
        node: {
          id: randomUUID(),
          text: 'Node',
          objectType: 'Data',
          file: 'source.ts',
        },
        visual: defaultVisual({ x: 0, y: 0 }),
      }),
      writes: [] as string[],
      delay: Promise.resolve(),
    };
    async function open(owner = 'alice', reload = () => {}) {
      const api = new Client(
        owner,
        () => {},
        () => {},
        async (url, options) => {
          assert.equal(options.headers['X-Bordje-Account'], owner);
          if (!state.online) throw new Error('Offline');
          const { method, body, headers } = options;
          assert.equal(url, '/v1/boards' + (method === 'POST' ? '' : '/' + id));
          await state.delay;
          if (state.role === 'revoked')
            return { status: 404, ok: false, json: async () => null };
          if (method === 'PUT' && state.role === 'viewer')
            return { status: 403, ok: false, json: async () => null };
          if (
            method === 'PUT' &&
            headers['If-Match'] !== JSON.stringify(state.revision)
          )
            return { status: 412, ok: false, json: async () => null };
          if (body) {
            state.writes.push(body);
            state.board = parseBoard(body);
            state.revision = randomUUID();
          }
          return {
            status: 200,
            ok: true,
            json: async () => ({
              board: state.board,
              boardId: id,
              revision: state.revision,
              role: state.role,
            }),
          };
        },
      );
      const store = new CloudStore(root, api, (_, changed) => {
        if (changed) reload();
      });
      stores.push(store);
      await store.restore();
      return store;
    }
    return { id, state, open };
  }
  test('offline recovery is account scoped and stale revisions require explicit reload', async () => {
    const { id, state, open } = fixture();
    const store = await open();
    const board = await store.open(id);
    state.online = false;
    await board.edit(contents({ ...state.board, name: 'Offline' }));
    await board.sync();
    assert.ok(board.pending);
    store.dispose();
    const other = await open('bob');
    assert.equal(other.boards.size, 0);
    const files = new CloudFiles(() => store);
    const uri = files.uri(id);
    assert.throws(() => new CloudFiles(() => other).entry(uri));
    files.events.dispose();
    const restored = await (await open()).open(id);
    assert.equal(restored.name, 'Offline');
    state.online = true;
    state.revision = 'different';
    await restored.sync();
    assert.equal(restored.status, 'Conflict');
    assert.equal(restored.name, 'Offline');
    assert.equal(state.writes.length, 0);
    await restored.sync(() => false, true);
    assert.equal(restored.name, 'Offline');
    await restored.sync(() => true, true);
    assert.equal(restored.name, 'Browser');
    assert.equal(restored.pending, false);
  });
  test('create, edit in flight, reconnect and reopen only transfer board data', async () => {
    const { id, state, open } = fixture();
    const file = path.join(root, 'source.ts');
    const secret = randomUUID();
    await fs.writeFile(file, secret);
    const store = await open();
    const board = await store.add(
      await store.api.snapshot('POST', '', contents(state.board)),
    );
    let finish!: () => void;
    state.delay = new Promise((resolve) => {
      finish = resolve;
    });
    await board.edit(contents({ ...state.board, name: 'First' }));
    const save = board.sync();
    await board.edit(contents({ ...state.board, name: 'Second' }));
    finish();
    await save;
    assert.ok(board.pending);
    await board.sync();
    assert.equal(state.board.name, 'Second');
    assert.equal(board.pending, false);
    assert.equal(state.writes.length, 3);
    for (const body of state.writes) {
      assert.ok(body.includes('source.ts'));
      assert.ok(!body.includes(secret));
    }
    assert.equal(await fs.readFile(file, 'utf8'), secret);
    store.dispose();
    assert.equal((await (await open()).open(id)).name, 'Second');
  });
  test('a late browser response cannot replace local edits or cross a sign-out', async () => {
    const { id, state, open } = fixture();
    const store = await open();
    const board = await store.open(id);
    let release!: () => void;
    state.delay = new Promise((resolve) => {
      release = resolve;
    });
    state.board = { ...state.board, name: 'Browser change' };
    state.revision = randomUUID();
    const refresh = board.sync();
    await board.edit(contents({ ...state.board, name: 'Keep me' }));
    release();
    await refresh;
    assert.equal(board.name, 'Keep me');
    assert.equal(board.pending, true);
    state.delay = new Promise((resolve) => {
      release = resolve;
    });
    const discard = board.sync(() => true, true);
    store.dispose();
    release();
    await discard;
    assert.equal((await (await open()).open(id)).name, 'Keep me');
  });
  test('damaged cache records stay isolated and cannot be overwritten', async () => {
    const { id, open } = fixture();
    const store = await open();
    await store.open(id);
    const [name] = await fs.readdir(store.directory);
    const file = path.join(store.directory, name);
    await fs.writeFile(file, 'partial');
    store.dispose();
    const recovered = await open();
    await assert.rejects(recovered.open(id), /unreadable/);
    assert.equal(await fs.readFile(file, 'utf8'), 'partial');
  });
  test('native virtual document saves, undoes and reloads a browser edit', async () => {
    const { id, state, open } = fixture();
    const store = await open('alice', () => files.refresh(board));
    const files = new CloudFiles(() => store, 'bordje-cloud-test');
    const board = await store.open(id);
    const registration = vscode.workspace.registerFileSystemProvider(
      'bordje-cloud-test',
      files,
    );
    try {
      const doc = await vscode.workspace.openTextDocument(files.uri(id));
      await vscode.window.showTextDocument(doc);
      const document = new BoardDocument(doc, () => true);
      await document.replace(doc.version, { ...state.board, name: 'Local' });
      assert.equal(board.name, 'Local');
      await nativeEdit(doc, 'undo');
      await doc.save();
      assert.equal(board.name, 'Browser');
      await board.sync();
      state.board = { ...state.board, name: 'Remote' };
      state.revision = randomUUID();
      await board.sync();
      for (let i = 0; i < 100 && !doc.getText().includes('Remote'); i++)
        await new Promise((resolve) => setTimeout(resolve, 50));
      assert.equal(parseBoard(doc.getText()).name, 'Remote');
    } finally {
      await vscode.commands.executeCommand(
        'workbench.action.closeActiveEditor',
      );
      registration.dispose();
      files.events.dispose();
    }
  });
  test('viewer access is read-only, session-bound and rechecked after revocation', async () => {
    const { id, state, open } = fixture();
    state.role = 'viewer';
    const viewerStore = await open('bob');
    const viewerFiles = new CloudFiles(() => viewerStore, 'bordje-cloud-role');
    const viewerBoard = await viewerStore.open(id);
    assert.equal(viewerBoard.readOnly, true);
    assert.equal(viewerBoard.status, 'View only');
    const stat = await viewerFiles.stat(viewerFiles.uri(id));
    assert.equal(stat.permissions, vscode.FilePermission.Readonly);
    await assert.rejects(
      viewerBoard.edit(contents({ ...state.board, name: 'Blocked edit' })),
      /view only/i,
    );
    assert.deepEqual(await fs.readdir(viewerStore.directory), []);
    await assert.rejects(
      viewerFiles.writeFile(viewerFiles.uri(id), Buffer.from(viewerBoard.text)),
      /view only/i,
    );
    assert.deepEqual(state.writes, []);
    state.role = 'revoked';
    await assert.rejects(
      viewerFiles.readFile(viewerFiles.uri(id)),
      vscode.FileSystemError,
    );
    assert.equal(viewerBoard.revoked, true);
    assert.equal(viewerStore.boards.has(id), false);
    await assert.rejects(
      viewerFiles.readFile(viewerFiles.uri(id)),
      /unavailable/,
    );
    const reopened = await open('bob');
    assert.equal(reopened.boards.size, 0);
    await assert.rejects(reopened.open(id), /unavailable/);
    viewerFiles.events.dispose();
  });
  test('share link client methods validate responses and remain compatible with legacy access payloads', async () => {
    const id = randomUUID();
    const linkId = randomUUID();
    const token = 'a'.repeat(43);
    const created = Date.now();
    const requests: { method: string; path: string; body?: string }[] = [];
    const api = new Client(
      'alice',
      () => {},
      () => {},
      async (url, options) => {
        requests.push({
          method: options.method,
          path: url,
          body: options.body,
        });
        if (options.method === 'GET' && url.endsWith('/access'))
          return {
            status: 200,
            ok: true,
            json: async () => ({
              blockRequests: false,
              members: [],
              requests: [],
            }),
          };
        if (options.method === 'POST' && url.endsWith('/links'))
          return {
            status: 201,
            ok: true,
            json: async () => ({
              link: { id: linkId, role: 'editor', created, token },
              access: {
                blockRequests: false,
                members: [],
                requests: [],
                links: [{ id: linkId, role: 'editor', created }],
              },
            }),
          };
        if (options.method === 'DELETE' && url.endsWith('/links/' + linkId))
          return {
            status: 200,
            ok: true,
            json: async () => ({
              blockRequests: false,
              members: [],
              requests: [],
              links: [],
            }),
          };
        if (options.method === 'POST' && url.endsWith('/share'))
          return {
            status: 200,
            ok: true,
            json: async () => ({ boardId: id, role: 'editor' }),
          };
        return { status: 404, ok: false, json: async () => null };
      },
    );
    const legacy = await api.access(id);
    assert.deepEqual(legacy.links, []);

    const made = await api.createShareLink(id, 'editor');
    assert.equal(made.link.id, linkId);
    assert.equal(made.link.token, token);
    assert.equal(made.link.role, 'editor');
    assert.equal(made.access.links.length, 1);

    const redeemed = await api.redeemShareLink(id, token);
    assert.deepEqual(redeemed, { boardId: id, role: 'editor' });

    const afterRevoke = await api.deleteShareLink(id, linkId);
    assert.deepEqual(afterRevoke.links, []);

    assert.deepEqual(requests[1], {
      method: 'POST',
      path: '/v1/boards/' + id + '/links',
      body: JSON.stringify({ role: 'editor' }),
    });
    assert.deepEqual(requests[2], {
      method: 'POST',
      path: '/v1/boards/' + id + '/share',
      body: JSON.stringify({ token }),
    });
    assert.deepEqual(requests[3], {
      method: 'DELETE',
      path: '/v1/boards/' + id + '/links/' + linkId,
      body: undefined,
    });
  });
  test('formatCloudBytes, server 413 details, usage refresh and quota recovery in CloudStore', async () => {
    assert.equal(formatCloudBytes(0), '0 B');
    assert.equal(formatCloudBytes(512), '512 B');
    assert.equal(formatCloudBytes(1536), '1.5 KiB');
    assert.equal(formatCloudBytes(10 * 1024 * 1024), '10 MiB');
    assert.equal(formatCloudBytes(100 * 1024 * 1024), '100 MiB');

    assert.equal(new ApiError(413).message, 'Cloud storage limit exceeded.');
    assert.equal(
      new ApiError(413, 'Cloud storage limit reached.').message,
      'Cloud storage limit reached.',
    );

    const id = randomUUID();
    const initial = createBoard(randomUUID(), 'Original');
    let revision = 'rev-1';
    let savedBoard = initial;
    let usageEvents = 0;
    let rejectQuota = false;
    const api = new Client(
      'alice',
      () => {},
      () => {
        usageEvents++;
      },
      async (_url, options) => {
        if (options.method === 'PUT' && rejectQuota) {
          return {
            status: 413,
            ok: false,
            json: async () => null,
            text: async () => 'Cloud storage limit reached.',
          };
        }
        if (options.body) {
          savedBoard = parseBoard(options.body);
          revision = randomUUID();
        }
        return {
          status: options.method === 'POST' ? 201 : 200,
          ok: true,
          json: async () => ({
            boardId: id,
            revision,
            role: 'owner',
            board: savedBoard,
          }),
        };
      },
    );
    const store = new CloudStore(root, api, () => {});
    stores.push(store);
    await store.restore();
    const board = await store.add(
      await api.snapshot('POST', '', contents(initial)),
    );
    assert.equal(usageEvents, 1);

    rejectQuota = true;
    await board.edit(contents({ ...initial, name: 'Too large' }));
    await board.sync();
    assert.equal(board.blocked, true);
    assert.equal(board.status, 'Cloud storage limit reached.');
    assert.equal(savedBoard.name, 'Original');
    assert.equal(board.name, 'Too large');

    // Explicit discard/reload restores the preserved remote version.
    await board.sync(() => true, true);
    assert.equal(board.blocked, false);
    assert.equal(board.pending, false);
    assert.equal(board.name, 'Original');

    // Successful replacement refreshes usage too.
    rejectQuota = false;
    await board.edit(contents({ ...initial, name: 'Updated' }));
    await board.sync();
    assert.equal(savedBoard.name, 'Updated');
    assert.equal(usageEvents, 2);
  });
});
