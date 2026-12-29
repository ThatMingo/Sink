import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import {
  WORKSPACE_COMMAND_MAX,
  WORKSPACE_ENDED_KEEP_MS,
  WORKSPACE_MAX_PROGRAMS,
  WORKSPACE_REPLAY_BYTES,
  type WorkspaceFamily,
  type WorkspaceProgram,
  type WorkspaceProgramStart,
  type WorkspaceRunResult,
  type WorkspaceSignal,
} from '@sink/shared';
import { WorkspaceError } from '../http.js';
import type { Containment, Holder, Launched } from './containment.js';
import { hasEnded } from './processes.js';
import { collectRun, type RunSpec } from './run.js';

/**
 * Programs that keep running: the Terminal, Run and Test, harness programs (SINK-ARCHITECTURE.md, sections 5.3 and
 * 5.5), and programs run to their end (Git, version checks). Each one is kept with everything it starts by the
 * containment (containment.ts: its own control group on Linux), so Stop and a shutdown end all of it and know when
 * it ended (docs/WORK/STOPPING-PROGRAMS.md). Its output is numbered by byte (stdout and stderr together) and the last
 * 4 MB are kept, so Core can reconnect and ask for "everything from byte N on". Programs don't depend on Core's
 * connection: when it drops they keep running.
 */

export interface OutputChunk {
  stream: 'stdout' | 'stderr';
  /** The byte number the chunk starts at. */
  at: number;
  data: Buffer;
}

/** What a live connection hears: output, and the program's three ends (`WorkspaceProgramServerMessage`). */
export type ProgramEvent =
  | { type: 'output'; chunk: OutputChunk }
  | { type: 'exited' }
  | { type: 'closed' }
  | { type: 'gone' };

export interface ProgramListener {
  (event: ProgramEvent): void;
}

export function newProgramId(): string {
  return crypto.randomBytes(12).toString('hex');
}

/** How long the processes of a program stopped by force get to be gone. Only a process stuck in the system takes long. */
const KILL_WAIT_MS = 5000;

/**
 * How often a program whose first process ended is looked at, until nothing it started runs any more: every quarter
 * second for the first five seconds (most helpers end soon), then every two seconds (a server left running).
 */
const GONE_POLL_MS = 250;
const GONE_POLL_SLOW_MS = 2000;
const GONE_POLL_FAST_FOR_MS = 5000;

/**
 * How long output may still come once nothing of a program runs (it was on its way). Then its output is taken as
 * closed: only a process outside the program (given the pipe on purpose) could still hold it open.
 */
const OUTPUT_AFTER_GONE_MS = 1000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A program and everything it started. What it started can outlive its first process (a shell that started a server
 * in the background and ended): it is kept, listed and stopped until all of it ended.
 */
export abstract class Tracked {
  constructor(
    readonly id: string,
    readonly holder: Holder,
  ) {}
  /** The first process's number, which is also its process group's. */
  abstract get pid(): number | undefined;
  /** Whether the first process still runs. */
  abstract get running(): boolean;
  abstract get command(): string;
  /** Core no longer asks for it (it ended and was forgotten); kept only while what it started still runs. */
  forgotten = false;
  /** Why the last stop didn't end everything, if it didn't. */
  stopProblem: string | null = null;

  private stopping: Promise<string | null> | null = null;
  /** When the stop under way turns forced. */
  private forceAt = Infinity;

  /** Whether anything of it still runs. */
  alive(): boolean {
    return this.holder.alive();
  }

  /**
   * A polite stop to every process, then, after `graceMs`, a forced one to every process at once. Answers once
   * everything ended (null), or why something still runs. A stop asked for while one is under way joins it, and the
   * shorter wait wins. Never throws.
   */
  stop(graceMs: number): Promise<string | null> {
    this.forceAt = Math.min(this.forceAt, Date.now() + graceMs);
    this.stopping ??= this.stopNow().then((problem) => {
      this.stopping = null;
      this.forceAt = Infinity;
      this.stopProblem = problem;
      return problem;
    });
    return this.stopping;
  }

