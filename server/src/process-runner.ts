import { launchAgentProgram, pickUpAgentProgram, type AgentProcess } from './agents/launch.js';
import type { KeptProgram, KeptPrograms } from './workspace/kept-programs.js';
import { lostOutputNote, lostProgramNote } from './workspace/child.js';
import { runningProcessRows, type OwnerRow, type OwnerWithProgram } from './running-processes.js';
import { workspaceFamilies, workspacePorts, workspaceProcesses } from './workspace/system.js';
import crypto from 'node:crypto';
import path from 'node:path';
import type {
  DiscoveredCommand,
  ProjectCommandsConfig,
  RunExecutionInfo,
  RunningProcessEntry,
  SavedRunCommand,
  TestExecutionInfo,
  WorkspaceEntry,
} from '@sink/shared';
import { SavedFile, isPlainObject } from './data-files.js';
import type { SessionManager } from './session-manager.js';
import { firstRunnable, lookAt } from './workspace/look.js';
import { workspaceHost } from './workspace/host.js';
import { StoreError, type SinkStore } from './store.js';
import { trimBufferToLines, type TerminalManager } from './terminal.js';
import { buildTerminalEnv } from './agents/env.js';

const MAX_OUTPUT_LINES = 5000;

// ============================================================================
// Saved Commands Store (`SINK_DATA_DIR/project-commands.json`)
// Kept separate from `settings.json` so Reset all settings keeps saved commands.
// ============================================================================

function configOf(entry: ProjectCommandsConfig | undefined): ProjectCommandsConfig {
  return {
    runCommands: Array.isArray(entry?.runCommands) ? entry.runCommands.map((c) => ({ ...c })) : [],
    testCommand: entry?.testCommand ?? null,
  };
}

export class ProjectCommandsStore {
  private readonly file: SavedFile<Record<string, ProjectCommandsConfig>>;

  constructor(dataDir: string, onProblem?: (message: string) => void) {
    this.file = new SavedFile(
      path.join(dataDir, 'project-commands.json'),
      () => ({}),
      isPlainObject,
      onProblem,
    );
  }

  /** Changes one project's commands in what is saved now, so a refused save leaves nothing behind. */
  private change(projectId: string, patch: Partial<ProjectCommandsConfig>): ProjectCommandsConfig {
    const all = this.file.read();
    this.file.save({ ...all, [projectId]: { ...configOf(all[projectId]), ...patch } });
    return this.get(projectId);
  }

  get(projectId: string): ProjectCommandsConfig {
    return configOf(this.file.readOrEmpty()[projectId]);
  }

  saveRunCommands(projectId: string, commands: SavedRunCommand[]): ProjectCommandsConfig {
    const cleaned: SavedRunCommand[] = commands
      .filter((c) => c && typeof c.command === 'string' && c.command.trim())
      .map((c) => ({
        id:
          typeof c.id === 'string' && c.id.trim()
            ? c.id.trim()
            : `cmd-${crypto.randomBytes(4).toString('hex')}`,
        label: (typeof c.label === 'string' && c.label.trim() ? c.label : c.command).trim(),
        command: c.command.trim(),
        isDefault: Boolean(c.isDefault),
      }));

    // Ensure at most one default (and if any exists without default, mark first as default)
    let seenDefault = false;
    for (const c of cleaned) {
      if (c.isDefault) {
        if (seenDefault) c.isDefault = false;
        else seenDefault = true;
      }
    }
    if (!seenDefault && cleaned.length > 0) {
      cleaned[0].isDefault = true;
    }

    return this.change(projectId, { runCommands: cleaned });
  }

  setTestCommand(projectId: string, command: string | null): ProjectCommandsConfig {
    const clean = typeof command === 'string' && command.trim() ? command.trim() : null;
    return this.change(projectId, { testCommand: clean });
  }
}

// ============================================================================
// On-demand Command Discovery (`RUN.md` lines 13 & 32)
// ============================================================================

/** Read through the Workspace, inside the project folder; package.json bigger than this isn't read. */
const PACKAGE_JSON_MAX_BYTES = 1024 * 1024;

