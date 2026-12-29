import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import type { IncomingMessage } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import type { AuthUser } from '@sink/shared';
import type { SinkConfig } from './config.js';
import { describeDevice, LoginStore, type LoginRecord } from './logins.js';

export const SESSION_COOKIE_NAME = 'sink_session';
/** Which local port Preview shows, kept per browser (PREVIEW.md "Web pages"). */
export const PREVIEW_PORT_COOKIE = 'sink_preview_port';
/** Every cookie Sink sets. A page shown through Sink (Preview, dsh) never sees them, sets them or replaces them. */
export const SINK_COOKIES: readonly string[] = [SESSION_COOKIE_NAME, PREVIEW_PORT_COOKIE];

/**
 * A Sink cookie's name as the browser keeps it. Over HTTPS it has the `__Host-` prefix: browsers accept such a cookie
 * only with `Secure`, `Path=/` and no `Domain`, so a site on another name under the same domain can't set or shadow
 * it (RFC 6265bis, "Cookie Name Prefixes"). Plain HTTP can't use the prefix.
 */
export function sinkCookieName(name: string, secure: boolean): string {
  return secure ? `__Host-${name}` : name;
}

/** Whether a cookie name is one of Sink's, with or without the prefix. */
export function isSinkCookie(name: string): boolean {
  const plain = name.trim().replace(/^__Host-/i, '');
  return SINK_COOKIES.includes(plain);
}

/** Said when Sink is opened at a name it doesn't know (finding 14). */
export const HOST_REFUSED_TEXT =
  'Sink does not answer at this address. Open it at its own address, or add this name to SINK_ALLOWED_HOSTS.';

const PUBLIC_API_PATHS = new Set([
  '/api/health',
  '/api/auth/status',
  '/api/auth/login',
  '/api/auth/logout',
]);

interface SessionPayload {
  u: string;
  sid?: string;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

function sha256Digest(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Constant-time string comparison via fixed-length SHA-256 digests + timingSafeEqual.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const hashA = sha256Digest(a);
  const hashB = sha256Digest(b);
  return crypto.timingSafeEqual(hashA, hashB);
}

function signPayload(payloadB64: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadB64, 'utf8').digest('base64url');
}

function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  const parts = header.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

/** Whether the browser reached Sink over HTTPS: here, or through a trusted reverse proxy that says so. */
export function isSecureRequest(req: IncomingMessage | Request, trustProxy: boolean): boolean {
  if (trustProxy) {
    const forwardedProto = req.headers['x-forwarded-proto'];
    if (typeof forwardedProto === 'string') {
      const first = forwardedProto.split(',')[0]?.trim().toLowerCase();
      if (first === 'https') return true;
    }
  }
  if ('secure' in req && typeof req.secure === 'boolean' && req.secure) {
    return true;
  }
  const socket = req.socket as { encrypted?: boolean } | undefined;
  return Boolean(socket?.encrypted);
}

/** The host name in a Host header, lower-case, without port or IPv6 brackets. */
function hostName(header: string): string {
  const value = header.trim().toLowerCase();
  if (value.startsWith('['))
    return value.slice(1, value.indexOf(']') === -1 ? undefined : value.indexOf(']'));
  const colon = value.lastIndexOf(':');
  return colon === -1 ? value : value.slice(0, colon);
}

/**
 * Audit finding 14 (DNS rebinding): a web page can point a name of its own at Sink's address and
 * then talk to Sink as its own site. Only Sink's own names are accepted: any plain address
 * (such as the WireGuard one), localhost, this machine's name, and the names in SINK_ALLOWED_HOSTS.
 * A rebinding attack always uses a name the attacker owns, never a plain address.
 */
export function isAllowedHostHeader(
  header: string | undefined,
  allowedHosts: readonly string[] = [],
): boolean {
  if (header === undefined) return true; // Not from a browser: every browser sends a Host.
  const name = hostName(header);
  if (!name) return false;
  if (net.isIP(name) !== 0) return true;
  if (name === 'localhost' || name.endsWith('.localhost')) return true;
  const machine = os.hostname().toLowerCase();
  if (machine && (name === machine || name === `${machine}.local`)) return true;
  return allowedHosts.some((allowed) => allowed === '*' || allowed === name);
}

export class AuthService {
  private readonly config: SinkConfig;
  readonly logins: LoginStore;

  constructor(
    config: SinkConfig,
    private readonly onSessionRenewed?: (sessionId: string, token: string) => void,
    report?: (message: string) => void,
  ) {
    this.config = config;
    this.logins = new LoginStore({
      dataDir: config.dataDir,
      users: config.users,
      ttlMs: config.cookieTtlMs,
      report,
    });
  }

  /** False when the request names Sink by an address that isn't Sink's own (finding 14). */
  isAllowedHost(req: IncomingMessage | Request): boolean {
    const allowed = this.config.allowedHosts ?? [];
    if (!isAllowedHostHeader(req.headers.host, allowed)) return false;
    const forwarded = this.config.trustProxy ? req.headers['x-forwarded-host'] : undefined;
    if (typeof forwarded === 'string' && !isAllowedHostHeader(forwarded.split(',')[0], allowed))
      return false;
    return true;
  }

  hasConfiguredUsers(): boolean {
    return Object.keys(this.config.users).length > 0;
  }

