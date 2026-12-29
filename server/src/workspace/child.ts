import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { WORKSPACE_SIGNALS, type WorkspaceSignal } from '@sink/shared';
import { WorkspaceCallError, isWorkspaceCallError } from './errors.js';
import { workspaceHost, workspaceRestarting } from './host.js';
import type { ProgramConnection } from './live.js';
import type { WorkspaceClient } from './client.js';

/**
 * A program running in the Workspace, with the shape of a Node child process (M2-PLAN.md, step M2b): `stdin`,
 * `stdout`, `stderr`, `pid`, `exitCode`, `signalCode`, `killed`, `kill()`, and the events `spawn`, `error`, `exit`
 * and `close`, in Node's order. So every caller (the harnesses, the Terminal, Run and Test, sign-ins) stays as it was
 * while the program itself runs in the workspace service, behind one live connection that reconnects without losing
 * output (SINK-ARCHITECTURE.md, section 5.3).
 *
 * Differences from a Node child process, on purpose:
 * - `pid` is known only from `spawn` on (the start is a request to the service).
 * - `kill()` reaches the program's whole process group (each program is its own group in the Workspace). What left
 *   the group (a server started in the background with `setsid`) is not reached: closing or restarting a harness
 *   program never stops what its agents started (HARNESSES.md).
 * - `stopAll()` is a user's Stop: the program and everything it started, also what left its group and what still
 *   runs after the program itself ended, politely and then by force (RUN.md, review M2 third check).
 * - Output the service no longer kept (more than 4 MB while Sink couldn't reach it) is announced with a `lost` event
 *   (bytes from, to), never hidden.
 * - `exit` comes when the program itself ended, `close` once all its output came (what it started can keep its
 *   output open), as in Node. With `followFamily`, a third event, `gone`, comes once nothing it started runs any
 *   more (Run and Test: RUN.md, "Stop ends the command and everything the command started"); `stopAll` works until
 *   then.
 * - If the service loses the program (it restarted), the program counts as ended by SIGKILL, and `lostReason` says
 *   why.
 */

const RESTARTED = 'the Workspace restarted, and the program stopped with it';

export interface AgentProcess extends EventEmitter {
  readonly pid: number | undefined;
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | null;
  readonly killed: boolean;
  readonly stdin: Writable;
  readonly stdout: PassThrough;
  readonly stderr: PassThrough;
  /** Why the program counts as ended although it didn't say so (the Workspace lost it); null otherwise. */
  readonly lostReason: string | null;
  /** The Workspace's id for the program (its family in Running Processes), once it started. */
  readonly programId: string | null;
  kill(signal?: NodeJS.Signals | number): boolean;
  /**
   * Stops the program and everything it started (its whole family), forced after `graceMs`. Never fails: the answer
   * is why not everything could be stopped, in plain words, or null once the Workspace said it stopped it all.
   */
  stopAll(graceMs?: number): Promise<string | null>;
}

export interface WorkspaceChildSpec {
  command: string;
  args: readonly string[];
  /** Left out: the service's first folder. */
  cwd?: string;
  env: NodeJS.ProcessEnv;
  /** No input at all (Node's `stdio: ['ignore', …]`): the program reads end-of-file at once. */
  noInput?: boolean;
  /** Stops the program (SIGTERM) and gives an `AbortError`, as Node's `signal` option does. */
  signal?: AbortSignal;
  label?: string;
  /** Follow the program until nothing it started runs any more: a `gone` event then (after `close`). */
  followFamily?: boolean;
  /**
   * Don't start anything: pick up this program, which an earlier Sink started and which went on while Sink was away
   * (kept-programs.ts). All its output that is still kept comes again, from the start.
   */
  pickUp?: { id: string; pid: number };
}

/** Answers from the Workspace to a stop that asking again won't change. */
const STOP_ANSWERED = new Set<string>(['failed', 'bad_request', 'not_allowed', 'bad_token']);

/** The names Node gives start failures, so callers' checks for `ENOENT` and `EACCES` keep working. */
const START_CODES: Partial<Record<string, { code: string; errno: number }>> = {
  not_found: { code: 'ENOENT', errno: -2 },
  not_allowed: { code: 'EACCES', errno: -13 },
};

