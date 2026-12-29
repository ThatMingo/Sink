import path from 'node:path';
import type { WorkspaceErrorKind } from '@sink/shared';
import { WorkspaceClient } from './client.js';
import { WorkspaceCallError, isWorkspaceCallError } from './errors.js';
import type { BoxLooks, WorkspaceHost } from './host.js';

/**
 * The workspace service in its own box (docs/WORK/M4-PLAN.md). Docker starts and restarts that box, never Sink: Sink
 * only connects to it, notices when it goes and comes back, and says why it can't be reached.
 *
 * Programs in the box don't end when Sink does. The first time Sink reaches the service after its own start, it ends
 * what an earlier Sink left running, except the programs it can pick up again (`keep`: Terminals, Run and Test).
 * Nothing new starts before that is done, so nothing new can be ended by it.
 */
export interface RemoteWorkspaceOptions {
  url: string;
  token: string;
  /** The folders Sink needs the service to work in; the first is where a program with no folder of its own starts. */
  roots: readonly string[];
  build: string;
  onLog: (level: 'info' | 'warn' | 'error', message: string) => void;
  /** The programs (by the service's id) an earlier Sink started that this one picks up again. */
  keep?: () => ReadonlySet<string>;
  /** How often the service is asked whether it is there: while it is, and while it isn't (tests make them short). */
  steadyMs?: number;
  retryMs?: number;
  /** How long an answer may take (tests make it short). */
  helloMs?: number;
}

const HELLO_MS = 5_000;
/** An earlier Sink's program gets this long for a polite stop. */
const LEFTOVER_GRACE_MS = 1_500;

export class RemoteWorkspace implements WorkspaceHost, BoxLooks {
  readonly client: WorkspaceClient;
  readonly roots: readonly string[];
  problem: string | null = 'starting';
  trouble: WorkspaceErrorKind | null = 'workspace_down';
  awaySince: number | null = Date.now();
  instance: string | null = null;
  build: string | null = null;
  restarting = false;
  onLook: (() => void) | null = null;
  private stopped = false;
  private tookOver = false;
  private timer: NodeJS.Timeout | null = null;
  private waiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];

  constructor(private readonly opts: RemoteWorkspaceOptions) {
    this.client = new WorkspaceClient({ url: opts.url, token: opts.token });
    this.roots = opts.roots.map((root) => path.resolve(root));
    void this.look();
  }

  ready(ms = 30_000): Promise<void> {
    if (!this.problem) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          reject(err);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error('The Workspace did not come back'));
      }, ms);
      this.waiters.push(waiter);
    });
  }

  /** Asks the service whether it is there, then again after a while, until Sink stops. Never throws. */
  private async look(): Promise<void> {
    try {
      const hello = await this.client.hello({ timeoutMs: this.opts.helloMs ?? HELLO_MS });
      const missing = this.roots.filter(
        (root) => !hello.roots.some((r) => root === r || root.startsWith(`${r}/`)),
      );
      if (missing.length)
        throw new Error(
          `The Workspace doesn't work in ${missing.join(', ')}. Update both images to the same version.`,
        );
      if (!this.tookOver) {
        await this.endLeftovers(this.opts.keep?.() ?? new Set());
        this.tookOver = true;
      }
      if (this.stopped) return;
      this.instance = hello.instance;
      this.build = hello.build;
      this.trouble = null;
      this.awaySince = null;
      if (this.problem) {
        this.problem = null;
        this.opts.onLog(
          'info',
          `Workspace service ready (build ${hello.build}, ${hello.contained ? 'each program in its own control group' : 'each program in its own process group'})`,
        );
        if (hello.build !== this.opts.build)
          this.opts.onLog(
            'warn',
            `Sink is build ${this.opts.build} and the Workspace is build ${hello.build}. Update both images to the same version.`,
          );
        for (const w of this.waiters.splice(0)) w.resolve();
      }
    } catch (err) {
      if (this.stopped) return;
      const why = err instanceof Error ? err.message : String(err);
      // Said once, and again only when the reason changes; "starting" is what it is until then.
      if (why !== this.problem) this.opts.onLog(this.problem ? 'warn' : 'error', why);
      this.problem = why;
      this.trouble = isWorkspaceCallError(err) ? err.kind : 'failed';
      this.awaySince ??= Date.now();
    }
    if (this.stopped) return;
    this.onLook?.();
    const wait = this.problem ? (this.opts.retryMs ?? 1_000) : (this.opts.steadyMs ?? 5_000);
    this.timer = setTimeout(() => void this.look(), wait);
    this.timer.unref();
  }

  /**
   * Ends every program in the Workspace with everything it started, except `keep`. What can't be ended is said in the
   * log. Throws when the service can't be asked (then it is tried again with the next look).
   */
  private async endLeftovers(keep: ReadonlySet<string>): Promise<void> {
    const { families } = await this.client.families({ timeoutMs: 15_000 });
    await Promise.all(
      families
        .filter((f) => !keep.has(f.id))
        .map(async (f) => {
          try {
            await this.client.stopProcess(
              { id: f.id, graceMs: LEFTOVER_GRACE_MS },
              { timeoutMs: 15_000 },
            );
          } catch (err) {
            if (isWorkspaceCallError(err) && err.kind === 'not_found') return;
            if (isWorkspaceCallError(err) && err.kind === 'workspace_down') throw err;
            this.opts.onLog(
              'error',
              `A program an earlier Sink left could not be ended (${f.label || f.command.slice(0, 80)}): ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }),
    );
  }

  /** Sink stops: every program of its own ends, except `keep`, which the next Sink picks up. Never throws. */
  async stop(keep: ReadonlySet<string> = new Set()): Promise<void> {
    const reachable = !this.problem;
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    for (const w of this.waiters.splice(0))
      w.reject(new WorkspaceCallError('workspace_down', 'Sink is stopping'));
    if (!reachable) return;
    await this.endLeftovers(keep).catch((err: unknown) =>
      this.opts.onLog(
        'warn',
        `Sink could not end its programs in the Workspace; its next start does: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }
}
