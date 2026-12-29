import http from 'node:http';
import type { Duplex } from 'node:stream';
import { WORKSPACE_PROTOCOL_HEADER, isWorkspaceErrorKind } from '@sink/shared';
import { isSameOriginUpgrade } from './app.js';
import { HOST_REFUSED_TEXT, isSinkCookie, type AuthService } from './auth.js';
import type { WorkspaceClient } from './workspace/client.js';
import { workspaceHost } from './workspace/host.js';

// ============================================================================
// A page from the Workspace shown behind Sink's login, on a port of its own: dsh's own page, and
// the web app being built in Preview. Its own port makes it another origin than Sink's, so the
// page can't act as Sink. It comes through the workspace service's forwarding
// (`/forward/<port>/…`), and none of Sink's cookies ever reach it or come back from it.
// ============================================================================

export const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/** A Cookie header without any of Sink's own cookies. */
export function withoutSinkCookie(header: string | undefined): string | undefined {
  const kept = (header ?? '')
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c && !isSinkCookie(c.split('=')[0]));
  return kept.length ? kept.join('; ') : undefined;
}

/** The page's `Set-Cookie` lines, without any that would set or replace one of Sink's cookies. */
function withoutSinkSetCookie(lines: readonly string[] | undefined): string[] {
  return (lines ?? []).filter((c) => !isSinkCookie(c.split('=')[0]));
}

/** The page's own policy, except for who may show it in a frame: only Sink's page. */
export function framePolicy(
  policy: string | string[] | undefined,
  sinkOrigin: string | null,
): string {
  const kept = (Array.isArray(policy) ? policy.join(';') : (policy ?? ''))
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !/^frame-ancestors\b/i.test(d));
  kept.push(`frame-ancestors 'self'${sinkOrigin ? ` ${sinkOrigin}` : ''}`);
  return kept.join('; ');
}

/** Where one request goes, or why it can't. */
export type ProxyRoute =
  | {
      port: number;
      /** Host header the page's server sees; left out, the browser's own Host goes through. */
      host?: string;
    }
  | { status: number; text: string };

export interface AuthProxyOptions {
  auth: AuthService;
  /** The address Sink itself was last opened at (`https://host:port`): only its page may show this one. */
  sinkOrigin: () => string | null;
  /**
   * Behind a trusted reverse proxy (SINK_TRUST_PROXY): the address the browser used comes from its X-Forwarded-Host,
   * the same rule as Sink's own page.
   */
  trustProxy: boolean;
  /** Where a signed-in request goes. */
  route: (req: http.IncomingMessage) => ProxyRoute;
  /** Answers a signed-in request itself instead of passing it on; returns true when it did. */
  handle?: (req: http.IncomingMessage, res: http.ServerResponse) => boolean;
  /** Changes the answer's headers before they go to the browser. */
  answerHeaders?: (
    headers: http.OutgoingHttpHeaders,
    route: Extract<ProxyRoute, { port: number }>,
  ) => void;
  /** Said when the page's server doesn't answer. */
  noAnswerText: string;
  /**
   * How long Sink waits for the first answer (its headers) once the request is sent, or for a live connection to
   * be taken; then it gives up and closes both ends. A dev server compiling a first page can take a while.
   */
  firstAnswerMs?: number;
}

/** Default wait for a page's first answer (review M2, finding 8: there was none). */
export const FIRST_ANSWER_MS = 120_000;
/** A page server that didn't answer in time. */
export const NO_ANSWER_IN_TIME = "The page's server didn't answer in time.";

function requestHeaders(
  req: http.IncomingMessage,
  route: Extract<ProxyRoute, { port: number }>,
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (!HOP_BY_HOP.has(name)) headers[name] = value;
  }
  const cookie = withoutSinkCookie(req.headers.cookie);
  if (cookie) headers.cookie = cookie;
  else delete headers.cookie;
  if (route.host) {
    headers.host = route.host;
    // Dev servers check that their page talks to them from their own address.
    if (typeof req.headers.origin === 'string') headers.origin = `http://${route.host}`;
    delete headers.referer;
  }
  return headers;
}