export class WorkspaceChild extends EventEmitter implements AgentProcess {
  pid: number | undefined = undefined;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  killed = false;
  lostReason: string | null = null;
  readonly stdin: Writable;
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  private id: string | null = null;
  get programId(): string | null {
    return this.id;
  }
  private conn: ProgramConnection | null = null;
  /** The Workspace answered for the program at least once. */
  private greeted = false;
  /** The program itself ended (or never started). */
  private ended = false;
  /** Its output closed (`close` was emitted, or is on its way). */
  private closed = false;
  /** Nothing of it runs any more. */
  private gone = false;
  private released = false;
  private pendingSignal: WorkspaceSignal | null = null;
  /** A whole-family stop asked for before the program started: its grace time. */
  private pendingStop: number | null = null;
  /** Resolves with the connection once the program runs; null when it never started or already ended. */
  private readonly started: Promise<ProgramConnection | null>;
  private resolveStarted!: (conn: ProgramConnection | null) => void;

  constructor(private readonly spec: WorkspaceChildSpec) {
    super();
    this.started = new Promise((resolve) => (this.resolveStarted = resolve));
    this.stdin = new Writable({
      write: (chunk: Buffer, _encoding, callback) => {
        void this.started.then((conn) => {
          if (!conn || this.ended) {
            callback(pipeClosed());
            return;
          }
          try {
            conn.write(chunk);
            callback();
          } catch (err) {
            callback(err instanceof Error ? err : new Error(String(err)));
          }
        });
      },
      final: (callback) => {
        void this.started.then((conn) => {
          conn?.end();
          callback();
        });
      },
    });
    if (spec.signal?.aborted) {
      queueMicrotask(() => this.failToStart(abortError(spec.signal!)));
      return;
    }
    spec.signal?.addEventListener('abort', this.onAbort, { once: true });
    if (spec.pickUp) void this.pickUp(spec.pickUp);
    else void this.start();
  }

  private readonly onAbort = () => {
    this.kill('SIGTERM');
    this.emit('error', abortError(this.spec.signal!));
  };

  private async start(): Promise<void> {
    let host;
    let program;
    // This start's own name: when Sink gives up waiting, the Workspace may still start the program, or may have
    // started it and its answer got lost. Sink then takes the start back by this name (review M2, third check).
    const startId = crypto.randomBytes(16).toString('hex');
    try {
      host = await workspaceHost();
      const env: Record<string, string> = {};
      for (const [key, value] of Object.entries(this.spec.env))
        if (typeof value === 'string') env[key] = value;
      program = await host.client.start({
        command: this.spec.command,
        args: [...this.spec.args],
        cwd: this.spec.cwd ?? host.roots[0] ?? '/',
        env,
        ...(this.spec.label ? { label: this.spec.label } : {}),
        startId,
      });
    } catch (err) {
      // Whatever went wrong, the start is taken back: harmless when it never happened.
      if (host) void abandonStart(host.client, startId);
      this.failToStart(err);
      return;
    }
    if (this.ended) {
      // Ended meanwhile: the program just started has nobody.
      void abandonStart(host.client, startId);
      return;
    }
    this.follow(host.client, program);
  }

  /** The program runs already, so a Workspace that is away is waited for: giving up would leave it with nobody. */
  private async pickUp(program: { id: string; pid: number }): Promise<void> {
    this.id = program.id;
    this.pid = program.pid;
    for (;;) {
      const host = await workspaceHost().catch(() => null);
      if (host) return this.follow(host.client, program);
      await new Promise((resolve) => setTimeout(resolve, 1000).unref());
    }
  }

  /** The live connection to the program, from here to its end. */
  private follow(client: WorkspaceClient, program: { id: string; pid: number }): void {
    this.id = program.id;
    this.pid = program.pid;
    const conn = client.connect(program.id, {
      onOutput: (stream, data) => (stream === 'stdout' ? this.stdout : this.stderr).write(data),
      onLost: (from, to) => {
        // Picked up: what is no longer kept from before was shown by the earlier Sink, not lost.
        if (!(this.spec.pickUp && from === 0)) this.emit('lost', from, to);
      },
      onExited: (code, signal) => {
        if (signal && workspaceRestarting()) this.lostReason = RESTARTED;
        this.exited(code, signalName(signal));
      },
      onClosed: () => this.outputClosed(),
      onGone: () => this.familyGone(),
      onProgram: () => (this.greeted = true),
      untilGone: this.spec.followFamily === true,
      onState: (state, error) => {
        // Ended without the program's own ends: the Workspace no longer has it (restarted, or answers wrongly).
        if (state === 'ended' && error && !this.gone) {
          // The service answers "no such program" when it was started again since: programs end with it, and so does
          // what they left running.
          this.lostReason =
            isWorkspaceCallError(error) && error.kind === 'not_found'
              ? this.spec.pickUp && !this.greeted
                ? 'the program ended while Sink was away'
                : RESTARTED
              : `the Workspace lost the program (${error.message})`;
          this.exited(null, 'SIGKILL');
          this.outputClosed();
          this.familyGone();
        }
      },
    });
    this.conn = conn;
    this.emit('spawn');
    this.resolveStarted(conn);
    if (this.spec.noInput) this.stdin.end();
    if (this.pendingSignal) void this.sendSignal(this.pendingSignal);
    if (this.pendingStop !== null)
      void this.sendStop(this.pendingStop).then(this.settlePendingStop);
  }

