// Finding Pi and its add-ons in Sink's harness folder, installing and updating them, and checking LiteLLM.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAllowlistedHarnessEnv } from '../../agents/env.js';
import { runAgentProgram } from '../../agents/launch.js';
import { workspaceHost } from '../../workspace/host.js';
import { firstRunnable, lookAt, onPath } from '../../workspace/look.js';
import { getHarnessInstallPrefix } from '../codex-rpc.js';
import {
  ensureHarnessSettingsFolder,
  HarnessConfigFileProblem,
  readHarnessConfigFile,
  settingsFolderOf,
} from '../../agents/config-files.js';
import { WorkspaceCallError } from '../../workspace/errors.js';
import { getPiAgentDir } from '../../agents/paths.js';
import { StoreError } from '../../store.js';
import type { HarnessRulesFile } from '../types.js';
import {
  PI_PERMISSIONS_CONFIG_FILENAME,
  type ResolvedPiBinary,
  type ResolvedSubagentsInfo,
} from './types.js';

/** The connectors folder. This file moved one folder down (connectors/pi/); paths are still found from there. */
const CONNECTORS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ----------------------------------------------------------------------------
// Path, Binary, Extension & Version Helpers
// ----------------------------------------------------------------------------
//
// Pi and its add-ons live in the Workspace, where Pi runs: every look goes through the workspace service. Pi is found
// like the other harnesses: Sink's harness folder (Install in Settings → Harnesses), `SINK_PI_BIN`, or the `PATH`.

/** Sink's harness folder, where Install puts Pi (the same folder as every other harness's). */
export function getHarnessesPrefixDir(dataDir: string, harnessesDirOverride?: string): string {
  return getHarnessInstallPrefix(dataDir, harnessesDirOverride);
}

export function isSinkManagedPiBinary(resolved: ResolvedPiBinary, prefixDir: string): boolean {
  const resolvedPrefix = path.resolve(prefixDir);
  if (resolved.harnessesDir && path.resolve(resolved.harnessesDir) === resolvedPrefix) {
    return true;
  }
  const resolvedBin = path.resolve(resolved.binPath);
  return resolvedBin.startsWith(`${resolvedPrefix}${path.sep}`);
}

export async function resolvePiBinary(
  dataDir: string,
  harnessesDirOverride?: string,
): Promise<ResolvedPiBinary | null> {
  const candidates: ResolvedPiBinary[] = [];

  if (process.env.SINK_PI_BIN && process.env.SINK_PI_BIN.trim()) {
    candidates.push({
      binPath: process.env.SINK_PI_BIN.trim(),
      installSource: 'Configured (SINK_PI_BIN)',
      harnessesDir: null,
    });
  }

  const persistentPrefix = getHarnessesPrefixDir(dataDir, harnessesDirOverride);
  candidates.push({
    binPath: path.join(persistentPrefix, 'node_modules', '.bin', 'pi'),
    installSource: `Sink (${persistentPrefix})`,
    harnessesDir: persistentPrefix,
  });

  for (const candidate of onPath('pi', process.env.PATH)) {
    const segment = path.dirname(candidate);
    let source = `PATH (${segment})`;
    if (segment.includes('homebrew')) {
      source = 'Homebrew';
    } else if (segment.includes('harnesses')) {
      source = `Sink (${segment})`;
    } else if (segment.includes('npm') || segment.includes('nvm') || segment.includes('node')) {
      source = 'npm global';
    }
    candidates.push({ binPath: candidate, installSource: source, harnessesDir: null });
  }

  const found = await firstRunnable(candidates.map((c) => c.binPath));
  return candidates.find((c) => c.binPath === found) ?? null;
}