export async function discoverProjectCommands(projectPath: string): Promise<DiscoveredCommand[]> {
  const found: DiscoveredCommand[] = [];
  const { client } = await workspaceHost();
  let top: WorkspaceEntry[];
  try {
    top = (await client.list(projectPath, { within: projectPath })).entries;
  } catch {
    return found;
  }

  // 1. package.json scripts
  if (top.some((e) => e.name === 'package.json' && e.type === 'file')) {
    try {
      const { data } = await client.readBytes(
        path.join(projectPath, 'package.json'),
        PACKAGE_JSON_MAX_BYTES,
        { within: projectPath },
      );
      const pkg = JSON.parse(data.toString('utf8')) as {
        scripts?: Record<string, unknown>;
      };
      if (pkg.scripts && typeof pkg.scripts === 'object') {
        for (const [name, val] of Object.entries(pkg.scripts)) {
          if (typeof val !== 'string' || !val.trim()) continue;
          const cmd = name === 'test' ? 'npm test' : `npm run ${name}`;
          found.push({ label: cmd, command: cmd, source: 'package.json' });
        }
      }
    } catch {
      // ignore an invalid, too big or unreadable package.json
    }
  }

  // 2. Top-folder .sh scripts
  for (const ent of top) {
    if (ent.type !== 'file' && !ent.symlink) continue;
    if (!ent.name.endsWith('.sh')) continue;
    const cmd = `./${ent.name}`;
    found.push({ label: cmd, command: cmd, source: 'top folder' });
  }

  return found;
}

// ============================================================================
// Process Tree Metrics (RAM & Listening Ports for Sink-owned PIDs ONLY)
// ============================================================================

interface PsRow {
  pid: number;
  ppid: number;
  rssKb: number;
}

async function queryPsTree(): Promise<PsRow[]> {
  return (await workspaceProcesses()).map(({ pid, ppid, rssKb }) => ({ pid, ppid, rssKb }));
}

function collectDescendantPids(rootPid: number, rows: PsRow[]): Set<number> {
  const byParent = new Map<number, number[]>();
  for (const r of rows) {
    let list = byParent.get(r.ppid);
    if (!list) {
      list = [];
      byParent.set(r.ppid, list);
    }
    list.push(r.pid);
  }

  const visited = new Set<number>([rootPid]);
  const queue = [rootPid];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const child of byParent.get(cur) ?? []) {
      if (!visited.has(child)) {
        visited.add(child);
        queue.push(child);
      }
    }
  }
  return visited;
}

function queryListeningPortsByPid(): Promise<Map<number, number[]>> {
  // Dev servers run in the Workspace, and only a look there sees their ports.
  return workspacePorts();
}

/**
 * A polite stop, then a forced one after 1.5 s, for the command and everything it started, also what left its group
 * (RUN.md: "Stop ends the command shown in the strip and everything the command started"). When the Workspace can't
 * say it stopped everything, `onProblem` hears why (review M2, fourth check: it used to be a silent success).
 */
function killProcessGroup(
  proc: AgentProcess | null,
  onProblem: (problem: string) => void,
  kept: KeptPrograms | null | undefined,
): void {
  if (!proc) return;
  // Stopped is stopped: should Sink stop before the command did, the next one ends it instead of picking it up.
  kept?.remove(proc.programId);
  void proc.stopAll(1500).then((problem) => {
    if (problem) onProblem(problem);
  });
}

// ============================================================================
// ProcessRunnerManager (Run + Test + Running Processes)
// ============================================================================

/**
 * A Run command or a test run. Its program is kept (`proc`) until nothing it started runs any more, so Stop reaches
 * what it left running after the command itself ended (RUN.md: "Stop ends the command shown in the strip and
 * everything the command started"; review M3, finding 1). Until then it stays running, and a Stop shows as stopped
 * (RUN.md: "A stopped test run shows as stopped"); otherwise its result is the command's own exit code.
 */
interface InternalRun {
  info: RunExecutionInfo;
  proc: AgentProcess | null;
  output: string;
  stoppedByUser: boolean;
}

