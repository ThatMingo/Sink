import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  WORKSPACE_RUN_DEFAULT_MAX_BYTES,
  WORKSPACE_RUN_MAX_BYTES,
  WORKSPACE_RUN_MAX_TIMEOUT_MS,
} from '@sink/shared';
import type { WorkspaceCgroup } from '../workspace/cgroup.js';
import { startInWorkspace, type AgentProcess } from '../workspace/child.js';
import { workspaceHost } from '../workspace/host.js';

/**
 * The one door for starting programs that an agent can change or that run an agent's code: harness programs and
 * their version checks and installs, the Terminal's shell, Run and Test commands, Git (docs/WORK/SPILLAGE-PLAN.md,
 * step 2). Every one runs in the Workspace, through the workspace service (SINK-ARCHITECTURE.md, section 5; M2-PLAN.md,
 * step M2b), as the agents' user there, with no special powers, so agents can't read Sink's secrets.
 *
 * Every caller passes the environment explicitly (built in ./env.ts): nothing of Sink's own environment, which holds
 * its secrets, is inherited by accident. The service adds nothing of its own either.
 */
export type { AgentProcess } from '../workspace/child.js';

/**
 * The user agents run as, when it isn't Sink's own (`SINK_AGENT_USER`, set only in the Docker image). Null on the
 * Mac, in the fake Sink and in tests: there agents run as Sink itself.
 */
export function agentUser(): string | null {
  return process.env.SINK_AGENT_USER?.trim() || null;
}

/** Debian's `setpriv` (util-linux, in every Debian image): starts a program as another user. */
const SETPRIV = '/usr/bin/setpriv';

/**
 * The command that really gets started for the workspace service itself: with an agent user, `setpriv` switches to
 * that user and its group (and the groups it belongs to), drops every special power Sink holds
 * (`--inh-caps=-all --ambient-caps=-all`, so nothing can be passed on), then replaces itself with the program, which
 * keeps the same process id. Without an agent user, the command as given. Everything the service starts then runs
 * as that user too.
 */
export function agentCommand(
  command: string,
  args: readonly string[],
): { command: string; args: string[] } {
  const user = agentUser();
  if (!user) return { command, args: [...args] };
  return {
    command: SETPRIV,
    args: [
      `--reuid=${user}`,
      `--regid=${user}`,
      '--init-groups',
      '--inh-caps=-all',
      '--ambient-caps=-all',
      '--',
      command,
      ...args,
    ],
  };
}

export type WorkspaceServiceProcess = ChildProcessWithoutNullStreams;

/**
 * Starts the workspace service next to Sink (server/src/workspace/local.ts), as the agents' user. The only program
 * Sink still starts itself; it doesn't keep Sink running on its own (Sink's own server does). With the Workspace's
 * control group, it steps into it first, while it still has Sink's powers, then becomes the agents' user.
 */
