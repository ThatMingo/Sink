import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';

/** How long a provider's server may take to accept the connection. How long it takes to answer has no limit. */
const CONNECT_MS = 10_000;

// A kept connection is let go before a model server closes it by itself (many do after 5 seconds). `proxyEnv` as Node's
// own fetch does it: only when Sink is told to use a proxy that way.
const agentOptions = {
  keepAlive: true,
  timeout: 4_000,
  ...(process.env.NODE_USE_ENV_PROXY === '1' ? { proxyEnv: process.env } : {}),
};
const agents = { http: new http.Agent(agentOptions), https: new https.Agent(agentOptions) };

/** The same failure as `fetch` gives: "fetch failed", with what really went wrong as its cause. */
function failed(err: unknown): TypeError {
  // A name with several addresses fails once for each of them, without a text of its own.
  const cause = err instanceof AggregateError && err.errors.length ? (err.errors[0] as Error) : err;
  return new TypeError('fetch failed', { cause });
}

/** The answer's bytes as they are meant: unpacked when the server packed them although Sink didn't ask for that. */
function unpacked(answer: http.IncomingMessage): Readable {
  const kind = String(answer.headers['content-encoding'] ?? '').toLowerCase();
  const flush = { flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH };
  const unpack =
    kind === 'gzip' || kind === 'x-gzip'
      ? zlib.createGunzip(flush)
      : kind === 'deflate'
        ? zlib.createInflate(flush)
        : kind === 'br'
          ? zlib.createBrotliDecompress()
          : null;
  if (!unpack) return answer;
  answer.on('error', (err) => unpack.destroy(err));
  unpack.on('close', () => answer.destroy());
  return answer.pipe(unpack);
}

/**
 * `fetch` for a call to a model, without its time limits. Node's own `fetch` gives up when a server is silent for 5
 * minutes, before its first word or between two, and has no setting for that. A local model that reads a long chat on a
 * normal computer can need longer (the audit of 2026-12-27, fault 4). Here only the connection has a limit; the call
 * ends when the harness, or the user with Stop, ends it (`signal`), and when the other computer is gone (the system
 * asks it for a sign of life). It never follows a redirect.
 */
export const patientFetch: typeof fetch = (input, init = {}) =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const secure = url.protocol === 'https:';
    const body = init.body as Uint8Array | null | undefined;
    const headers: Record<string, string> = {
      accept: '*/*',
      'accept-encoding': 'identity',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (body) headers['content-length'] = String(body.byteLength);
    const req = (secure ? https : http).request(url, {
      method: init.method ?? 'GET',
      headers,
      agent: secure ? agents.https : agents.http,
      signal: init.signal ?? undefined,
    });
    const connecting = setTimeout(() => {
      const err = new Error(`no connection after ${CONNECT_MS / 1000} seconds`);
      req.destroy(Object.assign(err, { code: 'ETIMEDOUT' }));
    }, CONNECT_MS);
    const connected = () => clearTimeout(connecting);
    req.once('socket', (socket) => {
      socket.setKeepAlive(true, 30_000);
      if (req.reusedSocket || !socket.connecting) connected();
      else socket.once(secure ? 'secureConnect' : 'connect', connected);
    });
    req.once('close', connected);
    req.on('error', (err) => reject(failed(err)));
    req.once('response', (answer) => {
      try {
        const status = answer.statusCode ?? 0;
        const back = new Headers();
        for (let i = 0; i < answer.rawHeaders.length; i += 2)
          back.append(answer.rawHeaders[i], answer.rawHeaders[i + 1]);
        const empty = status === 204 || status === 205 || status === 304;
        if (empty) answer.on('error', () => {}).resume();
        const stream = empty ? null : (Readable.toWeb(unpacked(answer)) as ReadableStream);
        resolve(new Response(stream, { status, headers: back }));
      } catch (err) {
        // An answer that isn't proper HTTP (a status or a header no browser would take).
        reject(failed(err));
        req.destroy();
      }
    });
    req.end(body ?? undefined);
  });