/** One of Sink's own Pi add-ons (pi-extensions/): part of Sink's code, not the harness folder. */
export function resolveSinkPiExtensionPath(
  name: 'sink-subagent-bridge' | 'sink-providers' | 'sink-agents',
): string {
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = CONNECTORS_DIR;
  const preferJs = currentFile.endsWith('.js') || currentFile.endsWith('.mjs');
  const jsPath = path.join(currentDir, 'pi-extensions', `${name}.js`);
  const tsPath = path.join(currentDir, 'pi-extensions', `${name}.ts`);

  if (preferJs && fs.existsSync(jsPath)) return jsPath;
  if (fs.existsSync(tsPath)) return tsPath;
  if (fs.existsSync(jsPath)) return jsPath;
  return tsPath;
}

/** Sink's own Pi add-on that passes subagent events to Sink. */
export function resolveSinkSubagentBridgeExtensionPath(): string {
  return resolveSinkPiExtensionPath('sink-subagent-bridge');
}

/** A Pi add-on's entry file in an installed package, looked at in the Workspace and kept inside the harness folder. */
async function resolveExtensionEntryInPackage(
  prefix: string,
  pkgDir: string,
): Promise<string | null> {
  const place = { within: prefix };
  let text: string | null;
  try {
    text = await readHarnessConfigFile(path.join(pkgDir, 'package.json'), place);
  } catch {
    return null;
  }
  if (text === null) return null;
  let pkg: { main?: unknown; pi?: { extensions?: unknown } };
  try {
    pkg = JSON.parse(text) as typeof pkg;
  } catch {
    return null;
  }
  const resolveDirOrFile = async (candidate: string): Promise<string | null> => {
    const seen = await lookAt(candidate, prefix);
    if (!seen) return null;
    if (seen.type === 'directory') {
      for (const index of ['index.ts', 'index.js']) {
        const file = path.join(candidate, index);
        if (await lookAt(file, prefix)) return file;
      }
    }
    return candidate;
  };
  const extensions = Array.isArray(pkg.pi?.extensions) ? pkg.pi.extensions : [];
  if (typeof extensions[0] === 'string') {
    const firstExt = await resolveDirOrFile(path.resolve(pkgDir, extensions[0]));
    if (firstExt) return firstExt;
  }
  if (typeof pkg.main === 'string' && pkg.main.trim()) {
    const mainPath = await resolveDirOrFile(path.resolve(pkgDir, pkg.main));
    if (mainPath) return mainPath;
  }
  return pkgDir;
}

/** Where Install puts a Pi add-on package, and its entry file there when it is installed. */
async function installedExtension(
  dataDir: string,
  pkgSegments: string[],
  harnessesDirOverride?: string,
): Promise<string | null> {
  const prefix = getHarnessesPrefixDir(dataDir, harnessesDirOverride);
  return resolveExtensionEntryInPackage(prefix, path.join(prefix, 'node_modules', ...pkgSegments));
}

interface ResolvedPermissionsInfo {
  installed: boolean;
  extensionPath: string | null;
}

export async function resolvePiPermissionsExtension(
  dataDir: string,
  harnessesDirOverride?: string,
): Promise<ResolvedPermissionsInfo> {
  const entry = await installedExtension(dataDir, ['@pi-kit', 'permissions'], harnessesDirOverride);
  return entry
    ? { installed: true, extensionPath: entry }
    : { installed: false, extensionPath: null };
}

/** Where Pi's rules file is: `${PI_CODING_AGENT_DIR}/extensions/pi-kit-permissions.json`, read by @pi-kit/permissions. */
export function piRulesFilePath(piAgentDir: string): string {
  return path.join(piAgentDir, 'extensions', PI_PERMISSIONS_CONFIG_FILENAME);
}

/** What a new rules file holds: Ask, @pi-kit/permissions's own defaults for everything else (SINK-03). */
export const NEW_PI_RULES_FILE = `${JSON.stringify({ defaultMode: 'ask' }, null, 2)}\n`;

/** How strict each `defaultMode` is; @pi-kit/permissions's own default, with none named, is `allow`. */
const STRICTNESS: Record<string, number> = { allow: 0, ask: 1, deny: 2 };

/**
 * Pi's rules file as it is now, read only: `missing`, `broken` (with why, in words), or its `defaultMode` (`allow`
 * when it names none, @pi-kit/permissions's own default).
 */
