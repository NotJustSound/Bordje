import {
  ApiError,
  Client as BoardClient,
  type BoardRole,
} from '../../board/cloud';
export { ApiError, type BoardRole, type Snapshot } from '../../board/cloud';

export class Client extends BoardClient {
  constructor(owner: string, expired: () => void, usageChanged: () => void) {
    super(owner, expired, usageChanged, (path, options) =>
      fetch(path, {
        ...options,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      }),
    );
  }
}

interface Pending {
  text: string;
  revision: string;
}
export interface Recovery extends Pending {
  key: string;
  id: string;
}
const memory = new Map<string, Pending>();
export function hasVolatileEdits() {
  return memory.size > 0;
}
function prefix(client: Client) {
  return 'bordje:pending:' + encodeURIComponent(client.owner) + ':';
}
export function recoveries(client: Client) {
  const start = prefix(client);
  const items = new Map(memory);
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(start) && !items.has(key)) {
        try {
          items.set(key, JSON.parse(localStorage.getItem(key)!));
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

function remove(key: string, expected?: Pending) {
  try {
    const current = localStorage.getItem(key);
    if (
      expected &&
      (current ?? JSON.stringify(memory.get(key))) !==
        JSON.stringify({ text: expected.text, revision: expected.revision })
    )
      return;
    localStorage.removeItem(key);
  } catch {
    /* A stale record can be reviewed on the next visit. */
  }
  memory.delete(key);
}

// A distinct key per editing session keeps simultaneous tabs from replacing
// one another's unsent documents. Only clear the exact recovery we opened.
export class Sync {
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
    readonly role: BoardRole,
    private refresh: (sender: Sync) => void,
    private recovery?: Recovery,
  ) {
    this.key = prefix(client) + id + ':' + crypto.randomUUID();
    if (recovery) {
      this.save(recovery.text);
      if (this.durable) remove(recovery.key, recovery);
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
  private persist() {
    const value = { text: this.text!, revision: this.revision };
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
    if (this.message !== 'Pending' && this.message !== 'Saving…')
      return this.message;
    return this.feedbackTimer !== undefined && this.durable
      ? 'Saved'
      : 'Pending';
  }
  get canRetry() {
    return !this.sending && !this.blocked;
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
    this.text = text;
    this.persist();
    if (!this.blocked) {
      this.message = navigator.onLine ? 'Pending' : 'Offline';
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.flush(), 450);
    }
    this.refresh(this);
  }
  stop(discard = false) {
    this.stopped = true;
    clearTimeout(this.feedbackTimer);
    clearTimeout(this.timer);
    if (discard) this.clearRecovery();
  }
  private clearRecovery() {
    remove(this.key);
    if (this.recovery) remove(this.recovery.key, this.recovery);
    this.recovery = undefined;
  }
  async flush() {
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
