import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKSPACE_LISTENING_LINE } from '@sink/shared';
import { launchWorkspaceService, type WorkspaceServiceProcess } from '../agents/launch.js';
import { WorkspaceClient } from './client.js';
import { WorkspaceCallError, workspaceText } from './errors.js';
import { WorkspaceCgroup } from './cgroup.js';
import type { WorkspaceHost } from './host.js';

/**
 * The workspace service that Sink starts itself (SINK-ARCHITECTURE.md, section 5.8; M2-PLAN.md, step M2a): until
 * the Workspace box exists (M4), and on a Mac, in the fake Sink and in tests, the service runs next to Sink, so
 * there is one way of working, not a "local" and a "remote" one. It runs as the agents' user (where there is one,
 * through the one door for agent programs), with a fresh token on its input, listening on 127.0.0.1 on any free port.
 * It goes when Sink goes (it checks every second that Sink is still there), taking its programs with it, as before
 * the service existed. If it stops by itself, Sink starts it again, waiting a little longer each time.
 *
 * On Linux the service and everything it starts live in the Workspace's control group (cgroup.ts): before each start,
 * after the service stopped or crashed, and when Sink stops, Sink ends everything still in it, so nothing the
 * Workspace started outlives it (docs/WORK/STOPPING-PROGRAMS.md). `SINK_WORKSPACE_CONTAINMENT=required` (the Docker
 * image) refuses to start the service without it.
 */

export interface LocalWorkspaceOptions {
  /** The folders the service may work in. Missing ones are made. */
  roots: string[];
  build: string;
  onLog: (level: 'info' | 'warn' | 'error', message: string) => void;
  /** Waits between restarts (tests make them short). */
  restartDelaysMs?: readonly number[];
  /** How long a start may take until the service answers (default 30 s: the source version compiles first). */
  startTimeoutMs?: number;
}

export const RESTART_DELAYS_MS = [1000, 2000, 5000, 10_000, 30_000];
/** Running this long counts as a good start: the next stop waits the shortest time again. */
const STEADY_MS = 60_000;
/** Longest line of the service's output that Sink logs. */
const MAX_LOG_LINE = 2000;

/** How to start the service: the built one, or from its source with tsx when Sink itself runs from source. */
export function workspaceEntry(): { args: string[] } {
  const here = fileURLToPath(import.meta.url);
  const repo = path.resolve(path.dirname(here), '../../..');
  if (here.endsWith('.ts')) {
    return {
      args: [
        '--import',
        import.meta.resolve('tsx'),
        path.join(repo, 'workspace', 'src', 'main.ts'),
      ],
    };
  }
  return { args: [path.join(repo, 'workspace', 'dist', 'main.js')] };
}

/**
 * Where calls go while the service isn't running: a port nothing listens on (1), with a secret no service knows.
 * Such a call fails at once as "not reachable", as it did with the old address once its service was gone.
 */
function nowhere(): { url: string; token: string } {
  return { url: 'http://127.0.0.1:1', token: crypto.randomBytes(48).toString('base64url') };
}

export class LocalWorkspace implements WorkspaceHost {
  readonly client: WorkspaceClient;
  private child: WorkspaceServiceProcess | null = null;
  private stopped = false;
  private restarts = 0;
  private restartTimer: NodeJS.Timeout | null = null;
  /** The Workspace's control group; null where there is none (said once in the log). Undefined until the first start. */
  private cgroup: WorkspaceCgroup | null | undefined;
  /** Waiters for the next good start (`ready`). */
  private waiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
  /** The last thing that went wrong, for the screen. Null while it runs. */
  problem: string | null = null;
  build: string | null = null;

  private constructor(private readonly opts: LocalWorkspaceOptions) {
    // The address is set once it listens.
    this.client = new WorkspaceClient(nowhere());
  }

  /** Starts the service and answers once it answers, or throws why it couldn't start (and doesn't try again). */
  static async start(opts: LocalWorkspaceOptions): Promise<LocalWorkspace> {
    const local = new LocalWorkspace(LocalWorkspace.prepare(opts));
    try {
      await local.launch();
    } catch (err) {
      await local.stop();
      throw err;
    }
    return local;
  }

  /**
   * Starts the service in the background and keeps trying until it runs (Sink itself: it starts even while the
   * service can't, and says why). `ready()` tells when it runs.
   */
  static begin(opts: LocalWorkspaceOptions): LocalWorkspace {
    const local = new LocalWorkspace(LocalWorkspace.prepare(opts));
    local.problem = 'starting';
    local.launch().catch((err: unknown) => local.startFailed(err));
    return local;
  }