export async function readPiRules(
  piAgentDir: string,
): Promise<
  | { state: 'missing'; file: string }
  | { state: 'broken'; file: string; why: string }
  | { state: 'ok'; file: string; defaultMode: 'allow' | 'ask' | 'deny' }
> {
  const file = piRulesFilePath(piAgentDir);
  let text: string | null;
  try {
    text = await readHarnessConfigFile(file, settingsFolderOf(piAgentDir));
  } catch (err) {
    return {
      state: 'broken',
      file,
      why: `it can't be read now (${err instanceof Error ? err.message : String(err)})`,
    };
  }
  if (text === null) return { state: 'missing', file };
  let doc: unknown;
  try {
    doc = JSON.parse(text) as unknown;
  } catch (err) {
    return {
      state: 'broken',
      file,
      why: `it has a mistake in it (${err instanceof Error ? err.message : String(err)})`,
    };
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc))
    return { state: 'broken', file, why: 'it is not a JSON object' };
  const mode = (doc as { defaultMode?: unknown }).defaultMode;
  if (mode === undefined) return { state: 'ok', file, defaultMode: 'allow' };
  if (mode !== 'allow' && mode !== 'ask' && mode !== 'deny')
    return {
      state: 'broken',
      file,
      why: `its defaultMode is ${JSON.stringify(mode)}, not "ask", "deny" or "allow"`,
    };
  return { state: 'ok', file, defaultMode: mode };
}

/**
 * Pi's rules file, ready for Follow Pi's rules (owner, 2026-12-20): the one place Ask or Deny and the owner's own rules
 * are set. Sink never changes it. When there is none, Sink makes it, set to Ask, with a create that fails if anything
 * is there by then. A file that can't be read or has a mistake in it is left exactly as it is, and Pi doesn't start
 * with Follow Pi's rules until it is fixed, so it never runs with less than the owner's rules. Returns its path.
 */
export async function ensurePiRulesFile(piAgentDir: string): Promise<string> {
  const place = settingsFolderOf(piAgentDir);
  let rules = await readPiRules(piAgentDir);
  if (rules.state === 'missing') {
    const { client } = await workspaceHost();
    await ensureHarnessSettingsFolder(place);
    try {
      await client.write(rules.file, NEW_PI_RULES_FILE, {
        within: place.within,
        mkdirs: true,
        exclusive: true,
        mode: 0o660,
      });
    } catch (err) {
      // Made by someone else meanwhile: theirs is used, as it is.
      if (!(err instanceof WorkspaceCallError && err.kind === 'already_exists')) throw err;
    }
    rules = await readPiRules(piAgentDir);
  }
  if (rules.state === 'broken')
    throw new HarnessConfigFileProblem(
      rules.file,
      `Pi's rules file (${rules.file}) can't be used: ${rules.why}. Sink leaves it as it is. Fix it in Settings → Harnesses → Pi, or choose Allow everything.`,
    );
  if (rules.state === 'missing')
    throw new HarnessConfigFileProblem(rules.file, `Pi's rules file (${rules.file}) is missing.`);
  return rules.file;
}

const sha256 = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * Pi's rules file for Settings → Harnesses → Pi (owner, 2026-12-20: Sink lets the owner open and edit it). Saved only
 * when the owner presses Save, and only over the exact text they opened (null: there was none); otherwise refused, so
 * nobody's change is written over.
 */
export function piRulesFile(dataDir: string): HarnessRulesFile {
  const dir = () => getPiAgentDir(dataDir);
  return {
    label: "Pi's rules",
    async read() {
      const file = piRulesFilePath(dir());
      return { path: file, text: await readHarnessConfigFile(file, settingsFolderOf(dir())) };
    },
    async save(text, base) {
      const place = settingsFolderOf(dir());
      const { client } = await workspaceHost();
      await ensureHarnessSettingsFolder(place);
      try {
        await client.write(piRulesFilePath(dir()), text, {
          within: place.within,
          mkdirs: true,
          mode: 0o660,
          ifMatch: base === null ? { missing: true } : { sha256: sha256(base) },
        });
      } catch (err) {
        if (err instanceof WorkspaceCallError && err.kind === 'changed')
          throw new StoreError(
            "Pi's rules file changed since you opened it, so your edit was not saved. Open it again to see the new text.",
            409,
          );
        throw err;
      }
    },
  };
}