interface InternalTest {
  info: TestExecutionInfo;
  proc: AgentProcess | null;
  output: string;
  stoppedByUser: boolean;
}

export interface ProcessRunnerOptions {
  dataDir: string;
  onRunUpdated: (executions: RunExecutionInfo[]) => void;
  onRunOutput: (runId: string, chunk: string) => void;
  onTestUpdated: (execution: TestExecutionInfo) => void;
  onTestOutput: (projectId: string, runId: string, chunk: string) => void;
  /** A Stop that may not have ended everything: why, for the person to see (a toast). */
  onStopProblem?: (message: string) => void;
  /** The saved commands can't be read, or were damaged: said once. */
  onDataProblem?: (message: string) => void;
  /** Where commands that outlive Sink are written down; none: they end with it. */
  kept?: KeptPrograms | null;
}

export class ProcessRunnerManager {
  readonly commandsStore: ProjectCommandsStore;
  private readonly runs = new Map<string, InternalRun>();
  private readonly testsByProject = new Map<string, InternalTest>();
  private readonly opts: ProcessRunnerOptions;

  constructor(opts: ProcessRunnerOptions) {
    this.opts = opts;
    this.commandsStore = new ProjectCommandsStore(opts.dataDir, opts.onDataProblem);
  }

  // ---- Run ----

  listRuns(projectId?: string): RunExecutionInfo[] {
    const all = [...this.runs.values()].map((r) => ({ ...r.info }));
    if (!projectId) return all;
    return all.filter((r) => r.projectId === projectId);
  }

  getRunOutput(runId: string): string {
    const r = this.runs.get(runId);
    if (!r) throw new StoreError('Run execution not found', 404);
    return r.output;
  }

  async startRun(params: {
    projectId: string;
    cwd: string;
    command: string;
    label?: string;
    commandId?: string;
  }): Promise<{ execution: RunExecutionInfo; alreadyRunning: boolean }> {
    const cleanCmd = params.command.trim();
    if (!cleanCmd) throw new StoreError('Command is required', 400);
    // Looked at in the Workspace first, so everything after it happens in one go.
    if ((await lookAt(params.cwd))?.type !== 'directory')
      throw new StoreError('Working folder does not exist', 404);
    const directScript = /^\.\/([^\s]+)$/.exec(cleanCmd);
    const scriptPath = directScript ? path.resolve(params.cwd, directScript[1]) : null;
    const script = scriptPath ? await lookAt(scriptPath) : null;
    // Whether the agents' user may run it, asked where it runs (links followed).
    const scriptRuns = script && scriptPath ? (await firstRunnable([scriptPath])) !== null : false;

    // RUN.md line 22: Start on a command already running in the same folder shows it instead of duplicating
    for (const existing of this.runs.values()) {
      if (
        existing.info.cwd === params.cwd &&
        existing.info.command === cleanCmd &&
        (existing.info.state === 'starting' || existing.info.state === 'running')
      ) {
        return { execution: { ...existing.info }, alreadyRunning: true };
      }
    }

    // Remove previous ended entry for the exact same command & cwd so the strip stays clean
    for (const [id, existing] of this.runs.entries()) {
      if (
        existing.info.cwd === params.cwd &&
        existing.info.command === cleanCmd &&
        existing.info.state !== 'starting' &&
        existing.info.state !== 'running'
      ) {
        this.runs.delete(id);
      }
    }

    const id = `run-${crypto.randomBytes(6).toString('hex')}`;
    const label = (params.label?.trim() || cleanCmd).slice(0, 80);
    const startedAt = new Date().toISOString();

    const entry: InternalRun = {
      info: {
        id,
        projectId: params.projectId,
        cwd: params.cwd,
        commandId: params.commandId,
        label,
        command: cleanCmd,
        state: 'starting',
        startedAt,
      },
      proc: null,
      output: `$ ${cleanCmd}\n`,
      stoppedByUser: false,
    };

    this.runs.set(id, entry);

    // Pre-check direct relative executable (e.g. `./deploy.sh`) so non-executable scripts say why clearly (`run.py` line 45)
    if (directScript) {
      if (!script) {
        entry.info.state = 'failed_to_start';
        entry.info.errorMessage = `${directScript[1]} wasn’t found.`;
        entry.info.endedAt = new Date().toISOString();
        this.emitRuns();
        return { execution: { ...entry.info }, alreadyRunning: false };
      }
      if (!scriptRuns) {
        entry.info.state = 'failed_to_start';
        entry.info.errorMessage = `${directScript[1]} failed to start. The file isn’t executable.`;
        entry.info.endedAt = new Date().toISOString();
        this.emitRuns();
        return { execution: { ...entry.info }, alreadyRunning: false };
      }
    }

    const proc = launchAgentProgram('/bin/sh', ['-c', cleanCmd], {
      cwd: params.cwd,
      env: buildTerminalEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      followFamily: true,
    });
    proc.on('spawn', () => {
      entry.info.pid = proc.pid;
      if (entry.info.state === 'starting') {
        entry.info.state = 'running';
        this.emitRuns();
      }
      this.writeDown('run', entry);
    });
    this.followRun(entry, proc);

    this.emitRuns();
    return { execution: { ...entry.info }, alreadyRunning: false };
  }

