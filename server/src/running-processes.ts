import path from 'node:path';
import type { RunningProcessEntry, WorkspaceFamily, WorkspaceFamilyProcess } from '@sink/shared';

/**
 * Running Processes, one row per process (RUN.md, "Running Processes"; issue 217): a Run, a Test, a Terminal shell
 * or a harness, then right under it each process it started (an agent's server, a game, a viewer), each with its
 * own port, memory and Stop. Then what a program that already ended left running. Only processes Sink started:
 * the Workspace keeps track of each program's family (workspace/src/programs/processes.ts).
 */

/** A row Sink knows itself (Run, Test, Terminal, harness), before its port and memory are known. */
export type OwnerRow = Omit<RunningProcessEntry, 'ports' | 'ramBytes'>;

/**
 * An owner row with the Workspace's id for its program, when Sink knows it (Run and Test): it is found by that id,
 * also once its first process ended and only what it started still runs. Never shown.
 */
export type OwnerWithProgram = OwnerRow & { programId?: string | null };

export interface ProjectRef {
  id: string;
  name: string;
  path: string;
}

/** A process's short name: its program's name and what follows, as one line. */
export function processName(command: string): string {
  const [first = '', ...rest] = command.trim().split(/\s+/);
  // A shell that only runs one command line: that command line says what it is.
  const shell = /^(ba|z|da)?sh$/.test(path.basename(first)) && /^-l?c$/.test(rest[0] ?? '');
  const name =
    shell && rest.length > 1 ? rest.slice(1).join(' ') : [path.basename(first), ...rest].join(' ');
  return name.length > 120 ? `${name.slice(0, 119)}…` : name;
}

/** The project a folder is in (the longest matching project path), if any. */
function projectOf(cwd: string, projects: ProjectRef[]): ProjectRef | null {
  let best: ProjectRef | null = null;
  for (const p of projects)
    if (
      (cwd === p.path || cwd.startsWith(`${p.path}/`)) &&
      p.path.length > (best?.path.length ?? -1)
    )
      best = p;
  return best;
}

/** The processes of a family in the order they were started from `root`: each right after the one that started it. */
function treeOrder(root: number, processes: WorkspaceFamilyProcess[]): WorkspaceFamilyProcess[] {
  const byParent = new Map<number, WorkspaceFamilyProcess[]>();
  for (const p of processes) {
    const list = byParent.get(p.ppid) ?? [];
    list.push(p);
    byParent.set(p.ppid, list);
  }
  const out: WorkspaceFamilyProcess[] = [];
  const seen = new Set<number>([root]);
  const walk = (pid: number) => {
    for (const child of (byParent.get(pid) ?? []).sort((a, b) => a.pid - b.pid)) {
      if (seen.has(child.pid)) continue;
      seen.add(child.pid);
      out.push(child);
      walk(child.pid);
    }
  };
  walk(root);
  // What left the tree (its parent ended): after the rest, in number order.
  for (const p of [...processes].sort((a, b) => a.pid - b.pid))
    if (!seen.has(p.pid)) {
      seen.add(p.pid);
      out.push(p);
    }
  return out;
}

/** The processes that started `pid` within the family (a wrapper around a shell, say): never listed on their own. */
function ancestorsOf(pid: number, processes: WorkspaceFamilyProcess[]): Set<number> {
  const byPid = new Map(processes.map((p) => [p.pid, p]));
  const out = new Set<number>();
  for (let cur = byPid.get(pid); cur && !out.has(cur.ppid) && byPid.has(cur.ppid);) {
    out.add(cur.ppid);
    cur = byPid.get(cur.ppid);
  }
  return out;
}

/**
 * Puts the rows together. `families` null: the Workspace couldn't be asked; then each known row gets the port and
 * memory of its whole tree, as before (`fallback`).
 */
export function runningProcessRows(params: {
  owners: OwnerWithProgram[];
  families: WorkspaceFamily[] | null;
  ports: Map<number, number[]>;
  projects: ProjectRef[];
  fallback: (owner: OwnerRow) => RunningProcessEntry;
}): RunningProcessEntry[] {
  const { owners, families, ports, projects, fallback } = params;
  if (!families) return owners.map(({ programId: _shownNever, ...owner }) => fallback(owner));
  const out: RunningProcessEntry[] = [];
  const used = new Set<string>();
  for (const { programId, ...owner } of owners) {
    const family = programId
      ? families.find((f) => f.id === programId && !used.has(f.id))
      : owner.pid === undefined
        ? undefined
        : families.find((f) => !used.has(f.id) && f.processes.some((p) => p.pid === owner.pid));
    if (!family || owner.pid === undefined) {
      out.push(fallback(owner));
      continue;
    }
    used.add(family.id);
    const self = family.processes.find((p) => p.pid === owner.pid);
    out.push({
      ...owner,
      ports: ports.get(owner.pid) ?? [],
      ramBytes: self ? self.memoryBytes : null,
    });
    const skip = ancestorsOf(owner.pid, family.processes);
    for (const p of treeOrder(owner.pid, family.processes)) {
      if (skip.has(p.pid)) continue;
      out.push({
        id: `proc:${family.id}:${p.pid}`,
        pid: p.pid,
        name: processName(p.command),
        command: p.command,
        projectId: owner.projectId,
        projectName: owner.projectName,
        source: owner.source,
        sourceLabel: owner.sourceLabel,
        ...(owner.harnessWorking !== undefined ? { harnessWorking: owner.harnessWorking } : {}),
        startedBy: owner.id,
        ports: ports.get(p.pid) ?? [],
        ramBytes: p.memoryBytes,
        stopKind: 'process',
        targetId: `${family.id}:${p.pid}`,
      });
    }
  }
  // Programs no row above stands for: what a program that ended left running, or another program Sink started.
  for (const family of families) {
    if (used.has(family.id) || family.processes.length === 0) continue;
    const project = projectOf(family.cwd, projects);
    const by = family.label || processName(family.command);
    const sourceLabel = family.running ? by : `Left running by ${by}`;
    const first = family.processes.find((p) => p.pid === family.pid);
    const ordered = first
      ? [first, ...treeOrder(first.pid, family.processes)]
      : treeOrder(family.pid, family.processes);
    for (const p of ordered) {
      out.push({
        id: `proc:${family.id}:${p.pid}`,
        pid: p.pid,
        name: processName(p.command),
        command: p.command,
        projectId: project?.id ?? null,
        projectName: project?.name ?? path.basename(family.cwd),
        source: 'background',
        sourceLabel,
        ports: ports.get(p.pid) ?? [],
        ramBytes: p.memoryBytes,
        stopKind: 'process',
        targetId: `${family.id}:${p.pid}`,
      });
    }
  }
  return out;
}

/** "<program id>:<pid>" from a row's `targetId`. */
export function parseProcessTarget(targetId: string): { id: string; pid: number } | null {
  const m = /^([0-9a-f]{1,200}):(\d{1,10})$/.exec(targetId);
  if (!m) return null;
  const pid = Number(m[2]);
  return pid > 1 ? { id: m[1]!, pid } : null;
}