/**
 * For a chat saved with the older Ask or Deny (before Pi's rules file decided): the words that ask the owner to choose
 * again when following the rules file now would be less strict than that chat's old choice, else null. A missing file
 * counts as the Ask it will be made with; a broken one is reported when Pi starts.
 */
export async function piRulesLooserThan(
  piAgentDir: string,
  oldMode: 'ask' | 'deny',
): Promise<string | null> {
  const rules = await readPiRules(piAgentDir);
  if (rules.state === 'broken') return null;
  const now = rules.state === 'missing' ? 'ask' : rules.defaultMode;
  if (STRICTNESS[now]! >= STRICTNESS[oldMode]!) return null;
  const was = oldMode === 'deny' ? 'Deny' : 'Ask';
  return (
    `This chat was set to ${was}. Pi now follows its rules file, which says "${now}", so this chat would be less ` +
    `strict than before. Choose again: send once more to follow Pi's rules, or change "defaultMode" to "${oldMode}" ` +
    `in Pi's rules file (Settings → Harnesses → Pi) first.`
  );
}

/** Whether Pi already loads a subagents add-on by itself (from its own extensions folders or settings). */
async function isSubagentsInPiConfig(piAgentDir: string): Promise<boolean> {
  const { client } = await workspaceHost();
  const dirsToCheck = [
    path.join(piAgentDir, 'extensions'),
    path.join(os.homedir(), '.pi', 'agent', 'extensions'),
  ];
  for (const dir of dirsToCheck) {
    try {
      const { entries } = await client.list(dir);
      if (
        entries.some((e) => /subagent/i.test(e.name) && !e.name.includes('sink-subagent-bridge'))
      ) {
        return true;
      }
    } catch {
      // Not there, or not readable: nothing loaded from it.
    }
  }

  try {
    const raw = await readHarnessConfigFile(
      path.join(piAgentDir, 'settings.json'),
      settingsFolderOf(piAgentDir),
    );
    if (raw?.includes('pi-subagents')) return true;
  } catch {
    // ignore
  }

  return false;
}

export async function resolveSubagentsExtension(
  dataDir: string,
  piAgentDir: string,
  harnessesDirOverride?: string,
): Promise<ResolvedSubagentsInfo> {
  const alreadyAutoLoaded = await isSubagentsInPiConfig(piAgentDir);
  const entry = await installedExtension(
    dataDir,
    ['@tintinweb', 'pi-subagents'],
    harnessesDirOverride,
  );
  if (entry) return { installed: true, extensionPath: entry, alreadyAutoLoaded };
  return { installed: alreadyAutoLoaded, extensionPath: null, alreadyAutoLoaded };
}

function execFileAsync(
  file: string,
  args: string[],
  options: { timeout?: number; env?: NodeJS.ProcessEnv; cwd?: string } = {},
): Promise<{ stdout: string; stderr: string }> {
  return runAgentProgram(file, args, {
    timeout: options.timeout ?? 10_000,
    maxBuffer: 4 * 1024 * 1024,
    env: options.env ?? buildAllowlistedHarnessEnv(),
    cwd: options.cwd,
  });
}

export async function readPiVersion(binPath: string): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync(binPath, ['--version'], { timeout: 6000 });
    const combined = `${stdout}\n${stderr}`.trim();
    const match = combined.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/);
    return match ? match[0] : combined.split(/\r?\n/)[0]?.trim() || null;
  } catch {
    return null;
  }
}

export async function fetchLatestNpmVersion(pkgName: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(pkgName)}/latest`, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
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
