import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

/**
 * The Workspace's control group (Linux): one place in the kernel that holds the workspace service Sink starts and
 * every program it starts, each program in a group of its own inside it (workspace/src/programs/containment.ts;
 * docs/WORK/STOPPING-PROGRAMS.md). Whatever a program does, it can't leave it by accident, so Sink can always end all
 * of it at once: before the service starts, after the service stopped or crashed (so "the Workspace restarted, and
 * its programs stopped" is true), and when Sink stops.
 *
 * It is made inside Sink's own control group, as `sink-workspace-<random name>` (several Sinks may run side by side as
 * one user, such as fake Sinks in tests, and tests start several services in one Sink), never over one that is there.
 * Who owns it is a lock the system ends with its owner (review M3, finding 12: a process number can be given out
 * again): Sink holds a local socket of the same name for as long as it runs (Linux's abstract names, which belong to
 * no file and go away when the program that holds them ends, also when it crashes). A group whose name nobody holds
 * any more is left from a Sink that ended: the next Sink that starts there ends whatever it still holds and removes
 * it, and says so in its log when it can't. The web Sink ends work left by an earlier Sink at start, without asking
 * (SINK-WEB.md). In the Docker image Sink is in the container's own
 * control group, which the container may change (`writable-cgroups` in compose.playground.yaml); Sink keeps the
 * power to change files whoever made them (DAC_OVERRIDE), and makes the group writable for the agents' user the
 * service runs as (its group, `agent`, is Sink's own main group).
 */

const PREFIX = 'sink-workspace-';
/** A Workspace group's name after the prefix: 24 letters and digits. */
const NAME = /^[0-9a-f]{24}$/;
/** The name an older Sink gave its group (its process number and a count), from before the lock. */
const OLD_NAME = /^(\d+)-\d+$/;

/** How long everything in the group gets to end after a forced stop. Only a process stuck in the system takes long. */
const EMPTY_WITHIN_MS = 5000;

/** Where the system shows control groups (version 2), and Sink's own group there. Null when it has none. */
function ownGroup(): string | null {
  if (process.platform !== 'linux') return null;
  let mounts: string;
  let own: string;
  try {
    mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8');
    own = fs.readFileSync('/proc/self/cgroup', 'utf8');
  } catch {
    return null;
  }
  // `0::/path`: the version 2 group (the only one on a system that has only version 2).
  const rel = /^0::(\/.*)$/m.exec(own)?.[1];
  if (rel === undefined) return null;
  for (const line of mounts.split('\n')) {
    // id parent major:minor root mount-point options … - type source options
    const [before, after] = line.split(' - ');
    if (!before || !after?.startsWith('cgroup2 ')) continue;
    const fields = before.split(' ');
    const root = unescape(fields[3] ?? '');
    const at = unescape(fields[4] ?? '');
    if (!at) continue;
    if (rel !== root && !rel.startsWith(root === '/' ? '/' : `${root}/`)) continue;
    return path.join(at, root === '/' ? rel : rel.slice(root.length));
  }
  return null;
}

/** mountinfo writes spaces, tabs, newlines and backslashes as octal escapes. */
function unescape(text: string): string {
  return text.replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)));
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The lock a Workspace group is owned by: a socket under the group's name, in Linux's abstract names. */
function lockName(name: string): string {
  return `\0${PREFIX}${name}`;
}

/**
 * Takes the lock of a Workspace group's name. Null when someone holds it already (its Sink runs, or another Sink is
 * clearing it right now). Held until `close`, or until this Sink ends, however it ends.
 */
function takeLock(name: string): Promise<net.Server | null> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => socket.destroy());
    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') resolve(null);
      else reject(err);
    });
    server.listen(lockName(name), () => {
      server.unref();
      resolve(server);
    });
  });
}

export class WorkspaceCgroup {
  private constructor(
    readonly dir: string,
    private readonly lock: net.Server,
    /** What was left by earlier Sinks and could not be cleared, in plain words (said in the log). */
    readonly leftProblems: string[],
  ) {}

  /** Where the service itself is kept, inside the Workspace's group. */
  get serviceGroup(): string {
    return path.join(this.dir, 'service');
  }