  private failToStart(err: unknown): void {
    if (this.ended) return;
    this.ended = true;
    // A stop asked for before the start: a start that failed leaves nothing to stop.
    this.settlePendingStop(null);
    this.resolveStarted(null);
    this.spec.signal?.removeEventListener('abort', this.onAbort);
    const error = startError(this.spec.command, err);
    this.closed = true;
    this.gone = true;
    this.stdout.end();
    this.stderr.end();
    this.emit('error', error);
    this.emit('close', error.errno ?? null, null);
    if (this.spec.followFamily) this.emit('gone');
  }

  /** `close` was emitted (it waits for the output to be read). */
  private closeEmitted: Promise<void> = Promise.resolve();

  /** The program itself ended: Node's `exit`. Its pass ends here (launch.ts); output may still come. */
  private exited(code: number | null, signal: NodeJS.Signals | null): void {
    if (this.ended) return;
    this.ended = true;
    this.exitCode = code;
    this.signalCode = signal;
    this.spec.signal?.removeEventListener('abort', this.onAbort);
    this.resolveStarted(null);
    this.emit('exit', code, signal);
  }

  /** All output came: Node's `close`, after the output was read. */
  private outputClosed(): void {
    if (this.closed) return;
    this.closed = true;
    this.stdout.end();
    this.stderr.end();
    // `close` comes after the output, as in Node: once every stream someone reads has ended.
    const waits = [this.stdout, this.stderr]
      .filter((s) => s.readableFlowing === true)
      .map(
        (s) =>
          new Promise<void>((resolve) => (s.readableEnded ? resolve() : s.once('end', resolve))),
      );
    const code = this.exitCode;
    const signal = this.signalCode;
    this.closeEmitted = Promise.all(waits).then(
      () =>
        new Promise<void>((resolve) =>
          setImmediate(() => {
            this.emit('close', code, signal);
            resolve();
          }),
        ),
    );
    if (!this.spec.followFamily) this.release();
  }

  /** Nothing of it runs any more (only followed with `followFamily`): `gone`, after `close`. */
  private familyGone(): void {
    if (this.gone) return;
    this.gone = true;
    if (this.spec.followFamily)
      void this.closeEmitted.then(() => {
        this.emit('gone');
      });
    this.release();
  }

  /** Sink has all it needs: the connection ends, and the service may forget the program. */
  private release(): void {
    const id = this.id;
    if (!id || this.released) return;
    this.released = true;
    this.conn?.close();
    // The service keeps ended programs for a while (and what they left running until it ended).
    void workspaceHost(0)
      .then((host) => host.client.forget(id))
      .catch(() => undefined);
  }

  kill(signal: NodeJS.Signals | number = 'SIGTERM'): boolean {
    if (this.ended) return false;
    const name = typeof signal === 'number' ? signalFromNumber(signal) : signal;
    if (!(WORKSPACE_SIGNALS as readonly string[]).includes(name)) return false;
    this.killed = true;
    if (!this.id) {
      // Not started yet: sent once it is.
      this.pendingSignal = name as WorkspaceSignal;
      return true;
    }
    void this.sendSignal(name as WorkspaceSignal);
    return true;
  }

  stopAll(graceMs = 1500): Promise<string | null> {
    this.killed = true;
    if (!this.id) {
      // Not started yet: stopped once it is. A start that fails leaves nothing to stop.
      if (this.ended) return Promise.resolve(null);
      this.pendingStop = graceMs;
      return new Promise((resolve) => {
        const before = this.settlePendingStop;
        this.settlePendingStop = (problem) => {
          before(problem);
          resolve(problem);
        };
      });
    }
    // Also once the program itself ended: what it started may still run, and the Workspace still knows it.
    return this.sendStop(graceMs);
  }

  /** Hears how a stop asked for before the start went, once it is sent. */
  private settlePendingStop: (problem: string | null) => void = () => undefined;

