import type {
  RunningWorkProgram,
  WorkspaceFamilies,
  WorkspacePorts,
  WorkspaceProcesses,
} from '@sink/shared';
import { processName } from '../running-processes.js';
import { isWorkspaceCallError } from './errors.js';
import { workspaceHost } from './host.js';

/**
 * What runs in the Workspace and which ports it listens on (the Run Panel's memory and ports, the Terminal's
 * "running now" line), asked of the workspace service (`ps` and `lsof` run there). An empty list when the
 * Workspace can't be asked: these are only extras on the screen.
 */
export async function workspaceProcesses(): Promise<WorkspaceProcesses['processes']> {
  try {
    const host = await workspaceHost(5000);
    return (await host.client.processes({ timeoutMs: 5000 })).processes;
  } catch {
    return [];
  }
}

export async function workspacePorts(): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  try {
    const host = await workspaceHost(5000);
    const answer: WorkspacePorts = await host.client.ports({ timeoutMs: 5000 });
    for (const row of answer.ports)
      out.set(
        row.pid,
        [...new Set(row.ports)].sort((a, b) => a - b),
      );
  } catch {
    // Nothing known.
  }
  return out;
}

/**
 * Each program the Workspace keeps track of, with every process it started (issue 217). Null when the Workspace
 * can't be asked: Running Processes then shows what it knows without them.
 */
export async function workspaceFamilies(): Promise<WorkspaceFamilies['families'] | null> {
  try {
    const host = await workspaceHost(5000);
    return (await host.client.families({ timeoutMs: 5000 })).families;
  } catch {
    return null;
  }
}

/**
 * Stops one process a program started (`pid`), or everything it started (no `pid`). The Workspace answers once it
 * ended: after the polite stop's 1.5 seconds and, when it had to force, up to 5 more seconds for it to be gone.
 */
export async function stopWorkspaceProcess(id: string, pid?: number): Promise<void> {
  const host = await workspaceHost(5000);
  await host.client.stopProcess(
    { id, ...(pid === undefined ? {} : { pid }) },
    { timeoutMs: 10_000 },
  );
}

/**
 * Every program Sink started that still runs, by the Workspace's record; null when it can't be asked. Sink's own runs
 * to their end (Git, version checks) are left out while they run: they end by themselves, and stopping one in the
 * middle (a commit) could leave a mess. What they left running once they ended is in.
 */
export async function runningWorkPrograms(): Promise<RunningWorkProgram[] | null> {
  const families = await workspaceFamilies();
  if (!families) return null;
  return families
    .filter((f) => f.processes.length > 0 && !(f.kind === 'run' && f.running))
    .map((f) => ({
      id: f.id,
      name: f.label || processName(f.command),
      processCount: f.processes.length,
    }));
}

/**
 * Stops every program Sink started that still runs, each with everything it started, all at once, by the Workspace's
 * own record (Stop all; review M3, finding 1). Waits for each, then looks again. Answers what could not be stopped or
 * checked, in plain words: empty only when the Workspace said all of it ended.
 */
export async function stopEveryProgram(): Promise<string[]> {
  const before = await runningWorkPrograms();
  if (!before)
    return ['Sink could not ask the Workspace what still runs, so it may not all have stopped.'];
  const problems: string[] = [];
  await Promise.all(
    before.map(async (program) => {
      try {
        await stopWorkspaceProcess(program.id);
      } catch (err) {
        // Already ended and dropped.
        if (isWorkspaceCallError(err) && err.kind === 'not_found') return;
        problems.push(`${program.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
  );
  const after = await runningWorkPrograms();
  if (!after) {
    problems.push('Sink could not ask the Workspace again whether everything ended.');
    return problems;
  }
  const stopped = new Set(before.map((p) => p.id));
  for (const program of after)
    if (stopped.has(program.id) && !problems.some((p) => p.startsWith(`${program.name}:`)))
      problems.push(`${program.name}: still runs (${program.processCount} processes)`);
  return problems;
}
