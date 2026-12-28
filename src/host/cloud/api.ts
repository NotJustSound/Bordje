import WebSocket from 'ws';
import { request } from 'node:https';
import { Client, ApiError } from '../../board/cloud';
import { invariant } from '../../board/model';

export const origin = 'https://bordje.dev';
export interface Session {
  id: string;
  login: string;
  token: string;
}

// The host on the minimum supported VS Code has no global fetch. Never follow redirects.
function send(
  path: string,
  options: { method: string; headers: Record<string, string>; body?: string },
) {
  return new Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>(
    (resolve, reject) => {
      const req = request(
        origin + path,
        {
          method: options.method,
          headers: options.headers,
          signal: AbortSignal.timeout(15000),
        },
        (response) => {
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > 2 * 1024 * 1024)
              response.destroy(new Error('Cloud response too large.'));
            else chunks.push(chunk);
          });
          response.on('error', reject);
          response.on('end', () => {
            const status = response.statusCode ?? 0;
            resolve({
              status,
              ok: status >= 200 && status < 300,
              json: async () => JSON.parse(Buffer.concat(chunks).toString()),
            });
          });
        },
      );
      req.on('error', reject);
      req.end(options.body);
    },
  );
}
export async function exchange(code: string) {
  invariant(
    /^[\w-]{43}$/.test(code),
    'Enter the one-time code from bordje.dev.',
  );
  const response = await send('/v1/pair', {
    method: 'POST',
    headers: { 'X-Bordje-Pair': code },
  });
  if (!response.ok)
    throw new Error('Pairing failed. Create a fresh code on bordje.dev.');
  const user = (await response.json()) as Session;
  invariant(
    typeof user.id === 'string' &&
      user.id &&
      typeof user.login === 'string' &&
      typeof user.token === 'string' &&
      /^[\w-]{43}$/.test(user.token),
    'Invalid cloud session.',
  );
  return user;
}
function credentials(user: Session) {
  return { Origin: origin, Cookie: '__Host-bordje=' + user.token };
}
export function connect(user: Session, expire: () => void) {
  return new Client(
    user.id,
    expire,
    () => {},
    (path, options) =>
      send(path, {
        ...options,
        headers: { ...options.headers, ...credentials(user) },
      }),
    (path, receive, closed) => {
      const socket = new WebSocket(origin.replace('https:', 'wss:') + path, {
        headers: credentials(user),
        maxPayload: 3 * 1024 * 1024,
        handshakeTimeout: 15000,
        perMessageDeflate: false,
        followRedirects: false,
      });
      socket.on('message', (data) => receive(data.toString()));
      socket.on('unexpected-response', (request, response) => {
        response.resume();
        request.destroy();
        if (response.statusCode === 401) expire();
        closed([403, 404].includes(response.statusCode ?? 0) ? 4003 : 1006);
      });
      socket.on('error', () => socket.terminate());
      socket.on('close', (code) => closed(code));
      return socket;
    },
  );
}
export async function logout(user: Session) {
  const response = await send('/v1/logout', {
    method: 'POST',
    headers: credentials(user),
  });
  if (!response.ok) throw new ApiError(response.status);
}
