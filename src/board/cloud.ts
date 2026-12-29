import { parseBoard, type Board } from './model';

export type BoardRole = 'owner' | 'editor' | 'viewer';

export interface Snapshot {
  boardId: string;
  revision: string;
  role?: BoardRole;
  live?: boolean;
  board: Board;
}

export interface BoardMember {
  userId: string;
  role: 'viewer' | 'editor';
  displayName?: string;
  provider?: string;
  login?: string;
}

export interface BoardRequest {
  userId: string;
  status: 'pending' | 'blocked';
  created: number;
  displayName?: string;
  provider?: string;
  login?: string;
}

export interface BoardShareLink {
  id: string;
  role: 'viewer' | 'editor';
  created: number;
}

export interface CreatedShareLink extends BoardShareLink {
  token: string;
}

export interface BoardAccess {
  blockRequests: boolean;
  members: BoardMember[];
  requests: BoardRequest[];
  links: BoardShareLink[];
}

export function isBoardRole(value: unknown): value is BoardRole {
  return value === 'owner' || value === 'editor' || value === 'viewer';
}

function parseAccess(data: unknown): BoardAccess {
  if (
    !data ||
    typeof data !== 'object' ||
    typeof (data as BoardAccess).blockRequests !== 'boolean' ||
    !Array.isArray((data as BoardAccess).members) ||
    !Array.isArray((data as BoardAccess).requests)
  )
    throw new Error('Invalid sharing settings.');
  const members: BoardMember[] = [];
  for (const entry of (data as BoardAccess).members) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.userId !== 'string' ||
      !entry.userId ||
      (entry.role !== 'viewer' && entry.role !== 'editor')
    )
      throw new Error('Invalid board member.');
    members.push({
      userId: entry.userId,
      role: entry.role,
      displayName:
        typeof entry.displayName === 'string' ? entry.displayName : undefined,
      provider: typeof entry.provider === 'string' ? entry.provider : undefined,
      login: typeof entry.login === 'string' ? entry.login : undefined,
    });
  }
  const requests: BoardRequest[] = [];
  for (const entry of (data as BoardAccess).requests) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.userId !== 'string' ||
      !entry.userId ||
      (entry.status !== 'pending' && entry.status !== 'blocked') ||
      typeof entry.created !== 'number'
    )
      throw new Error('Invalid access request.');
    requests.push({
      userId: entry.userId,
      status: entry.status,
      created: entry.created,
      displayName:
        typeof entry.displayName === 'string' ? entry.displayName : undefined,
      provider: typeof entry.provider === 'string' ? entry.provider : undefined,
      login: typeof entry.login === 'string' ? entry.login : undefined,
    });
  }
  const links: BoardShareLink[] = [];
  const rawLinks = (data as Partial<BoardAccess>).links;
  if (rawLinks !== undefined) {
    if (!Array.isArray(rawLinks)) throw new Error('Invalid share links.');
    for (const entry of rawLinks) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        typeof entry.id !== 'string' ||
        !entry.id ||
        (entry.role !== 'viewer' && entry.role !== 'editor') ||
        typeof entry.created !== 'number' ||
        !Number.isFinite(entry.created)
      )
        throw new Error('Invalid share link.');
      links.push({
        id: entry.id,
        role: entry.role,
        created: entry.created,
      });
    }
  }
  return {
    blockRequests: (data as BoardAccess).blockRequests,
    members,
    requests,
    links,
  };
}

