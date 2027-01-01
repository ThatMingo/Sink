import { launchAgentProgram, pickUpAgentProgram, type AgentProcess } from './agents/launch.js';
import type { KeptPrograms } from './workspace/kept-programs.js';
import { lostOutputNote, lostProgramNote } from './workspace/child.js';
import { workspaceProcesses } from './workspace/system.js';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { terminalSize, type TerminalReplayStep, type TerminalShellInfo } from '@sink/shared';
import { firstRunnable, lookAt } from './workspace/look.js';
import { StoreError } from './store.js';
import { buildTerminalEnv } from './agents/env.js';
import { SizeMarkReader, TerminalHistory } from './terminal-history.js';

const PTY_BRIDGE_SCRIPT = `
import base64, errno, fcntl, json, os, pty, select, signal, struct, sys, termios

shell = sys.argv[1]
cols = int(sys.argv[2])
rows = int(sys.argv[3])

master_fd, slave_fd = pty.openpty()
try:
    fcntl.ioctl(slave_fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
except Exception:
    pass

pid = os.fork()
if pid == 0:
    os.close(master_fd)
    os.setsid()
    try:
        fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
    except Exception:
        pass
    os.dup2(slave_fd, 0)
    os.dup2(slave_fd, 1)
    os.dup2(slave_fd, 2)
    if slave_fd > 2:
        os.close(slave_fd)
    os.execvp(shell, [shell, '-i'])
    os._exit(127)

os.close(slave_fd)
sys.stderr.write(f"__SINK_PID__:{pid}\\n")
sys.stderr.flush()

stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
in_buf = b""
tail = b""
wanted = None

def mark(c, r):
    # Tells Sink where in the output the new size starts (terminal-history.ts, SIZE_MARK).
    os.write(stdout_fd, b"\\x1b]7764;sink-size;%d;%d\\x07" % (c, r))

def mid_char(end):
    # The output so far stops inside a UTF-8 character: a mark here would break it.
    for n in range(1, min(3, len(end)) + 1):
        b = end[-n]
        if b >= 0xC0:
            return n < (2 if b < 0xE0 else 3 if b < 0xF0 else 4)
        if b < 0x80:
            return False
    return False

def resize(c, r):
    try:
        mark(c, r)
        fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack('HHHH', r, c, 0, 0))
        os.killpg(pid, signal.SIGWINCH)
    except Exception:
        pass

def forward_sig(signum, _frame):
    # Interactive POSIX shells ignore SIGTERM; send SIGHUP + SIGCONT to terminate cleanly.
    try:
        os.killpg(pid, signal.SIGHUP)
        os.killpg(pid, signal.SIGCONT)
    except Exception:
        pass
    try:
        os.kill(pid, signal.SIGHUP)
    except Exception:
        pass

signal.signal(signal.SIGTERM, forward_sig)
signal.signal(signal.SIGHUP, forward_sig)

mark(cols, rows)
stdin_open = True
while True:
    rlist = [master_fd]
    if stdin_open:
        rlist.append(stdin_fd)
    try:
        readable, _, _ = select.select(rlist, [], [], 0.25)
    except InterruptedError:
        continue
    except Exception:
        break

    if master_fd in readable:
        try:
            data = os.read(master_fd, 16384)
        except OSError as e:
            if e.errno == errno.EIO:
                break
            break
        if not data:
            break
        try:
            os.write(stdout_fd, data)
        except OSError:
            break
        # With what came before: a character can arrive in single bytes.
        tail = (tail + data)[-3:]

    # Inside a character only when nothing at all came for a while: another resize is no sign that the rest won't come.
    if wanted and (not readable or not mid_char(tail)):
        resize(*wanted)
        wanted = None

    if stdin_open and stdin_fd in readable:
        try:
            chunk = os.read(stdin_fd, 16384)
        except OSError:
            chunk = b""
        if not chunk:
            stdin_open = False
        else:
            in_buf += chunk
            while b"\\n" in in_buf:
                line, in_buf = in_buf.split(b"\\n", 1)
                if not line:
                    continue
                try:
                    msg = json.loads(line.decode("utf-8"))
                    t = msg.get("t")
                    if t == "i":
                        raw = base64.b64decode(msg.get("b", ""))
                        if raw:
                            os.write(master_fd, raw)
                    elif t == "r":
                        wanted = (int(msg.get("c", 80)), int(msg.get("r", 24)))
                        if not mid_char(tail):
                            resize(*wanted)
                            wanted = None
                except Exception:
                    pass

    try:
        wpid, status = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            # Drain remaining PTY output before exiting
            while True:
                r2, _, _ = select.select([master_fd], [], [], 0.02)
                if not r2:
                    break
                try:
                    rem = os.read(master_fd, 16384)
                    if not rem:
                        break
                    os.write(stdout_fd, rem)
                except OSError:
                    break
            code = os.waitstatus_to_exitcode(status) if hasattr(os, 'waitstatus_to_exitcode') else 0
            sys.exit(code if code >= 0 else 128 + abs(code))
    except ChildProcessError:
        break

try:
    os.close(master_fd)
except Exception:
    pass
try:
    _, status = os.waitpid(pid, 0)
    code = os.waitstatus_to_exitcode(status) if hasattr(os, 'waitstatus_to_exitcode') else 0
    sys.exit(code if code >= 0 else 128 + abs(code))
except Exception:
    sys.exit(0)
`;

