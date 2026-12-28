import { LiveSession, type Peer } from '../../board/live';
import { changes } from '../../board/live-fields';
import * as fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import * as path from 'node:path';
import {
  ApiError,
  Client,
  type BoardRole,
  type Snapshot,
} from '../../board/cloud';
import {
  invariant,
  parseBoard,
  serializeBoard,
  type Board,
} from '../../board/model';
import { emptyCatalog } from '../../board/legend/types';

export const keyFor = (id: string) =>
  createHash('sha256').update(id).digest('hex');
export function contents(board: Board) {
  return serializeBoard({ ...board, legend: board.legend ?? emptyCatalog() });
}

interface Cached {
  id: string;
  revision: string;
  text: string;
  pending: boolean;
  live?: boolean;
}
export class CloudStore {
  readonly owner: string;
  readonly directory: string;
  private readonly unreadable = new Set<string>();
  readonly boards = new Map<string, CloudBoard>();
  constructor(
    root: string,
    readonly api: Client,
    readonly changed: (board: CloudBoard, reload: boolean) => void,
    readonly presence?: (id: string, peers: Peer[], notice?: string) => void,
  ) {
    this.owner = keyFor(api.owner);
    this.directory = path.join(root, 'cloud', this.owner);
  }
  async restore() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const name of await fs.readdir(this.directory)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      try {
        const data = JSON.parse(
          await fs.readFile(path.join(this.directory, name), 'utf8'),
        ) as Cached;
        invariant(
          typeof data.id === 'string' &&
            /^[\w-]+$/.test(data.id) &&
            keyFor(data.id) + '.json' === name &&
            typeof data.revision === 'string' &&
            /^[\w-]+$/.test(data.revision) &&
            typeof data.pending === 'boolean',
          'Invalid recovery record.',
        );
        parseBoard(data.text);
        this.boards.set(data.id, new CloudBoard(this, data));
      } catch {
        // Never replace an unreadable pending record with a fresh download.
        this.unreadable.add(name);
      }
    }
    return this.unreadable.size;
  }
  async open(id: string) {
    const cached = this.boards.get(id);
    if (cached) {
      cached.join();
      return cached;
    }
    return this.add(await this.api.snapshot('GET', id));
  }
  async add(snapshot: Snapshot) {
    const id = snapshot.boardId;
    invariant(
      !this.unreadable.has(keyFor(id) + '.json'),
      'Cannot overwrite an unreadable recovery record. Back up the extension cache first.',
    );
    const existing = this.boards.get(id);
    if (existing) return existing;
    const entry = new CloudBoard(
      this,
      {
        id,
        revision: snapshot.revision,
        text: contents(snapshot.board),
        pending: false,
        live: snapshot.live,
      },
      snapshot.role,
    );
    this.boards.set(id, entry);
    try {
      await entry.initialize();
      entry.join();
    } catch (error) {
      this.boards.delete(id);
      throw error;
    }
    return entry;
  }
  dispose() {
    this.api.active = false;
    for (const board of this.boards.values()) board.stop();
  }
}