export function formatCloudBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${Number(kib.toFixed(1))} KiB`;
  return `${Number((kib / 1024).toFixed(1))} MiB`;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    detail?: string,
  ) {
    super(
      detail ||
        ((
          {
            401: 'Session ended. Sign in again.',
            403: 'You only have view access to this board.',
            404: 'Board unavailable.',
            409: 'Board limit reached.',
            412: 'Another version was saved.',
            413: 'Cloud storage limit exceeded.',
            423: 'A collaborator is editing the board. Try again shortly.',
            400: 'Invalid board or name.',
          } as Record<number, string>
        )[status] ??
          'Cloud request failed.'),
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
    ) => Promise<{
      status: number;
      ok: boolean;
      json(): Promise<unknown>;
      text?(): Promise<string>;
    }>,
    readonly dial?: import('./live').Dial,
  ) {}
  active = true;
  private async call(
    method: string,
    subpath: string,
    text?: string,
    revision?: string,
    affectsUsage = false,
  ) {
    if (!this.active) throw new Error('Account changed.');
    const response = await this.send('/v1/boards' + subpath, {
      method,
      headers: {
        'X-Bordje-Account': this.owner,
        'Content-Type': 'application/json',
        ...(revision ? { 'If-Match': JSON.stringify(revision) } : {}),
      },
      body: text,
    });
    if (!response.ok) {
      if (this.active && response.status === 401) this.expired();
      const detail =
        response.status === 413 || response.status === 409
          ? (await response.text?.().catch(() => ''))?.trim().slice(0, 200)
          : undefined;
      throw new ApiError(response.status, detail || undefined);
    }
    const result: unknown =
      response.status === 204 ? null : await response.json();
    if (!this.active) throw new Error('Account changed.');
    if (affectsUsage) this.usageChanged();
    return result;
  }
  async request(method = 'GET', id = '', text?: string, revision?: string) {
    return this.call(
      method,
      id ? '/' + encodeURIComponent(id) : '',
      text,
      revision,
      method === 'POST' || method === 'PUT' || method === 'DELETE',
    );
  }
  async snapshot(method: string, id = '', text?: string, revision?: string) {
    const data = (await this.request(method, id, text, revision)) as Snapshot;
    if (
      !data ||
      typeof data.boardId !== 'string' ||
      !/^[\w-]+$/.test(data.boardId) ||
      (id && data.boardId !== id) ||
      typeof data.revision !== 'string' ||
      !/^[\w-]+$/.test(data.revision) ||
      (data.live !== undefined && typeof data.live !== 'boolean') ||
      (data.role !== undefined && !isBoardRole(data.role))
    )
      throw new Error('Invalid snapshot.');
    return {
      ...data,
      role: data.role ?? 'owner',
      board: parseBoard(JSON.stringify(data.board)),
    };
  }
  async requestAccess(boardId: string) {
    await this.call('POST', '/' + encodeURIComponent(boardId) + '/requests');
  }
  async access(boardId: string) {
    return parseAccess(
      await this.call('GET', '/' + encodeURIComponent(boardId) + '/access'),
    );
  }
  async setBlockRequests(boardId: string, blockRequests: boolean) {
    return parseAccess(
      await this.call(
        'PATCH',
        '/' + encodeURIComponent(boardId) + '/access',
        JSON.stringify({ blockRequests }),
      ),
    );
  }
  async approveRequest(
    boardId: string,
    userId: string,
    role: BoardMember['role'] = 'viewer',
  ) {
    return parseAccess(
      await this.call(
        'PUT',
        '/' +
          encodeURIComponent(boardId) +
          '/members/' +
          encodeURIComponent(userId),
        JSON.stringify({ role }),
      ),
    );
  }
  async removeMember(boardId: string, userId: string) {
    return parseAccess(
      await this.call(
        'DELETE',
        '/' +
          encodeURIComponent(boardId) +
          '/members/' +
          encodeURIComponent(userId),
      ),
    );
  }
  async blockRequester(boardId: string, userId: string) {
    return parseAccess(
      await this.call(
        'PUT',
        '/' +
          encodeURIComponent(boardId) +
          '/requests/' +
          encodeURIComponent(userId),
        JSON.stringify({ status: 'blocked' }),
      ),
    );
  }
  async removeRequest(boardId: string, userId: string) {
    return parseAccess(
      await this.call(
        'DELETE',
        '/' +
          encodeURIComponent(boardId) +
          '/requests/' +
          encodeURIComponent(userId),
      ),
    );
  }
  async createShareLink(boardId: string, role: BoardMember['role']) {
    const data = (await this.call(
      'POST',
      '/' + encodeURIComponent(boardId) + '/links',
      JSON.stringify({ role }),
    )) as { link?: CreatedShareLink; access?: unknown };
    const link = data?.link;
    if (
      !link ||
      typeof link.id !== 'string' ||
      !link.id ||
      (link.role !== 'viewer' && link.role !== 'editor') ||
      typeof link.created !== 'number' ||
      !Number.isFinite(link.created) ||
      typeof link.token !== 'string' ||
      !/^[\w-]{43}$/.test(link.token)
    )
      throw new Error('Invalid share link.');
    return {
      link: {
        id: link.id,
        role: link.role,
        created: link.created,
        token: link.token,
      },
      access: parseAccess(data.access),
    };
  }
  async deleteShareLink(boardId: string, linkId: string) {
    return parseAccess(
      await this.call(
        'DELETE',
        '/' +
          encodeURIComponent(boardId) +
          '/links/' +
          encodeURIComponent(linkId),
      ),
    );
  }
  async redeemShareLink(boardId: string, token: string) {
    const data = (await this.call(
      'POST',
      '/' + encodeURIComponent(boardId) + '/share',
      JSON.stringify({ token }),
    )) as { boardId?: unknown; role?: unknown };
    if (!data || data.boardId !== boardId || !isBoardRole(data.role))
      throw new Error('Invalid share link response.');
    return { boardId, role: data.role };
  }
}
