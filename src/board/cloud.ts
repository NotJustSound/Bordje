import { parseBoard, type Board } from './model';

export interface Snapshot {
  boardId: string;
  revision: string;
  board: Board;
}
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(
      (
        {
          401: 'Session ended. Sign in again.',
          404: 'Board unavailable.',
          409: 'Board limit reached.',
          412: 'Another version was saved.',
          413: 'Board exceeds 1 MiB.',
          400: 'Invalid board or name.',
        } as Record<number, string>
      )[status] ?? 'Cloud request failed.',
    );
  }
}
export class Client {
  constructor(
    readonly owner: string,
    readonly expired: () => void,
    readonly usageChanged: () => void,
    private readonly send: (
      path: string,
      options: {
        method: string;
        headers: Record<string, string>;
        body?: string;
      },
    ) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>,
  ) {}
  active = true;
  async request(method = 'GET', id = '', text?: string, revision?: string) {
    if (!this.active) throw new Error('Account changed.');
    const response = await this.send(
      '/v1/boards' + (id ? '/' + encodeURIComponent(id) : ''),
      {
        method,
        headers: {
          'X-Bordje-Account': this.owner,
          'Content-Type': 'application/json',
          ...(revision ? { 'If-Match': JSON.stringify(revision) } : {}),
        },
        body: text,
      },
    );
    if (!response.ok) {
      if (this.active && response.status === 401) this.expired();
      throw new ApiError(response.status);
    }
    const result: unknown =
      response.status === 204 ? null : await response.json();
    if (!this.active) throw new Error('Account changed.');
    if (method === 'POST' || method === 'DELETE') this.usageChanged();
    return result;
  }
  async snapshot(method: string, id = '', text?: string, revision?: string) {
    const data = (await this.request(method, id, text, revision)) as Snapshot;
    if (
      !data ||
      typeof data.boardId !== 'string' ||
      !/^[\w-]+$/.test(data.boardId) ||
      (id && data.boardId !== id) ||
      typeof data.revision !== 'string' ||
      !/^[\w-]+$/.test(data.revision)
    )
      throw new Error('Invalid snapshot.');
    return { ...data, board: parseBoard(JSON.stringify(data.board)) };
  }
}
