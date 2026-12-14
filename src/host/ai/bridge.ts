/** Private local transport; deliberately independent of VS Code. */
import { createServer, type Server } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { invariant, record } from '../../board/model';
import { toolFailure } from '../../board/ai/errors';

export interface BridgeRecord {
  id: string;
  port: number;
  token: string;
  roots: string[];
}
export type BridgeDispatch = (
  workspace: string,
  tool: string,
  args: unknown,
) => Promise<unknown>;
export class LocalBridge {
  readonly id = randomUUID();
  private server?: Server;
  private starting?: Promise<void>;
  private disposed = false;
  private filename?: string;
  constructor(
    readonly directory: string,
    private readonly dispatch: BridgeDispatch,
  ) {}
  start(roots: string[]): Promise<void> {
    return (this.starting ??= this.listen(roots).catch((error: unknown) => {
      this.starting = undefined;
      throw error;
    }));
  }
  private async listen(roots: string[]): Promise<void> {
    invariant(!this.disposed, 'Bordje connection is closed.');
    roots = await Promise.all(roots.map((root) => fs.realpath(root)));
    const token = randomBytes(32).toString('hex');
    const server = createServer((req, res) => {
      const respond = (status: number, body: unknown): void => {
        res.writeHead(status, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(body));
      };
      const credential = Buffer.from(req.headers.authorization ?? '');
      const expected = Buffer.from(`Bearer ${token}`);
      if (
        req.headers.origin !== undefined ||
        req.headers['sec-fetch-site'] !== undefined ||
        credential.length !== expected.length ||
        !timingSafeEqual(credential, expected)
      ) {
        respond(403, { error: 'Forbidden' });
        return;
      }
      if (
        req.method !== 'POST' ||
        req.url !== '/rpc' ||
        req.headers.host !==
          `127.0.0.1:${(server.address() as { port: number }).port}`
      ) {
        respond(404, { error: 'Unknown endpoint' });
        return;
      }
      void (async () => {
        try {
          const chunks: Buffer[] = [];
          let length = 0;
          for await (const chunk of req) {
            const buffer = Buffer.from(chunk as Uint8Array);
            length += buffer.length;
            invariant(
              length <= 8 * 1024 * 1024,
              'AI edit request exceeds the transport size limit.',
            );
            chunks.push(buffer);
          }
          const input: unknown = JSON.parse(
            Buffer.concat(chunks).toString('utf8'),
          );
          invariant(
            record(input) &&
              typeof input.workspace === 'string' &&
              roots.includes(input.workspace) &&
              typeof input.tool === 'string',
            'Unknown workspace or request.',
          );
          const result = await this.dispatch(
            input.workspace,
            input.tool,
            input.args,
          );
          respond(200, { result });
        } catch (error) {
          respond(400, { error: toolFailure(error) });
        }
      })();
    });
    this.server = server;
    server.requestTimeout = 15000;
    server.headersTimeout = 10000;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    if (this.disposed) {
      server.close();
      return;
    }
    try {
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
      await fs.chmod(this.directory, 0o700);
      this.filename = path.join(this.directory, `${this.id}.json`);
      const record: BridgeRecord = {
        id: this.id,
        port: (server.address() as { port: number }).port,
        token,
        roots,
      };
      await fs.writeFile(this.filename, JSON.stringify(record), {
        mode: 0o600,
        flag: 'wx',
      });
      if (this.disposed) await fs.rm(this.filename, { force: true });
    } catch (error) {
      server.close();
      throw error;
    }
  }
  dispose(): void {
    this.disposed = true;
    this.server?.close();
    this.server?.closeAllConnections();
    if (this.filename)
      void fs.rm(this.filename, { force: true }).catch(() => undefined);
  }
}
