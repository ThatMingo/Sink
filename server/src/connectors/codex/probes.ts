// Health checks: the Codex program's version, a newer version, and the running processes.
import type { RunningHarnessProcess } from '@sink/shared';
import { buildAllowlistedHarnessEnv } from '../../agents/env.js';
import { runAgentProgram } from '../../agents/launch.js';
import { extractSemver } from './types.js';
import type { CodexRuntime } from './runtime.js';

export function createCodexProbes(codex: CodexRuntime): CodexProbes {
  const { processesById } = codex;

  async function runCodexVersion(binPath: string): Promise<string | null> {
    try {
      const { stdout, stderr } = await runAgentProgram(binPath, ['--version'], {
        // Before 2026-12-07 this check inherited all of Sink's environment, secrets included.
        env: buildAllowlistedHarnessEnv(),
        timeout: 5_000,
      });
      return extractSemver(`${stdout}\n${stderr}`);
    } catch {
      return null;
    }
  }

  async function fetchLatestNpmCodexVersion(): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    timer.unref?.();
    try {
      const res = await fetch('https://registry.npmjs.org/@openai/codex/latest', {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { version?: string };
      return typeof body.version === 'string' ? body.version : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  function listRunningProcesses(): RunningHarnessProcess[] {
    const list: RunningHarnessProcess[] = [];
    for (const entry of processesById.values()) {
      if (!entry.client.isAlive) continue;
      list.push({
        processId: entry.processId,
        harnessId: 'codex',
        projectPath: entry.projectPath,
        pid: entry.client.pid,
        startedAt: entry.startedAt,
        lastActivityAt: entry.lastActivityAt,
        working: entry.activeTurnsByThread.size > 0,
        activeSessionIds: [...entry.chats],
      });
    }
    return list;
  }

  return {
    runCodexVersion,
    fetchLatestNpmCodexVersion,
    listRunningProcesses,
  };
}

export interface CodexProbes {
  runCodexVersion(binPath: string): Promise<string | null>;
  fetchLatestNpmCodexVersion(): Promise<string | null>;
  listRunningProcesses(): RunningHarnessProcess[];
}
