import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import type { WorkspaceSignal } from '@sink/shared';
import { WorkspaceError } from '../http.js';
import {
  allProcesses,
  describeProcess,
  groupRuns,
  hasEnded,
  type ProcessInfo,
} from './processes.js';
import { runTool } from './tools.js';

/**
 * Where a program and everything it starts are kept, so that Stop ends all of it (docs/WORK/STOPPING-PROGRAMS.md).
 *
 * - **Control groups** (Linux, so the Docker image and the VPS): each program gets its own control group, the
 *   kernel's own record of a program and everything it starts. Whatever a process does (start helpers, leave its
 *   process group, start a new session, end its parent, clear its environment), it and everything it starts stay in
 *   the group. Stop asks the kernel to end the whole group at once (`cgroup.kill`), and the kernel says exactly when
 *   it is empty (`cgroup.events`). This is how Docker and systemd stop what they started.
 * - **Process groups** (elsewhere, so a Mac without Docker): each program is its own process group, and Stop ends
 *   the group. A process that leaves its group on purpose is not reached; macOS has nothing that would. Sink says so
 *   when it starts, and STOPPING-PROGRAMS.md says to run Sink in Docker on a Mac for real work.
 */

/** What a program is started with. */
export interface LaunchSpec {
  /** The program's id: its control group is named after it. */
  id: string;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

/**
 * A program being started, in two steps (review M3, finding 11): its first process steps into what keeps it (its own
 * control group), says so, and then waits for `go` before the program runs. A stop that came before is remembered,
 * and `go` never comes: so a stop can't be missed while a program starts, and the program never ran (with process
 * groups the program runs at once; a stop then ends it as soon as it can).
 *
 * `launch` answers as soon as the process exists: whoever takes it listens to its output and its end at once, then
 * waits for `entered`, then calls `go` (or `stop`). A program can end and close its output before that; listening
 * only later would lose its output (Node throws away what nobody listens to once a program ended) and its end.
 */
export interface Launched {
  child: ChildProcessWithoutNullStreams;
  holder: Holder;
  /**
   * Resolves once the program is kept (in its own control group, where there are) and waits for `go`. Rejects with
   * the reason when it could not be started (or was stopped first); then nothing of it runs any more.
   */
  entered: Promise<void>;
  /** Lets the program run, after `entered`. False when it was stopped first: it never runs. */
  go(): boolean;
  /**
   * Ends it and everything it started at once, by force, and is remembered: a program not yet let go never runs.
   * Never throws.
   */
  stop(): void;
  /** Whether `stop` was called. */
  readonly stopped: boolean;
}

/** Everything one program started, as one thing to look at and to stop. */
export interface Holder {
  /** Whether any of its processes still runs (one that ended and only waits to be collected doesn't count). */
  alive(): boolean;
  /** Its processes, as the system describes them. */
  members(): Promise<ProcessInfo[]>;
  /** Whether this process is one of them. */
  has(pid: number): Promise<boolean>;
  /** Sends a signal to every process. Never throws: answers why the system refused, if it did. */
  signal(signal: WorkspaceSignal): Promise<string | null>;
  /** Ends every process at once, by force. Never throws: answers why the system refused, if it did. */
  kill(): string | null;
  /** Waits up to `ms` until nothing runs; answers whether it is empty. */
  waitEmpty(ms: number): Promise<boolean>;
  /** Gives back what it holds once it is empty (its control group). Never throws. */
  release(): void;
}

export interface Containment {
  /** Whether everything a program starts is surely kept (control groups). */
  readonly contained: boolean;
  /** Starts a program; answers once it runs and is kept. Throws a `WorkspaceError` when it can't start. */
  launch(spec: LaunchSpec): Promise<Launched>;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** How often an emptying program is looked at. */
const POLL_MS = 20;

async function waitUntil(test: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  for (const until = Date.now() + ms; ; await pause(POLL_MS)) {
    if (await test()) return true;
    if (Date.now() >= until) return false;
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Why a program could not start, in plain words. (The folder was checked before.) */
export function startError(command: string, err: NodeJS.ErrnoException): WorkspaceError {
  if (err.code === 'ENOENT') return new WorkspaceError('not_found', `No program "${command}"`);
  if (err.code === 'EACCES')
    return new WorkspaceError('not_allowed', `"${command}" can't be run: not allowed`);
  return new WorkspaceError('failed', `"${command}" could not start: ${err.message}`);
}

/**
 * Finds the file a command name runs, the way the system does when it starts a program: a name with a slash is a
 * path (from the program's folder), any other name is looked for in the program's own `PATH` (the system's default
 * when it has none). Throws the same errors a start would give.
 */
export async function findProgram(
  command: string,
  pathList: string | undefined,
  cwd: string,
): Promise<string> {
  const candidates = command.includes('/')
    ? [path.resolve(cwd, command)]
    : (pathList ?? '/usr/bin:/bin').split(':').map((dir) => path.resolve(cwd, dir, command));
  let refused = false;
  for (const file of candidates) {
    try {
      if (!(await fsp.stat(file)).isFile()) continue;
    } catch {
      continue;
    }
    try {
      await fsp.access(file, fs.constants.X_OK);
      return file;
    } catch {
      refused = true;
    }
  }
  const err = new Error(command) as NodeJS.ErrnoException;
  err.code = refused ? 'EACCES' : 'ENOENT';
  throw startError(command, err);
}

// ---------------------------------------------------------------------------------------------------------------
// Control groups

/**
 * The small step every program takes before it runs: it moves itself into its control group (writing 0 to the
 * group's `cgroup.procs` moves the writer), says so on a fourth pipe, waits there for "go", and becomes the program,
 * with that pipe closed. So nothing of the program ever runs outside its group, the service knows the move worked
 * before it says "started", and a stop that came while it started means it never runs (the pipe closes without
 * "go": `read` fails). `echo` and `read` are part of the shell, so the shell starts nothing else before. A refused
 * move is said on the same pipe. This is how container tools start a program (runc's two-step create and start).
 *
 * The shell is dash (Debian's `/bin/sh`, in the Docker image), which adds only `PWD` to the environment: it is put
 * back as it was given (`+value`) or taken out (`-`), so the program gets exactly the environment Core sent. Its own
 * name (`$0`, argv[0]) is the full path of the file its name was found as.
 */
const ENTER = [
  '{ echo 0 > "$1"; } 2>&3 || exit 1',
  'echo ok >&3 || exit 1',
  'read -r go <&3 && [ "$go" = go ] || exit 1',
  'case $2 in -) unset PWD ;; *) PWD=${2#+}; export PWD ;; esac',
  'shift 2',
  'exec "$@" 3>&-',
].join('\n');

/** dash where it is installed (it adds nothing else to the environment), the system's shell otherwise. */
const SHELL = fs.existsSync('/bin/dash') ? '/bin/dash' : '/bin/sh';

/** How long the step into the control group may take. */
const ENTER_TIMEOUT_MS = 10_000;

/** Every process in a control group, also in groups a program made inside its own. */
function procsIn(dir: string): number[] {
  const pids: number[] = [];
  const walk = (d: string) => {
    let text: string;
    try {
      text = fs.readFileSync(path.join(d, 'cgroup.procs'), 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const line of text.split('\n')) if (line) pids.push(Number(line));
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const e of entries) if (e.isDirectory()) walk(path.join(d, e.name));
  };
  walk(dir);
  return pids;
}

/** Removes a control group and the ones a program made inside it, deepest first. False when one is still in use. */
function removeGroup(dir: string): boolean {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT';
  }
  let all = true;
  for (const e of entries) if (e.isDirectory() && !removeGroup(path.join(dir, e.name))) all = false;
  try {
    fs.rmdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') all = false;
  }
  return all;
}

/** Whether a control group (with the ones inside it) holds any running process. A group that is gone holds none. */
export function populated(dir: string): boolean {
  try {
    return /^populated 1$/m.test(fs.readFileSync(path.join(dir, 'cgroup.events'), 'utf8'));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    // The kernel always answers for a group that exists; if it ever doesn't, nothing is taken as ended.
    return true;
  }
}

class CgroupHolder implements Holder {
  /** Processes that got a signal and hadn't ended for good when last looked at. */
  private ending = new Set<number>();

  constructor(readonly dir: string) {}

  // The kernel calls a group empty a moment before its last process has ended for good, so those that were told to
  // end are looked at too.
  alive(): boolean {
    for (const pid of this.ending) if (hasEnded(pid)) this.ending.delete(pid);
    return populated(this.dir) || this.ending.size > 0;
  }

  async members(): Promise<ProcessInfo[]> {
    return procsIn(this.dir).flatMap((pid) => describeProcess(pid) ?? []);
  }

  async has(pid: number): Promise<boolean> {
    return procsIn(this.dir).includes(pid);
  }

  // A member that ends between the reading of the list and its signal frees its number, but the system gives a number
  // out again only after it went through all others (millions on Linux), so the signal can't reach a stranger.
  async signal(signal: WorkspaceSignal): Promise<string | null> {
    let problem: string | null = null;
    let pids: number[];
    try {
      pids = procsIn(this.dir);
    } catch (err) {
      return `${signal} could not be sent: ${errorText(err)}`;
    }
    for (const pid of pids) {
      try {
        process.kill(pid, signal);
        this.ending.add(pid);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH')
          problem ??= `${signal} refused: ${errorText(err)}`;
      }
    }
    return problem;
  }

  kill(): string | null {
    try {
      for (const pid of procsIn(this.dir)) this.ending.add(pid);
    } catch {
      // Not listed: the group's own word that it is empty is enough then.
    }
    try {
      fs.writeFileSync(path.join(this.dir, 'cgroup.kill'), '1');
      return null;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      return `the forced stop was refused: ${errorText(err)}`;
    }
  }

  waitEmpty(ms: number): Promise<boolean> {
    return waitUntil(() => !this.alive(), ms);
  }

  release(): void {
    if (!populated(this.dir)) removeGroup(this.dir);
  }
}

/**
 * Each program in its own control group inside `root`, the Workspace's control group, which whoever starts the
 * service gives it (Core: server/src/workspace/cgroup.ts). The service may make groups there and move its own
 * children into them.
 */
export class CgroupContainment implements Containment {
  readonly contained = true;

  private constructor(readonly root: string) {}

  /** Checks that `root` is a control group the service can use, with the kernel's whole-group stop (Linux 5.14). */
  static open(root: string): CgroupContainment {
    if (!path.isAbsolute(root))
      throw new Error(`The Workspace's control group ${root} is not a full path`);
    // `cgroup.kill` can only be written, and only by the group's owner (here Core): it is enough that it is there.
    const needed = [
      ['cgroup.procs', fs.constants.R_OK],
      ['cgroup.events', fs.constants.R_OK],
      ['cgroup.kill', fs.constants.F_OK],
    ] as const;
    for (const [file, mode] of needed) {
      try {
        fs.accessSync(path.join(root, file), mode);
      } catch (err) {
        throw new Error(
          `The Workspace's control group ${root} can't be used (${file}: ${errorText(err)}). Linux 5.14 or newer with control groups version 2 is needed.`,
          { cause: err },
        );
      }
    }
    try {
      fs.accessSync(root, fs.constants.W_OK);
    } catch (err) {
      throw new Error(`The Workspace's control group ${root} can't be changed by the service`, {
        cause: err,
      });
    }
    return new CgroupContainment(root);
  }

  async launch(spec: LaunchSpec): Promise<Launched> {
    const file = await findProgram(spec.command, spec.env.PATH, spec.cwd);
    const dir = path.join(this.root, `p-${spec.id}`);
    try {
      fs.mkdirSync(dir);
    } catch (err) {
      throw new WorkspaceError(
        'failed',
        `"${spec.command}" could not get its own control group: ${errorText(err)}`,
      );
    }
    const holder = new CgroupHolder(dir);
    const child = spawn(
      SHELL,
      [
        '-c',
        ENTER,
        'sink-enter',
        path.join(dir, 'cgroup.procs'),
        spec.env.PWD === undefined ? '-' : `+${spec.env.PWD}`,
        file,
        ...spec.args,
      ],
      { cwd: spec.cwd, env: spec.env, detached: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] },
    );
    const status = child.stdio[3] as Duplex;
    let stopped = false;
    let letGo = false;
    const endAll = () => {
      // Whatever ran, ran in the group (or in nothing: it never got there and only the step itself ran).
      status.destroy();
      holder.kill();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    };
    const started = entered(child, status, spec.command, () => stopped).catch((err: unknown) => {
      endAll();
      throw err;
    });
    return {
      child: child as ChildProcessWithoutNullStreams,
      holder,
      entered: started,
      go: () => {
        if (stopped) return false;
        if (!letGo) {
          letGo = true;
          // The program reads "go" and closes the pipe as it becomes the program. One that already ended is fine.
          status.on('error', () => undefined);
          status.end('go\n');
        }
        return true;
      },
      stop: () => {
        stopped = true;
        endAll();
      },
      get stopped() {
        return stopped;
      },
    };
  }
}

/**
 * Waits for the step into the control group (`ENTER`) to say it worked. The pipe stays open: it is where "go" is
 * said.
 */
function entered(
  child: ChildProcess,
  status: Duplex,
  command: string,
  stopped: () => boolean,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let said = '';
    let done = false;
    const finish = (err: WorkspaceError | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      status.removeListener('data', onData);
      if (err) {
        status.destroy();
        reject(
          stopped()
            ? new WorkspaceError('failed', `"${command}" was stopped while it started`)
            : err,
        );
      } else resolve();
    };
    const timer = setTimeout(
      () =>
        finish(
          new WorkspaceError('failed', `"${command}" did not get into its control group in time`),
        ),
      ENTER_TIMEOUT_MS,
    );
    status.setEncoding('utf8');
    const onData = (text: string) => {
      said += text;
      if (said === 'ok\n') finish(null);
    };
    status.on('data', onData);
    status.on('error', () => undefined);
    status.once('close', () =>
      finish(
        new WorkspaceError(
          'failed',
          `"${command}" could not be put in its own control group${said.trim() ? `: ${said.trim().slice(0, 500)}` : ''}`,
        ),
      ),
    );
    child.once('error', (err: NodeJS.ErrnoException) => finish(startError(command, err)));
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Process groups

class GroupHolder implements Holder {
  /** Set once the group was seen empty: its number may be given out again, so it never gets a signal after. */
  private gone = false;

  constructor(readonly pgid: number) {}

  alive(): boolean {
    if (this.gone) return false;
    try {
      process.kill(-this.pgid, 0);
    } catch (err) {
      // macOS refuses a group whose processes all ended but weren't collected yet: not gone yet.
      if ((err as NodeJS.ErrnoException).code === 'EPERM') return true;
      this.gone = true;
      return false;
    }
    // The system still answers for a group of only ended processes that nobody collected (a container without an
    // init): nothing in it runs.
    if (process.platform === 'linux' && !groupRuns(this.pgid)) {
      this.gone = true;
      return false;
    }
    return true;
  }

  async members(): Promise<ProcessInfo[]> {
    if (!this.alive()) return [];
    return (await allProcesses()).filter((p) => p.pgid === this.pgid);
  }

  async has(pid: number): Promise<boolean> {
    if (!this.alive()) return false;
    if (process.platform === 'linux') return describeProcess(pid)?.pgid === this.pgid;
    const text = await runTool('ps', ['-o', 'pgid=,stat=', '-p', String(pid)], {
      timeoutMs: 5000,
      maxBytes: 4096,
      okExitCodes: [1],
    });
    const [pgid, stat] = text.trim().split(/\s+/);
    return Number(pgid) === this.pgid && !stat?.startsWith('Z');
  }

  async signal(signal: WorkspaceSignal): Promise<string | null> {
    return this.send(signal);
  }

  kill(): string | null {
    return this.send('SIGKILL');
  }

  private send(signal: WorkspaceSignal): string | null {
    if (!this.alive()) return null;
    try {
      process.kill(-this.pgid, signal);
      return null;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ESRCH') return null;
      if (code !== 'EPERM') return `${signal} refused: ${errorText(err)}`;
      // macOS refuses a group whose other processes ended but weren't collected yet: its first process gets it.
      try {
        process.kill(this.pgid, signal);
        return null;
      } catch (again) {
        if ((again as NodeJS.ErrnoException).code === 'ESRCH') return null;
        return `${signal} refused: ${errorText(err)}`;
      }
    }
  }

  waitEmpty(ms: number): Promise<boolean> {
    return waitUntil(() => !this.alive(), ms);
  }

  release(): void {
    // Nothing to give back.
  }
}

/** For a program whose first process never started: nothing runs. */
class NoHolder implements Holder {
  alive(): boolean {
    return false;
  }
  async members(): Promise<ProcessInfo[]> {
    return [];
  }
  async has(): Promise<boolean> {
    return false;
  }
  async signal(): Promise<string | null> {
    return null;
  }
  kill(): string | null {
    return null;
  }
  async waitEmpty(): Promise<boolean> {
    return true;
  }
  release(): void {
    // Nothing to give back.
  }
}

/** Each program its own process group (no control groups on this system). */
export class GroupContainment implements Containment {
  readonly contained = false;

  async launch(spec: LaunchSpec): Promise<Launched> {
    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    // No process: nothing to keep (its group's number is its first process's, unknown when it failed to start).
    const holder = child.pid ? new GroupHolder(child.pid) : new NoHolder();
    let stopped = false;
    const entered = new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', (err: NodeJS.ErrnoException) => reject(startError(spec.command, err)));
    });
    // Without control groups there is no step to wait in: the program already runs, and a stop ends it at once.
    return {
      child,
      holder,
      entered,
      go: () => !stopped,
      stop: () => {
        stopped = true;
        holder.kill();
        if (child.pid && child.exitCode === null && child.signalCode === null)
          child.kill('SIGKILL');
      },
      get stopped() {
        return stopped;
      },
    };
  }
}
