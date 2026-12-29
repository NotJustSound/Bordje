import { isBoardRole, type BoardRole, type Snapshot } from './cloud';
import { parseBoard, invariant, type Board } from './model';
import {
  changes,
  applyFields,
  leases,
  isPureGeometry,
  isGeometryMove,
  rebaseGeometry,
  type Change,
} from './live-fields';

export interface Activity {
  selection: string[];
  cursor?: { x: number; y: number };
  preview: {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }[];
}
export interface Peer extends Activity {
  id: string;
  name: string;
  role: BoardRole;
  locks: string[];
}
export interface Transport {
  send(data: string): void;
  close(): void;
}
export type Dial = (
  path: string,
  receive: (text: string) => void,
  closed: (code: number) => void,
) => Transport;
interface Events {
  state(): void;
  presence(peers: Peer[], notice?: string): void;
  revoked(): void;
}
interface Pending {
  editId: string;
  changes: Change[];
  strict: boolean;
  base: string;
  submitted?: boolean;
  retries?: number;
}

export class AuthorHistory {
  private past: Change[][] = [];
  private future: Change[][] = [];
  private replay?: { expected: Change[]; undo: boolean };
  record(before: Board, after: Board) {
    const delta = changes(before, after);
    if (!delta.length) return;
    if (
      this.replay &&
      JSON.stringify(this.replay.expected) === JSON.stringify(delta)
    ) {
      const { undo } = this.replay;
      const previous = (undo ? this.past : this.future).pop()!;
      (undo ? this.future : this.past).push(previous);
      this.replay = undefined;
      return;
    }
    this.replay = undefined;
    this.past.push(delta);
    if (this.past.length > 50) this.past.shift();
    this.future = [];
  }
  reverse(board: Board, undo: boolean) {
    const stack = undo ? this.past : this.future;
    const delta = stack.at(-1);
    if (!delta) return;
    const edits = undo
      ? delta.map(({ key, before, after }) => ({
          key,
          before: after,
          after: before,
        }))
      : delta;
    const next = parseBoard(JSON.stringify(applyFields(board, edits)));
    // Move the history cursor only when the host actually applies the reversal.
    this.replay = { expected: changes(board, next), undo };
    return next;
  }
  replace(previous: Change[], next: Change[]) {
    const target = JSON.stringify(previous);
    for (let i = this.past.length - 1; i >= 0; i--) {
      if (JSON.stringify(this.past[i]) === target) {
        if (next.length) this.past[i] = next;
        else this.past.splice(i, 1);
        return;
      }
    }
  }
  drop(previous: Change[]) {
    this.replace(previous, []);
  }
}

const review =
  'The save may have succeeded. Review the online version before retrying.';
const invalid = 'The board changed. Review your edits before retrying.';

export class LiveSession {
  readonly history = new AuthorHistory();
  private socket?: Transport;
  private generation = 0;
  private reconnect?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private timeout?: ReturnType<typeof setTimeout>;
  private responseTimer?: ReturnType<typeof setTimeout>;
  private attempt = 0;
  private epoch = '';
  private self = '';
  private seq = 0;
  private flight?: string;
  private queue: Pending[] = [];
  private committed: Board;
  private active: string[] = [];
  private input?: { field: string; value: string };
  private isolated?: { field: string; value: string };
  draftInput(field: string, value: string) {
    if (this.role !== 'viewer' && this.active.includes(field))
      this.input = { field, value };
  }
  isolate() {
    this.isolated = this.input ?? this.isolated;
    this.input = undefined;
    this.active = [];
  }
  private peers: Peer[] = [];
  private strictResult?: { resolve(): void; reject(e: Error): void };