  /** Written down the moment it runs, so a Sink that stops right after still finds it. */
  private writeDown(kind: 'run', entry: InternalRun): void;
  private writeDown(kind: 'test', entry: InternalTest): void;
  private writeDown(kind: 'run' | 'test', entry: InternalRun | InternalTest): void {
    const { proc } = entry;
    if (!proc?.programId || entry.stoppedByUser) return;
    this.opts.kept?.set({
      kind,
      programId: proc.programId,
      pid: proc.pid ?? 0,
      info: { ...entry.info },
    } as KeptProgram);
  }

  /** Picks up the Run commands and test runs an earlier Sink left running in the Workspace box. */
  pickUp(): void {
    for (const kept of this.opts.kept?.list() ?? []) {
      if (kept.kind === 'terminal') continue;
      const proc = pickUpAgentProgram(kept, { followFamily: true });
      const common = { proc, stoppedByUser: false };
      if (kept.kind === 'run') {
        const entry: InternalRun = {
          ...common,
          info: { ...kept.info },
          output: `$ ${kept.info.command}\n`,
        };
        this.runs.set(kept.info.id, entry);
        this.followRun(entry, proc);
      } else {
        const entry: InternalTest = { ...common, info: { ...kept.info }, output: '' };
        this.testsByProject.set(kept.info.projectId, entry);
        this.followTest(entry, proc);
      }
    }
  }

  /** Follows a Run command from here to its end. */
  private followRun(entry: InternalRun, proc: AgentProcess): void {
    const { id } = entry.info;
    entry.proc = proc;

    const append = (text: string) => {
      entry.output = trimBufferToLines(entry.output + text, MAX_OUTPUT_LINES);
      this.opts.onRunOutput(id, text);
    };
    // The streams turn bytes into text: a character cut in two by the way the output arrives comes out whole.
    proc.stdout.setEncoding('utf8').on('data', append);
    proc.stderr.setEncoding('utf8').on('data', append);
    proc.on('lost', (from: number, to: number) => append(lostOutputNote(from, to)));

    proc.on('error', (err) => {
      entry.proc = null;
      entry.info.state = 'failed_to_start';
      entry.info.errorMessage = err.message;
      entry.info.endedAt = new Date().toISOString();
      this.emitRuns();
    });

    // The command itself ended: what it started may still run (and give output); the entry ends when all of it did.
    proc.on('exit', (code) => {
      entry.info.exitCode = code;
    });

    proc.on('gone', () => {
      if (proc.lostReason) append(lostProgramNote(proc.lostReason));
      this.opts.kept?.remove(proc.programId);
      entry.proc = null;
      entry.info.endedAt = new Date().toISOString();
      if (entry.info.state === 'failed_to_start') return;
      const code = entry.info.exitCode;
      if (entry.stoppedByUser) {
        entry.info.state = 'stopped';
      } else if (code === 126) {
        entry.info.state = 'failed_to_start';
        entry.info.errorMessage = 'Permission denied.';
      } else if (code === 127) {
        entry.info.state = 'failed_to_start';
        entry.info.errorMessage = 'Command not found.';
      } else if (code === 0) {
        entry.info.state = 'succeeded';
      } else {
        entry.info.state = 'failed';
      }
      this.emitRuns();
    });
  }

