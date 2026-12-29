/**
 * The environment every program started for an agent gets (docs/WORK/SPILLAGE-PLAN.md, step 2).
 * One file for the lists: harness programs, and the Terminal / Run / Test shells. Sink's own secrets
 * (SINK_PASS, SINK_USERS, SINK_SESSION_SECRET, LITELLM_API_KEY…) are in none of them.
 */
import path from 'node:path';
import { internetEnv } from '../two-boxes.js';
import { committerEnv } from './committer.js';
import { agentUser } from './launch.js';

/**
 * Non-secret development-toolchain locations (SINK playground, persistent /data/tools).
 * Forwarded to terminals, Run/Test processes and harness subprocesses so that tools
 * installed in persistent storage (Rust, Go, Java, Android, Gradle) work the same
 * everywhere. These are directory paths only — never credentials.
 */
export const TOOLCHAIN_ENV_KEYS = [
  'CARGO_HOME',
  'RUSTUP_HOME',
  'GOPATH',
  'JAVA_HOME',
  'ANDROID_HOME',
  'GRADLE_USER_HOME',
] as const;

/**
 * Explicit allowlist of safe OS/runtime environment variables forwarded to harness
 * subprocesses (SINK-44 / SINK-WEB.md §3).
 *
 * Sink's own secrets (`SINK_PASS`, `SINK_USERS`, `SINK_SESSION_SECRET`, etc.) and
 * arbitrary unrelated credentials from the server process are NEVER forwarded.
 */
export const HARNESS_BASE_ENV_ALLOWLIST = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TERM',
  'COLORTERM',
  'TMPDIR',
  'TEMP',
  'TMP',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'XDG_STATE_HOME',
  'XDG_RUNTIME_DIR',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'LC_MESSAGES',
  'TZ',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'SYSTEMROOT',
  'COMSPEC',
  'WINDIR',
  ...TOOLCHAIN_ENV_KEYS,
] as const;

/**
 * With agents as their own user (docs/WORK/WALL-PLAN.md, step 4), a few of Sink's own values must not be passed on:
 * the user name is the agents', and Sink's temporary folder (inside its private data folder) is replaced by the
 * normal `/tmp`. Nothing changes without an agent user. In a Workspace box, programs also learn the way to the internet.
 * After a GitHub login, Git also learns whose commits it makes (committer.ts).
 */
function asAgentsOwn(env: Record<string, string | undefined>): void {
  Object.assign(env, internetEnv(), committerEnv());
  const user = agentUser();
  if (!user) return;
  env.USER = user;
  env.LOGNAME = user;
  delete env.TMPDIR;
  delete env.TEMP;
  delete env.TMP;
}

export interface BuildBaseHarnessEnvOptions {
  /** Extra directories to prepend to PATH (e.g. Sink-managed harness binaries). */
  prependPaths?: string[];
  /** Optional source environment to read allowlisted vars from (defaults to process.env). */
  sourceEnv?: NodeJS.ProcessEnv;
  /** Harness-specific variables to set on top of the allowlist. */
  extra?: Record<string, string | undefined>;
}

/**
 * Builds a clean subprocess environment containing ONLY the explicit base allowlist
 * plus the caller-provided harness-specific variables.
 */
export function buildAllowlistedHarnessEnv(
  opts: BuildBaseHarnessEnvOptions = {},
): Record<string, string> {
  const source = opts.sourceEnv ?? process.env;
  const env: Record<string, string> = {};

  for (const key of HARNESS_BASE_ENV_ALLOWLIST) {
    const val = source[key];
    if (typeof val === 'string' && val.length > 0) {
      env[key] = val;
    }
  }

  asAgentsOwn(env);

  if (opts.prependPaths && opts.prependPaths.length > 0) {
    const existingParts = (env.PATH ?? '').split(path.delimiter).filter(Boolean);
    const merged = [...opts.prependPaths.filter(Boolean), ...existingParts].filter(
      (entry, idx, arr) => arr.indexOf(entry) === idx,
    );
    if (merged.length > 0) {
      env.PATH = merged.join(path.delimiter);
    }
  }

  if (opts.extra) {
    for (const [key, val] of Object.entries(opts.extra)) {
      if (typeof val === 'string') {
        env[key] = val;
      } else {
        delete env[key];
      }
    }
  }

  return env;
}

/** Environment of a Terminal shell and of Run and Test commands (the user's own shell, minus Sink's secrets). */
export const TERMINAL_ENV_ALLOWLIST = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TMPDIR',
  'SSH_AUTH_SOCK',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'EDITOR',
  'VISUAL',
  ...TOOLCHAIN_ENV_KEYS,
] as const;

export function buildTerminalEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
  };
  for (const key of TERMINAL_ENV_ALLOWLIST) {
    const v = process.env[key];
    if (v !== undefined) env[key] = v;
  }
  asAgentsOwn(env);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      env[k] = v;
    }
  }
  return env;
}

/** Only what Git itself needs. Sink's own secrets never reach Git or a program Git starts. */
export function buildGitEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
    ...extra,
  };
  for (const key of [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'TMPDIR',
    'SSH_AUTH_SOCK',
    'XDG_CONFIG_HOME',
  ]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  asAgentsOwn(env);
  return env;
}
