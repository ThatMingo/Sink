import { buildGitEnv } from './agents/env.js';
import { runAgentProgramBytes } from './agents/launch.js';

export interface GitResult {
  ok: boolean;
  code: number | null;
  stdout: Buffer;
  stderr: string;
}

export interface GitOptions {
  input?: string | Buffer;
  timeoutMs?: number;
  maxBuffer?: number;
  env?: Record<string, string>;
  /** User actions such as Commit run the repository's hooks; Sink's own bookkeeping never does. */
  hooks?: boolean;
  signal?: AbortSignal;
}

/** Runs Git without a shell. Never throws: the result says whether it worked. */
export function runGit(cwd: string, args: string[], options: GitOptions = {}): Promise<GitResult> {
  // The projects belong to the user, while Sink may run as another user, as in Docker.
  const trusted = ['-c', 'safe.directory=*'];
  const guarded = options.hooks
    ? [...trusted, ...args]
    : [...trusted, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args];
  return runAgentProgramBytes('git', guarded, {
    cwd,
    env: buildGitEnv(options.env),
    timeout: options.timeoutMs ?? 15_000,
    maxBuffer: options.maxBuffer ?? 64 * 1024 * 1024,
    input: options.input ?? '',
    signal: options.signal,
  }).then(
    (r) => {
      const ok = r.exitCode === 0 && !r.timedOut && !r.tooBig;
      const why = r.timedOut
        ? 'Git took too long'
        : r.tooBig
          ? 'Git gave too much output'
          : r.signal
            ? `Git was stopped (${r.signal})`
            : '';
      return {
        ok,
        code: r.timedOut || r.tooBig ? null : r.exitCode,
        stdout: r.stdout,
        stderr: r.stderr.toString('utf8') || why,
      };
    },
    (err: unknown) => ({
      ok: false,
      code: null,
      stdout: Buffer.alloc(0),
      stderr: err instanceof Error ? err.message : String(err),
    }),
  );
}

/** Git's NUL separated lists. */
export function splitNul(buf: Buffer): string[] {
  return buf
    .toString('utf8')
    .split('\0')
    .filter((s) => s.length > 0);
}

/** Which of the paths Git ignores. Outside a repository Git ignores nothing. */
export async function gitIgnored(cwd: string, paths: string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  const res = await runGit(cwd, ['check-ignore', '-z', '--stdin'], {
    input: paths.join('\0') + '\0',
  });
  return new Set(splitNul(res.stdout));
}

/** The local branches and the commit each one is on. Empty outside a repository. */
export async function gitBranches(cwd: string): Promise<Record<string, string>> {
  const res = await runGit(cwd, [
    'for-each-ref',
    '--format=%(refname)%00%(objectname)',
    'refs/heads',
  ]);
  const out: Record<string, string> = {};
  if (!res.ok) return out;
  for (const line of res.stdout.toString('utf8').split('\n')) {
    const [ref, oid] = line.split('\0');
    if (ref && oid) out[ref.slice('refs/heads/'.length)] = oid;
  }
  return out;
}

/** Every branch that's checked out, and the folder it's checked out in. */
export async function gitCheckedOut(cwd: string): Promise<Record<string, string>> {
  const res = await runGit(cwd, ['worktree', 'list', '--porcelain']);
  const out: Record<string, string> = {};
  let folder = '';
  for (const line of res.ok ? res.stdout.toString('utf8').split('\n') : []) {
    if (line.startsWith('worktree ')) folder = line.slice(9);
    else if (line.startsWith('branch refs/heads/')) out[line.slice(18)] = folder;
  }
  return out;
}