  private readonly boardId: string;
  board: Board;
  revision: string;
  role: BoardRole;
  blocked = false;
  error = '';
  constructor(
    private readonly dial: Dial,
    private owner: string,
    initial: Snapshot,
    private events: Events,
    private uuid: () => string = () => crypto.randomUUID(),
  ) {
    this.boardId = initial.boardId;
    this.board = this.committed = initial.board;
    this.role = initial.role ?? 'owner';
    this.revision = initial.revision;
  }
  get pending() {
    return this.queue.length > 0;
  }
  get connected() {
    return !!this.epoch;
  }
  get busy() {
    return !!this.flight;
  }
  get strictPending() {
    return !!this.queue[0]?.strict;
  }
  get hasInput() {
    return !!this.isolated || this.pending;
  }
  // Shared board recovery never stores peer snapshots or old field values.
  recovery() {
    const items = this.queue.map(({ editId, changes, base }) => ({
      editId,
      base,
      changes: changes.map(({ key, after }) => ({ key, after })),
    }));
    if (this.isolated)
      items.push({
        editId: 'draft',
        base: this.revision,
        changes: [{ key: this.isolated.field, after: this.isolated.value }],
      });
    return items;
  }
  start() {
    const generation = ++this.generation;
    const close = (code: number) => {
      if (generation !== this.generation) return;
      this.stop();
      if (code === 4003) {
        this.isolate();
        this.events.revoked();
        return;
      }
      this.events.state();
      this.reconnect = setTimeout(
        () => this.start(),
        Math.min(15000, 500 * 2 ** this.attempt++) + Math.random() * 300,
      );
    };
    try {
      this.socket = this.dial(
        '/v1/boards/' +
          encodeURIComponent(this.boardId) +
          '/live?account=' +
          encodeURIComponent(this.owner),
        (text) => {
          if (generation !== this.generation) return;
          try {
            this.receive(JSON.parse(text));
          } catch {
            close(1002);
          }
        },
        close,
      );
      this.timeout = setTimeout(() => close(1006), 15000);
      let last = Date.now();
      this.heartbeat = setInterval(() => {
        if (this.active.length && !this.flight) this.lock(this.active);
        if (Date.now() - last >= 20000) {
          last = Date.now();
          this.send({ type: 'ping' });
          this.timeout = setTimeout(() => close(1006), 12000);
        }
      }, 4000);
    } catch {
      close(1006);
    }
  }
  stop() {
    this.generation++;
    this.epoch = '';
    this.flight = undefined;
    this.socket?.close();
    this.socket = undefined;
    clearInterval(this.heartbeat);
    clearTimeout(this.timeout);
    clearTimeout(this.reconnect);
    clearTimeout(this.responseTimer);
    this.peers = [];
    this.events.presence([]);
    if (this.strictResult) this.fail(review);
  }
  private send(data: object) {
    if (!this.epoch) return;
    try {
      this.socket?.send(JSON.stringify({ ...data, epoch: this.epoch }));
    } catch {
      this.socket?.close();
    }
  }
  activity(value: Activity) {
    const { cursor, selection, preview } = value;
    this.send({
      type: 'activity',
      selection,
      cursor: cursor && { x: cursor.x, y: cursor.y },
      preview: preview.map(({ id, x, y, width, height }) => ({
        id,
        x,
        y,
        width,
        height,
      })),
    });
  }
  private lock(fields: string[], editId?: string) {
    this.send({ type: 'lease', fields, editId });
  }
  draft(fields: string[]) {
    this.active = this.role === 'viewer' ? [] : fields;
    if (this.input && !this.active.includes(this.input.field))
      this.input = undefined;
    if (!this.flight && this.role !== 'viewer') this.lock(this.active);
    if (!this.active.length) this.reconcile();
  }
  private fail(reason: string) {
    this.blocked = true;
    this.flight = undefined;
    clearTimeout(this.responseTimer);
    this.error = reason;
    this.strictResult?.reject(
      new Error(reason + ' Reread the board before applying AI edits.'),
    );
    this.strictResult = undefined;
    if (this.role !== 'viewer') this.lock([]);
    this.events.state();
  }
  private reconcile() {
    if (this.blocked || this.active.length || this.strictResult) return;
    let next = this.committed;
    const remaining: Pending[] = [];
    let notice: string | undefined;
    for (const item of this.queue) {
      try {
        next = applyFields(next, item.changes);
        remaining.push(item);
      } catch {
        if (item.strict || !isGeometryMove(item.changes))
          return this.fail(invalid);
        const inFlight = this.flight === item.editId;
        if (isPureGeometry(item.changes)) {
          const rebased = rebaseGeometry(next, item.changes);
          if (rebased) {
            if (!rebased.length) {
              if (inFlight) remaining.push(item);
              else this.history.drop(item.changes);
              continue;
            }
            try {
              const candidate = parseBoard(
                JSON.stringify(applyFields(next, rebased)),
              );
              next = candidate;
              if (!inFlight) {
                this.history.replace(item.changes, rebased);
                item.changes = rebased;
                item.base = this.revision;
                item.submitted = false;
              }
              remaining.push(item);
              continue;
            } catch {
              // Fall through to wait/drop handling below.
            }
          }
        }
        if (inFlight) remaining.push(item);
        else {
          this.history.drop(item.changes);
          notice ??= 'Another collaborator moved this object.';
        }
      }
    }
    this.queue = remaining;
    if (this.queue.length) {
      try {
        next = parseBoard(JSON.stringify(next));
      } catch {
        return this.fail(invalid);
      }
    }
    this.board = next;
    if (notice) this.events.presence(this.peers, notice);
    this.events.state();
    this.flush();
  }
  edit(board: Board) {
    invariant(this.role !== 'viewer', 'This board is view only.');
    const delta = changes(this.board, board);
    if (!delta.length) return;
    if (
      !this.queue.length &&
      !this.blocked &&
      this.board !== this.committed &&
      isPureGeometry(delta)
    ) {
      const rebased = rebaseGeometry(this.committed, delta);
      if (!rebased) {
        this.board = this.committed;
        this.events.presence(
          this.peers,
          'This object was removed or changed by a collaborator.',
        );
        this.events.state();
        return;
      }
      if (!rebased.length) {
        this.board = this.committed;
        this.events.state();
        return;
      }
      let nextBoard: Board;
      try {
        nextBoard = parseBoard(
          JSON.stringify(applyFields(this.committed, rebased)),
        );
      } catch {
        this.board = this.committed;
        this.events.presence(
          this.peers,
          'Another collaborator moved this object.',
        );
        this.events.state();
        return;
      }
      this.history.record(this.committed, nextBoard);
      this.board = nextBoard;
      this.queue.push({
        editId: this.uuid(),
        changes: rebased,
        base: this.revision,
        strict: false,
      });
      this.events.state();
      this.flush();
      return;
    }
    this.history.record(this.board, board);
    this.board = board;
    this.queue.push({
      editId: this.uuid(),
      changes: delta,
      base: this.revision,
      strict: false,
    });
    this.events.state();
    this.flush();
  }
  // AI planning is local. Submit one strict batch only when its input is current.
  strict(before: Board, after: Board) {
    invariant(
      this.connected &&
        !this.blocked &&
        !this.pending &&
        !this.active.length &&
        this.role !== 'viewer' &&
        !changes(before, this.committed).length,
      'Cloud board changed or is offline. Reread before applying AI edits.',
    );
    const delta = changes(before, after);
    if (!delta.length) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      this.strictResult = { resolve, reject };
      this.queue.push({
        editId: this.uuid(),
        changes: delta,
        base: this.revision,
        strict: true,
      });
      this.events.state();
      this.flush();
    });
  }
  flush() {
    const head = this.queue[0];
    if (
      !head ||
      this.flight ||
      this.blocked ||
      !this.connected ||
      this.role === 'viewer'
    )
      return;
    if (head.submitted) return this.fail(review);
    this.flight = head.editId;
    clearTimeout(this.responseTimer);
    this.responseTimer = setTimeout(() => this.socket?.close(), 15000);
    this.lock(leases(head.changes), head.editId);
  }
  private receive(message: Record<string, unknown>) {
    if (message.type === 'revoked') {
      this.isolate();
      this.stop();
      this.events.revoked();
      return;
    }
    if (message.type === 'pong') {
      clearTimeout(this.timeout);
      if (message.seq !== this.seq) this.send({ type: 'resync' });
      return;
    }
    if (message.type === 'presence') {
      if (!Array.isArray(message.peers)) return;
      this.peers = (message.peers as Peer[]).filter((p) => p.id !== this.self);
      this.events.presence(this.peers);
      return;
    }
    const head = this.queue[0];
    if (message.type === 'rejected') {
      const reason = String(message.reason);
      if (head && message.editId === head.editId) {
        if (!head.strict && isGeometryMove(head.changes)) {
          const isPeerLock =
            !head.submitted && /is editing this field/i.test(reason);
          const isStaleConflict =
            /Another version was saved|A field or dependency changed|lease expired|missing dependency/i.test(
              reason,
            );
          const canRebase =
            isPureGeometry(head.changes) &&
            !!head.submitted &&
            (head.retries ?? 0) < 3 &&
            /Another version was saved|A field or dependency changed|lease expired/i.test(
              reason,
            );
          if (canRebase) {
            this.flight = undefined;
            clearTimeout(this.responseTimer);
            const rebased = rebaseGeometry(this.committed, head.changes);
            if (rebased && rebased.length) {
              try {
                parseBoard(
                  JSON.stringify(applyFields(this.committed, rebased)),
                );
                this.history.replace(head.changes, rebased);
                head.changes = rebased;
                head.editId = this.uuid();
                head.base = this.revision;
                head.submitted = false;
                head.retries = (head.retries ?? 0) + 1;
                this.reconcile();
                if (this.active.length) this.flush();
                return;
              } catch {
                // Fall through to clean drop below.
              }
            } else if (rebased && !rebased.length) {
              this.queue.shift();
              this.history.drop(head.changes);
              this.reconcile();
              if (this.active.length) {
                this.board = this.committed;
                this.events.state();
              }
              return;
            }
          }
          if (isPeerLock || isStaleConflict || canRebase) {
            this.flight = undefined;
            clearTimeout(this.responseTimer);
            this.queue.shift();
            this.history.drop(head.changes);
            this.events.presence(this.peers, reason);
            this.reconcile();
            if (this.active.length) {
              this.board = this.committed;
              this.events.state();
            }
            return;
          }
        }
        this.fail(reason);
      } else this.events.presence(this.peers, reason);
      return;
    }
    if (message.type === 'leased') {
      if (
        head &&
        message.editId === this.flight &&
        this.flight === head.editId &&
        !head.submitted &&
        !this.blocked
      ) {
        head.submitted = true;
        this.send({ type: 'edit', ...head, tokens: message.tokens });
      }
      return;
    }
    if (message.type !== 'commit' && message.type !== 'welcome') return;
    invariant(
      typeof message.revision === 'string' &&
        typeof message.seq === 'number' &&
        typeof message.epoch === 'string',
      'Invalid live snapshot.',
    );
    const next = parseBoard(JSON.stringify(message.board));
    if (message.type === 'welcome') {
      invariant(
        isBoardRole(message.role) && typeof message.id === 'string',
        'Invalid live account.',
      );
      clearTimeout(this.timeout);
      this.attempt = 0;
      this.self = message.id;
      this.role = message.role;
      this.epoch = message.epoch;
      this.flight = undefined;
      if (this.role === 'viewer') {
        this.isolate();
        this.board = next;
        if (head) this.fail('View only. Pending changes kept separately.');
      } else if (head && head.base !== message.revision) {
        if (!head.submitted && !head.strict && isGeometryMove(head.changes)) {
          // Let reconcile() rebase or drop the unsent geometry edit cleanly.
        } else {
          this.fail(head.submitted ? review : invalid);
        }
      } else if (head) {
        head.submitted = false;
      }
    } else {
      if (message.epoch !== this.epoch || message.seq !== this.seq + 1) {
        this.send({ type: 'resync' });
        return;
      }
      if (head && message.editId === head.editId && message.id === this.self) {
        this.queue.shift();
        clearTimeout(this.responseTimer);
        this.flight = undefined;
        if (head.strict) {
          this.history.record(this.board, next);
          this.strictResult?.resolve();
          this.strictResult = undefined;
        }
        if (this.active.length) this.lock(this.active);
      } else if (this.strictResult) this.fail(invalid);
    }
    this.seq = message.seq;
    this.revision = message.revision;
    this.committed = next;
    if (this.role === 'viewer') this.board = next;
    if (!this.flight && this.queue[0] && !this.blocked)
      this.queue[0].base = this.revision;
    this.reconcile();
    if (this.blocked || this.active.length) this.events.state();
  }
}
