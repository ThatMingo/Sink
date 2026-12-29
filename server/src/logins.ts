import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './fs-utils.js';

/**
 * The server's list of sign-ins (audit 2026-12-07, findings 4 and 10).
 *
 * A login cookie only works while its sign-in is on this list, so Log out, "Sign out other
 * devices" and a password change really end it. The list also keeps the wrong-password counts,
 * so a restart doesn't reset the wait between guesses.
 */

export interface LoginRecord {
  id: string;
  username: string;
  /** A short, readable name such as "Safari on iPhone", taken from the browser's own description. */
  device: string;
  createdAt: number;
  lastUsedAt: number;
}

interface PasswordCheck {
  salt: string;
  hash: string;
}

interface FailureEntry {
  /** Wrong passwords in a row from this address. */
  count: number;
  last: number;
}

interface LoginsFile {
  version: 1;
  /** A slow, salted fingerprint of each user's password: a different password ends that user's sign-ins. */
  passwords: Record<string, PasswordCheck>;
  logins: LoginRecord[];
  failures: Record<string, FailureEntry>;
  /** Times of recent wrong passwords from any address. */
  recentFailures: number[];
}

/** Wrong passwords in a row from one address before Sink starts to make it wait. */
export const FREE_FAILURES = 5;
/** The longest wait between two guesses from one address. */
export const MAX_FAILURE_WAIT_MS = 15 * 60 * 1000;
/** Wrong passwords from all addresses together, per hour, before every new sign-in waits. */
export const GLOBAL_FAILURES_PER_HOUR = 100;
const GLOBAL_WINDOW_MS = 60 * 60 * 1000;
/** An address's count is forgotten a day after its last wrong password. */
const FAILURE_MEMORY_MS = 24 * 60 * 60 * 1000;
/** How often "last used" is saved to disk at most (it is kept in memory right away). */
const LAST_USED_SAVE_MS = 60 * 1000;

function passwordHash(password: string, salt: string): string {
  return crypto.scryptSync(password, Buffer.from(salt, 'hex'), 32).toString('hex');
}

/** Turns a browser's User-Agent into a short name like "Chrome on Mac". */
export function describeDevice(userAgent: string | undefined): string {
  const ua = userAgent ?? '';
  const system = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /CrOS/.test(ua)
              ? 'ChromeOS'
              : /Linux/.test(ua)
                ? 'Linux'
                : '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\/|FxiOS\//.test(ua)
      ? 'Firefox'
      : /OPR\//.test(ua)
        ? 'Opera'
        : /Chrome\/|CriOS\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : '';
  if (browser && system) return `${browser} on ${system}`;
  return browser || system || 'Unknown device';
}

