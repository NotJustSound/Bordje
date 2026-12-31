import {
  ApiError,
  Client as BoardClient,
  type BoardRole,
} from '../../board/cloud';
export { ApiError, type BoardRole, type Snapshot } from '../../board/cloud';

import { LiveSession, type Peer } from '../../board/live';
import { parseBoard, serializeBoard, type Board } from '../../board/model';
import type { Snapshot } from '../../board/cloud';

export class Client extends BoardClient {
  constructor(owner: string, expired: () => void, usageChanged: () => void) {
    super(
      owner,
      expired,
      usageChanged,
      (path, options) =>
        fetch(path, {
          ...options,
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        }),
      (path, receive, closed) => {
        const socket = new WebSocket(
          location.origin.replace(/^http/, 'ws') + path,
        );
        socket.onmessage = (event) => receive(event.data);
        socket.onclose = (event) => closed(event.code);
        return socket;
      },
    );
  }
}

interface Pending {
  review?: boolean;
  text: string;
  revision: string;
}
export interface Recovery extends Pending {
  key: string;
  id: string;
  stored?: string;
}
const memory = new Map<string, Pending>();
const volatileInputs = new Map<string, string>();
export function hasVolatileEdits() {
  return memory.size > 0 || volatileInputs.size > 0;
}
function prefix(client: Client) {
  return 'bordje:pending:' + encodeURIComponent(client.owner) + ':';
}
export function sharedInputs(client: Client) {
  const prefixKey = prefix(client);
  const items: { key: string; text: string }[] = [];
  try {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(prefixKey)) {
        const text = localStorage.getItem(key);
        if (text && Array.isArray(JSON.parse(text)?.input))
          items.push({ key, text });
      }
  } catch {
    /* Storage is unavailable. */
  }
  for (const [key, text] of volatileInputs)
    if (key.startsWith(prefixKey)) items.push({ key, text });
  return items;
}
export function discardInput(key: string, text: string) {
  if (volatileInputs.get(key) === text) volatileInputs.delete(key);
  try {
    if (localStorage.getItem(key) === text) localStorage.removeItem(key);
  } catch {
    /* No access to local storage. */
  }
}
export function recoveries(client: Client) {
  const start = prefix(client);
  const items = new Map<string, Pending & { stored?: string }>(memory);
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(start)) {
        try {
          const stored = localStorage.getItem(key);
          if (stored)
            items.set(key, {
              ...(memory.get(key) ?? JSON.parse(stored)),
              stored,
            });
        } catch {
          continue;
        }
      }
    }
  } catch {
    /* In-memory recovery still works when storage is disabled. */
  }
  const results: Recovery[] = [];
  for (const [key, value] of items) {
    if (
      key.startsWith(start) &&
      typeof value?.text === 'string' &&
      typeof value.revision === 'string'
    ) {
      const id = key.slice(start.length).split(':')[0];
      if (/^[\w-]+$/.test(id)) results.push({ ...value, key, id });
    }
  }
  return results;
}

export function dismissRecovery(recovery: Recovery) {
  return remove(recovery.key, recovery);
}

function remove(key: string, expected?: Recovery) {
  // A quota failure can leave an older stored copy behind the in-memory edit.
  const cached = memory.get(key);
  if (
    expected &&
    cached &&
    (cached.text !== expected.text ||
      cached.revision !== expected.revision ||
      cached.review !== expected.review)
  )
    return false;
  try {
    if (expected && localStorage.getItem(key) !== (expected.stored ?? null))
      return false;
    localStorage.removeItem(key);
  } catch {
    if (expected?.stored) return false;
  }
  memory.delete(key);
  volatileInputs.delete(key);
  return true;
}

