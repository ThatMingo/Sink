// Can Codex's own sandbox start where Sink runs? Asked once per Codex program, by Codex itself.
//
// Codex keeps commands inside the project with its own sandbox (bubblewrap on Linux, Seatbelt on macOS). Inside
// Sink's container it can't start: Docker's standard safety filter forbids what bubblewrap needs, so every
// sandboxed command fails. The owner chose (2026-12-09) that Sink's container and agent wall are then Codex's
// sandbox: Codex runs with full access, as the other agents do, and the Sandbox setting says why.
import { buildAllowlistedHarnessEnv } from '../../agents/env.js';
import { withAgentTempFolder } from '../../agents/harness-folder.js';
import { runAgentProgram } from '../../agents/launch.js';
import { withoutTerminalCodes } from '../../plain-text.js';

/** One reading per Codex program (by its path). */
const sandboxStartsByBin = new Map<string, Promise<boolean | null>>();

/** Codex was installed or updated: ask the new program again. */
export function resetCodexSandboxCheck(): void {
  sandboxStartsByBin.clear();
}

/**
 * True when Codex's sandbox starts, false when Codex says it can't, null when Sink couldn't find out (the check
 * didn't finish). Only a real answer is kept; after no answer the next caller asks again.
 */
export async function codexSandboxStarts(
  binPath: string | null | undefined,
  dataDir: string | undefined,
  onLog?: (level: 'info' | 'warn' | 'error', msg: string) => void,
): Promise<boolean | null> {
  if (!binPath) return null;
  const known = sandboxStartsByBin.get(binPath);
  if (known) return known;
  const reading = askCodex(binPath, dataDir, onLog);
  sandboxStartsByBin.set(binPath, reading);
  const answer = await reading;
  if (answer === null && sandboxStartsByBin.get(binPath) === reading) {
    sandboxStartsByBin.delete(binPath);
  }
  return answer;
}

async function askCodex(
  binPath: string,
  dataDir: string | undefined,
  onLog?: (level: 'info' | 'warn' | 'error', msg: string) => void,
): Promise<boolean | null> {
  try {
    // On the agents' side, as the agents' user: the sandbox must start for the user Codex really runs as.
    // `codex sandbox -- <command>` runs one command inside Codex's own sandbox for this system.
    await withAgentTempFolder(dataDir, 'sink-codex-sandbox-probe', (probeDir) =>
      runAgentProgram(binPath, ['sandbox', '--', 'true'], {
        cwd: probeDir,
        timeout: 15_000,
        env: buildAllowlistedHarnessEnv({ extra: { CODEX_HOME: probeDir } }),
      }),
    );
    return true;
  } catch (err) {
    const e = err as { killed?: boolean; code?: unknown; stderr?: unknown };
    if (e.killed || typeof e.code !== 'number') return null;
    const why = withoutTerminalCodes(typeof e.stderr === 'string' ? e.stderr : '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('WARNING:'))
      .slice(-1)[0];
    onLog?.(
      'info',
      `Codex's own sandbox can't start here${why ? ` (${why})` : ''}. Sink's container and agent wall fence Codex instead: it runs with full access.`,
    );
    return false;
  }
}
