import crypto from 'node:crypto';
import type http from 'node:http';
import { createAuthProxy } from './auth-proxy.js';
import {
  PREVIEW_PORT_COOKIE,
  constantTimeEqual,
  isSecureRequest,
  sinkCookieName,
  type AuthService,
} from './auth.js';

// ============================================================================
// Shows the web app being built in Preview (PREVIEW.md "Web pages"). Its dev server runs next to
// Sink, so "localhost" in Preview means Sink's machine, not the browser's. The page comes through
// a port of its own, behind Sink's login, at the root path, so dev servers that use absolute
// paths and live reload (such as Vite) work unchanged.
//
// Which local port a browser sees is kept in a cookie set by the open address below; Preview
// opens a page with `/__sink_preview/open?port=5173&path=/&grant=…`. The page comes from the
// Workspace, through the workspace service's forwarding.
//
// Only Sink chooses the port (review M2, finding 5): the open address changes the cookie only with
// a grant that Sink's own page got from Sink for that port. A page shown in Preview can't make one,
// so it can't send Preview (or another tab's Preview) to another of the machine's ports.
// ============================================================================

export { PREVIEW_PORT_COOKIE };
export const PREVIEW_OPEN_PATH = '/__sink_preview/open';

const LOCAL_HOSTS = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i;

/** How long Sink's grant to open a port stays good. Reloading the same port needs none. */
export const PREVIEW_GRANT_MS = 60 * 60_000;

function grantSignature(secret: string, port: number, expires: number): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`sink-preview-open:${port}:${expires}`, 'utf8')
    .digest('base64url');
}

/** Sink's grant to open `port` in Preview: when it runs out, and Sink's signature over both. */
export function previewGrant(secret: string, port: number, now = Date.now()): string {
  const expires = now + PREVIEW_GRANT_MS;
  return `${expires}.${grantSignature(secret, port, expires)}`;
}

/** Whether `grant` is Sink's, for this port, and still good. */
export function isPreviewGrant(
  secret: string,
  port: number,
  grant: string | null,
  now = Date.now(),
): boolean {
  const m = /^(\d{1,15})\.([\w-]{43})$/.exec(grant ?? '');
  if (!m) return false;
  const expires = Number(m[1]);
  if (expires <= now) return false;
  return constantTimeEqual(m[2]!, grantSignature(secret, port, expires));
}

export interface PreviewProxyOptions {
  auth: AuthService;
  /** Signs the grants that let the open address change the port (Sink's own secret). */
  secret: string;
  /** The address Sink itself was last opened at (`https://host:port`): only its page may show Preview. */
  sinkOrigin: () => string | null;
  /** Behind a trusted reverse proxy (SINK_TRUST_PROXY). */
  trustProxy: boolean;
  /** Sink's own ports, which Preview never shows. */
  blockedPorts: () => readonly number[];
}

function parsePort(raw: string | null | undefined): number | null {
  if (!raw || !/^\d{1,5}$/.test(raw)) return null;
  const port = Number(raw);
  return port >= 1 && port <= 65535 ? port : null;
}

function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return undefined;
}

/** A path on the page's own server: starts with one slash, never another address. */
export function safePreviewPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/';
  return raw;
}

/** The open address for a local page, as Preview's frame loads it (with Sink's grant when Sink gives it). */
export function previewOpenPath(port: number, pagePath: string, grant?: string): string {
  const open = `${PREVIEW_OPEN_PATH}?port=${port}&path=${encodeURIComponent(safePreviewPath(pagePath))}`;
  return grant ? `${open}&grant=${encodeURIComponent(grant)}` : open;
}

/**
 * A redirect from the page's server names its own address (http://localhost:5173/x). The
 * browser must stay on Preview's port: the same port becomes a plain path, another local port
 * goes through the open address.
 */
export function rewritePreviewLocation(location: string, currentPort: number): string {
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return location; // Already a path.
  }
  if (!LOCAL_HOSTS.test(url.hostname)) return location;
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  const pagePath = `${url.pathname}${url.search}${url.hash}`;
  return port === currentPort ? pagePath : previewOpenPath(port, pagePath);
}

export function createPreviewProxy(opts: PreviewProxyOptions): http.Server {
  const blocked = (port: number) => opts.blockedPorts().includes(port);
  return createAuthProxy({
    auth: opts.auth,
    sinkOrigin: opts.sinkOrigin,
    trustProxy: opts.trustProxy,
    handle: (req, res) => {
      const url = new URL(req.url ?? '/', 'http://preview');
      if (url.pathname !== PREVIEW_OPEN_PATH) return false;
      const port = parsePort(url.searchParams.get('port'));
      if (port === null || blocked(port)) {
        res.writeHead(400, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(
          port === null
            ? 'Preview needs a port, such as localhost:5173.'
            : 'Preview does not show Sink itself.',
        );
        return true;
      }
      // Over HTTPS the cookie goes only over HTTPS, with the same name prefix as Sink's own sign-in cookie.
      const secure = isSecureRequest(req, opts.trustProxy);
      // The port changes only with Sink's grant; opening the port Preview already shows needs none (a reload).
      const current = parsePort(
        cookieValue(req.headers.cookie, sinkCookieName(PREVIEW_PORT_COOKIE, secure)),
      );
      if (current !== port && !isPreviewGrant(opts.secret, port, url.searchParams.get('grant'))) {
        res.writeHead(403, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(
          `Preview didn't switch to localhost:${port}: only Sink can do that. Type the address in Preview's address bar.`,
        );
        return true;
      }
      res.writeHead(302, {
        Location: safePreviewPath(url.searchParams.get('path')),
        'Set-Cookie': `${sinkCookieName(PREVIEW_PORT_COOKIE, secure)}=${port}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`,
        'Cache-Control': 'no-store',
      });
      res.end();
      return true;
    },
    route: (req) => {
      const name = sinkCookieName(PREVIEW_PORT_COOKIE, isSecureRequest(req, opts.trustProxy));
      const port = parsePort(cookieValue(req.headers.cookie, name));
      if (port === null) return { status: 400, text: 'Open a local address in Preview first.' };
      if (blocked(port)) return { status: 400, text: 'Preview does not show Sink itself.' };
      return { port, host: `localhost:${port}` };
    },
    answerHeaders: (headers, route) => {
      const location = headers.location;
      if (typeof location === 'string')
        headers.location = rewritePreviewLocation(location, route.port);
      // A cookie the dev server sets for "localhost" would never come back on Sink's address.
      const cookies = headers['set-cookie'];
      if (Array.isArray(cookies)) {
        headers['set-cookie'] = cookies.map((c) =>
          c.replace(/;\s*Domain=(?:localhost|127\.0\.0\.1)\b/i, ''),
        );
      }
    },
    noAnswerText: 'Nothing answers at this address. Is the dev server running?',
  });
}
