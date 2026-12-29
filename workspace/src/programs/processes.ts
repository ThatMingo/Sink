import fs from 'node:fs';
import { runTool } from './tools.js';

/**
 * What the system says about running processes, for Running Processes (which process does what, how much memory) and
 * for the plain process-group way of keeping programs (containment.ts) on a system without control groups. Never
 * used to decide what belongs to a program where control groups are used: the control group says that exactly.
 */

export interface ProcessInfo {
  pid: number;
  ppid: number;
  /** Its process group. */
  pgid: number;
  /** Memory in use (resident), in bytes. */
  memoryBytes: number;
  /** Its full command line, or its name when the system gives no command line. */
  command: string;
}

/**
 * Linux: whether a process in this state has ended for good, also when nobody collected it yet. A program with several
 * threads (Node has several) is shown as ended (`Z`) as soon as its first thread is; until the last one is, it still
 * runs or still holds its ports, files and memory.
 */
function endedForGood(pid: number | string, state: string): boolean {
  if (state === 'X') return true;
  if (state !== 'Z') return false;
  try {
    return fs.readdirSync(`/proc/${pid}/task`).length <= 1;
  } catch {
    return true; // Collected meanwhile.
  }
}

/**
 * Whether this process has ended for good: it holds nothing any more. Elsewhere than on Linux always true: there, a
 * process that `ps` no longer shows in its group has ended.
 */
export function hasEnded(pid: number): boolean {
  if (process.platform !== 'linux') return true;
  const now = stateAndGroup(pid);
  return now === null || endedForGood(pid, now.state);
}

/**
 * Linux: one process, from `/proc/<pid>`. Null when it is gone, or ended and only waits for its parent to collect it.
 */
export function describeProcess(pid: number): ProcessInfo | null {
  let stat: string;
  try {
    stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch {
    return null;
  }
  // The name may hold spaces and brackets: the fields are counted after its closing bracket.
  const close = stat.lastIndexOf(')');
  const fields = stat.slice(close + 2).split(' ');
  const state = fields[0] ?? '';
  if (endedForGood(pid, state)) return null;
  let command = '';
  try {
    command = fs
      .readFileSync(`/proc/${pid}/cmdline`, 'utf8')
      .replace(/\0+$/, '')
      .split('\0')
      .join(' ');
  } catch {
    // Gone meanwhile: its name will do.
  }
  let memoryBytes = 0;
  try {
    const kb = /^VmRSS:\s+(\d+)\s+kB/m.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1];
    if (kb) memoryBytes = Number(kb) * 1024;
  } catch {
    // Gone meanwhile.
  }
  return {
    pid,
    ppid: Number(fields[1]),
    pgid: Number(fields[2]),
    memoryBytes,
    command: command || stat.slice(stat.indexOf('(') + 1, close),
  };
}

/** Linux: one process's state and process group, from `/proc/<pid>/stat`. Null when it is gone. */
function stateAndGroup(pid: number | string): { state: string; pgid: number } | null {
  let stat: string;
  try {
    stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch {
    return null;
  }
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
  return { state: fields[0] ?? '', pgid: Number(fields[2]) };
}

/**
 * Linux: whether a process of this group still runs. One that ended but wasn't collected yet (a zombie: in a container
 * without an init nobody may ever collect it) doesn't count. Reads only what it needs: it is asked often during a Stop.
 */
export function groupRuns(pgid: number): boolean {
  const runs = (pid: number | string) => {
    const now = stateAndGroup(pid);
    return now !== null && now.pgid === pgid && !endedForGood(pid, now.state);
  };
  // Usually the program that started the group still runs.
  if (runs(pgid)) return true;
  for (const name of fs.readdirSync('/proc')) if (/^\d+$/.test(name) && runs(name)) return true;
  return false;
}

/** Every running process: from `/proc` on Linux, from `ps` elsewhere. Throws when the system doesn't say. */
export async function allProcesses(): Promise<ProcessInfo[]> {
  if (process.platform === 'linux') {
    const out: ProcessInfo[] = [];
    for (const name of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) continue;
      const info = describeProcess(Number(name));
      if (info) out.push(info);
    }
    return out;
  }
  const text = await runTool('ps', ['-A', '-o', 'pid=,ppid=,pgid=,rss=,stat=,command='], {
    timeoutMs: 5000,
    maxBytes: 64 * 1024 * 1024,
  });
  const out: ProcessInfo[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    if (!m || m[5]!.startsWith('Z')) continue;
    out.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      pgid: Number(m[3]),
      memoryBytes: Number(m[4]) * 1024,
      command: m[6]!,
    });
  }
  return out;
}