/** The shell to start, as the Workspace has it: `$SHELL`, else zsh, bash, sh. */
export async function resolveDefaultShell(): Promise<string> {
  const envShell = process.env.SHELL?.trim();
  const candidates = [...(envShell ? [envShell] : []), '/bin/zsh', '/bin/bash'];
  return (await firstRunnable(candidates).catch(() => null)) ?? '/bin/sh';
}

interface InternalShell {
  info: TerminalShellInfo;
  proc: AgentProcess | null;
  shellPid: number | null;
  history: TerminalHistory;
  /** Its helper marks each new size in the output. One started by a Sink before 0.3.0 doesn't. */
  marksSize: boolean;
  lastActivityMs: number;
  closingForIdle: boolean;
  closingByUser: boolean;
}

export interface TerminalManagerOptions {
  getIdleMinutes: () => number;
  getOutputLimitLines: () => number;
  onShellsUpdated: (shells: TerminalShellInfo[]) => void;
  onOutput: (shellId: string, data: string, subscribedClients: ReadonlySet<string>) => void;
  /** The shell has a new size from this place in its output on. */
  onResized?: (
    shellId: string,
    cols: number,
    rows: number,
    subscribedClients: ReadonlySet<string>,
  ) => void;
  onExited: (
    shellId: string,
    state: 'exited' | 'closed_idle',
    exitCode: number | null,
    idleClosedMinutes?: number,
  ) => void;
  /** Closing a shell may not have ended everything started in it: why, for the person to see (a toast). */
  onStopProblem?: (message: string) => void;
  /** Where shells that outlive Sink are written down; none: they end with it. */
  kept?: KeptPrograms | null;
  pollIntervalMs?: number;
  idleCheckIntervalMs?: number;
}

const MAX_BUFFER_BYTES = 1024 * 1024; // 1 MB hard cap per shell

export function trimBufferToLines(text: string, maxLines: number): string {
  let out = text;
  if (out.length > MAX_BUFFER_BYTES) {
    out = out.slice(out.length - MAX_BUFFER_BYTES);
  }
  if (maxLines <= 0) return '';
  let count = 0;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    if (out.charCodeAt(i) === 10) {
      count += 1;
      if (count >= maxLines) {
        return out.slice(i + 1);
      }
    }
  }
  return out;
}

/**
 * Inspects running processes via `ps` to detect if any foreground child command is running
 * under each alive shell PID (works on both macOS and Linux).
 */
export async function queryChildCommands(
  shellPids: number[],
): Promise<Map<number, { pid: number; command: string }>> {
  const result = new Map<number, { pid: number; command: string }>();
  if (shellPids.length === 0) return result;
  const byParent = new Map<number, Array<{ pid: number; args: string }>>();
  for (const row of await workspaceProcesses()) {
    let list = byParent.get(row.ppid);
    if (!list) {
      list = [];
      byParent.set(row.ppid, list);
    }
    list.push({ pid: row.pid, args: row.command.trim() });
  }
  for (const spid of shellPids) {
    // Direct children of the shell (the list is asked outside it, so no `ps` of its own shows up).
    const direct = (byParent.get(spid) ?? []).sort((x, y) => x.pid - y.pid);
    if (direct.length === 0) continue;
    // Newest/highest PID direct child (typically the foreground command).
    const chosen = direct[direct.length - 1]!;
    // Compact display name (basename of binary + args, max 60 chars)
    const parts = chosen.args.split(/\s+/);
    const bin = path.basename(parts[0] || '');
    const label = [bin, ...parts.slice(1)].join(' ').slice(0, 60);
    result.set(spid, { pid: chosen.pid, command: label || bin });
  }
  return result;
}