export class LoginStore {
  private readonly file: string;
  private state: LoginsFile;
  private readonly byId = new Map<string, LoginRecord>();
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly options: {
      dataDir: string;
      users: Record<string, string>;
      ttlMs: number;
      report?: (message: string) => void;
    },
  ) {
    this.file = path.join(options.dataDir, 'logins.json');
    this.state = this.load();
    const now = Date.now();
    let changed = false;

    // A changed password ends every sign-in of that user; a removed user's sign-ins go too.
    const passwords: Record<string, PasswordCheck> = {};
    const keepUsers = new Set<string>();
    for (const [username, password] of Object.entries(options.users)) {
      const saved = this.state.passwords[username];
      if (saved && passwordHash(password, saved.salt) === saved.hash) {
        passwords[username] = saved;
        keepUsers.add(username);
        continue;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      passwords[username] = { salt, hash: passwordHash(password, salt) };
      changed = true;
    }
    const logins = this.state.logins.filter(
      (login) => keepUsers.has(login.username) && login.lastUsedAt + options.ttlMs > now,
    );
    if (logins.length !== this.state.logins.length) changed = true;
    if (Object.keys(this.state.passwords).some((u) => !passwords[u])) changed = true;
    this.state = { ...this.state, passwords, logins };
    for (const login of logins) this.byId.set(login.id, login);
    if (this.pruneFailures(now)) changed = true;
    if (changed) this.save();
  }

  private load(): LoginsFile {
    const empty: LoginsFile = {
      version: 1,
      passwords: {},
      logins: [],
      failures: {},
      recentFailures: [],
    };
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.options.report?.('Sink could not read its list of sign-ins; everyone signs in again.');
      }
      return empty;
    }
    try {
      const saved = JSON.parse(raw) as Partial<LoginsFile>;
      const passwords: Record<string, PasswordCheck> = {};
      for (const [user, check] of Object.entries(saved.passwords ?? {})) {
        if (check && typeof check.salt === 'string' && typeof check.hash === 'string')
          passwords[user] = check;
      }
      const logins = (Array.isArray(saved.logins) ? saved.logins : []).filter(
        (l): l is LoginRecord =>
          !!l &&
          typeof l.id === 'string' &&
          typeof l.username === 'string' &&
          typeof l.device === 'string' &&
          Number.isFinite(l.createdAt) &&
          Number.isFinite(l.lastUsedAt),
      );
      const failures: Record<string, FailureEntry> = {};
      for (const [ip, entry] of Object.entries(saved.failures ?? {})) {
        if (entry && Number.isFinite(entry.count) && Number.isFinite(entry.last))
          failures[ip] = entry;
      }
      const recentFailures = (
        Array.isArray(saved.recentFailures) ? saved.recentFailures : []
      ).filter((t): t is number => Number.isFinite(t));
      return { version: 1, passwords, logins, failures, recentFailures };
    } catch {
      this.options.report?.("Sink's list of sign-ins was damaged; everyone signs in again.");
      return empty;
    }
  }

  private save(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      writeFileAtomic(this.file, JSON.stringify(this.state), { mode: 0o600 });
    } catch {
      this.options.report?.('Sink could not save its list of sign-ins.');
    }
  }

  private saveSoon(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.save(), LAST_USED_SAVE_MS);
    this.saveTimer.unref();
  }

  /** Writes anything still waiting, such as a "last used" time. */
  flush(): void {
    if (this.saveTimer) this.save();
  }

  // ---- Sign-ins ----

  create(username: string, device: string): LoginRecord {
    const now = Date.now();
    const login: LoginRecord = {
      id: crypto.randomUUID(),
      username,
      device,
      createdAt: now,
      lastUsedAt: now,
    };
    this.state.logins = this.state.logins.filter((l) => l.lastUsedAt + this.options.ttlMs > now);
    this.state.logins.push(login);
    this.byId.clear();
    for (const l of this.state.logins) this.byId.set(l.id, l);
    this.save();
    return login;
  }

  isLive(id: string, username?: string): boolean {
    const login = this.byId.get(id);
    if (!login) return false;
    if (username !== undefined && login.username !== username) return false;
    return login.lastUsedAt + this.options.ttlMs > Date.now();
  }

  /** Marks a sign-in as just used, which also keeps it from running out. */
  touch(id: string): void {
    const login = this.byId.get(id);
    if (!login) return;
    login.lastUsedAt = Date.now();
    this.saveSoon();
  }

  list(username: string): LoginRecord[] {
    const now = Date.now();
    return this.state.logins
      .filter((l) => l.username === username && l.lastUsedAt + this.options.ttlMs > now)
      .map((l) => ({ ...l }));
  }

  /** Ends the given sign-ins; returns the ones that were live. */
  remove(ids: string[]): string[] {
    const wanted = new Set(ids);
    const removed = this.state.logins.filter((l) => wanted.has(l.id)).map((l) => l.id);
    if (removed.length === 0) return [];
    this.state.logins = this.state.logins.filter((l) => !wanted.has(l.id));
    for (const id of removed) this.byId.delete(id);
    this.save();
    return removed;
  }

  // ---- Wrong passwords ----

  private pruneFailures(now: number): boolean {
    let changed = false;
    for (const [ip, entry] of Object.entries(this.state.failures)) {
      if (now - entry.last > FAILURE_MEMORY_MS) {
        delete this.state.failures[ip];
        changed = true;
      }
    }
    const recent = this.state.recentFailures.filter((t) => now - t < GLOBAL_WINDOW_MS);
    if (recent.length !== this.state.recentFailures.length) {
      this.state.recentFailures = recent;
      changed = true;
    }
    return changed;
  }

  /** How long this address must wait before Sink checks another password from it (0: no wait). */
  waitMs(ip: string, now = Date.now()): number {
    this.pruneFailures(now);
    let wait = 0;
    const entry = this.state.failures[ip];
    if (entry && entry.count >= FREE_FAILURES) {
      const step = Math.min(MAX_FAILURE_WAIT_MS, 1000 * 2 ** (entry.count - FREE_FAILURES));
      wait = Math.max(0, entry.last + step - now);
    }
    const recent = this.state.recentFailures;
    if (recent.length >= GLOBAL_FAILURES_PER_HOUR) {
      // Wait until enough of the hour's wrong passwords are old enough to drop out.
      const oldestThatMustGo = recent[recent.length - GLOBAL_FAILURES_PER_HOUR];
      wait = Math.max(wait, oldestThatMustGo + GLOBAL_WINDOW_MS - now);
    }
    return wait;
  }

  /** Counts one wrong password; returns how many in a row came from this address. */
  recordFailure(ip: string, now = Date.now()): number {
    this.pruneFailures(now);
    const entry = this.state.failures[ip] ?? { count: 0, last: now };
    entry.count += 1;
    entry.last = now;
    this.state.failures[ip] = entry;
    this.state.recentFailures.push(now);
    // Keep the file small even under a flood.
    if (this.state.recentFailures.length > GLOBAL_FAILURES_PER_HOUR * 2) {
      this.state.recentFailures = this.state.recentFailures.slice(-GLOBAL_FAILURES_PER_HOUR * 2);
    }
    const ips = Object.keys(this.state.failures);
    if (ips.length > 1000) {
      ips.sort((a, b) => this.state.failures[a].last - this.state.failures[b].last);
      for (const old of ips.slice(0, ips.length - 1000)) delete this.state.failures[old];
    }
    this.save();
    return entry.count;
  }

  clearFailures(ip: string): void {
    if (!this.state.failures[ip]) return;
    delete this.state.failures[ip];
    this.save();
  }
}