// A distinct key per editing session keeps simultaneous tabs from replacing
// one another's unsent documents. Only clear the exact recovery we opened.
export class Sync {
  live?: LiveSession;
  private key: string;
  private timer?: number;
  private feedbackTimer?: number;
  private text?: string;
  private sending = false;
  private stopped = false;
  private durable = true;
  blocked = false;
  message = 'Saved';
  constructor(
    readonly client: Client,
    readonly id: string,
    private revision: string,
    public role: BoardRole,
    private refresh: (sender: Sync) => void,
    private recovery?: Recovery,
  ) {
    this.key = prefix(client) + id + ':' + crypto.randomUUID();
    if (recovery) {
      if (recovery.review) {
        this.blocked = true;
        this.message = 'Review pending changes before reapplying.';
      }
      this.save(recovery.text);
      if (this.durable && dismissRecovery(recovery)) this.recovery = undefined;
    }
  }
  join(
    snapshot: Snapshot,
    update: (board: Board) => void,
    presence: (peers: Peer[], notice?: string) => void,
    revoked: () => void,
  ) {
    if (!snapshot.live || !this.client.dial) return;
    const session = (this.live = new LiveSession(
      this.client.dial,
      this.client.owner,
      snapshot,
      {
        presence,
        revoked: () => {
          if (session.hasInput) this.persistInput(session);
          revoked();
        },
        state: () => {
          if (this.stopped) return;
          const revisionChanged = this.revision !== session.revision;
          this.role = session.role;
          this.revision = session.revision;
          this.blocked = session.blocked;
          if (revisionChanged) this.client.usageChanged();
          this.message =
            session.error ||
            (session.pending
              ? session.connected
                ? 'Saving…'
                : 'Offline'
              : 'Saved');
          if (session.hasInput) {
            this.text = serializeBoard(session.board);
            if (this.role === 'owner') this.persist();
            else this.persistInput(session);
          } else {
            if (this.text) this.clearRecovery();
            this.text = undefined;
            clearTimeout(this.feedbackTimer);
            this.feedbackTimer = undefined;
          }
          update(session.board);
          this.refresh(this);
        },
      },
    ));
    session.start();
  }
  private persistInput(session: LiveSession) {
    try {
      localStorage.setItem(
        this.key,
        JSON.stringify({ input: session.recovery() }),
      );
      volatileInputs.delete(this.key);
      this.durable = true;
    } catch {
      this.durable = false;
      volatileInputs.set(
        this.key,
        JSON.stringify({ input: session.recovery() }),
      );
    }
  }
  get currentRevision() {
    return this.revision;
  }
  get readOnly() {
    return this.role === 'viewer';
  }
  dirty() {
    return this.text !== undefined;
  }
  hasRecovery() {
    return this.durable;
  }
  ownsRecovery(key: string) {
    return this.key === key || this.recovery?.key === key;
  }
  private persist() {
    const value = {
      text: this.text!,
      revision: this.revision,
      review: this.live || this.blocked ? true : undefined,
    };
    try {
      localStorage.setItem(this.key, JSON.stringify(value));
      memory.delete(this.key);
      this.durable = true;
    } catch {
      memory.set(this.key, value);
      this.durable = false;
    }
  }
  get feedback() {
    if (this.readOnly) return 'View only';
    if (this.live)
      return (
        this.live.error ||
        (this.live.pending
          ? 'Pending'
          : this.live.connected
            ? 'Saved'
            : 'Reconnecting…')
      );
    if (this.message !== 'Pending' && this.message !== 'Saving…')
      return this.message;
    return this.feedbackTimer !== undefined && this.durable
      ? 'Saved'
      : 'Pending';
  }
  get canRetry() {
    return !this.sending && !this.blocked && !this.live?.busy;
  }
  save(text: string) {
    if (this.readOnly) return;
    // Only the first edit starts the grace period, independent of PUT debounce.
    if (!this.dirty()) {
      this.feedbackTimer = window.setTimeout(() => {
        this.feedbackTimer = undefined;
        this.refresh(this);
      }, 5000);
    }
    if (this.live) {
      this.live.edit(parseBoard(text));
      return;
    }
    this.text = text;
    this.persist();
    if (!this.blocked) {
      this.message = navigator.onLine ? 'Pending' : 'Offline';
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.flush(), 450);
    }
    this.refresh(this);
  }
  keepInput() {
    this.live?.isolate();
    if (this.live?.hasInput) this.persistInput(this.live);
  }
  stop(discard = false) {
    this.stopped = true;
    this.live?.stop();
    clearTimeout(this.feedbackTimer);
    clearTimeout(this.timer);
    if (discard) this.clearRecovery();
  }
  private clearRecovery() {
    remove(this.key);
    if (this.recovery) dismissRecovery(this.recovery);
    this.recovery = undefined;
  }
  async flush() {
    if (this.live) {
      this.live.flush();
      return;
    }
    if (
      this.stopped ||
      !this.text ||
      this.sending ||
      this.blocked ||
      !this.client.active
    )
      return;
    const sent = this.text;
    this.sending = true;
    this.message = 'Saving…';
    this.refresh(this);
    try {
      const next = await this.client.snapshot(
        'PUT',
        this.id,
        sent,
        this.revision,
      );
      if (this.stopped) {
        if (this.text === sent) this.clearRecovery();
        return;
      }
      this.revision = next.revision;
      if (this.text === sent) {
        this.clearRecovery();
        clearTimeout(this.feedbackTimer);
        this.text = undefined;
        this.message = 'Saved';
      } else {
        this.persist();
        this.message = 'Pending';
      }
    } catch (error) {
      this.blocked =
        error instanceof ApiError && [403, 404, 412].includes(error.status);
      this.message = !navigator.onLine
        ? 'Offline'
        : error instanceof ApiError
          ? error.message
          : 'Save failed';
    } finally {
      this.sending = false;
      this.refresh(this);
      if (this.message === 'Pending') void this.flush();
    }
  }
}