/**
 * Claude Code in a shell doesn't try to update itself: Settings → Harnesses updates it, and its own try fails there with
 * a red line. `claude update` still works (https://code.claude.com/docs/en/setup#disable-auto-updates).
 */
const SHELL_ENV = { DISABLE_AUTOUPDATER: '1' };

export class TerminalManager {
  private readonly shells = new Map<string, InternalShell>();
  private readonly clientShells = new Map<string, Set<string>>(); // clientId -> Set<shellId>
  private readonly shellClients = new Map<string, Set<string>>(); // shellId -> Set<clientId>
  private readonly opts: TerminalManagerOptions;
  private pollTimer: NodeJS.Timeout | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private pollingCommands = false;

  constructor(opts: TerminalManagerOptions) {
    this.opts = opts;
    this.pollTimer = setInterval(() => {
      void this.refreshRunningCommands();
    }, opts.pollIntervalMs ?? 2000);
    this.pollTimer.unref();

    this.idleTimer = setInterval(() => {
      this.checkIdleShells();
    }, opts.idleCheckIntervalMs ?? 15_000);
    this.idleTimer.unref();
  }

  listShells(projectId?: string | null): TerminalShellInfo[] {
    const all = [...this.shells.values()].map((s) => ({ ...s.info }));
    if (projectId === undefined) return all;
    return all.filter((s) => s.projectId === projectId || s.projectId === null);
  }

  getRunningShells(): TerminalShellInfo[] {
    return [...this.shells.values()]
      .filter((s) => s.info.state === 'running')
      .map((s) => ({ ...s.info }));
  }

  getShellBuffer(shellId: string): string {
    const sh = this.shells.get(shellId);
    if (!sh) throw new StoreError('Shell not found', 404);
    return sh.history.text();
  }

