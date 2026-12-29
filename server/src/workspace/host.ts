import { SINK_STARTING, type WorkspaceErrorKind } from '@sink/shared';
import type { WorkspaceClient } from './client.js';
import { WorkspaceCallError, isWorkspaceAway, isWorkspaceCallError } from './errors.js';

/**
 * The workspace service that runs agents' programs (SINK-ARCHITECTURE.md, section 5; M2-PLAN.md, step M2b). Sink
 * has one: `server/src/index.ts` (and the fake Sink) set it once at start-up, before anything starts a program. The
 * tests set a way to start one when it is first needed (`server/test/workspace-for-tests.ts`).
 */
export interface WorkspaceHost {
  readonly client: WorkspaceClient;
  /** The folders it works in; the first is where a program with no folder of its own starts. */
  readonly roots: readonly string[];
  /** Answers once the service runs (at once when it does), or throws after `ms`. */
  ready(ms?: number): Promise<void>;
  /** What went wrong last, for messages; null while it runs. */
  readonly problem: string | null;
  /** Only for a box of its own: what kind of problem that is, null while it answers. */
  readonly trouble?: WorkspaceErrorKind | null;
  /** The version (commit) of the service that answered last; null before its first answer. */
  readonly build?: string | null;
  /** The owner asked for a restart (agents-box.ts): programs that end now end because of it. */
  readonly restarting?: boolean;
}

/** What Sink sees of the box when it asks whether the service is there (remote.ts). */
export interface BoxLooks {
  /** Null while it answers. */
  readonly problem: string | null;
  readonly trouble: WorkspaceErrorKind | null;
  /** Since when it doesn't answer (ms), null while it does. */
  readonly awaySince: number | null;
  /** Which start of the service answered last: another one after every restart. */
  readonly instance: string | null;
  /** Set by AgentsBox (agents-box.ts): programs that end now end because of the restart. */
  restarting: boolean;
  /** Called after every look. */
  onLook: (() => void) | null;
}

let current: WorkspaceHost | null = null;
let starting: Promise<WorkspaceHost> | null = null;
let factory: (() => Promise<WorkspaceHost>) | null = null;

export function setWorkspaceHost(host: WorkspaceHost | null): void {
  current = host;
  starting = null;
}

/** For tests: how to start a service the first time a program is started. */
export function setWorkspaceHostFactory(make: (() => Promise<WorkspaceHost>) | null): void {
  factory = make;
}

/** The version of the service that answered last, for the screen. Never starts one. */
export function workspaceBuild(): string | null {
  return current?.build ?? null;
}

export function workspaceRestarting(): boolean {
  return current?.restarting === true;
}

/**
 * The agents' box is away: starting, restarting or silent. Always false for a service Sink starts itself: it is there
 * in a moment, or says why it can't start.
 */
export function agentsBoxAway(): boolean {
  const trouble = current?.trouble;
  return trouble === 'workspace_down' || trouble === 'timed_out';
}

/**
 * Something failed only because the agents' box is away. That says nothing about what was asked for, and is no error
 * for the log: whoever asked by itself asks again once the box answers (agents-box.ts, `onAnswer`).
 */
export function failedForAwayBox(err: unknown): boolean {
  if (current?.trouble === undefined) return false;
  return agentsBoxAway() || isWorkspaceAway(err);
}

/**
 * For work Sink does by itself: answers once the service runs, however long a new box installs its programs first.
 * False when Sink stops before that.
 */
export async function workspaceThere(): Promise<boolean> {
  for (;;) {
    const host = current;
    if (!host) return true;
    try {
      await host.ready(60_000);
      return true;
    } catch (err) {
      if (isWorkspaceCallError(err) || host !== current) return false;
      // A service that says no at once is not asked without a break.
      await new Promise((resolve) => setTimeout(resolve, 1000).unref());
    }
  }
}

let coreHealth: (() => boolean) | null = null;

/**
 * In two boxes each box has its own health check (docs/WORK/M4-PLAN.md): the Workspace starts only once Core is
 * healthy, so Core can't wait for the Workspace. `check` says whether Core's own parts work; null: one box, where
 * healthy means the Workspace runs.
 */
export function setCoreHealth(check: (() => boolean) | null): void {
  coreHealth = check;
}

/** Whether this box can do its work, for Docker's health check. */
export async function healthy(): Promise<boolean> {
  return coreHealth ? coreHealth() : workspaceRunning();
}

/** How long the health check waits for the Workspace's answer: under Docker's 5 s limit for the whole check. */
export const WORKSPACE_HEALTH_WAIT_MS = 3_000;

let probing: Promise<boolean> | null = null;
let lastAnswer: boolean | null = null;
let healthLog: ((level: 'info' | 'warn', message: string) => void) | null = null;

/** Where a change of the health check's answer is written (Sink's log), so "unhealthy" always has a line saying why. */
export function setWorkspaceHealthLog(
  log: ((level: 'info' | 'warn', message: string) => void) | null,
): void {
  healthLog = log;
  lastAnswer = null;
}

/**
 * Whether the service answers right now, without starting one (the health check). It asks the service itself, with
 * the same token and protocol as every call: a service that started but is frozen, stuck or stopped answering says
 * no within {@link WORKSPACE_HEALTH_WAIT_MS} (GPT's M3 re-check: the remembered start alone said yes). Checks that
 * overlap share one question, so callers of this open address can't pile requests onto the Workspace.
 */
export function workspaceRunning(): Promise<boolean> {
  probing ??= probe().finally(() => {
    probing = null;
  });
  return probing;
}

async function probe(): Promise<boolean> {
  const host = current;
  if (!host) return false;
  try {
    await host.ready(0);
    await host.client.hello({ timeoutMs: WORKSPACE_HEALTH_WAIT_MS });
    if (lastAnswer === false) healthLog?.('info', 'The Workspace answers the health check again');
    lastAnswer = true;
    return true;
  } catch (err) {
    // Only a Workspace that answered before: one that never started already has its line ("could not start").
    if (lastAnswer === true) {
      const why = host.problem ?? (err instanceof Error ? err.message : String(err));
      healthLog?.('warn', `The Workspace stopped answering the health check: ${why}`);
    }
    lastAnswer = false;
    return false;
  }
}

/** The service, running; throws "Workspace not reachable" in plain words when it isn't. */
export async function workspaceHost(waitMs = 30_000): Promise<WorkspaceHost> {
  if (!current && factory) {
    starting ??= factory().then((host) => {
      current = host;
      return host;
    });
    await starting;
  }
  const host = current;
  if (!host)
    throw new WorkspaceCallError('workspace_down', 'Workspace not reachable (it was not started)');
  try {
    await host.ready(waitMs);
  } catch {
    throw new WorkspaceCallError('workspace_down', awayWords(host));
  }
  return host;
}

function awayWords({ trouble, problem }: WorkspaceHost): string {
  if (trouble === 'workspace_down') return SINK_STARTING;
  if (trouble === 'timed_out')
    return 'The agents’ box doesn’t answer. Restart it in Settings → Workspace.';
  if (trouble && problem) return problem;
  return `Workspace not reachable${problem ? ` (${problem})` : ''}`;
}
