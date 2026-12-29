import http from 'node:http';
import type { Duplex } from 'node:stream';
import {
  WORKSPACE_BUILD_HEADER,
  WORKSPACE_PROTOCOL_HEADER,
  WORKSPACE_TOKEN_HEADER,
} from '@sink/shared';
import { WorkspaceError, sendError } from './http.js';

/**
 * Plain web forwarding for Preview and dsh (SINK-ARCHITECTURE.md, section 5.1): `/forward/<port>/<path>` goes to
 * `localhost:<port>/<path>` inside the Workspace, live connections (WebSocket upgrades) included. The same as
 * code-server's `/proxy/<port>/` and Codespaces' forwarded ports. On these addresses the token comes in its own
 * header, so the browser's own `Authorization` reaches the program untouched; Sink's own headers never do.
 */

const FORWARD = /^\/forward\/(\d{1,5})(\/.*)?$/;

/** Headers that belong to one connection only (RFC 9110, section 7.6.1), plus Sink's own. */
const DROP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  WORKSPACE_TOKEN_HEADER,
  WORKSPACE_PROTOCOL_HEADER,
  WORKSPACE_BUILD_HEADER,
]);

export function isForward(pathname: string): boolean {
  return pathname === '/forward' || pathname.startsWith('/forward/');
}

/** The port and the rest of the address (with its query), or a plain refusal. */
export function forwardTarget(rawUrl: string): { port: number; path: string } {
  const queryAt = rawUrl.indexOf('?');
  const pathname = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt);
  const query = queryAt === -1 ? '' : rawUrl.slice(queryAt);
  const m = FORWARD.exec(pathname);
  const port = m ? Number(m[1]) : NaN;
  if (!m || port < 1 || port > 65535)
    throw new WorkspaceError('bad_request', 'Forward to /forward/<port>/…');
  return { port, path: `${m[2] ?? '/'}${query}` };
}

function forwardHeaders(
  headers: http.IncomingHttpHeaders,
  keepUpgrade: boolean,
): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = {};
  // Headers named in `Connection` are for this hop only too.
  const named = new Set(
    String(headers.connection ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || DROP.has(name) || named.has(name)) continue;
    out[name] = value;
  }
  if (keepUpgrade) {
    out.connection = 'Upgrade';
    out.upgrade = headers.upgrade;
  }
  return out;
}

function closedPort(port: number, err: NodeJS.ErrnoException): WorkspaceError {
  if (err.code === 'ECONNREFUSED')
    return new WorkspaceError('port_closed', `Nothing listens on port ${port} in the Workspace`);
  return new WorkspaceError('port_closed', `Port ${port}: ${err.message}`);
}

/** A plain request: the answer comes back as it is, streamed both ways. */
export function forwardRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
  const { port, path } = forwardTarget(req.url ?? '/');
  const out = http.request({
    host: '127.0.0.1',
    port,
    method: req.method,
    path,
    headers: forwardHeaders(req.headers, false),
  });
  out.on('response', (answer) => {
    const headers: http.OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(answer.headers))
      if (value !== undefined && !DROP.has(name)) headers[name] = value;
    // The program's answer as it is: nothing of the service's own.
    res.removeHeader(WORKSPACE_PROTOCOL_HEADER);
    res.removeHeader(WORKSPACE_BUILD_HEADER);
    res.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers);
    answer.pipe(res);
    answer.on('error', () => res.destroy());
  });
  out.on('error', (err: NodeJS.ErrnoException) => sendError(res, closedPort(port, err)));
  // The browser gave up: so does the program's request.
  res.on('close', () => {
    if (!res.writableFinished) out.destroy();
  });
  req.pipe(out);
}

/** A live connection: the program's 101 answer comes back as it is, then the two sockets are joined. */
export function forwardUpgrade(
  req: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
  refuse: (err: WorkspaceError) => void,
): void {
  const { port, path } = forwardTarget(req.url ?? '/');
  const out = http.request({
    host: '127.0.0.1',
    port,
    method: req.method,
    path,
    headers: forwardHeaders(req.headers, true),
  });
  socket.on('error', () => out.destroy());
  out.on('error', (err: NodeJS.ErrnoException) => refuse(closedPort(port, err)));
  out.on('response', (answer) => {
    // The program said no to the upgrade: pass its answer on and end.
    // The body is passed on as read (no longer in chunks), so it ends with the connection.
    const lines = [`HTTP/1.1 ${answer.statusCode} ${answer.statusMessage ?? ''}`];
    for (let i = 0; i < answer.rawHeaders.length; i += 2)
      if (!DROP.has(answer.rawHeaders[i]!.toLowerCase()))
        lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`);
    lines.push('connection: close');
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    answer.pipe(socket);
  });
  out.on('upgrade', (answer, upstream, upstreamHead) => {
    const lines = [`HTTP/1.1 101 ${answer.statusMessage ?? 'Switching Protocols'}`];
    for (let i = 0; i < answer.rawHeaders.length; i += 2)
      lines.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`);
    socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (upstreamHead.length) socket.write(upstreamHead);
    if (head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    upstream.on('close', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
  });
  out.end();
}
