import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createBoard, parseBoard, invariant } from '../../board/model';
import { emptyCatalog } from '../../board/legend/types';
import { viewType, type BoardEditor } from '../editor';
import { isBoardRole, type BoardRole } from '../../board/cloud';
import { CloudStore, contents, type CloudBoard } from './store';
import { CloudFiles, scheme, documentFor } from './provider';
import { connect, exchange, logout, origin, type Session } from './api';

const secret = 'bordje.cloud.session';
function tabUri(tab?: vscode.Tab) {
  const input = tab?.input;
  return input instanceof vscode.TabInputCustom ||
    input instanceof vscode.TabInputText
    ? input.uri
    : undefined;
}
function active() {
  return tabUri(vscode.window.tabGroups.activeTabGroup.activeTab);
}
function showError(error: unknown) {
  void vscode.window.showErrorMessage(
    'Bordje: ' +
      (error instanceof Error ? error.message : 'Cloud request failed.'),
  );
}
export async function registerCloud(
  context: vscode.ExtensionContext,
  editor: BoardEditor,
) {
  const subscriptions = context.subscriptions;
  const changed = new vscode.EventEmitter<void>();
  const status = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    10,
  );
  status.command = 'bordje.syncCloud';
  let store: CloudStore | undefined;
  let user: Session | undefined;
  let listing = new Map<string, { name: string; role: BoardRole }>();
  const files = new CloudFiles(() => store);
  editor.cloudReadOnly = (uri) => {
    if (!store || !uri.path.startsWith('/' + store.owner + '/')) return true;
    return store.boards.get(files.entry(uri).id)?.readOnly ?? true;
  };
  editor.cloudBoard = (uri) => {
    if (
      uri.scheme !== scheme ||
      !store ||
      !uri.path.startsWith('/' + store.owner + '/')
    )
      return;
    return store.boards.get(files.entry(uri).id);
  };
  function update() {
    const uri = active();
    status.hide();
    if (
      store &&
      uri?.scheme === scheme &&
      uri.path.startsWith('/' + store.owner + '/')
    ) {
      const board = store.boards.get(files.entry(uri).id);
      if (board) {
        status.text = '$(cloud) ' + board.name + ' · ' + board.status;
        status.tooltip = 'Sync now or resolve conflicting edits';
        status.show();
      }
    }
    changed.fire();
  }
  function cloudTabs() {
    return vscode.window.tabGroups.all
      .flatMap((group) => group.tabs)
      .filter((tab) => tabUri(tab)?.scheme === scheme);
  }
  let loading = Promise.resolve();
  function load() {
    const next = loading.then(restore);
    loading = next.catch(() => {});
    return next;
  }
  async function restore() {
    const raw = await context.secrets.get(secret);
    const next: Session | undefined = raw ? JSON.parse(raw) : undefined;
    if (next?.token === user?.token && (!next || store)) return;
    if (user && user.id !== next?.id) {
      const tabs = cloudTabs();
      if (tabs.length) await vscode.window.tabGroups.close(tabs);
    }
    store?.dispose();
    store = undefined;
    listing.clear();
    user = next;
    update();
    if (next) {
      let expired = false;
      const api = connect(next, () => {
        if (expired) return;
        expired = true;
        void vscode.window.showWarningMessage(
          'Bordje session expired. Sign in again to sync cached edits.',
        );
      });
      const candidate = new CloudStore(
        (context.storageUri ?? context.globalStorageUri).fsPath,
        api,
        (board, reload) => {
          if (board.revoked) {
            listing.delete(board.id);
            const uri = files.uri(board.id).toString();
            const tabs = cloudTabs().filter(
              (tab) => tabUri(tab)?.toString() === uri,
            );
            if (tabs.length) void vscode.window.tabGroups.close(tabs);
            update();
            return;
          }
          if (reload) {
            files.refresh(board);
            editor.refreshCloud(files.uri(board.id));
          }
          listing.set(board.id, { name: board.name, role: board.role });
          update();
        },
        (id, peers, notice) => {
          if (store === candidate)
            editor.presence(files.uri(id), peers, notice);
        },
      );
      if (await candidate.restore())
        void vscode.window.showWarningMessage(
          'Bordje could not read some recovery records. They were left untouched in ' +
            candidate.directory,
        );

      store = candidate;
      for (const board of store.boards.values())
        listing.set(board.id, { name: board.name, role: board.role });
      update();
      poll();
    }
  }
  function requireStore() {
    invariant(store, 'Run Bordje: Sign In first.');
    return store;
  }
  function sync(board: CloudBoard, discard = false) {
    const uri = files.uri(board.id);
    const doc = documentFor(uri);
    const version = doc?.version;
    return board.sync(
      () => !documentFor(uri)?.isDirty && documentFor(uri)?.version === version,
      discard,
    );
  }
  function poll() {
    if (!store) return;
    const uri = active();
    const openTabs = new Set(cloudTabs().map((tab) => tabUri(tab)?.toString()));
    for (const board of store.boards.values()) {
      if (board.blocked) continue;
      const key = files.uri(board.id).toString();
      if (
        board.pending ||
        uri?.toString() === key ||
        (board.readOnly && openTabs.has(key))
      )
        void sync(board);
    }
  }
  async function list() {
    const current = requireStore();
    const result = await current.api.request();
    invariant(Array.isArray(result), 'Invalid cloud board list.');
    const rows = new Map<string, { name: string; role: BoardRole }>();
    for (const item of result) {
      invariant(
        typeof item.boardId === 'string' &&
          /^[\w-]+$/.test(item.boardId) &&
          typeof item.name === 'string' &&
          (item.role === undefined || isBoardRole(item.role)),
        'Invalid board.',
      );
      rows.set(item.boardId, {
        name: item.name,
        role: item.role ?? 'owner',
      });
    }
    for (const board of current.boards.values()) {
      if (board.role !== 'owner') {
        if (store === current && !rows.has(board.id)) board.revoke();
      } else if (board.pending || !rows.has(board.id)) {
        rows.set(board.id, { name: board.name, role: board.role });
      }
    }
    if (store === current) {
      listing = rows;
      update();
    }
  }
  async function open(id: string) {
    const current = requireStore();
    const cached = current.boards.get(id);
    const board = await current.open(id);
    if (store !== current) return;
    if (cached && cached.role !== 'owner') {
      await sync(board);
      if (store !== current || board.revoked) return;
      invariant(
        board.accessConfirmed,
        'Could not verify access to this board.',
      );
    }
    const uri = files.uri(id);
    await vscode.commands.executeCommand('vscode.openWith', uri, viewType, {
      preview: false,
    });
    if (store === current && !board.readOnly) await sync(board);
  }
  async function create(copy: boolean) {
    const current = requireStore();
    const uri = active();
    const source = uri && documentFor(uri);
    if (copy) {
      invariant(
        source && uri?.path.endsWith('.bordje.json'),
        'Open a board first.',
      );
      if (uri.scheme === scheme) files.entry(uri);
    }
    const board =
      copy && source
        ? parseBoard(source.getText())
        : { ...createBoard(randomUUID(), 'Untitled'), legend: emptyCatalog() };
    const name = (
      await vscode.window.showInputBox({
        title: copy ? 'Save independent copy to cloud' : 'New cloud board',
        value: board.name,
        prompt:
          'Includes board data and link paths. Linked files stay on this device.',
      })
    )?.trim();
    if (!name || current !== store) return;
    const snapshot = await current.api.snapshot(
      'POST',
      '',
      JSON.stringify({ ...board, name }),
    );
    await current.add(snapshot);
    if (current !== store) return;
    listing.set(snapshot.boardId, {
      name,
      role: snapshot.role ?? 'owner',
    });
    update();
    await open(snapshot.boardId);
  }
  async function saveLocal() {
    const uri = active();
    invariant(uri?.scheme === scheme, 'Open a cloud board first.');
    const current = files.entry(uri).store;
    const text = contents(parseBoard(documentFor(uri)!.getText()));
    const target = await vscode.window.showSaveDialog({
      title: 'Save independent local copy',
      filters: { Bordje: ['bordje.json'] },
    });
    if (!target || current !== store) return;
    invariant(
      target.scheme === 'file' && target.path.endsWith('.bordje.json'),
      'Choose a new local .bordje.json file.',
    );
    await writeFile(target.fsPath, text, { flag: 'wx' });
  }
  async function syncNow() {
    const uri = active();
    if (uri?.scheme !== scheme) return list();
    const board = await files.resolve(uri);
    invariant(
      !documentFor(uri)?.isDirty,
      'Save the document before synchronizing.',
    );
    const version = documentFor(uri)?.version;
    await sync(board);
    if (!board.pending || uri.toString() !== active()?.toString()) return;
    const choice = await vscode.window.showWarningMessage(
      'Cloud edits are pending. ' + board.status,
      'Save Local Copy',
      'Save Copy to Cloud',
      'Reload Remote',
    );
    if (uri.toString() !== active()?.toString()) return;
    if (choice === 'Save Local Copy') return saveLocal();
    if (choice === 'Save Copy to Cloud') return create(true);
    if (
      choice === 'Reload Remote' &&
      (await vscode.window.showWarningMessage(
        'Discard pending edits and reload the remote board?',
        { modal: true },
        'Discard',
      )) === 'Discard' &&
      uri.toString() === active()?.toString() &&
      documentFor(uri)?.version === version
    )
      await sync(board, true);
  }
  async function signIn() {
    await vscode.env.openExternal(vscode.Uri.parse(origin + '/v1/pair'));
    const code = await vscode.window.showInputBox({
      title: 'Bordje: Sign In',
      prompt: 'Paste the one-time code from bordje.dev',
      password: true,
      ignoreFocusOut: true,
    });
    if (!code) return;
    const next = await exchange(code.trim());
    if (user && next.id !== user.id) {
      await logout(next);
      throw new Error('Sign out before switching accounts.');
    }
    if (
      (await vscode.window.showInformationMessage(
        'Connect VS Code to the cloud boards of ' + next.login + '?',
        { modal: true },
        'Connect',
      )) !== 'Connect'
    ) {
      await logout(next);
      return;
    }
    await context.secrets.store(secret, JSON.stringify(next));
    await load();
    await list();
  }
  async function signOut() {
    const previous = user;
    if (!previous) return;
    const tabs = cloudTabs();
    if (tabs.length && !(await vscode.window.tabGroups.close(tabs))) return;
    await context.secrets.delete(secret);
    await load();
    try {
      await logout(previous);
    } catch {
      void vscode.window.showWarningMessage(
        'Signed out locally. The server session could not be revoked.',
      );
    }
  }
  const actions: Record<string, () => Promise<void>> = {
    signIn,
    signOut,
    newCloudBoard: () => create(false),
    saveCopyToCloud: () => create(true),
    saveLocalCopy: saveLocal,
    syncCloud: syncNow,
    refreshCloud: list,
    openCloudBoard: async () => {
      const current = requireStore();
      try {
        await list();
      } catch (error) {
        if (!listing.size) throw error;
      }
      const choice = await vscode.window.showQuickPick(
        [...listing].map(([id, entry]) => ({
          id,
          label: entry.name,
          description:
            entry.role === 'viewer'
              ? 'View only'
              : entry.role === 'editor'
                ? 'Can edit'
                : undefined,
        })),
      );
      if (choice && store === current) await open(choice.id);
    },
  };
  for (const [name, action] of Object.entries(actions))
    subscriptions.push(
      vscode.commands.registerCommand('bordje.' + name, () =>
        action().catch(showError),
      ),
    );
  const tree = vscode.window.createTreeView('bordje.cloud', {
    treeDataProvider: {
      onDidChangeTreeData: changed.event,
      getChildren: () => {
        const items: vscode.TreeItem[] = [];
        function action(label: string, name: string) {
          const item = new vscode.TreeItem(label);
          item.command = { command: 'bordje.' + name, title: label };
          items.push(item);
        }
        if (!store) action('Sign In', 'signIn');
        else {
          for (const [id, entry] of listing) {
            const item = new vscode.TreeItem(entry.name);
            const cachedStatus = store.boards.get(id)?.status;
            item.description =
              cachedStatus ??
              (entry.role === 'viewer'
                ? 'View only'
                : entry.role === 'editor'
                  ? 'Can edit'
                  : undefined);
            item.iconPath = new vscode.ThemeIcon('cloud');
            item.command = {
              command: 'bordje.openCloudItem',
              title: 'Open',
              arguments: [store.owner, id],
            };
            items.push(item);
          }
          action('New Cloud Board', 'newCloudBoard');
          action('Sign Out · ' + user?.login, 'signOut');
        }
        return items;
      },
      getTreeItem: (item: vscode.TreeItem) => item,
    },
  });
  const interval = setInterval(poll, 30000);
  subscriptions.push(
    tree,
    status,
    changed,
    files.events,
    vscode.commands.registerCommand(
      'bordje.openCloudItem',
      (owner: string, id: string) => {
        if (owner === store?.owner && listing.has(id))
          return open(id).catch(showError);
        return undefined;
      },
    ),
    vscode.workspace.registerFileSystemProvider(scheme, files, {
      isCaseSensitive: true,
    }),
    vscode.window.tabGroups.onDidChangeTabs(update),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (
        doc.uri.scheme !== scheme ||
        !store ||
        !doc.uri.path.startsWith('/' + store.owner + '/')
      )
        return;
      const board = store.boards.get(files.entry(doc.uri).id);
      if (board && !board.readOnly) void sync(board);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      const board = editor.cloudBoard?.(doc.uri);
      if (!board || board.pending) return;
      board.stop();
      if (board.role !== 'owner') store?.boards.delete(board.id);
    }),
    tree.onDidChangeVisibility(() => {
      if (tree.visible && store) void list().catch(showError);
    }),
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) poll();
    }),
    context.secrets.onDidChange((event) => {
      if (event.key === secret) void load().catch(showError);
    }),
    new vscode.Disposable(() => {
      clearInterval(interval);
      store?.dispose();
    }),
  );
  await load();
  if (store && tree.visible) void list().catch(showError);
}