  /**
   * The roots as full paths. Sink makes none of them: the service makes a missing one itself, as the user it runs as,
   * so a folder Sink can't reach fails the service's start (and Sink tries again) instead of Sink's (review M2,
   * finding 6).
   */
  private static prepare(opts: LocalWorkspaceOptions): LocalWorkspaceOptions {
    return { ...opts, roots: opts.roots.map((root) => path.resolve(root)) };
  }

  private startFailed(err: unknown): void {
    const why = err instanceof Error ? err.message : String(err);
    this.problem = why;
    this.opts.onLog('error', `The workspace service could not start: ${why}`);
    if (!this.stopped) this.scheduleRestart(false);
  }

  get roots(): readonly string[] {
    return this.opts.roots;
  }

  /** Waits until the service is running again (after a restart), up to `ms`. */
  ready(ms = 30_000): Promise<void> {
    if (this.child && !this.problem) return Promise.resolve();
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
      // A wait that ran out leaves the list at once (review M2, finding 8: they piled up until the service came back).
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error('The Workspace did not come back'));
      }, ms);
      this.waiters.push(waiter);
    });
  }

  /** The Workspace's control group, made at the first start. Throws when it is required and can't be made. */
  private async workspaceCgroup(): Promise<WorkspaceCgroup | null> {
    if (this.cgroup !== undefined) return this.cgroup;
    const opened = await WorkspaceCgroup.open();
    if (opened instanceof WorkspaceCgroup) {
      // Work an earlier Sink left that could not be ended is said, never hidden (review M3, finding 12).
      for (const problem of opened.leftProblems)
        this.opts.onLog(
          'error',
          `Workspace: work left by an earlier Sink could not be ended: ${problem}`,
        );
      return (this.cgroup = opened);
    }
    if (process.env.SINK_WORKSPACE_CONTAINMENT === 'required')
      throw new Error(
        `Each program needs its own control group here, but ${opened.problem} (docs/INSTALL.md: Docker 29 or newer, writable-cgroups)`,
      );
    this.opts.onLog(
      'warn',
      `Programs are kept only as process groups (${opened.problem}): Stop can miss a program that leaves its group on purpose. Run Sink in Docker for real work (docs/WORK/STOPPING-PROGRAMS.md).`,
    );
    return (this.cgroup = null);
  }

  /**
   * Ends everything the Workspace started that still runs (after the service stopped), and removes the Workspace's
   * group when Sink stops. Never throws.
   */
  private async clearCgroup(): Promise<void> {
    try {
      if (this.stopped) await this.cgroup?.close();
      else await this.cgroup?.clear();
    } catch (err) {
      this.opts.onLog('error', `Workspace: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async launch(): Promise<void> {
    const cgroup = await this.workspaceCgroup();
    // Whatever an earlier service left (it crashed, or Sink was stopped by force) ends before a new one starts.
    await cgroup?.clear();
    if (this.stopped) throw new Error('Sink is stopping');
    return this.spawnService(cgroup);
  }

  private spawnService(cgroup: WorkspaceCgroup | null): Promise<void> {
    const { args } = workspaceEntry();
    const startedAt = Date.now();
    const child = launchWorkspaceService(
      process.execPath,
      [...args, '--token-stdin', '--exit-with-parent'],
      {
        // A folder that is always there: the roots may not exist until the service makes them.
        cwd: path.parse(this.opts.roots[0] ?? process.cwd()).root,
        env: {
          PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
          SINK_WORKSPACE_ROOTS: this.opts.roots.join(':'),
          SINK_WORKSPACE_LISTEN: '127.0.0.1:0',
          SINK_BUILD: this.opts.build,
          ...(cgroup ? { SINK_WORKSPACE_CGROUP: cgroup.dir } : {}),
        },
        cgroup,
      },
    );
    this.child = child;
    // A new secret for every start (review M2 recheck): one a stopped service knew is never sent again, so whatever
    // listens on its old port next can't learn one that still works.
    const token = crypto.randomBytes(48).toString('base64url');
    child.stdin.end(token);

    return new Promise<void>((resolve, reject) => {
      let listening = false;
      /** This start went well: from now on a stop of the service is a restart, not a failed start. */
      let started = false;
      const timeout = setTimeout(
        () => fail(new Error('The workspace service did not start within the time limit')),
        this.opts.startTimeoutMs ?? 30_000,
      );
      const fail = (err: Error) => {
        clearTimeout(timeout);
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        reject(err);
      };
      let stderr = '';
      lines(child.stdout, (line) => {
        if (!listening && line.startsWith(`${WORKSPACE_LISTENING_LINE} `)) {
          const m = /^127\.0\.0\.1:(\d{1,5}) /.exec(
            line.slice(WORKSPACE_LISTENING_LINE.length + 1),
          );
          if (!m) {
            fail(new Error(`The workspace service said where it listens in a way Sink can't read`));
            return;
          }
          listening = true;
          this.client.setEndpoint({ url: `http://127.0.0.1:${m[1]}`, token });
          void this.client.hello({ timeoutMs: 10_000 }).then(
            (hello) => {
              clearTimeout(timeout);
              const expected = this.opts.roots.join(':');
              if (hello.roots.join(':') !== expected) {
                fail(new Error(`The workspace service works in other folders than Sink asked for`));
                return;
              }
              if (hello.contained !== (cgroup !== null)) {
                fail(
                  new Error(`The workspace service keeps its programs otherwise than Sink asked`),
                );
                return;
              }
              this.problem = null;
              this.build = hello.build;
              started = true;
              for (const w of this.waiters.splice(0)) w.resolve();
              this.opts.onLog(
                'info',
                `Workspace service ready (build ${hello.build}, ${hello.contained ? 'each program in its own control group' : 'each program in its own process group'})`,
              );
              resolve();
            },
            (err: unknown) => fail(err instanceof Error ? err : new Error(String(err))),
          );
          return;
        }
        this.opts.onLog('info', `Workspace: ${line}`);
      });
      lines(child.stderr, (line) => {
        stderr = line;
        this.opts.onLog('warn', `Workspace: ${line}`);
      });
      child.once('error', (err) => fail(err));
      child.once('exit', (code, signal) => {
        clearTimeout(timeout);
        if (this.child === child) {
          this.child = null;
          // Until the next start answers, calls and live connections that try again go nowhere: never to the old
          // port (another program may listen there by now) and never with the old secret.
          this.client.setEndpoint(nowhere());
        }
        const why = `The workspace service stopped (${signal ?? `exit code ${code}`})${stderr ? `: ${stderr}` : ''}`;
        // What it started ends with it, at once: never left running unattended until the next start.
        void this.clearCgroup();
        if (!started) {
          // The start failed: whoever started it decides what comes next.
          reject(new Error(why));
          return;
        }
        if (this.stopped) return;
        this.problem = why;
        this.opts.onLog('error', why);
        this.scheduleRestart(Date.now() - startedAt >= STEADY_MS);
      });
    });
  }

  private scheduleRestart(wasSteady: boolean): void {
    if (wasSteady) this.restarts = 0;
    const delays = this.opts.restartDelaysMs ?? RESTART_DELAYS_MS;
    const delay = delays[Math.min(this.restarts, delays.length - 1)] ?? 30_000;
    this.restarts += 1;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.stopped) return;
      this.launch().catch((err: unknown) => this.startFailed(err));
    }, delay);
    this.restartTimer.unref();
  }

  /** Stops the service (it gives its programs a polite stop first) and doesn't start it again. */
  async stop(_keep?: ReadonlySet<string>): Promise<void> {
    this.stopped = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    for (const w of this.waiters.splice(0))
      w.reject(new WorkspaceCallError('workspace_down', 'Sink is stopping'));
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 7000);
      await exited;
      clearTimeout(timer);
    }
    // The service stopped its programs; whatever is still there (it was stopped by force) ends now.
    await this.clearCgroup();
  }

  /** The process id, for tests. */
  get pid(): number | null {
    return this.child?.pid ?? null;
  }
}

/** Calls `each` for every line of a stream, cut to a length and made safe to log. */
function lines(stream: NodeJS.ReadableStream | null, each: (line: string) => void): void {
  if (!stream) return;
  let rest = '';
  stream.setEncoding('utf8');
  stream.on('data', (chunk: string) => {
    rest += chunk;
    let at: number;
    while ((at = rest.indexOf('\n')) >= 0) {
      const line = rest.slice(0, at);
      rest = rest.slice(at + 1);
      if (line.trim()) each(workspaceText(line, MAX_LOG_LINE));
    }
    if (rest.length > MAX_LOG_LINE * 4) {
      each(workspaceText(rest, MAX_LOG_LINE));
      rest = '';
    }
  });
}