export function launchWorkspaceService(
  command: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; cgroup?: WorkspaceCgroup | null },
): WorkspaceServiceProcess {
  const asAgent = agentCommand(command, args);
  const run = options.cgroup ? options.cgroup.enter(asAgent.command, asAgent.args) : asAgent;
  const child = spawn(run.command, run.args, {
    cwd: options.cwd,
    env: options.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.unref();
  for (const stream of [child.stdout, child.stderr])
    (stream as unknown as { unref?: () => void }).unref?.();
  return child;
}

export interface LaunchOptions {
  /** The folder to start in. Left out: the Workspace's first folder (only the Claude Agent SDK does this). */
  cwd?: string;
  env: NodeJS.ProcessEnv;
  /** `['ignore', …]`: the program gets no input (reads end-of-file at once). Output is always piped. */
  stdio?: readonly ['ignore' | 'pipe', 'pipe', 'pipe'];
  /** Stops the program and gives an `AbortError`, as Node's `signal` option does. */
  signal?: AbortSignal;
  /** Follow the program until nothing it started runs any more (`gone`): Run and Test. */
  followFamily?: boolean;
  /**
   * Model gateway passes the program carries (M3). Each works only while the program itself runs: it ends the moment
   * the program ends, also when what it started still runs and holds its output open (review M3, finding 6), or when
   * it never started.
   */
  passes?: readonly { revoke(): void }[];
}

/** Starts a program in the Workspace that keeps running (harness programs, the Terminal, Run and Test). */
export function launchAgentProgram(
  command: string,
  args: readonly string[],
  options: LaunchOptions,
): AgentProcess {
  const child = startInWorkspace({
    command,
    args,
    cwd: options.cwd,
    env: options.env,
    noInput: options.stdio?.[0] === 'ignore',
    signal: options.signal,
    followFamily: options.followFamily,
  });
  const passes = options.passes ?? [];
  if (passes.length) {
    const revoke = () => {
      for (const pass of passes) pass.revoke();
    };
    // `exit` when it ended, `close` (without `exit`) when it never started.
    child.once('exit', revoke);
    child.once('close', revoke);
  }
  return child;
}

/** Picks up a program an earlier Sink started in the Workspace box and which went on meanwhile (kept-programs.ts). */
export function pickUpAgentProgram(
  program: { programId: string; pid: number },
  options: { followFamily?: boolean } = {},
): AgentProcess {
  return startInWorkspace({
    command: '',
    args: [],
    env: {},
    followFamily: options.followFamily,
    pickUp: { id: program.programId, pid: program.pid },
  });
}

export interface RunOptions {
  cwd?: string;
  env: NodeJS.ProcessEnv;
  /** Time limit in milliseconds (default 60 s). */
  timeout?: number;
  /** Most output kept, per stream (default 16 MB). More stops the program. */
  maxBuffer?: number;
  /** Given to the program as its input. */
  input?: string | Buffer;
  signal?: AbortSignal;
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

export interface RunBytesResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: Buffer;
  stderr: Buffer;
  timedOut: boolean;
  tooBig: boolean;
}

/**
 * Runs a program in the Workspace to its end and gives all its output as bytes (Git). Throws only when it couldn't
 * run at all (no such program, Workspace not reachable); otherwise the result says how it ended.
 */
export async function runAgentProgramBytes(
  file: string,
  args: readonly string[],
  options: RunOptions,
): Promise<RunBytesResult> {
  const host = await workspaceHost();
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(options.env))
    if (typeof value === 'string') env[key] = value;
  const input = options.input === undefined ? undefined : Buffer.from(options.input);
  const result = await host.client.run(
    {
      command: file,
      args: [...args],
      cwd: options.cwd ?? host.roots[0] ?? '/',
      env,
      ...(input ? { stdin: input.toString('base64') } : {}),
      timeoutMs: Math.min(options.timeout ?? 60_000, WORKSPACE_RUN_MAX_TIMEOUT_MS),
      maxBytes: Math.min(
        options.maxBuffer ?? WORKSPACE_RUN_DEFAULT_MAX_BYTES,
        WORKSPACE_RUN_MAX_BYTES,
      ),
    },
    options.signal ? { signal: options.signal } : {},
  );
  return {
    exitCode: result.exitCode,
    signal: (result.signal as NodeJS.Signals | null) ?? null,
    stdout: Buffer.from(result.stdout, 'base64'),
    stderr: Buffer.from(result.stderr, 'base64'),
    timedOut: result.timedOut,
    tooBig: result.tooBig,
  };
}

/**
 * Runs a program to the end and gives back its output as text: version checks, `npm install`. On failure it rejects
 * with an error carrying `stdout`, `stderr`, `code` (the exit code, or `ENOENT` when there is no such program) and
 * `killed` (stopped by the time limit or too much output), like Node's promisified `execFile`.
 */
export async function runAgentProgram(
  file: string,
  args: readonly string[],
  options: RunOptions,
): Promise<RunResult> {
  let result: RunBytesResult;
  try {
    result = await runAgentProgramBytes(file, args, options);
  } catch (err) {
    throw runError(file, err);
  }
  const stdout = result.stdout.toString('utf8');
  const stderr = result.stderr.toString('utf8');
  if (result.exitCode === 0 && !result.timedOut && !result.tooBig) return { stdout, stderr };
  const why = result.timedOut
    ? 'timed out'
    : result.tooBig
      ? 'gave too much output'
      : result.signal
        ? `was stopped (${result.signal})`
        : `failed (exit code ${result.exitCode})`;
  const error = Object.assign(
    new Error(`Command ${why}: ${[file, ...args].join(' ')}${stderr ? `\n${stderr}` : ''}`),
    {
      code: result.exitCode,
      signal: result.signal,
      killed: result.timedOut || result.tooBig,
      stdout,
      stderr,
    },
  );
  throw error;
}

function runError(file: string, err: unknown): Error {
  const kind = (err as { kind?: string }).kind;
  const message = err instanceof Error ? err.message : String(err);
  const code = kind === 'not_found' ? 'ENOENT' : kind === 'not_allowed' ? 'EACCES' : kind;
  return Object.assign(
    new Error(code === 'ENOENT' ? `spawn ${file} ENOENT: ${message}` : message),
    {
      code,
      stdout: '',
      stderr: '',
    },
  );
}
