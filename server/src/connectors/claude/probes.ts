// Health checks: is the `claude` program there and working, is there a newer version.
import path from 'node:path';
import { buildAllowlistedHarnessEnv } from '../../agents/env.js';
import { runAgentProgram } from '../../agents/launch.js';
import { parseClaudeCliVersion } from '../claude-utils.js';
import type { ClaudeRuntime } from './runtime.js';

export function createClaudeProbes(claude: ClaudeRuntime): ClaudeProbes {
  async function probeClaudeCli(
    dataDirOverride?: string,
    harnessesDirOverride?: string,
  ): Promise<{
    found: boolean;
    version: string | null;
    binaryPath: string | null;
    installedInHarnessesDir: boolean;
  }> {
    const harnessesDir = claude.getHarnessesDir(dataDirOverride, harnessesDirOverride);
    const harnessesBin = await claude.resolveHarnessesBinDir(dataDirOverride, harnessesDirOverride);
    const env = buildAllowlistedHarnessEnv({
      prependPaths: harnessesBin ? [harnessesBin] : undefined,
    });

    const explicit = await claude.resolveClaudeExecutable(dataDirOverride, harnessesDirOverride);
    const cmd = explicit || 'claude';

    try {
      const { stdout, stderr } = await runAgentProgram(cmd, ['--version'], {
        env,
        timeout: 6000,
      });
      const version = parseClaudeCliVersion(`${stdout}\n${stderr}`);
      let binaryPath = explicit;
      if (!binaryPath) {
        try {
          const whichRes = await runAgentProgram('which', ['claude'], { env, timeout: 3000 });
          binaryPath = whichRes.stdout.trim() || null;
        } catch {
          binaryPath = null;
        }
      }
      const installedInHarnessesDir =
        Boolean(explicit) ||
        Boolean(
          binaryPath &&
          path.resolve(binaryPath).startsWith(`${path.resolve(harnessesDir)}${path.sep}`),
        );
      return { found: true, version, binaryPath, installedInHarnessesDir };
    } catch {
      return { found: false, version: null, binaryPath: null, installedInHarnessesDir: false };
    }
  }

  async function fetchLatestNpmVersion(pkgName: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(pkgName)}/latest`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { version?: unknown };
      return typeof data.version === 'string' ? data.version : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return { probeClaudeCli, fetchLatestNpmVersion };
}

export interface ClaudeProbes {
  probeClaudeCli(
    dataDirOverride?: string,
    harnessesDirOverride?: string,
  ): Promise<{
    found: boolean;
    version: string | null;
    binaryPath: string | null;
    installedInHarnessesDir: boolean;
  }>;
  fetchLatestNpmVersion(pkgName: string): Promise<string | null>;
}
