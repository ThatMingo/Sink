import fs from 'node:fs';
import { WORKSPACE_RESTART_FILE, type WorkspaceRestartWanted } from '@sink/shared';

export interface RestartWatchOptions {
  /** Core's request (`restart.json` in the settings folder). */
  file: string;
  /** The workspace service. The box is its start command, so when it ends, the box ends and Docker starts it again. */
  service: number;
  /** What the service gets to stop its programs politely; a frozen one never uses it. */
  politeMs: number;
  lookMs: number;
  onLog: (message: string) => void;
}

/**
 * Restarts the box when Core asks (docs/WORK/M5-PLAN.md): ends the service, politely, then by force. It starts no
 * program for that, so it works in a box that is frozen or can't start any more programs. Answers how to end the watch.
 */
export function watchForRestart(opts: RestartWatchOptions): () => void {
  // What is there already brought this box here, or is older: restarting for it would never end.
  let seen = readRestart(opts.file);
  let force: NodeJS.Timeout | undefined;
  const end = (signal: NodeJS.Signals) => {
    try {
      process.kill(opts.service, signal);
    } catch (err) {
      opts.onLog(
        `the workspace service can't be ended: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };
  const timer = setInterval(() => {
    const id = readRestart(opts.file);
    if (!id || id === seen) return;
    seen = id;
    opts.onLog(`${WORKSPACE_RESTART_FILE}: Sink asked for a restart`);
    end('SIGTERM');
    force ??= setTimeout(() => end('SIGKILL'), opts.politeMs);
  }, opts.lookMs);
  return () => {
    clearInterval(timer);
    clearTimeout(force);
  };
}

function readRestart(file: string): string | null {
  try {
    const { id } = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<WorkspaceRestartWanted>;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}
