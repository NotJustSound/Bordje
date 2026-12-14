import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { invariant, record } from '../board/model';
import type { BridgeRecord } from '../host/ai/bridge';
import { AiToolError } from '../board/ai/errors';
const missing =
  'Open Bordje in the configured workspace, then run the Bordje connection setup command for your AI client if needed.';
export class BoardConnection {
  constructor(
    private readonly registry: string,
    private readonly workspace: string,
  ) {}
  private async records(): Promise<BridgeRecord[]> {
    const root = await fs.realpath(this.workspace);
    const entries = await fs.readdir(this.registry).catch(() => []);
    const records = await Promise.all(
      entries
        .filter((name) => /^[0-9a-f-]+\.json$/.test(name))
        .map(async (name): Promise<BridgeRecord | undefined> => {
          try {
            const filename = path.join(this.registry, name);
            const info = await fs.lstat(filename);
            invariant(
              info.isFile() &&
                !info.isSymbolicLink() &&
                info.size < 65536 &&
                (process.platform === 'win32' || (info.mode & 0o077) === 0),
              'Invalid connection record.',
            );
            const r: unknown = JSON.parse(await fs.readFile(filename, 'utf8'));
            invariant(
              record(r) &&
                typeof r.id === 'string' &&
                name === `${r.id}.json` &&
                Number.isInteger(r.port) &&
                Number(r.port) > 0 &&
                Number(r.port) < 65536 &&
                typeof r.token === 'string' &&
                /^[0-9a-f]{64}$/.test(r.token) &&
                Array.isArray(r.roots) &&
                r.roots.includes(root),
              'Invalid connection record.',
            );
            return r as unknown as BridgeRecord;
          } catch {
            return undefined;
          }
        }),
    );
    return records.filter((r): r is BridgeRecord => !!r);
  }
  private async request(
    connection: BridgeRecord,
    tool: string,
    args: unknown,
  ): Promise<unknown> {
    const response = await fetch(`http://127.0.0.1:${connection.port}/rpc`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `Bearer ${connection.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        workspace: await fs.realpath(this.workspace),
        tool,
        args,
      }),
    });
    const body: unknown = await response.json();
    invariant(record(body), 'Invalid Bordje response.');
    if (!response.ok && record(body.error)) {
      const failure = body.error;
      throw new AiToolError(
        String(failure.code ?? 'request_failed'),
        String(failure.message ?? 'Bordje request failed.'),
        String(failure.recovery ?? 'Check the request and retry.'),
        record(failure.details)
          ? failure.details
          : Array.isArray(failure.issues)
            ? { issues: failure.issues }
            : undefined,
      );
    }
    invariant(
      response.ok,
      typeof body.error === 'string' ? body.error : 'Bordje request failed.',
    );
    return body.result;
  }
  async call(tool: string, args: unknown): Promise<unknown> {
    const records = await this.records();
    if (tool === 'list_boards' || tool === 'create_empty_board') {
      const results = await Promise.allSettled(
        records.map(async (r) => ({
          connection: r,
          result: await this.request(r, 'list_boards', {}),
        })),
      );
      const live = results.filter((r) => r.status === 'fulfilled');
      invariant(live.length > 0, missing);
      if (tool === 'create_empty_board') {
        invariant(record(args), 'Invalid board creation arguments.');
        const candidates = live.filter(
          (r) =>
            args.windowId === undefined ||
            args.windowId === r.value.connection.id,
        );
        if (candidates.length !== 1)
          throw new AiToolError(
            'ambiguous_window',
            'Choose one connected window for board creation.',
            'Call list_boards and pass a listed windowId. Creation is never broadcast to multiple windows.',
            { windows: live.map((r) => ({ windowId: r.value.connection.id })) },
          );
        // Do not retry mutations in another window after transport failure.
        try {
          return await this.request(candidates[0].value.connection, tool, args);
        } catch (error) {
          if (
            error instanceof TypeError ||
            (error instanceof Error && error.name === 'TimeoutError')
          )
            throw new AiToolError(
              'creation_result_unknown',
              'The connection ended before board creation returned.',
              'Call list_boards and check the requested path in VS Code. The file may already exist; do not retry creation until checked.',
              { location: args.location, name: args.name },
            );
          throw error;
        }
      }
      return {
        boards: live.flatMap((r) =>
          record(r.value.result) && Array.isArray(r.value.result.boards)
            ? r.value.result.boards.map((board: unknown) =>
                record(board)
                  ? { ...board, windowId: r.value.connection.id }
                  : board,
              )
            : [],
        ),
        windows: live.map((r) => ({ windowId: r.value.connection.id })),
      };
    }
    invariant(
      record(args) && typeof args.boardHandle === 'string',
      'Choose a boardHandle from list_boards.',
    );
    const connection = records.find((r) =>
      (args.boardHandle as string).startsWith(`${r.id}:`),
    );
    invariant(connection, missing);
    try {
      return await this.request(connection, tool, args);
    } catch (error) {
      if (
        error instanceof TypeError ||
        (error instanceof Error && error.name === 'TimeoutError')
      )
        throw new Error(missing, { cause: error });
      throw error;
    }
  }
}