  /**
   * Asks the Workspace to stop the whole family. A Workspace that can't be reached (or didn't answer) is asked again
   * twice, after 0.5 and 1.5 s (review M2, fourth check: one failure meant nothing more was tried, and nobody heard
   * of it). The answer is why not everything is surely stopped, or null.
   */
  private async sendStop(graceMs: number): Promise<string | null> {
    const id = this.id;
    if (!id) return null;
    let last: unknown;
    for (const wait of [0, 500, 1500]) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        const host = await workspaceHost(5000);
        await host.client.stopProcess({ id, graceMs });
        return null;
      } catch (err) {
        // Nothing of it runs any more (the Workspace dropped it).
        if (isWorkspaceCallError(err) && err.kind === 'not_found') return null;
        last = err;
        // The Workspace answered why it couldn't (it already waited and keeps trying): asking again changes nothing.
        if (isWorkspaceCallError(err) && STOP_ANSWERED.has(err.kind)) break;
      }
    }
    this.emit('kill-failed', last);
    const why = last instanceof Error ? last.message : String(last);
    return `Stop may not have ended everything it started: ${why}`;
  }

  private async sendSignal(signal: WorkspaceSignal): Promise<void> {
    const id = this.id;
    if (!id || this.ended) return;
    try {
      const host = await workspaceHost(5000);
      await host.client.signal(id, signal);
    } catch (err) {
      // Already ended (its end is on its way), or the Workspace is away (the program then stops with it).
      if (isWorkspaceCallError(err) && err.kind === 'not_found') return;
      this.emit('kill-failed', err);
    }
  }
}

/**
 * Tells the Workspace that Sink gave up on a start, a few times over half a minute while it can't be reached. Gives
 * up for good when the Workspace says it doesn't know that call (an older Workspace) or the request is wrong. If the
 * Workspace stays away, it restarts, and the program ends with it.
 */
async function abandonStart(client: WorkspaceClient, startId: string): Promise<void> {
  for (const waitMs of [0, 1000, 5000, 25_000]) {
    if (waitMs) await new Promise((resolve) => setTimeout(resolve, waitMs).unref());
    try {
      await client.abandon(startId, { timeoutMs: 10_000 });
      return;
    } catch (err) {
      if (isWorkspaceCallError(err) && (err.kind === 'not_found' || err.kind === 'bad_request'))
        return;
    }
  }
}

/** Output the Workspace no longer had when Sink reconnected, for the screen: said, never hidden. */
export function lostOutputNote(from: number, to: number): string {
  return `\r\n[Sink: ${to - from} bytes of output are missing here: the Workspace couldn't be reached meanwhile]\r\n`;
}

/** Said in a program's output where it ended because the Workspace lost it (`lostReason`). */
export function lostProgramNote(reason: string): string {
  return `\r\n[Sink: ${reason}]\r\n`;
}

/** Starts a program in the Workspace. */
export function startInWorkspace(spec: WorkspaceChildSpec): AgentProcess {
  return new WorkspaceChild(spec);
}

function signalName(signal: string | null): NodeJS.Signals | null {
  return signal ? (signal as NodeJS.Signals) : null;
}

function signalFromNumber(n: number): string {
  const names: Record<number, string> = {
    1: 'SIGHUP',
    2: 'SIGINT',
    3: 'SIGQUIT',
    9: 'SIGKILL',
    15: 'SIGTERM',
  };
  return names[n] ?? 'SIGTERM';
}

function startError(command: string, err: unknown): NodeJS.ErrnoException {
  if (err instanceof Error && err.name === 'AbortError') return err;
  const kind = isWorkspaceCallError(err) ? err.kind : 'failed';
  const message = err instanceof Error ? err.message : String(err);
  const known = START_CODES[kind];
  const error: NodeJS.ErrnoException = new Error(
    known ? `spawn ${command} ${known.code}: ${message}` : message,
  );
  if (known) {
    error.code = known.code;
    error.errno = known.errno;
    error.syscall = `spawn ${command}`;
    error.path = command;
  } else if (err instanceof WorkspaceCallError) {
    error.code = err.kind === 'workspace_down' ? 'ECONNREFUSED' : 'EIO';
  }
  return error;
}

function abortError(signal: AbortSignal): Error {
  const error = new Error('The operation was aborted', { cause: signal.reason });
  error.name = 'AbortError';
  (error as NodeJS.ErrnoException).code = 'ABORT_ERR';
  return error;
}

function pipeClosed(): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error('write EPIPE');
  error.code = 'EPIPE';
  return error;
}