  stopRun(runId: string): boolean {
    const entry = this.runs.get(runId);
    if (!entry) return false;
    if (!entry.proc) return true;
    entry.stoppedByUser = true;
    killProcessGroup(entry.proc, this.stopProblemFor(entry), this.opts.kept);
    return true;
  }

  async restartRun(runId: string): Promise<RunExecutionInfo> {
    const prev = this.runs.get(runId);
    if (!prev) throw new StoreError('Run execution not found', 404);
    const { projectId, cwd, command, label, commandId } = prev.info;
    if (prev.proc) {
      prev.stoppedByUser = true;
      killProcessGroup(prev.proc, this.stopProblemFor(prev), this.opts.kept);
      // Everything it started ends first (Stop waits for its forced stop, 1.5 seconds).
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3000);
        prev.proc?.once('gone', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    this.runs.delete(runId);
    return (await this.startRun({ projectId, cwd, command, label, commandId })).execution;
  }

  dismissRun(runId: string): boolean {
    const entry = this.runs.get(runId);
    if (!entry) return false;
    if (entry.proc) {
      entry.stoppedByUser = true;
      killProcessGroup(entry.proc, this.stopProblemFor(entry), this.opts.kept);
    }
    this.runs.delete(runId);
    this.emitRuns();
    return true;
  }

  stopAllRuns(): number {
    let count = 0;
    for (const entry of this.runs.values()) {
      if (entry.proc) {
        entry.stoppedByUser = true;
        killProcessGroup(entry.proc, this.stopProblemFor(entry), this.opts.kept);
        count += 1;
      }
    }
    return count;
  }

  // ---- Test ----

  getTestExecution(projectId: string): { execution: TestExecutionInfo | null; output: string } {
    const entry = this.testsByProject.get(projectId);
    if (!entry) return { execution: null, output: '' };
    return { execution: { ...entry.info }, output: entry.output };
  }

  listRunningTests(): TestExecutionInfo[] {
    return [...this.testsByProject.values()]
      .filter((t) => t.info.state === 'running')
      .map((t) => ({ ...t.info }));
  }

  async startTest(params: {
    projectId: string;
    cwd: string;
    command: string;
  }): Promise<TestExecutionInfo> {
    const cleanCmd = params.command.trim();
    if (!cleanCmd) throw new StoreError('Test command is required', 400);
    if ((await lookAt(params.cwd))?.type !== 'directory')
      throw new StoreError('Working folder does not exist', 404);

    // RUN.md line 38: Run tests is grayed out while a test run is going in the same folder
    const existing = this.testsByProject.get(params.projectId);
    if (existing && existing.info.state === 'running' && existing.info.cwd === params.cwd) {
      throw new StoreError('A test run is already running in this folder.', 409);
    }

    const id = `test-${crypto.randomBytes(6).toString('hex')}`;
    const startMs = Date.now();
    const startedAt = new Date(startMs).toISOString();

    const entry: InternalTest = {
      info: {
        id,
        projectId: params.projectId,
        cwd: params.cwd,
        command: cleanCmd,
        state: 'running',
        startedAt,
      },
      proc: null,
      output: '',
      stoppedByUser: false,
    };
    this.testsByProject.set(params.projectId, entry);

    const proc = launchAgentProgram('/bin/sh', ['-c', cleanCmd], {
      cwd: params.cwd,
      env: buildTerminalEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      followFamily: true,
    });
    proc.on('spawn', () => {
      entry.info.pid = proc.pid;
      this.writeDown('test', entry);
    });
    this.followTest(entry, proc);

    this.opts.onTestUpdated({ ...entry.info });
    return { ...entry.info };
  }

  /** Follows a test run from here to its end. */
  private followTest(entry: InternalTest, proc: AgentProcess): void {
    const { id, projectId } = entry.info;
    const startMs = Date.parse(entry.info.startedAt);
    entry.proc = proc;

    const append = (text: string) => {
      entry.output = trimBufferToLines(entry.output + text, MAX_OUTPUT_LINES);
      this.opts.onTestOutput(projectId, id, text);
    };
    // The streams turn bytes into text: a character cut in two by the way the output arrives comes out whole.
    proc.stdout.setEncoding('utf8').on('data', append);
    proc.stderr.setEncoding('utf8').on('data', append);
    proc.on('lost', (from: number, to: number) => append(lostOutputNote(from, to)));

    proc.on('error', (err) => {
      entry.proc = null;
      entry.info.state = 'failed_to_start';
      entry.info.errorMessage = err.message;
      entry.info.endedAt = new Date().toISOString();
      entry.info.durationMs = Date.now() - startMs;
      this.opts.onTestUpdated({ ...entry.info });
    });

    // As in Run: the test run ends when everything the test command started ended.
    proc.on('exit', (code) => {
      entry.info.exitCode = code;
    });

    proc.on('gone', () => {
      if (proc.lostReason) append(lostProgramNote(proc.lostReason));
      this.opts.kept?.remove(proc.programId);
      entry.proc = null;
      entry.info.endedAt = new Date().toISOString();
      entry.info.durationMs = Date.now() - startMs;
      if (entry.info.state === 'failed_to_start') return;
      const code = entry.info.exitCode;
      if (entry.stoppedByUser) {
        entry.info.state = 'stopped';
        const note = '\nTest run stopped.\n';
        entry.output = trimBufferToLines(entry.output + note, MAX_OUTPUT_LINES);
        this.opts.onTestOutput(projectId, id, note);
      } else if (code === 126 || code === 127) {
        entry.info.state = 'failed_to_start';
        entry.info.errorMessage = code === 126 ? 'Permission denied.' : 'Test command not found.';
      } else if (code === 0) {
        entry.info.state = 'passed';
      } else {
        entry.info.state = 'failed';
      }
      this.opts.onTestUpdated({ ...entry.info });
    });
  }

  stopTest(projectId: string): boolean {
    const entry = this.testsByProject.get(projectId);
    if (!entry || !entry.proc) return false;
    entry.stoppedByUser = true;
    killProcessGroup(entry.proc, this.stopProblemFor(entry), this.opts.kept);
    return true;
  }

  stopAllTests(): number {
    let count = 0;
    for (const entry of this.testsByProject.values()) {
      if (entry.proc) {
        entry.stoppedByUser = true;
        killProcessGroup(entry.proc, this.stopProblemFor(entry), this.opts.kept);
        count += 1;
      }
    }
    return count;
  }

  /** The project was removed from Sink: its commands and its test run end with it, and nothing of them stays listed. */
  removeProject(projectId: string): void {
    for (const run of this.listRuns(projectId)) this.dismissRun(run.id);
    this.stopTest(projectId);
    this.testsByProject.delete(projectId);
  }

  // ---- Running Processes Aggregation (`RUN.md` lines 46–56) ----

  async listRunningProcesses(deps: {
    store: SinkStore;
    sessionManager: SessionManager;
    terminalManager?: TerminalManager;
  }): Promise<RunningProcessEntry[]> {
    const projectsById = new Map(deps.store.listProjects().map((p) => [p.id, p]));
    const rawItems: OwnerWithProgram[] = [];

    // 1. Active Run commands
    for (const r of this.runs.values()) {
      if (r.info.state !== 'starting' && r.info.state !== 'running') continue;
      rawItems.push({
        id: `run:${r.info.id}`,
        pid: r.info.pid,
        name: r.info.label,
        projectId: r.info.projectId,
        projectName: projectsById.get(r.info.projectId)?.name ?? path.basename(r.info.cwd),
        source: 'run',
        sourceLabel: 'Run',
        stopKind: 'run',
        targetId: r.info.id,
        // Found by its program, also once the command itself ended and only what it started runs.
        programId: r.proc?.programId ?? null,
      });
    }

    // 2. Active Test runs
    for (const t of this.testsByProject.values()) {
      if (t.info.state !== 'running') continue;
      rawItems.push({
        id: `test:${t.info.id}`,
        pid: t.info.pid,
        name: t.info.command,
        projectId: t.info.projectId,
        projectName: projectsById.get(t.info.projectId)?.name ?? path.basename(t.info.cwd),
        source: 'test',
        sourceLabel: 'Test',
        stopKind: 'test',
        targetId: t.info.projectId,
        programId: t.proc?.programId ?? null,
      });
    }

    // 3. Running Terminal shells (showing foreground command or shell name)
    for (const sh of deps.terminalManager?.getRunningShells() ?? []) {
      rawItems.push({
        id: `term:${sh.id}`,
        pid: sh.pid,
        name: sh.runningCommand || sh.shellName,
        projectId: sh.projectId,
        projectName: sh.projectId
          ? (projectsById.get(sh.projectId)?.name ?? path.basename(sh.cwd))
          : path.basename(sh.cwd),
        source: 'terminal',
        sourceLabel: 'Terminal',
        stopKind: 'terminal',
        targetId: sh.id,
      });
    }

    // 4. Running Harness processes
    for (const h of deps.sessionManager.getHarnessStatuses()) {
      for (const proc of h.runningProcesses) {
        rawItems.push({
          id: `harness:${proc.processId}`,
          pid: proc.pid,
          name: h.displayName,
          projectId: proc.projectId ?? null,
          projectName: proc.projectName || path.basename(proc.projectPath),
          source: 'harness',
          sourceLabel: h.displayName,
          harnessWorking: proc.working,
          stopKind: 'harness',
          targetId: proc.processId,
        });
      }
    }

    // Inspect live RAM & listening ports ONLY for Sink-owned processes: each program's family, as the Workspace
    // keeps track of it, one row per process (issue 217). Without families, each row's whole tree as before.
    const [families, portsByPid] = await Promise.all([
      workspaceFamilies(),
      queryListeningPortsByPid(),
    ]);
    if (rawItems.length === 0 && !families?.some((f) => f.processes.length > 0)) return [];
    const psRows = families ? [] : await queryPsTree();
    const rssMap = new Map(psRows.map((r) => [r.pid, r.rssKb]));
    const fallback = (item: OwnerRow): RunningProcessEntry => {
      if (!item.pid) {
        return { ...item, ports: [], ramBytes: null };
      }
      const treePids = collectDescendantPids(item.pid, psRows);
      let totalKb = 0;
      let foundAny = false;
      const portSet = new Set<number>();
      for (const pid of treePids) {
        const kb = rssMap.get(pid);
        if (kb !== undefined) {
          totalKb += kb;
          foundAny = true;
        }
        for (const p of portsByPid.get(pid) ?? []) {
          portSet.add(p);
        }
      }
      return {
        ...item,
        ports: [...portSet].sort((a, b) => a - b),
        ramBytes: foundAny ? totalKb * 1024 : null,
      };
    };
    return runningProcessRows({
      owners: rawItems,
      families,
      ports: portsByPid,
      projects: [...projectsById.values()].map((p) => ({ id: p.id, name: p.name, path: p.path })),
      fallback,
    });
  }

  /** Where a Stop's problem goes: the command's own output, and a toast for whoever is connected. */
  private stopProblemFor(entry: InternalRun | InternalTest): (problem: string) => void {
    return (problem) => {
      const note = `\r\n[Sink] ${problem}\r\n`;
      entry.output = trimBufferToLines(entry.output + note, MAX_OUTPUT_LINES);
      if ('label' in entry.info) this.opts.onRunOutput(entry.info.id, note);
      else this.opts.onTestOutput(entry.info.projectId, entry.info.id, note);
      this.opts.onStopProblem?.(`${entry.info.command}: ${problem}`);
    };
  }

  private emitRuns(): void {
    this.opts.onRunUpdated(this.listRuns());
  }

  /** Sink stops. Commands that are written down go on, and the next Sink picks them up; otherwise all end. */
  dispose(): void {
    if (this.opts.kept) return;
    this.stopAllRuns();
    this.stopAllTests();
  }
}