export function createAuthProxy(opts: AuthProxyOptions): http.Server {
  const refuse = (req: http.IncomingMessage): { status: number; text: string } | null => {
    if (!opts.auth.isAllowedHost(req)) return { status: 421, text: HOST_REFUSED_TEXT };
    if (!opts.auth.verifySessionToken(opts.auth.getSessionToken(req))) {
      return { status: 401, text: 'Sign in to Sink first.' };
    }
    const changes = req.method !== 'GET' && req.method !== 'HEAD';
    if ((changes || req.headers.upgrade) && !isSameOriginUpgrade(req, opts.trustProxy)) {
      return { status: 403, text: 'Not allowed from another page.' };
    }
    return null;
  };

  /** The service, or why it can't be asked. */
  const service = async (): Promise<WorkspaceClient | { status: number; text: string }> => {
    try {
      return (await workspaceHost(5_000)).client;
    } catch (err) {
      return { status: 503, text: err instanceof Error ? err.message : 'Workspace not reachable' };
    }
  };

  /** The service answered itself (nothing listens at the port, or it refused): its reason, in plain words. */
  const serviceRefusal = async (answer: http.IncomingMessage): Promise<string> => {
    let text = '';
    try {
      for await (const chunk of answer) {
        text += String(chunk);
        if (text.length > 64 * 1024) break;
      }
    } catch {
      // The reply was cut off (review M2, finding 8: this was an uncaught failure).
      return 'Workspace not reachable';
    }
    try {
      const { error } = JSON.parse(text) as { error?: { kind?: unknown; message?: unknown } };
      if (isWorkspaceErrorKind(error?.kind) && error.kind === 'port_closed')
        return opts.noAnswerText;
      if (typeof error?.message === 'string') return `Workspace: ${error.message}`;
    } catch {
      // Not the service's error body: said plainly below.
    }
    return 'Workspace not reachable';
  };

  const plain = (res: http.ServerResponse, status: number, text: string) => {
    if (res.headersSent) {
      // Part of the page went out already: adding words would corrupt it, so the browser sees it cut off.
      res.destroy();
      return;
    }
    res.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Security-Policy': framePolicy(undefined, opts.sinkOrigin()),
      'Cache-Control': 'no-store',
    });
    res.end(text);
  };
  const firstAnswerMs = opts.firstAnswerMs ?? FIRST_ANSWER_MS;

  const server = http.createServer((req, res) => {
    let route: ProxyRoute;
    try {
      // A malformed request target (e.g. "//") makes `new URL(...)` throw inside `handle`/`route`. This callback runs
      // synchronously under the raw HTTP server, so an escaping throw became an uncaughtException and crash-guard shut
      // all of Core down. Turn it into a plain 400 instead (audit 2026-12-24).
      const refusal = refuse(req);
      if (!refusal && opts.handle?.(req, res)) return;
      route = refusal ?? opts.route(req);
    } catch {
      plain(res, 400, 'Bad request');
      return;
    }
    if ('status' in route) {
      plain(res, route.status, route.text);
      return;
    }
    void (async () => {
      const client = await service();
      if (!('forward' in client)) {
        plain(res, client.status, client.text);
        return;
      }
      if (res.destroyed) return;
      const upstream = client.forward(
        route.port,
        req.url ?? '/',
        req.method ?? 'GET',
        requestHeaders(req, route),
      );
      // The wait for the first answer starts once the whole request is sent (a big upload isn't cut short).
      let waiting: NodeJS.Timeout | null = null;
      const stopWaiting = () => {
        if (waiting) clearTimeout(waiting);
        waiting = null;
      };
      upstream.on('finish', () => {
        waiting = setTimeout(() => {
          upstream.destroy();
          plain(res, 504, NO_ANSWER_IN_TIME);
        }, firstAnswerMs);
        waiting.unref();
      });
      upstream.on('close', stopWaiting);
      upstream.on('response', (answer) => {
        stopWaiting();
        if (answer.headers[WORKSPACE_PROTOCOL_HEADER] !== undefined) {
          void serviceRefusal(answer).then((text) => plain(res, 502, text));
          return;
        }
        const headers: http.OutgoingHttpHeaders = {};
        for (const [name, value] of Object.entries(answer.headers)) {
          if (!HOP_BY_HOP.has(name) && name !== 'x-frame-options') headers[name] = value;
        }
        const cookies = withoutSinkSetCookie(answer.headers['set-cookie']);
        if (cookies.length) headers['set-cookie'] = cookies;
        else delete headers['set-cookie'];
        headers['content-security-policy'] = framePolicy(
          answer.headers['content-security-policy'],
          opts.sinkOrigin(),
        );
        opts.answerHeaders?.(headers, route);
        res.writeHead(answer.statusCode ?? 502, headers);
        answer.pipe(res);
        // A reply cut off on the way: the browser's end is closed too, never left waiting.
        answer.on('error', () => res.destroy());
        answer.on('aborted', () => res.destroy());
      });
      upstream.on('error', () => {
        stopWaiting();
        plain(res, 503, 'Workspace not reachable');
      });
      // The browser went away (or its request broke off): the Workspace's end goes too.
      res.on('close', () => upstream.destroy());
      req.on('error', () => upstream.destroy());
      req.pipe(upstream);
    })();
  });

  const sockets = new Set<Duplex>();
  server.on('upgrade', (req, socket: Duplex, head) => {
    let route: ProxyRoute;
    try {
      // Same guard as the request callback: a malformed target must not throw out of this sync handler (audit 2026-12-24).
      const refusal = refuse(req);
      route = refusal ?? opts.route(req);
    } catch {
      socket.end(`HTTP/1.1 400 Refused\r\nConnection: close\r\n\r\n`);
      return;
    }
    if ('status' in route) {
      socket.end(`HTTP/1.1 ${route.status} Refused\r\nConnection: close\r\n\r\n`);
      return;
    }
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    void (async () => {
      const client = await service();
      if (!('forward' in client)) {
        socket.end(`HTTP/1.1 ${client.status} Refused\r\nConnection: close\r\n\r\n`);
        return;
      }
      if (socket.destroyed) return;
      const upstream = client.forward(route.port, req.url ?? '/', req.method ?? 'GET', {
        ...requestHeaders(req, route),
        connection: 'Upgrade',
        upgrade: req.headers.upgrade,
      });
      const waiting = setTimeout(() => {
        upstream.destroy();
        socket.end(`HTTP/1.1 504 No answer\r\nConnection: close\r\n\r\n`);
      }, firstAnswerMs);
      waiting.unref();
      upstream.on('close', () => clearTimeout(waiting));
      // The browser went before the page answered: nothing is left open in the Workspace.
      const browserGone = () => upstream.destroy();
      socket.on('close', browserGone);
      upstream.on('upgrade', (answer, upstreamSocket: Duplex, upstreamHead) => {
        clearTimeout(waiting);
        socket.off('close', browserGone);
        if (socket.destroyed) {
          upstreamSocket.destroy();
          return;
        }
        const lines = [`HTTP/1.1 101 ${answer.statusMessage || 'Switching Protocols'}`];
        for (let i = 0; i < answer.rawHeaders.length; i += 2) {
          const name = answer.rawHeaders[i];
          if (name.toLowerCase() === 'set-cookie') continue;
          lines.push(`${name}: ${answer.rawHeaders[i + 1]}`);
        }
        socket.write(`${lines.join('\r\n')}\r\n\r\n`);
        if (upstreamHead.length) socket.write(upstreamHead);
        if (head.length) upstreamSocket.write(head);
        upstreamSocket.pipe(socket).pipe(upstreamSocket);
        // SINK-50 applies here too: the connection ends with the sign-in.
        const check = setInterval(() => {
          if (!opts.auth.verifySessionToken(opts.auth.getSessionToken(req))) socket.destroy();
        }, 30_000);
        check.unref();
        const end = () => {
          clearInterval(check);
          socket.destroy();
          upstreamSocket.destroy();
        };
        for (const s of [socket, upstreamSocket]) {
          s.on('error', end);
          s.on('close', end);
        }
      });
      upstream.on('response', (answer) => {
        clearTimeout(waiting);
        socket.end(
          `HTTP/1.1 ${answer.statusCode} ${answer.statusMessage}\r\nConnection: close\r\n\r\n`,
        );
        answer.on('error', () => undefined);
        answer.resume();
      });
      upstream.on('error', () => {
        clearTimeout(waiting);
        socket.destroy();
      });
      socket.on('error', () => upstream.destroy());
      upstream.end();
    })();
  });

  const close = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => {
    for (const socket of sockets) socket.destroy();
    server.closeAllConnections();
    return close(cb);
  }) as typeof server.close;
  return server;
}