  private async stopNow(): Promise<string | null> {
    if (!this.holder.alive()) return null;
    const refused = await this.holder.signal('SIGTERM');
    while (Date.now() < this.forceAt) {
      if (!this.holder.alive()) return null;
      await pause(Math.min(20, Math.max(0, this.forceAt - Date.now())));
    }
    if (!this.holder.alive()) return null;
    const forceRefused = this.holder.kill();
    if (await this.holder.waitEmpty(KILL_WAIT_MS)) return null;
    const left = await this.holder.members().catch(() => []);
    const which = left.length
      ? `processes ${left.map((p) => p.pid).join(', ')}`
      : 'some of its processes';
    const why = forceRefused ?? refused;
    return `it was stopped by force, but ${which} had not ended ${KILL_WAIT_MS / 1000} seconds later${why ? ` (${why})` : ''}`;
  }

  /**
   * Sends a signal to the first process's group, as a terminal does (Ctrl+C, a harness's interrupt). Only while the
   * first process runs: afterwards its group's number may belong to someone else. Stop ends everything else.
   */
  signalGroup(signal: WorkspaceSignal): void {
    const pid = this.pid;
    if (!pid || !this.running) return;
    try {
      process.kill(-pid, signal);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ESRCH') return;
      if (code !== 'EPERM') throw err;
      // macOS refuses a group whose other processes ended but weren't collected yet: the program itself gets it.
      try {
        process.kill(pid, signal);
      } catch (again) {
        if ((again as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
      }
    }
  }
}

/**
 * A program run to its end (Git, a version check): listed in Running Processes and stopped by a shutdown while it
 * runs, and after it ended for as long as anything it started still runs. Core never asks for it by id: its answer is
 * the run's result.
 */
export class ShortRun extends Tracked {
  /** Set once the run ended. */
  ended = false;

  constructor(
    id: string,
    holder: Holder,
    private readonly firstPid: number | undefined,
    readonly spec: { command: string; args: string[]; cwd: string },
  ) {
    super(id, holder);
    this.forgotten = true;
  }

  get pid(): number | undefined {
    return this.firstPid;
  }

  get running(): boolean {
    return !this.ended;
  }

  get command(): string {
    return this.spec.command;
  }
}

/**
 * A program Core started, with the one record of its life (review M3, findings 1 and 6). Its three ends are separate
 * moments, in this order: the program itself ended (`exitedAt`: Node's `exit`; a harness's gateway pass ends here),
 * its output closed (`closedAt`: Node's `close`; what it started can keep the output open for as long as it runs),
 * and nothing it started runs any more (`gone`; at once for most programs). Core hears each as it happens.
 */
export class Program extends Tracked {
  readonly startedAt = Date.now();
  exitCode: number | null = null;
  signal: string | null = null;
  exitedAt: number | null = null;
  closedAt: number | null = null;
  /** Nothing of it runs any more: set only after `closedAt`, so a listener hears the ends in order. */
  gone = false;
  /** Seen with nothing running, its output not closed yet. */
  private emptySeen = false;
  private goneWatch: NodeJS.Timeout | null = null;
  /** The output still kept, oldest first. */
  private kept: OutputChunk[] = [];
  private keptBytes = 0;
  /** The number the next byte of output gets. */
  outputEnd = 0;
  private listener: ProgramListener | null = null;

  constructor(
    readonly child: ChildProcessWithoutNullStreams,
    readonly start: WorkspaceProgramStart,
    id: string,
    holder: Holder,
  ) {
    super(id, holder);
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get running(): boolean {
    return this.exitedAt === null;
  }

  get command(): string {
    return this.start.command;
  }

  info(): WorkspaceProgram {
    return {
      id: this.id,
      pid: this.child.pid ?? 0,
      label: this.start.label ?? '',
      command: this.start.command,
      args: [...this.start.args],
      cwd: this.start.cwd,
      startedAt: this.startedAt,
      running: this.running,
      exitCode: this.exitCode,
      signal: this.signal,
      exitedAt: this.exitedAt,
      closedAt: this.closedAt,
      gone: this.gone,
      outputEnd: this.outputEnd,
    };
  }

  /** Only one live connection listens at a time; a new one replaces the old. */
  listen(listener: ProgramListener | null): void {
    this.listener = listener;
  }

  isListener(listener: ProgramListener): boolean {
    return this.listener === listener;
  }

  addOutput(stream: 'stdout' | 'stderr', data: Buffer): void {
    const chunk: OutputChunk = { stream, at: this.outputEnd, data };
    this.outputEnd += data.length;
    this.kept.push(chunk);
    this.keptBytes += data.length;
    while (this.keptBytes > WORKSPACE_REPLAY_BYTES) {
      const first = this.kept[0]!;
      const over = this.keptBytes - WORKSPACE_REPLAY_BYTES;
      if (first.data.length <= over) {
        this.kept.shift();
        this.keptBytes -= first.data.length;
      } else {
        this.kept[0] = {
          stream: first.stream,
          at: first.at + over,
          data: first.data.subarray(over),
        };
        this.keptBytes -= over;
      }
    }
    this.listener?.({ type: 'output', chunk });
  }

  /** The output from byte `from` on, and where the kept output starts (bytes before it are lost). */
  outputFrom(from: number): { keptFrom: number; chunks: OutputChunk[] } {
    const keptFrom = this.kept[0]?.at ?? this.outputEnd;
    const chunks: OutputChunk[] = [];
    for (const chunk of this.kept) {
      const end = chunk.at + chunk.data.length;
      if (end <= from) continue;
      const skip = Math.max(0, from - chunk.at);
      chunks.push(
        skip
          ? { stream: chunk.stream, at: chunk.at + skip, data: chunk.data.subarray(skip) }
          : chunk,
      );
    }
    return { keptFrom, chunks };
  }

  /** The program itself ended (Node's `exit`). What it started may still run, and still give output. */
  exited(code: number | null, signal: string | null): void {
    if (this.exitedAt !== null) return;
    this.exitCode = code;
    this.signal = signal;
    this.exitedAt = Date.now();
    this.listener?.({ type: 'exited' });
    this.watchGone();
  }

  /** All its output was read (Node's `close`, after `exit`). */
  closed(): void {
    if (this.closedAt !== null) return;
    this.closedAt = Date.now();
    this.listener?.({ type: 'closed' });
    if (this.emptySeen) this.isGone();
  }

  /**
   * Looks from the end of the program itself until nothing it started runs (`GONE_POLL_MS`). Its output then closes
   * within a second (`OUTPUT_AFTER_GONE_MS`), and `gone` follows `closed`.
   */
  private watchGone(): void {
    const from = Date.now();
    const look = () => {
      this.goneWatch = null;
      if (this.holder.alive()) {
        const fast = Date.now() - from < GONE_POLL_FAST_FOR_MS;
        this.goneWatch = setTimeout(look, fast ? GONE_POLL_MS : GONE_POLL_SLOW_MS);
        this.goneWatch.unref();
        return;
      }
      if (this.closedAt !== null) {
        this.isGone();
        return;
      }
      this.emptySeen = true;
      const cut = setTimeout(() => {
        this.child.stdout.destroy();
        this.child.stderr.destroy();
      }, OUTPUT_AFTER_GONE_MS);
      cut.unref();
      this.child.once('close', () => clearTimeout(cut));
    };
    look();
  }

  private isGone(): void {
    if (this.gone) return;
    this.gone = true;
    this.listener?.({ type: 'gone' });
  }

  /** The service stops: no more looking. */
  dispose(): void {
    if (this.goneWatch) clearTimeout(this.goneWatch);
    this.goneWatch = null;
  }
}

/** A program (or what it started) that didn't stop when the service did, and why if it is known. */
export interface ProgramLeftRunning {
  id: string;
  pid: number | null;
  command: string;
  problem: string | null;
  /** Its processes still running. */
  pids: number[];
}

/** How long, and how many, starts Core gave up on are remembered. */
const ABANDONED_KEEP_MS = 10 * 60_000;
const ABANDONED_MAX = 10_000;

export class ProgramRegistry {
  /** Programs Core started (also those it forgot, while what they started still runs), and runs to their end. */
  private programs = new Map<string, Tracked>();
  private sweeper: NodeJS.Timeout;

  constructor(
    private readonly containment: Containment,
    private readonly keepEndedMs = WORKSPACE_ENDED_KEEP_MS,
  ) {
    this.sweeper = setInterval(() => this.sweep(), Math.min(60_000, keepEndedMs));
    this.sweeper.unref();
  }

  /** Whether everything a program starts is surely kept (control groups), or only its process group. */
  get contained(): boolean {
    return this.containment.contained;
  }

  /**
   * Starts a program with exactly the environment Core gave, kept with everything it starts. A start Core already
   * gave up on (`abandon`), or stopped waiting for (`signal`: its request was cut), is refused; one Core gives up on
   * while it starts never runs (the two-step start, `Launched`).
   */
  async start(start: WorkspaceProgramStart, signal?: AbortSignal): Promise<Program> {
    this.refuseWhileStopping();
    const { startId } = start;
    if (startId !== undefined && this.abandoned.has(startId))
      throw new WorkspaceError('failed', 'Sink gave up on this start before it came');
    if (signal?.aborted) throw new WorkspaceError('failed', 'Sink stopped waiting for this start');
    return this.spawn(start, () => {
      if (startId !== undefined && this.abandoned.delete(startId))
        return 'Sink gave up on this start while it started';
      if (signal?.aborted) return 'Sink stopped waiting for this start';
      return null;
    });
  }

  /** Starts given up on, by Core's name for them, and when: a start that comes later is refused. */
  private abandoned = new Map<string, number>();
  /** Running programs by the name of the start that made them. */
  private byStart = new Map<string, string>();

  /**
   * Core gave up waiting for a start: the answer, with the program's id, may never have reached Core, or the start may
   * not have come yet. A program it made is stopped with everything it started and forgotten; otherwise the start is
   * refused when it comes (remembered for 10 minutes, at most 10,000 of them).
   */
  abandon(startId: string): void {
    const id = this.byStart.get(startId);
    if (id !== undefined) {
      this.byStart.delete(startId);
      const program = this.programs.get(id);
      if (program instanceof Program && !program.forgotten) this.giveUp(program);
      return;
    }
    const now = Date.now();
    for (const [key, at] of this.abandoned)
      if (now - at > ABANDONED_KEEP_MS || this.abandoned.size >= ABANDONED_MAX)
        this.abandoned.delete(key);
      else break;
    this.abandoned.set(startId, now);
  }

  /** Stops a program nobody will ask for, with everything it started, and forgets it once its first process ended. */
  giveUp(program: Program): void {
    void program.stop(0);
    const forget = () => {
      try {
        this.forget(program.id);
      } catch {
        // Already forgotten.
      }
    };
    if (program.running) program.child.once('exit', forget);
    else forget();
  }

  /**
   * Launches a program, and lets it run only if `mayRun` (asked once it is kept and waits) and the service still
   * runs: otherwise it never runs, and the reason is thrown.
   */
  private async spawn(start: WorkspaceProgramStart, mayRun: () => string | null): Promise<Program> {
    this.sweep();
    if (this.programs.size >= WORKSPACE_MAX_PROGRAMS)
      throw new WorkspaceError('too_big', `More than ${WORKSPACE_MAX_PROGRAMS} programs`);
    const id = newProgramId();
    const launched = await this.containment.launch({
      id,
      command: start.command,
      args: start.args,
      cwd: start.cwd,
      env: start.env,
    });
    const { child, holder } = launched;
    // Listened to at once, before it is known to run: it may end and close its output in the meantime (`Launched`).
    const program = new Program(child, start, id, holder);
    child.stdout.on('data', (data: Buffer) => program.addOutput('stdout', data));
    child.stderr.on('data', (data: Buffer) => program.addOutput('stderr', data));
    // Input to a program that already ended is dropped, as with a closed pipe.
    child.stdin.on('error', () => undefined);
    // The program itself ends (`exit`) before its output closes (`close`, once all output was read).
    child.once('exit', (code, signal) => program.exited(code, signal));
    child.once('close', () => program.closed());
    await this.entered(launched);
    // Asked while it waits for "go": a stop or a refusal now means it never ran.
    const refused = this.stopping
      ? 'The Workspace is stopping: nothing new starts'
      : (mayRun() ?? (launched.go() ? null : 'It was stopped while it started'));
    if (refused) {
      launched.stop();
      void holder.waitEmpty(KILL_WAIT_MS).then(() => holder.release());
      throw new WorkspaceError(this.stopping ? 'workspace_down' : 'failed', refused);
    }
    this.programs.set(id, program);
    if (start.startId !== undefined) this.byStart.set(start.startId, id);
    return program;
  }

  /**
   * Runs a program to its end (run.ts), kept like any other while it runs. What it leaves running in the background
   * stays kept after it ended, and is stopped with the rest; a run that timed out, gave too much output or that Core
   * gave up on has everything it started stopped at once.
   */
  async runToEnd(spec: RunSpec): Promise<WorkspaceRunResult> {
    this.refuseWhileStopping();
    if (spec.signal?.aborted)
      throw new WorkspaceError('failed', 'Sink stopped waiting for this run');
    const id = newProgramId();
    const launched = await this.containment.launch({
      id,
      command: spec.command,
      args: spec.args,
      cwd: spec.cwd,
      env: spec.env,
    });
    // Listened to at once, before it is known to run: it may end and close its output in the meantime (`Launched`).
    // A time limit, too much output or Core going away stops it (`Launched.stop`), and that is remembered: a run
    // stopped while it started never runs (review M3, finding 11).
    const collected = collectRun(launched, spec);
    try {
      await this.entered(launched);
    } catch (err) {
      const result = await collected;
      // Stopped while it started (its time limit, or Core went away): it never ran, and that is its answer.
      if (launched.stopped) return result;
      throw err;
    }
    if (this.stopping) launched.stop();
    if (!launched.go()) {
      const result = await collected;
      void launched.holder.waitEmpty(KILL_WAIT_MS).then(() => launched.holder.release());
      if (this.stopping)
        throw new WorkspaceError('workspace_down', 'The Workspace is stopping: nothing new starts');
      return result;
    }
    const run = new ShortRun(id, launched.holder, launched.child.pid, spec);
    this.programs.set(id, run);
    let result: WorkspaceRunResult;
    try {
      result = await collected;
    } finally {
      run.ended = true;
    }
    if (!run.alive()) this.drop(run);
    else if (result.timedOut || result.tooBig || spec.signal?.aborted) void run.stop(0);
    return result;
  }

  /** A program Core started and still knows. */
  get(id: string): Program {
    const program = this.programs.get(id);
    if (!(program instanceof Program) || program.forgotten)
      throw new WorkspaceError('not_found', `No program ${id}`);
    return program;
  }

  /** The programs Core started and still knows. */
  list(): Program[] {
    this.sweep();
    return [...this.programs.values()].filter(
      (p): p is Program => p instanceof Program && !p.forgotten,
    );
  }

  /** Everything kept: also forgotten programs and runs to their end whose processes still run. */
  tracked(): Tracked[] {
    return [...this.programs.values()];
  }

  /**
   * Drops an ended program now. A running one has to be stopped first. What it started may still run: then it is no
   * longer Core's to ask for, but it is still kept, listed and stopped.
   */
  forget(id: string): void {
    const program = this.get(id);
    if (program.running) throw new WorkspaceError('bad_request', `Program ${id} is still running`);
    program.listen(null);
    program.forgotten = true;
    if (!program.alive()) this.drop(program);
  }

  /**
   * Stops every program and everything it started (when the service itself stops), all at the same time, each on its
   * own: one that won't stop never keeps the others from being stopped. Answers once each stop is over.
   */
  async stopAll(graceMs: number): Promise<void> {
    // From now on nothing new starts: a program started during the shutdown would outlive it.
    this.stopping = true;
    await Promise.all(this.tracked().map((p) => p.stop(graceMs)));
  }

  /** The programs whose processes still run, with why their stop didn't end them, if it was tried. */
  async leftRunning(): Promise<ProgramLeftRunning[]> {
    const left: ProgramLeftRunning[] = [];
    for (const p of this.tracked()) {
      if (!p.alive()) continue;
      const members = await p.holder.members().catch(() => []);
      left.push({
        id: p.id,
        pid: p.pid ?? null,
        command: p.command,
        problem: p.stopProblem,
        pids: members.map((m) => m.pid),
      });
    }
    return left;
  }

  /** Every program kept whose processes still run, each with its processes (issue 217). */
  async families(): Promise<WorkspaceFamily[]> {
    const out: WorkspaceFamily[] = [];
    for (const p of this.tracked()) {
      if (!p.alive()) continue;
      let members;
      try {
        members = await p.holder.members();
      } catch (err) {
        throw new WorkspaceError('failed', err instanceof Error ? err.message : String(err));
      }
      if (members.length === 0) continue;
      const spec = p instanceof Program ? p.start : (p as ShortRun).spec;
      out.push({
        id: p.id,
        pid: p.pid ?? 0,
        label: p instanceof Program ? (p.start.label ?? '') : '',
        command: [spec.command, ...spec.args].join(' ').slice(0, WORKSPACE_COMMAND_MAX),
        cwd: spec.cwd,
        kind: p instanceof Program ? 'program' : 'run',
        running: p.running,
        known: !p.forgotten,
        processes: members.map((m) => ({
          pid: m.pid,
          ppid: m.ppid,
          command: m.command.slice(0, WORKSPACE_COMMAND_MAX),
          memoryBytes: m.memoryBytes,
        })),
      });
    }
    return out;
  }

  /**
   * Stops one process of a program, or (no `pid`) the whole program with everything it started, also of a program
   * Core forgot. A process that is no longer one of that program's is refused: the list on the screen may be a few
   * seconds old. Answers once it ended; throws why it didn't.
   */
  async stopProcess(id: string, pid: number | undefined, graceMs: number): Promise<void> {
    const tracked = this.programs.get(id);
    if (!tracked) throw new WorkspaceError('not_found', `No program ${id}`);
    if (pid === undefined) {
      const problem = await tracked.stop(graceMs);
      if (problem) throw new WorkspaceError('failed', `Could not stop it all: ${problem}`);
      return;
    }
    const { holder } = tracked;
    if (!(await holder.has(pid)))
      throw new WorkspaceError('not_found', `Process ${pid} is no longer one of this program's`);
    const send = (signal: NodeJS.Signals): boolean => {
      try {
        process.kill(pid, signal);
        return true;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ESRCH') return false;
        throw new WorkspaceError('failed', `Could not stop process ${pid}: ${String(err)}`);
      }
    };
    if (!send('SIGTERM')) return;
    // Linux takes an ending process off its group's list before it has closed its ports and files: both must be true.
    const gone = async () => !(await holder.has(pid)) && hasEnded(pid);
    for (const until = Date.now() + graceMs; Date.now() < until; await pause(20))
      if (await gone()) return;
    // Still one of the program's: the same process (a number is given out again only after millions of others).
    if ((await holder.has(pid)) && !send('SIGKILL')) return;
    for (const until = Date.now() + KILL_WAIT_MS; Date.now() < until; await pause(20))
      if (await gone()) return;
    throw new WorkspaceError(
      'failed',
      `Could not stop process ${pid}: it was stopped by force, but had not ended ${KILL_WAIT_MS / 1000} seconds later`,
    );
  }

  /** After `stopAll`. */
  close(): void {
    clearInterval(this.sweeper);
    for (const p of this.tracked()) {
      if (p instanceof Program) p.dispose();
      if (!p.alive()) p.holder.release();
    }
  }

  /**
   * Waits until a launched program runs. When it could not start, what it left is ended (`Launched.entered`) and its
   * group given back once empty, and the reason is thrown.
   */
  private async entered({ holder, entered }: Launched): Promise<void> {
    try {
      await entered;
    } catch (err) {
      void holder.waitEmpty(KILL_WAIT_MS).then(() => holder.release());
      throw err;
    }
  }

  /** Set once the service stops its programs. */
  private stopping = false;

  private refuseWhileStopping(): void {
    if (this.stopping)
      throw new WorkspaceError('workspace_down', 'The Workspace is stopping: nothing new starts');
  }

  private drop(program: Tracked): void {
    this.programs.delete(program.id);
    if (program instanceof Program) program.dispose();
    if (program instanceof Program && program.start.startId !== undefined)
      this.byStart.delete(program.start.startId);
    program.holder.release();
  }

  /**
   * Drops ended programs Core forgot or no longer asked for in time, but only once nothing they started still runs:
   * a program is never forgotten while any of it runs.
   */
  private sweep(): void {
    const now = Date.now();
    for (const p of this.tracked()) {
      if (p.running) continue;
      // Core may still follow a program until nothing of it runs (Run and Test do): only then does the wait begin.
      const due =
        p.forgotten ||
        (p instanceof Program &&
          p.gone &&
          p.closedAt !== null &&
          now - p.closedAt > this.keepEndedMs);
      if (!due) continue;
      if (p.alive()) {
        // Still running in the background: no longer Core's, but kept and stopped with the rest.
        p.forgotten = true;
        continue;
      }
      this.drop(p);
    }
  }
}