  /**
   * Makes the Workspace's control group, or says why it can't be made here: not Linux, no control groups version 2,
   * no right to make one (Docker without `writable-cgroups`), or a kernel older than 5.14 (no whole-group stop).
   */
  static async open(): Promise<WorkspaceCgroup | { problem: string }> {
    if (process.platform !== 'linux') return { problem: 'this system has no control groups' };
    const own = ownGroup();
    if (!own) return { problem: 'this Linux has no control groups version 2' };
    // A new name, its lock taken before the group is made: never one that is there, never one someone else holds.
    let name = '';
    let lock: net.Server | null = null;
    for (let tries = 0; !lock; tries += 1) {
      if (tries === 5) return { problem: 'Sink could not find a free name for its control group' };
      name = crypto.randomBytes(12).toString('hex');
      try {
        lock = await takeLock(name);
      } catch (err) {
        return { problem: `Sink could not take its control group's lock (${errorText(err)})` };
      }
      if (lock && fs.existsSync(path.join(own, `${PREFIX}${name}`))) {
        lock.close();
        lock = null;
      }
    }
    const dir = path.join(own, `${PREFIX}${name}`);
    try {
      // Not `recursive`: an existing group is an error, never taken over.
      fs.mkdirSync(dir);
      fs.mkdirSync(path.join(dir, 'service'));
      // The service (the agents' user, in Sink's main group) makes a group for each program and moves its programs
      // into them: it needs to write the folder and the list of processes in it.
      fs.chmodSync(dir, 0o775);
      fs.chmodSync(path.join(dir, 'cgroup.procs'), 0o664);
      fs.chmodSync(path.join(dir, 'service'), 0o775);
      fs.chmodSync(path.join(dir, 'service', 'cgroup.procs'), 0o664);
    } catch (err) {
      try {
        removeGroup(dir);
      } catch {
        // Made by nobody else (its name is locked): an empty folder at most.
      }
      lock.close();
      return { problem: `Sink may not make control groups here (${errorText(err)})` };
    }
    if (!fs.existsSync(path.join(dir, 'cgroup.kill'))) {
      removeGroup(dir);
      lock.close();
      return { problem: 'this Linux is older than 5.14 (no cgroup.kill)' };
    }
    return new WorkspaceCgroup(dir, lock, await clearOrphans(own));
  }

  /** Whether anything runs in it (the service, a program, anything they started). */
  populated(): boolean {
    return populated(this.dir);
  }

  /**
   * Ends everything in it at once, by force, and removes the programs' groups, leaving it empty and ready for a new
   * service. Throws when something would not end.
   */
  clear(): Promise<void> {
    this.clearing ??= this.clearNow().finally(() => (this.clearing = null));
    return this.clearing;
  }

  private clearing: Promise<void> | null = null;

  private async clearNow(): Promise<void> {
    await endAll(this.dir);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.dir, { withFileTypes: true });
    } catch (err) {
      // Already removed (Sink stopped): nothing is left in it.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    for (const entry of entries)
      if (entry.isDirectory() && entry.name !== 'service')
        removeGroup(path.join(this.dir, entry.name));
  }

  /** Ends everything in it and removes it (Sink stops). Throws when something would not end. */
  async close(): Promise<void> {
    await this.clear();
    removeGroup(this.dir);
    this.lock.close();
  }

  /** The program that starts the service, wrapped so it steps into the service's group before it runs. */
  enter(command: string, args: readonly string[]): { command: string; args: string[] } {
    return {
      command: '/bin/sh',
      // Writing 0 moves the writer; `echo` is part of the shell, so nothing else runs before.
      args: [
        '-c',
        'echo 0 > "$1" || exit 1; shift; exec "$@"',
        'sink-enter',
        path.join(this.serviceGroup, 'cgroup.procs'),
        command,
        ...args,
      ],
    };
  }
}

function populated(dir: string): boolean {
  try {
    return /^populated 1$/m.test(fs.readFileSync(path.join(dir, 'cgroup.events'), 'utf8'));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/** Ends everything in a control group at once, by force, and waits until it is empty. Throws when it doesn't empty. */
async function endAll(dir: string): Promise<void> {
  if (!populated(dir)) return;
  fs.writeFileSync(path.join(dir, 'cgroup.kill'), '1');
  for (const until = Date.now() + EMPTY_WITHIN_MS; populated(dir); await pause(20)) {
    if (Date.now() >= until)
      throw new Error(
        `programs in the Workspace's control group ${dir} did not end ${EMPTY_WITHIN_MS / 1000} seconds after a forced stop`,
      );
  }
}

/** Removes an empty control group and the ones made inside it, deepest first. One already gone is fine. */
function removeGroup(dir: string): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  for (const entry of entries) if (entry.isDirectory()) removeGroup(path.join(dir, entry.name));
  try {
    fs.rmdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

/** Whether the process with this number still exists (only for groups an older Sink named by its number). */
function exists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The Workspace groups of Sinks that no longer run (nobody holds their lock): whatever they still hold (a service
 * that crashed with its Sink) ends, and they are removed. The lock is held while it is cleared, so two Sinks never
 * clear the same group. Never throws: answers what could not be cleared, for the log (it is tried again at the next
 * start).
 */
async function clearOrphans(own: string): Promise<string[]> {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(own, { withFileTypes: true });
  } catch (err) {
    return [`Sink could not look for work left by an earlier Sink (${errorText(err)})`];
  }
  const problems: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(PREFIX)) continue;
    const name = entry.name.slice(PREFIX.length);
    const dir = path.join(own, entry.name);
    let lock: net.Server | null = null;
    if (NAME.test(name)) {
      try {
        lock = await takeLock(name);
      } catch (err) {
        problems.push(`${dir}: its lock could not be checked (${errorText(err)})`);
        continue;
      }
      // Its Sink still runs.
      if (!lock) continue;
    } else {
      // Made by a Sink from before the lock, named by its process number: left alone while that number is taken.
      const pid = OLD_NAME.exec(name)?.[1];
      if (pid === undefined || Number(pid) === process.pid || exists(Number(pid))) continue;
    }
    try {
      await endAll(dir);
      removeGroup(dir);
    } catch (err) {
      problems.push(`${dir}: ${errorText(err)}`);
    } finally {
      lock?.close();
    }
  }
  return problems;
}
