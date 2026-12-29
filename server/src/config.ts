import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cannotStart } from './data-files.js';
import { writeFileAtomic } from './fs-utils.js';
import { hidePasses } from './provider-keys.js';
import { fileURLToPath } from 'node:url';

export interface SinkConfig {
  host: string;
  port: number;
  /** Where dsh's own page is shown, next to Sink: the same port inside and outside a container. */
  dshPort: number;
  /** Where Preview shows the web app being built, behind Sink's login: the same port inside and outside a container. */
  previewPort: number;
  /**
   * The port the browser uses for Preview and dsh's page when a reverse proxy serves them on another port than Sink
   * listens on, for example HTTPS on 3443 in front of 3090 (SINK_PREVIEW_PUBLIC_PORT, SINK_DSH_PUBLIC_PORT; INSTALL.md).
   */
  previewPublicPort?: number;
  dshPublicPort?: number;
  /** Only trust X-Forwarded-* headers when explicitly running behind a trusted reverse proxy (SINK_TRUST_PROXY=true). */
  trustProxy: boolean;
  /** Extra names Sink may be opened at (SINK_ALLOWED_HOSTS); plain addresses and localhost always work. */
  allowedHosts?: string[];
  users: Record<string, string>;
  sessionSecret: string;
  cookieTtlMs: number;
  webPushContact?: string;
  projectsDir: string;
  dataDir: string;
  /** The Files Panel's Storage root; default: the folder the data folder sits in (/data on the VPS). */
  filesStorageDir?: string;
  harnessesDir: string;
  webDistDir: string;
  sinkVersion: string;
  litellm: {
    baseUrl: string;
    apiKey: string;
  };
}

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3001;
const DEFAULT_DSH_PORT = 3089;
const DEFAULT_PREVIEW_PORT = 3090;
// No built-in LiteLLM address: it comes from LITELLM_BASE_URL or Settings (never source).
const DEFAULT_LITELLM_BASE_URL = '';
const DEFAULT_COOKIE_TTL_MS = 365 * 24 * 60 * 60 * 1000; // One year of inactivity

function parsePort(raw: string | undefined, fallback = DEFAULT_PORT): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
    return fallback;
  }
  return parsed;
}

function parseBooleanEnv(raw: string | undefined, defaultValue: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '0' || normalized === 'false' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  if (normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  return defaultValue;
}

function normalizeBaseUrl(raw: string | undefined): string {
  const value = (raw ?? '').trim() || DEFAULT_LITELLM_BASE_URL;
  return value.replace(/\/+$/, '');
}

function parseUsers(): Record<string, string> {
  const users: Record<string, string> = {};

  const multiRaw = process.env.SINK_USERS;
  if (multiRaw && multiRaw.trim()) {
    try {
      const parsed = JSON.parse(multiRaw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
          const username = key.trim();
          if (username && typeof val === 'string' && val.length > 0) {
            users[username] = val;
          }
        }
      }
    } catch {
      // Never log SINK_USERS contents as it contains passwords
      console.warn('[sink:config] Failed to parse SINK_USERS JSON; ignoring SINK_USERS.');
    }
  }

  const singleUser = (process.env.SINK_USER ?? '').trim();
  const singlePass = process.env.SINK_PASS ?? '';
  if (singleUser && singlePass.length > 0) {
    users[singleUser] = singlePass;
  }

  return users;
}

function loadOrCreateSessionSecret(dataDir: string): string {
  const envSecret = (process.env.SINK_SESSION_SECRET ?? '').trim();
  if (envSecret.length >= 16) {
    return envSecret;
  }

  const secretPath = path.join(dataDir, 'session-secret');
  if (!fs.existsSync(secretPath)) {
    const candidatePath = path.join(dataDir, '.session-secret-' + crypto.randomUUID());
    try {
      writeFileAtomic(candidatePath, crypto.randomBytes(32).toString('hex') + '\n', {
        mode: 0o600,
      });
      try {
        fs.linkSync(candidatePath, secretPath);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
    } finally {
      fs.rmSync(candidatePath, { force: true });
    }
  }

  // Never replaced by itself: a new one signs everybody out, and what is wrong here may be wrong with more files.
  let secret: string;
  try {
    secret = fs.readFileSync(secretPath, 'utf8').trim();
  } catch (err) {
    throw new Error(
      cannotStart(secretPath, `error ${(err as NodeJS.ErrnoException).code ?? 'unknown'}`),
      { cause: err },
    );
  }
  if (secret.length < 32)
    throw new Error(
      `Sink can't start, because its own file ${secretPath} is damaged: it is too short. It holds the secret that ` +
        'keeps people signed in, and nothing else. Put this file back from a backup, or delete only this file: Sink ' +
        'then makes a new one and everybody signs in again. No chat, setting or key is lost. ' +
        'See "When Sink does not start or hangs" in docs/KEEP-RUNNING.md.',
    );
  return secret;
}

/** A port from the environment, or undefined when it is not set or not a port. */
function optionalPort(raw: string | undefined): number | undefined {
  const value = (raw ?? '').trim();
  if (!/^\d{1,5}$/.test(value)) return undefined;
  const port = Number(value);
  return port >= 1 && port <= 65535 ? port : undefined;
}

/** Sink's version number: the one in the repository's own package.json. The parts' own numbers mean nothing. */
function resolvePackageVersion(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, '../../package.json'),
    path.resolve(currentDir, '../package.json'),
  ];
  for (const pkgPath of candidates) {
    try {
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
        if (pkg.version) return pkg.version;
      }
    } catch {
      // ignore
    }
  }
  return '0.0.0';
}