// Never hold the local save queue while waiting on the network.
export class CloudBoard {
  private queue: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setTimeout>;
  private flight?: Promise<void>;
  readonly id: string;
  mtime = Date.now();
  status: string;
  blocked = false;
  revoked = false;
  accessConfirmed = true;
  constructor(
    private store: CloudStore,
    private data: Cached,
    public role: BoardRole = 'owner',
  ) {
    this.id = data.id;
    this.blocked = !!data.live && data.pending;
    this.status = this.blocked
      ? 'Review pending changes'
      : this.readOnly
        ? 'View only'
        : data.pending
          ? 'Pending'
          : 'Cached';
  }
  live?: LiveSession;
  get cloudRevision() {
    return this.live?.revision ?? this.data.revision;
  }
  private applying = false;
  private readonly recoveryFile = randomUUID() + '.pending.json';
  join() {
    const api = this.store.api;
    if (
      !this.data.live ||
      this.live ||
      !api.dial ||
      this.revoked ||
      this.pending
    )
      return;
    const session = (this.live = new LiveSession(
      api.dial,
      api.owner,
      {
        boardId: this.id,
        revision: this.data.revision,
        role: this.role,
        board: parseBoard(this.text),
      },
      {
        presence: (peers, notice) =>
          this.store.presence?.(this.id, peers, notice),
        revoked: () => this.revoke(),
        state: () => {
          const { board, revision, pending, role, error, blocked, connected } =
            session;
          const applying = this.applying;
          const input = session.recovery();
          const saveRecovery =
            role !== 'owner' || session.strictPending || this.applying;
          void this.run(async () => {
            if (this.revoked || !api.active || this.live !== session) return;
            const switched = role !== this.role;
            this.role = role;
            this.blocked = blocked;
            this.accessConfirmed = connected;
            // The native AI edit follows its acknowledgement. Advancing the virtual
            // file's mtime here would trigger VS Code's external-write protection.
            const changed =
              !applying && changes(parseBoard(this.text), board).length > 0;
            const text = changed ? contents(board) : this.text;
            if (
              changed ||
              pending !== this.pending ||
              this.data.revision !== revision
            )
              await this.persist({
                id: this.id,
                revision,
                text,
                pending,
                live: true,
              });
            if (saveRecovery) await this.saveInput(input);
            if (changed || switched)
              this.mtime = Math.max(Date.now(), this.mtime + 1);
            this.report(
              error ||
                (!connected
                  ? 'Reconnecting…'
                  : this.readOnly
                    ? 'View only'
                    : pending
                      ? 'Pending'
                      : 'Synced'),
              (changed && !applying) || switched,
            );
          }).catch(() => this.report('Unable to save recovery data.'));
        },
      },
      randomUUID,
    ));
    session.start();
  }
  private async saveInput(input: ReturnType<LiveSession['recovery']>) {
    const file = path.join(this.store.directory, this.recoveryFile);
    if (!input.length) {
      await fs.rm(file, { force: true });
      return;
    }
    const temp = file + '.' + randomUUID();
    await fs.writeFile(temp, JSON.stringify({ id: this.id, input }), {
      mode: 0o600,
      flag: 'wx',
    });
    await fs.rename(temp, file);
  }
  async prepare(before: Board, after: Board, strict: boolean) {
    invariant(!this.revoked && !this.readOnly, 'This board is view only.');
    if (!this.live) {
      invariant(
        !this.data.live || !strict,
        'Reload the latest cloud board before applying AI edits.',
      );
      return;
    }
    invariant(
      !changes(before, this.live.board).length,
      'Another editor updated this board. Wait for the refresh and try again.',
    );
    if (!strict) return;
    this.applying = true;
    try {
      await this.live.strict(before, after);
    } finally {
      this.applying = false;
    }
  }
  get readOnly() {
    return this.role === 'viewer';
  }
  revoke() {
    if (this.revoked) return;
    this.live?.isolate();
    const input = this.live?.recovery();
    if (input?.length)
      void this.run(() => this.saveInput(input)).catch(() =>
        this.report('Unable to save recovery data.'),
      );
    this.stop();
    this.accessConfirmed = false;
    this.revoked = true;
    this.store.boards.delete(this.id);
    this.data = { ...this.data, text: '', pending: false };
    if (this.role === 'owner')
      void fs
        .rm(path.join(this.store.directory, keyFor(this.id) + '.json'), {
          force: true,
        })
        .catch(() => {});
    this.report('Board unavailable.');
  }
  get text() {
    return this.data.text;
  }
  get pending() {
    return this.data.pending;
  }
  get name() {
    return parseBoard(this.text).name;
  }
  private run<T>(work: () => Promise<T>) {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }
  initialize() {
    return this.run(() => this.persist(this.data));
  }
  private async persist(data: Cached) {
    // Only owners have offline documents. Never restore a viewer grant from disk.
    if (this.role !== 'owner') {
      this.data = data;
      return;
    }
    const file = path.join(this.store.directory, keyFor(this.id) + '.json');
    const temp = file + '.' + randomUUID();
    await fs.writeFile(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, file);
    this.data = data;
  }
  private report(status: string, reload = false) {
    this.status = status;
    if (this.store.api.active) this.store.changed(this, reload);
  }
  edit(text: string) {
    parseBoard(text);
    const previous = this.data;
    return this.run(async () => {
      invariant(this.store.api.active, 'Account changed.');
      invariant(!this.readOnly && !this.revoked, 'This board is view only.');
      if (this.live) {
        const board = parseBoard(text);
        if (!changes(this.live.board, board).length) {
          if (this.text !== text) {
            await this.persist({ ...this.data, text });
            this.mtime = Math.max(Date.now(), this.mtime + 1);
          }
          return;
        }
        invariant(
          previous.text === this.text,
          'Board changed during save. Review your edits.',
        );
        const live = this.live;
        const before = live.board;
        if (this.role === 'owner')
          await this.persist({ ...this.data, text, pending: true });
        invariant(
          live === this.live && before === live.board,
          'The board changed during save. Review the pending changes first.',
        );
        live.edit(board);
        if (this.role !== 'owner') {
          this.data = { ...this.data, text, pending: true };
          await this.saveInput(this.live.recovery());
        }
        this.mtime = Math.max(Date.now(), this.mtime + 1);
        return;
      }
      invariant(
        this.data.pending || previous.text === this.text,
        'The browser updated this board during save. Review the remote changes first.',
      );
      await this.persist({ ...this.data, text, pending: true });
      if (this.blocked && this.data.live) {
        this.report('Review pending changes');
        return;
      }
      this.blocked = false;
      this.mtime = Math.max(Date.now(), this.mtime + 1);
      this.report('Pending');
      this.schedule();
    });
  }
  stop() {
    this.live?.stop();
    this.live = undefined;
    clearTimeout(this.timer);
  }
  private schedule() {
    this.stop();
    this.timer = setTimeout(() => void this.sync(), 750);
  }
  sync(clean: () => boolean = () => true, discard = false): Promise<void> {
    if (this.blocked && !discard) return Promise.resolve();
    if (this.live && !discard) {
      this.live.flush();
      if (this.live.connected || this.role === 'owner')
        return Promise.resolve();
      return this.verifyShared();
    }
    if (this.live && discard) this.stop();
    if (this.flight)
      return discard
        ? this.flight.then(() => this.sync(clean, true))
        : this.flight;
    this.flight = this.transfer(clean, discard).finally(() => {
      this.flight = undefined;
    });
    return this.flight;
  }
  private async verifyShared() {
    try {
      await this.store.api.snapshot('GET', this.id);
      this.accessConfirmed = true;
    } catch (error) {
      this.accessConfirmed = false;
      if (error instanceof ApiError && [401, 403, 404].includes(error.status))
        this.revoke();
    }
  }
  private async transfer(clean: () => boolean, discard: boolean) {
    const api = this.store.api;
    if (!api.active || this.revoked) return;
    const base = this.data;
    const writing = base.pending && !discard;
    this.stop();
    if (writing) this.report('Saving…');
    try {
      const next = writing
        ? await api.snapshot(
            'PUT',
            this.id,
            JSON.stringify(parseBoard(base.text)),
            base.revision,
          )
        : await api.snapshot('GET', this.id);
      this.accessConfirmed = true;
      this.blocked = false;
      await this.run(async () => {
        if (!api.active || this.revoked) return;
        if (!writing && (base !== this.data || !clean())) return;
        this.role = next.role;
        const pending = writing && base !== this.data;
        const text =
          writing || (!discard && next.revision === base.revision)
            ? this.text
            : contents(next.board);
        const changed = text !== this.text;
        if (
          changed ||
          this.pending ||
          next.revision !== this.data.revision ||
          next.live !== this.data.live
        )
          await this.persist({
            id: this.id,
            revision: next.revision,
            text,
            pending,
            live: next.live,
          });
        if (discard) await this.saveInput([]);
        this.join();
        if (changed) this.mtime = Math.max(Date.now(), this.mtime + 1);
        this.report(
          this.readOnly ? 'View only' : pending ? 'Pending' : 'Synced',
          changed,
        );
      });
    } catch (error) {
      if (!api.active || this.revoked) return;
      this.accessConfirmed = false;
      if (
        this.role !== 'owner' &&
        error instanceof ApiError &&
        [401, 403, 404].includes(error.status)
      ) {
        this.revoke();
        return;
      }
      this.blocked =
        error instanceof ApiError &&
        [401, 404, 412, 413, 400].includes(error.status);
      this.report(
        error instanceof ApiError
          ? error.status === 412
            ? 'Conflict'
            : error.message
          : this.readOnly
            ? 'Unable to verify access'
            : 'Sync failed · cached',
      );
    } finally {
      if (api.active && this.data !== base && this.pending) this.schedule();
    }
  }
}
