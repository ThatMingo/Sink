// Finding Claude Code: the harnesses folder, the `claude` program, and loading the Claude Agent SDK (Sink's own copy).
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ClaudeSdkModule } from '../claude-utils.js';
import { nodeRequire, SDK_PACKAGE_NAME } from './types.js';
import type { ClaudeRuntime } from './runtime.js';
import { createClaudeSdkDownload } from './sdk-download.js';
import { firstRunnable, lookAt } from '../../workspace/look.js';

export function createClaudeSdkLoader(claude: ClaudeRuntime): ClaudeSdkLoader {
  const { opts } = claude;
  const download = createClaudeSdkDownload(opts.dataDir, opts.sdkDownloadForTests);

  function getHarnessesDir(dataDirOverride?: string, harnessesDirOverride?: string): string {
    if (harnessesDirOverride && harnessesDirOverride.trim()) {
      return path.resolve(harnessesDirOverride.trim());
    }
    if (opts.harnessesDir && opts.harnessesDir.trim()) {
      return path.resolve(opts.harnessesDir.trim());
    }
    if (process.env.SINK_HARNESSES_DIR && process.env.SINK_HARNESSES_DIR.trim()) {
      return path.resolve(process.env.SINK_HARNESSES_DIR.trim());
    }
    const baseDataDir = dataDirOverride || opts.dataDir;
    return path.join(path.resolve(baseDataDir), 'harnesses');
  }

  /** The harness folder's program folder, when it is there (in the Workspace, where Claude Code runs). */
  async function resolveHarnessesBinDir(
    dataDirOverride?: string,
    harnessesDirOverride?: string,
  ): Promise<string | null> {
    const binDir = path.join(
      getHarnessesDir(dataDirOverride, harnessesDirOverride),
      'node_modules',
      '.bin',
    );
    return (await lookAt(binDir))?.type === 'directory' ? binDir : null;
  }

  /** The `claude` program Sink installed, when the Workspace can run it. */
  async function resolveClaudeExecutable(
    dataDirOverride?: string,
    harnessesDirOverride?: string,
  ): Promise<string | null> {
    const binDir = await resolveHarnessesBinDir(dataDirOverride, harnessesDirOverride);
    return binDir ? firstRunnable([path.join(binDir, 'claude')]) : null;
  }

  /**
   * Loads the Claude Agent SDK library into Sink's own process. Only Sink's own copy is used (the one
   * it downloads into its data folder, or, when Sink runs from its source code, the one from `npm install`): never a copy in the harness folder, which agents can change, so an
   * agent can't get its code to run inside Sink (docs/WORK/WALL-PLAN.md, step 1). The `claude` program the SDK
   * starts still comes from the harness folder and runs through the agent launcher.
   */
  async function loadClaudeSdk(): Promise<{
    mod: ClaudeSdkModule;
    version: string | null;
    source: string;
  }> {
    if (claude.cachedSdkModule) return claude.cachedSdkModule;

    const testEntry = opts.sdkEntryForTests;
    // A test's stand-in SDK is a file of Sink's own side, like the real SDK.
    if (
      testEntry &&
      (await fs.access(testEntry).then(
        () => true,
        () => false,
      ))
    ) {
      const mod = (await import(pathToFileURL(testEntry).href)) as unknown as ClaudeSdkModule;
      claude.cachedSdkModule = { mod, version: null, source: path.dirname(testEntry) };
      return claude.cachedSdkModule;
    }

    const entry = installedSdkEntry() ?? path.join(await download.folder(), 'sdk.mjs');
    const source = path.dirname(entry);
    let version: string | null = null;
    try {
      // The SDK doesn't export its package.json; it sits next to the main entry.
      const rawPkg = await fs.readFile(path.join(source, 'package.json'), 'utf8');
      const pkg = JSON.parse(rawPkg) as { version?: string };
      version = typeof pkg.version === 'string' ? pkg.version : null;
    } catch {
      // Only the version isn't known then.
    }

    const mod = (await import(pathToFileURL(entry).href)) as unknown as ClaudeSdkModule;
    if (typeof mod.query !== 'function') {
      throw new Error(`Loaded ${SDK_PACKAGE_NAME} but query() export is missing.`);
    }

    claude.cachedSdkModule = { mod, version, source };
    return claude.cachedSdkModule;
  }

  /** The library `npm install` put beside Sink's source code. Sink's images have none. */
  function installedSdkEntry(): string | null {
    if (opts.sdkDownloadForTests) return null;
    try {
      return nodeRequire.resolve(SDK_PACKAGE_NAME);
    } catch {
      return null;
    }
  }

  /** Forgets the loaded library, so the next call looks again, also right after a failed download. */
  function forgetClaudeSdk(): void {
    claude.cachedSdkModule = null;
    download.tryAgainNow();
  }

  /** Claude Code is gone. The library comes back by itself when one of its old chats is read or deleted. */
  async function removeClaudeSdk(): Promise<void> {
    claude.cachedSdkModule = null;
    await download.remove();
  }

  return {
    getHarnessesDir,
    resolveHarnessesBinDir,
    resolveClaudeExecutable,
    loadClaudeSdk,
    forgetClaudeSdk,
    removeClaudeSdk,
  };
}

export interface ClaudeSdkLoader {
  getHarnessesDir(dataDirOverride?: string, harnessesDirOverride?: string): string;
  resolveHarnessesBinDir(
    dataDirOverride?: string,
    harnessesDirOverride?: string,
  ): Promise<string | null>;
  resolveClaudeExecutable(
    dataDirOverride?: string,
    harnessesDirOverride?: string,
  ): Promise<string | null>;
  loadClaudeSdk(): Promise<{ mod: ClaudeSdkModule; version: string | null; source: string }>;
  forgetClaudeSdk(): void;
  removeClaudeSdk(): Promise<void>;
}