function resolveWebDistDir(): string {
  if (process.env.SINK_WEB_DIST_DIR) {
    return path.resolve(process.env.SINK_WEB_DIST_DIR);
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, '../../web/dist'),
    path.resolve(currentDir, '../../../web/dist'),
    path.resolve(process.cwd(), 'web/dist'),
    path.resolve(process.cwd(), '../web/dist'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }
  return candidates[0];
}

export function loadConfig(): SinkConfig {
  const dataDir = path.resolve(process.env.SINK_DATA_DIR || './.sink-data');
  const projectsDir = path.resolve(process.env.SINK_PROJECTS_DIR || './.sink-projects');

  fs.mkdirSync(dataDir, { recursive: true });
  // The projects folder is the Workspace's: the workspace service makes it when it starts.

  const host = (process.env.SINK_HOST ?? '').trim() || DEFAULT_HOST;
  const port = parsePort(process.env.SINK_PORT);
  const dshPort = parsePort(process.env.SINK_DSH_PORT, DEFAULT_DSH_PORT);
  const previewPort = parsePort(process.env.SINK_PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
  const previewPublicPort = optionalPort(process.env.SINK_PREVIEW_PUBLIC_PORT);
  const dshPublicPort = optionalPort(process.env.SINK_DSH_PUBLIC_PORT);
  const trustProxy = parseBooleanEnv(process.env.SINK_TRUST_PROXY, false);
  const allowedHosts = (process.env.SINK_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  const users = parseUsers();
  const sessionSecret = loadOrCreateSessionSecret(dataDir);

  const ttlHoursRaw = process.env.SINK_SESSION_TTL_HOURS;
  const ttlHours = ttlHoursRaw ? Number.parseFloat(ttlHoursRaw) : NaN;
  const cookieTtlMs =
    Number.isFinite(ttlHours) && ttlHours > 0
      ? Math.round(ttlHours * 60 * 60 * 1000)
      : DEFAULT_COOKIE_TTL_MS;

  const harnessesDir = process.env.SINK_HARNESSES_DIR
    ? path.resolve(process.env.SINK_HARNESSES_DIR)
    : path.join(dataDir, 'harnesses');

  const litellm = {
    baseUrl: normalizeBaseUrl(process.env.LITELLM_BASE_URL),
    apiKey: process.env.LITELLM_API_KEY ?? '',
  };

  if (Object.keys(users).length === 0) {
    console.warn(
      '[sink:config] No auth users configured (set SINK_USER + SINK_PASS or SINK_USERS). Login will reject all requests until configured.',
    );
  }

  return {
    host,
    port,
    dshPort,
    previewPort,
    ...(previewPublicPort ? { previewPublicPort } : {}),
    ...(dshPublicPort ? { dshPublicPort } : {}),
    trustProxy,
    allowedHosts,
    users,
    sessionSecret,
    cookieTtlMs,
    webPushContact: process.env.SINK_WEB_PUSH_CONTACT?.trim(),
    projectsDir,
    dataDir,
    ...(process.env.SINK_FILES_ROOT
      ? { filesStorageDir: path.resolve(process.env.SINK_FILES_ROOT) }
      : {}),
    harnessesDir,
    webDistDir: resolveWebDistDir(),
    sinkVersion: resolvePackageVersion(),
    litellm,
  };
}

/**
 * Redacts configured secret values from any string before logging or diagnostics export.
 */
export function redactSecrets(input: string, config: SinkConfig): string {
  let output = input;
  const secrets: string[] = [];

  if (config.litellm.apiKey && config.litellm.apiKey.length >= 4) {
    secrets.push(config.litellm.apiKey);
  }
  if (config.sessionSecret && config.sessionSecret.length >= 8) {
    secrets.push(config.sessionSecret);
  }
  for (const pass of Object.values(config.users)) {
    if (pass && pass.length >= 4) {
      secrets.push(pass);
    }
  }

  for (const secret of secrets) {
    if (output.includes(secret)) {
      output = output.split(secret).join('[REDACTED]');
    }
  }

  // Also redact Bearer tokens generically
  output = output.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]');
  // And every model gateway pass, whatever carried it (review M3, finding 13).
  return hidePasses(output);
}