  async createShell(params: {
    projectId: string | null;
    cwd: string;
    cols?: number;
    rows?: number;
    shellBinary?: string;
  }): Promise<TerminalShellInfo> {
    const cwd = params.cwd || os.homedir();
    // Both looked at in the Workspace, where the shell runs.
    const [folder, shellBin] = await Promise.all([
      lookAt(cwd),
      params.shellBinary ?? resolveDefaultShell(),
    ]);
    if (folder?.type !== 'directory') {
      throw new StoreError('Working folder does not exist', 404);
    }

    const shellName = path.basename(shellBin) || 'sh';
    const { cols, rows } = terminalSize(params.cols ?? 80, params.rows ?? 24);
    const id = `sh-${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();

    const proc = launchAgentProgram(
      'python3',
      ['-u', '-c', PTY_BRIDGE_SCRIPT, shellBin, String(cols), String(rows)],
      {
        cwd,
        env: buildTerminalEnv(SHELL_ENV),
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );

    const entry: InternalShell = {
      info: {
        id,
        projectId: params.projectId,
        cwd,
        shellName,
        runningCommand: null,
        state: 'running',
        pid: proc.pid,
        createdAt: now,
        lastActivityAt: now,
        cols,
        rows,
      },
      proc,
      shellPid: null,
      history: new TerminalHistory(cols, rows),
      marksSize: true,
      lastActivityMs: Date.now(),
      closingForIdle: false,
      closingByUser: false,
    };

    this.follow(entry, proc);
    // Written down the moment it runs, so a Sink that stops right after still finds it.
    proc.once('spawn', () => this.writeDown(entry));
    this.broadcastShells();
    return { ...entry.info };
  }

  private writeDown(entry: InternalShell): void {
    const { proc } = entry;
    if (!proc?.programId || !this.shells.has(entry.info.id)) return;
    this.opts.kept?.set({
      kind: 'terminal',
      programId: proc.programId,
      pid: proc.pid ?? 0,
      info: { ...entry.info, runningCommand: null },
      shellPid: entry.shellPid,
      marksSize: entry.marksSize,
    });
  }

  /** Picks up the shells an earlier Sink left running in the Workspace box. */
  pickUp(): void {
    for (const kept of this.opts.kept?.list() ?? []) {
      if (kept.kind !== 'terminal') continue;
      const proc = pickUpAgentProgram(kept);
      const entry: InternalShell = {
        info: { ...kept.info },
        proc,
        shellPid: kept.shellPid,
        history: new TerminalHistory(kept.info.cols, kept.info.rows),
        marksSize: kept.marksSize === true,
        lastActivityMs: Date.now(),
        closingForIdle: false,
        closingByUser: false,
      };
      this.follow(entry, proc);
    }
  }

  /** Follows a shell from here to its end: its output, its process number, and how it ended. */
  private follow(entry: InternalShell, proc: AgentProcess): void {
    const { id } = entry.info;
    this.shells.set(id, entry);

    let stderrBuf = '';
    proc.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      stderrBuf += chunk;
      const nl = stderrBuf.indexOf('\n');
      if (nl !== -1) {
        const line = stderrBuf.slice(0, nl).trim();
        stderrBuf = stderrBuf.slice(nl + 1);
        const m = /^__SINK_PID__:(\d+)$/.exec(line);
        if (m) {
          const parsedPid = Number.parseInt(m[1], 10);
          if (Number.isFinite(parsedPid) && parsedPid > 0) {
            entry.shellPid = parsedPid;
            entry.info.pid = parsedPid;
            this.writeDown(entry);
            this.broadcastShells();
          }
        }
      }
    });

    const onOutput = (text: string) => {
      entry.lastActivityMs = Date.now();
      entry.info.lastActivityAt = new Date(entry.lastActivityMs).toISOString();
      entry.history.append(text, this.opts.getOutputLimitLines());

      const subs = this.shellClients.get(id);
      if (subs && subs.size > 0) {
        this.opts.onOutput(id, text, subs);
      }
    };
    // The stream turns bytes into text: a character cut in two by the way the output arrives comes out whole.
    const marks = new SizeMarkReader();
    proc.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      for (const part of marks.read(chunk)) {
        if (typeof part === 'string') onOutput(part);
        else this.hasSize(entry, part.cols, part.rows);
      }
    });
    proc.on('lost', (from: number, to: number) => onOutput(lostOutputNote(from, to)));

    const handleFinish = (exitCode: number | null) => {
      if (entry.info.state !== 'running') return;
      entry.proc = null;
      entry.info.runningCommand = null;
      this.opts.kept?.remove(proc.programId);

      if (entry.closingByUser) {
        this.shells.delete(id);
        this.shellClients.delete(id);
        this.broadcastShells();
        return;
      }

      const finalState: 'exited' | 'closed_idle' = entry.closingForIdle ? 'closed_idle' : 'exited';
      entry.info.state = finalState;
      entry.info.exitCode = exitCode;
      if (finalState === 'closed_idle') {
        entry.info.idleClosedMinutes = this.opts.getIdleMinutes();
      }
      this.opts.onExited(id, finalState, exitCode, entry.info.idleClosedMinutes);
      this.broadcastShells();
    };

    // Once all its output came (`close`, after `exit`): the shell's last words are part of what it shows.
    proc.on('close', (code) => {
      if (proc.lostReason) onOutput(lostProgramNote(proc.lostReason));
      handleFinish(code);
    });
    proc.on('error', () => handleFinish(1));
  }

  attachClient(clientId: string, shellId: string): TerminalReplayStep[] | null {
    const sh = this.shells.get(shellId);
    if (!sh) return null;

    let cSet = this.clientShells.get(clientId);
    if (!cSet) {
      cSet = new Set();
      this.clientShells.set(clientId, cSet);
    }
    cSet.add(shellId);

    let sSet = this.shellClients.get(shellId);
    if (!sSet) {
      sSet = new Set();
      this.shellClients.set(shellId, sSet);
    }
    sSet.add(clientId);

    return sh.history.replay();
  }

  detachClient(clientId: string, shellId: string): void {
    this.clientShells.get(clientId)?.delete(shellId);
    this.shellClients.get(shellId)?.delete(clientId);
  }

  removeClient(clientId: string): void {
    const set = this.clientShells.get(clientId);
    if (!set) return;
    for (const sid of set) {
      this.shellClients.get(sid)?.delete(clientId);
    }
    this.clientShells.delete(clientId);
  }

  writeInput(shellId: string, data: string): void {
    const sh = this.shells.get(shellId);
    if (!sh || !sh.proc || sh.info.state !== 'running') return;
    sh.lastActivityMs = Date.now();
    sh.info.lastActivityAt = new Date(sh.lastActivityMs).toISOString();
    const frame =
      JSON.stringify({ t: 'i', b: Buffer.from(data, 'utf8').toString('base64') }) + '\n';
    try {
      sh.proc.stdin?.write(frame);
    } catch {
      // ignore broken pipe
    }
  }

  resize(shellId: string, cols: number, rows: number): void {
    const sh = this.shells.get(shellId);
    if (!sh) return;
    const { cols: c, rows: r } = terminalSize(cols, rows);
    if (!sh.proc || sh.info.state !== 'running') {
      // Nothing draws any more: only the page takes the new size.
      this.opts.onResized?.(shellId, c, r, this.shellClients.get(shellId) ?? new Set());
      return;
    }
    sh.info.cols = c;
    sh.info.rows = r;
    const frame = JSON.stringify({ t: 'r', c, r }) + '\n';
    try {
      sh.proc.stdin?.write(frame);
    } catch {
      // ignore
    }
    if (!sh.marksSize) this.hasSize(sh, c, r);
  }

  private hasSize(sh: InternalShell, cols: number, rows: number): void {
    sh.history.resize(cols, rows);
    const subs = this.shellClients.get(sh.info.id);
    if (subs && subs.size > 0) this.opts.onResized?.(sh.info.id, cols, rows, subs);
  }

  closeShell(shellId: string): boolean {
    const sh = this.shells.get(shellId);
    if (!sh) return false;
    sh.closingByUser = true;
    const proc = sh.proc;
    this.shells.delete(shellId);
    this.shellClients.delete(shellId);

    // The shell and everything started in it, also a server that left its group (review M2, third check).
    this.stopShellProgram(proc, sh.info.cwd);

    this.broadcastShells();
    return true;
  }

  closeAllShells(): number {
    const ids = [...this.shells.keys()];
    let closed = 0;
    for (const id of ids) {
      if (this.closeShell(id)) closed += 1;
    }
    return closed;
  }

  /** The project was removed from Sink: its shells end with it. */
  closeProjectShells(projectId: string): void {
    for (const [id, shell] of [...this.shells])
      if (shell.info.projectId === projectId) this.closeShell(id);
  }

  private async refreshRunningCommands(): Promise<void> {
    if (this.pollingCommands) return;
    const running = [...this.shells.values()].filter(
      (s) => s.info.state === 'running' && typeof s.shellPid === 'number',
    );
    if (running.length === 0) return;
    this.pollingCommands = true;
    try {
      const pids = running.map((s) => s.shellPid!);
      const cmds = await queryChildCommands(pids);
      let changed = false;
      for (const sh of running) {
        const nextCmd = cmds.get(sh.shellPid!)?.command ?? null;
        if (sh.info.runningCommand !== nextCmd) {
          sh.info.runningCommand = nextCmd;
          changed = true;
        }
      }
      if (changed) this.broadcastShells();
    } finally {
      this.pollingCommands = false;
    }
  }

  checkIdleShells(nowMs = Date.now()): number {
    const idleMinutes = this.opts.getIdleMinutes();
    if (!Number.isFinite(idleMinutes) || idleMinutes <= 0) return 0; // Never
    const limitMs = idleMinutes * 60_000;
    let closed = 0;
    for (const sh of this.shells.values()) {
      if (sh.info.state !== 'running') continue;
      // TERMINAL.md line 25: A shell running a command never closes for being idle.
      if (sh.info.runningCommand) continue;
      if (nowMs - sh.lastActivityMs >= limitMs) {
        sh.closingForIdle = true;
        closed += 1;
        // Like closing it by hand: the shell and everything started in it.
        this.stopShellProgram(sh.proc, sh.info.cwd);
      }
    }
    return closed;
  }

  /**
   * Stops a closed shell and everything started in it. When the Workspace can't say it stopped everything, the person
   * is told (review M2, fourth check: it used to be a silent success).
   */
  private stopShellProgram(proc: AgentProcess | null | undefined, cwd: string): void {
    if (!proc) return;
    // Closed is closed: should Sink stop before the shell did, the next one ends it instead of picking it up.
    this.opts.kept?.remove(proc.programId);
    void proc.stopAll(1200).then((problem) => {
      if (problem) this.opts.onStopProblem?.(`Terminal shell in ${cwd} closed: ${problem}`);
    });
  }

  private broadcastShells(): void {
    this.opts.onShellsUpdated(this.listShells());
  }

  /** Sink stops. Shells that are written down go on, and the next Sink picks them up; otherwise all end. */
  dispose(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    if (!this.opts.kept) this.closeAllShells();
  }
}