  /** How long this address must wait before another password is checked (0: none). */
  loginWaitMs(ip: string): number {
    return this.logins.waitMs(ip);
  }

  checkLoginRateLimit(ip: string): boolean {
    return this.loginWaitMs(ip) === 0;
  }

  /** Returns how many wrong passwords in a row came from this address. */
  recordFailedLogin(ip: string): number {
    return this.logins.recordFailure(ip);
  }

  clearLoginFailures(ip: string): void {
    this.logins.clearFailures(ip);
  }

  verifyCredentials(username: string, password: string): AuthUser | null {
    const trimmedUser = username.trim();
    if (!trimmedUser || !password) return null;

    const entries = Object.entries(this.config.users);
    if (entries.length === 0) return null;

    let matchedUsername: string | null = null;
    for (const [configuredUser, configuredPass] of entries) {
      const userMatch = constantTimeEqual(trimmedUser, configuredUser);
      const passMatch = constantTimeEqual(password, configuredPass);
      if (userMatch && passMatch) {
        matchedUsername = configuredUser;
      }
    }

    return matchedUsername ? { username: matchedUsername } : null;
  }

  /** Signs a cookie for a sign-in that is already on the server's list. */
  createSessionToken(username: string, sessionId: string): string {
    const now = Date.now();
    const payload: SessionPayload = {
      u: username,
      sid: sessionId,
      iat: now,
      exp: now + this.config.cookieTtlMs,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = signPayload(payloadB64, this.config.sessionSecret);
    return `${payloadB64}.${sig}`;
  }

  verifySessionToken(token: string | undefined): AuthUser | null {
    return this.verifySession(token)?.user ?? null;
  }

  verifySession(token: string | undefined): { user: AuthUser; id: string } | null {
    if (!token || typeof token !== 'string') return null;
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0 || dotIdx === token.length - 1) return null;

    const payloadB64 = token.slice(0, dotIdx);
    const sig = token.slice(dotIdx + 1);
    const expectedSig = signPayload(payloadB64, this.config.sessionSecret);

    if (!constantTimeEqual(sig, expectedSig)) {
      return null;
    }

    try {
      const raw = Buffer.from(payloadB64, 'base64url').toString('utf8');
      const payload = JSON.parse(raw) as Partial<SessionPayload>;
      if (
        typeof payload.u !== 'string' ||
        typeof payload.exp !== 'number' ||
        payload.exp <= Date.now()
      ) {
        return null;
      }
      if (!Object.prototype.hasOwnProperty.call(this.config.users, payload.u)) {
        return null;
      }
      // A signed cookie alone isn't enough: its sign-in must still be on the server's list.
      if (typeof payload.sid !== 'string' || !this.logins.isLive(payload.sid, payload.u)) {
        return null;
      }
      return { user: { username: payload.u }, id: payload.sid };
    } catch {
      return null;
    }
  }

  getSessionToken(req: IncomingMessage | Request): string | undefined {
    const secure = isSecureRequest(req, this.config.trustProxy);
    return parseCookieHeader(req.headers.cookie)[sinkCookieName(SESSION_COOKIE_NAME, secure)];
  }

  getAuthenticatedUser(req: IncomingMessage | Request): AuthUser | null {
    return this.verifySessionToken(this.getSessionToken(req));
  }

  renewSession(req: Request, res: Response): AuthUser | null {
    const session = this.verifySession(this.getSessionToken(req));
    if (!session) return null;
    this.logins.touch(session.id);
    this.setSessionCookie(req, res, session.user.username, session.id);
    return session.user;
  }

  /** Starts a new sign-in for this browser and gives it its cookie. */
  startLogin(req: Request, res: Response, username: string): LoginRecord {
    const userAgent = req.headers['user-agent'];
    const login = this.logins.create(
      username,
      describeDevice(typeof userAgent === 'string' ? userAgent : undefined),
    );
    this.setSessionCookie(req, res, username, login.id);
    return login;
  }

  /** Ends sign-ins on the server; their cookies stop working everywhere. */
  endLogins(ids: string[]): string[] {
    return this.logins.remove(ids);
  }

  setSessionCookie(req: Request, res: Response, username: string, sessionId: string): void {
    const token = this.createSessionToken(username, sessionId);
    this.onSessionRenewed?.(sessionId, token);
    const secure = isSecureRequest(req, this.config.trustProxy);
    const maxAgeSec = Math.floor(this.config.cookieTtlMs / 1000);
    const parts = [
      `${sinkCookieName(SESSION_COOKIE_NAME, secure)}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSec}`,
    ];
    if (secure) {
      parts.push('Secure');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  clearSessionCookie(req: Request, res: Response): void {
    const secure = isSecureRequest(req, this.config.trustProxy);
    const parts = [
      `${sinkCookieName(SESSION_COOKIE_NAME, secure)}=`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      'Max-Age=0',
    ];
    if (secure) {
      parts.push('Secure');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  requireApiAuth = (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const fullPath = req.baseUrl ? `${req.baseUrl}${req.path}` : req.path;
    const normalizedPath = fullPath.replace(/\/+$/, '') || '/';
    if (PUBLIC_API_PATHS.has(normalizedPath)) {
      next();
      return;
    }

    const user = this.renewSession(req, res);
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    req.user = user;
    next();
  };
}
