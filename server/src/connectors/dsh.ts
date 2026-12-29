import {
  OPENAI_COMPAT,
  modelsIn,
  providerKeyEnv,
  issueHarnessPass,
  passKeys,
  providerName,
  providersOf,
} from './harness-providers.js';
import { PI_FORMATS, PI_OFF_EFFORT, piApiOf } from './pi-models-config.js';
import crypto from 'node:crypto';
import path from 'node:path';
import {
  CAPABILITY_METADATA,
  DEFAULT_HARNESS_COLORS,
  type CapabilityState,
  type HarnessCapabilityKey,
  type ModelLimits,
  type RunningHarnessProcess,
} from '@sink/shared';
import { ensureHarnessSettingsFolder, settingsFolderOf } from '../agents/config-files.js';
import { workspaceHost } from '../workspace/host.js';
import { firstRunnable } from '../workspace/look.js';
import { compareSemver } from '../semver.js';
import { withoutTerminalCodes } from '../plain-text.js';
import { getHarnessInstallPrefix } from './codex-rpc.js';
import { buildAllowlistedHarnessEnv } from '../agents/env.js';
import { installedPackageVersion, prepareHarnessFolder } from '../agents/harness-folder.js';
import { npmInstallLatest, npmUninstall } from '../agents/install.js';
import { launchAgentProgram, runAgentProgram, type AgentProcess } from '../agents/launch.js';
import { getDshHomeDir, getSinkGeneratedDir } from '../agents/paths.js';
import { addSinkFile } from '../agents/sink-place.js';

/** Sink's settings for dsh (its providers), given with `--patch`. */
import type { AgentGitPass } from '../agent-git.js';
import { openGitFor } from './github-for-agents.js';
import type { ConnectorFactoryOptions } from './index.js';
import type {
  HarnessConnector,
  HarnessUpdateResult,
  LiteLLMRuntimeConfig,
  ProgramNews,
} from './types.js';

// ============================================================================
// dsh (DeepSeek harness): Sink shows dsh's own web UI (`dsh web --no-open`) in the Chat place and
// doesn't talk to its internal API. Sink runs one process and passes the browser's requests on
// (see dsh-proxy.ts).
// ============================================================================

/** `dsh` on npm is another project. */
export const DSH_PACKAGE = '@deepseek-ai/dsh';
const DSH_DEFAULT_PORT = 3080;
const START_TIMEOUT_MS = 60_000;

export interface DshConnector extends HarnessConnector {
  /**
   * Makes sure dsh's web UI runs and answers the path its page opens at, which carries dsh's own
   * launch token. `authority` is the host and port the browser shows dsh at.
   */
  openWebUi(authority: string): Promise<string>;
  /** Where the running web UI listens; null while it doesn't run. */
  webUiPort(): number | null;
  /**
   * GitHub for its agents (github-for-agents.ts), set when Sink's server is built. dsh is one program for every project,
   * so its pass is for every project's agent remotes.
   */
  openAgentGit?: () => Promise<AgentGitPass>;
}

export interface DshOptions extends ConnectorFactoryOptions {
  /** Tests only: another port than dsh's own. */
  port?: number;
}

export function isDshConnector(c: HarnessConnector | undefined): c is DshConnector {
  return c?.id === 'dsh' && 'openWebUi' in c;
}

/**
 * dsh's overlay with its providers, or null when there are none: each OpenAI-compatible or Google-format provider in
 * Settings → Providers as its own dsh provider (going public, step 7c; dsh picks the model in its own page). dsh uses
 * Pi's library, so it talks to each the way Pi does (`piApiOf`), through Sink's model gateway at `gateway` (M3). The
 * key variable holds dsh's gateway pass, never the provider's key. JSON is valid YAML.
 */
export function buildDshOverlay(
  litellm: Pick<LiteLLMRuntimeConfig, 'providers'>,
  gateway: string,
): string | null {
  const providers: Record<string, unknown> = {};
  for (const p of providersOf(litellm.providers, PI_FORMATS)) {
    const { api, baseUrl, format } = piApiOf(p, gateway);
    const list = modelsIn(p, format);
    if (list.length === 0) continue;
    providers[providerName(p)] = {
      displayName: p.name,
      api,
      baseURL: baseUrl,
      apiKeyEnv: providerKeyEnv(p),
      ...(api === 'openai-completions' ? { compat: { ...OPENAI_COMPAT } } : {}),
      models: list.map((m) => ({
        id: m.name,
        ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}),
        ...(m.maxOutputTokens ? { maxTokens: m.maxOutputTokens } : {}),
        ...dshAbilities(m, api),
      })),
    };
  }
  if (Object.keys(providers).length === 0) return null;
  const entries = [{ id: 'llm-pi-ai', config: { providers } }];
  return `${JSON.stringify(entries, null, 2)}\n`;
}

/** dsh's levels for a model that thinks with none ticked: the rows its own Settings start with. */
const DSH_DEFAULT_LEVELS = ['low', 'medium', 'high'] as const;
/** The levels dsh takes on Google's own protocol: each under its own name, and no Off (dsh's providers guide). */
const DSH_GOOGLE_LEVELS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh']);

/**
 * What the user said a model can do (Settings → Models), in dsh's own model fields for its pi-ai providers (dsh's
 * providers guide, "Image input" and "Reasoning effort"; local-model recovery, plan PR 5): `input`, and
 * `reasoningEfforts`, each offered level with the value sent for it. Not set says nothing, so dsh does as before (a
 * hand-declared model: text only, no levels). Thinks No is `false`. Off sends `none`, as for Pi (PI_OFF_EFFORT): dsh
 * sends nothing for an empty Off on this protocol. dsh needs a level besides Off: a model with only Off ticked gets no
 * levels, which dsh treats as not thinking.
 */
export function dshAbilities(
  m: Pick<ModelLimits, 'thinks' | 'thinkingLevels' | 'seesImages'>,
  api: 'google-generative-ai' | 'openai-completions',
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (m.thinks === false) out.reasoningEfforts = false;
  if (m.thinks) {
    let levels: string[] = m.thinkingLevels?.length
      ? [...m.thinkingLevels]
      : [...DSH_DEFAULT_LEVELS];
    if (api === 'google-generative-ai') levels = levels.filter((l) => DSH_GOOGLE_LEVELS.has(l));
    if (levels.some((l) => l !== 'off'))
      out.reasoningEfforts = Object.fromEntries(
        levels.map((l) => [l, l === 'off' ? PI_OFF_EFFORT : l]),
      );
  }
  if (m.seesImages !== undefined) out.input = m.seesImages ? ['text', 'image'] : ['text'];
  return out;
}

interface Running {
  processId: string;
  child: AgentProcess;
  authority: string;
  /** The page's path with dsh's launch token; known once dsh has printed it. */
  ready: Promise<string>;
  cwd: string;
  startedAt: string;
  ended: boolean;
  /** What dsh got from Sink at its start (its overlay): dsh reads it only then. */
  providersStamp: string;
  /** Ends dsh's model gateway pass: when dsh stops, its pass stops working. */
  revokePass: () => void;
}

/**
 * What dsh gets from Sink, as one value: dsh reads its overlay only when it starts. A provider's key isn't in it:
 * the gateway adds the key it has now to each call (M3).
 */
function dshProvidersStamp(overlay: string | null): string {
  return crypto
    .createHash('sha256')
    .update(overlay ?? '')
    .digest('hex');
}

export function createDshConnector(opts: DshOptions): DshConnector {
  const info = DEFAULT_HARNESS_COLORS.dsh;
  const port = opts.port ?? DSH_DEFAULT_PORT;
  const prefix = () => getHarnessInstallPrefix(opts.dataDir, opts.harnessesDir);
  const binary = () => path.join(prefix(), 'node_modules', '.bin', 'dsh');
  let running: Running | null = null;
  let programNews: ((news: ProgramNews) => void) | null = null;
  const setRunning = (proc: Running | null): void => {
    running = proc;
    programNews?.({ type: 'programs_changed' });
  };
  let starting: Promise<Running> | null = null;
  let lastUpdateCheck: { latestVersion: string | null; checkedAt: string | null } = {
    latestVersion: null,
    checkedAt: null,
  };

  // Only the copy Sink installed counts: a `dsh` elsewhere may be the other project.
  async function installedVersion(): Promise<string | null> {
    if (!(await firstRunnable([binary()]).catch(() => null))) return null;
    return installedPackageVersion(prefix(), DSH_PACKAGE);
  }

  /** The Node that dsh runs with: the Workspace's, found on dsh's own PATH. Null when there is none. */
  async function nodeVersion(): Promise<string | null> {
    try {
      const { stdout } = await runAgentProgram('node', ['--version'], {
        env: childEnv(),
        timeout: 6_000,
      });
      return stdout.trim().replace(/^v/, '') || null;
    } catch {
      return null;
    }
  }

  function childEnv(started?: {
    litellm: LiteLLMRuntimeConfig;
    pass: string;
  }): Record<string, string> {
    return buildAllowlistedHarnessEnv({
      prependPaths: [path.join(prefix(), 'node_modules', '.bin')],
      extra: started
        ? {
            ...passKeys(started.litellm.providers, PI_FORMATS, started.pass),
            DSH_HOME: getDshHomeDir(opts.dataDir),
          }
        : {},
    });
  }

  async function latestVersion(): Promise<string | null> {
    try {
      const res = await fetch(`https://registry.npmjs.org/${DSH_PACKAGE}/latest`, {
        signal: AbortSignal.timeout(6_000),
        headers: { accept: 'application/json' },
      });
      const body = res.ok ? ((await res.json()) as { version?: string }) : {};
      return typeof body.version === 'string' ? body.version : null;
    } catch {
      return null;
    }
  }

  async function npm(remove: boolean, verb: string): Promise<HarnessUpdateResult> {
    const previousVersion = await installedVersion();
    try {
      await prepareHarnessFolder(prefix());
      const { stdout, stderr } = remove
        ? await npmUninstall(prefix(), [DSH_PACKAGE], { env: childEnv() })
        : await npmInstallLatest(prefix(), [DSH_PACKAGE], { env: childEnv() });
      const version = await installedVersion();
      return {
        ok: true,
        previousVersion,
        newVersion: version,
        version,
        message: `${verb} dsh${version ? ` ${version}` : ''}`,
        output: `${stdout}\n${stderr}`.trim(),
      };
    } catch (err) {
      return {
        ok: false,
        previousVersion,
        newVersion: previousVersion,
        version: previousVersion,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async function start(authority: string): Promise<Running> {
    if (!(await installedVersion())) throw new Error('dsh is not installed.');
    const litellm = opts.litellm();
    const home = getDshHomeDir(opts.dataDir);
    const place = settingsFolderOf(home);
    await ensureHarnessSettingsFolder(place);
    const { client } = await workspaceHost();
    await client.mkdir({ path: home, recursive: true, within: place.within });
    // dsh's launcher needs the profile named before its other launcher flags
    // (`dsh --patch x web` fails with "--profile <name> is required").
    const args: string[] = ['--profile', 'web'];
    const overlay = buildDshOverlay(litellm, await litellm.gateway.address());
    if (overlay) {
      // A file of Sink's own, added to Sink's own folder for generated files, next to dsh's and never inside it
      // (sink-place.ts; GPT's fourth M3 re-check). Named after its content and never changed or removed.
      const overlayFile = await addSinkFile(
        opts.dataDir,
        getSinkGeneratedDir(opts.dataDir),
        'providers-overlay',
        '.yaml',
        overlay,
      );
      args.push('--patch', overlayFile);
    }
    args.push('--no-open', '--host', '127.0.0.1', '--port', String(port));
    args.push('--trusted-host', authority);

    const pass = issueHarnessPass(litellm, 'dsh', PI_FORMATS);
    const git = await openGitFor(connector, (level, message, why) =>
      opts.onLog?.(level, message, why),
    );
    const passes = [pass, git].filter((p) => p !== null);
    const revokePasses = () => passes.forEach((p) => p.revoke());
    let child: AgentProcess;
    try {
      child = launchAgentProgram(binary(), args, {
        cwd: home,
        env: { ...childEnv({ litellm, pass: pass.pass }), ...git?.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        passes,
      });
    } catch (err) {
      revokePasses();
      throw err;
    }
    const proc: Running = {
      processId: crypto.randomUUID(),
      child,
      authority,
      cwd: home,
      startedAt: new Date().toISOString(),
      ended: false,
      ready: Promise.resolve(''),
      providersStamp: dshProvidersStamp(overlay),
      revokePass: revokePasses,
    };
    proc.ready = new Promise<string>((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error('dsh did not start its web UI in time.'));
      }, START_TIMEOUT_MS);
      timer.unref();
      child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
        if (output.length > 64 * 1024) return;
        output += chunk;
        const plain = withoutTerminalCodes(output);
        // The address is followed by something, so it's whole.
        const match = /https?:\/\/[^\s/]+(\/\S*)?(?=\s)/.exec(plain);
        if (!match) return;
        clearTimeout(timer);
        resolve(match[1] || '/');
      });
      let errors = '';
      child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
        errors = (errors + chunk).slice(-2000);
      });
      const ended = (why: string) => {
        clearTimeout(timer);
        proc.ended = true;
        proc.revokePass();
        if (running === proc) setRunning(null);
        const tail = errors.trim().split('\n').slice(-5).join('\n');
        reject(new Error(`dsh ${why}.${tail ? `\n${tail}` : ''}`));
      };
      child.on('error', (err) => ended(`could not be started: ${err.message}`));
      child.on('close', (code, signal) =>
        ended(`stopped (${child.lostReason ?? signal ?? `exit code ${code}`})`),
      );
    });
    proc.ready.catch(() => undefined);
    setRunning(proc);
    return proc;
  }

  async function stop(): Promise<void> {
    const proc = running;
    if (proc) setRunning(null);
    if (!proc || proc.ended) return;
    const closed = new Promise<void>((resolve) => proc.child.once('close', () => resolve()));
    proc.child.kill('SIGTERM');
    const killTimer = setTimeout(() => proc.child.kill('SIGKILL'), 3000);
    killTimer.unref();
    await closed;
    clearTimeout(killTimer);
  }

  const processes = (): RunningHarnessProcess[] =>
    running
      ? [
          {
            processId: running.processId,
            harnessId: 'dsh',
            projectPath: running.cwd,
            pid: running.child.pid,
            startedAt: running.startedAt,
            lastActivityAt: running.startedAt,
            // Only dsh's own page shows whether it works.
            working: false,
            activeSessionIds: [],
          },
        ]
      : [];

  const connector: DshConnector = {
    id: 'dsh',
    displayName: info.displayName,
    badge: info.badge,
    defaultColor: info.dark,

    async checkHealth(litellm, options) {
      const version = await installedVersion();
      const overlay = buildDshOverlay(litellm, await litellm.gateway.address());
      const node = version === null ? null : await nodeVersion();
      const now = new Date().toISOString();
      if (options?.checkUpdates === true) {
        lastUpdateCheck = { latestVersion: await latestVersion(), checkedAt: now };
      }
      const latest = lastUpdateCheck.latestVersion;
      const tooOld = version !== null && (node === null || compareSemver(node, '24.9.0') < 0);
      return {
        id: 'dsh',
        displayName: info.displayName,
        badge: info.badge,
        installed: version !== null,
        connectionState: version === null ? 'not_installed' : tooOld ? 'disconnected' : 'connected',
        statusLabel: version === null ? 'Not installed' : tooOld ? 'Disconnected' : 'Connected',
        disconnectReason:
          version !== null && tooOld
            ? `dsh needs Node 24.9 or newer; ${node ? `the Workspace has ${node}` : 'the Workspace has no Node'}.`
            : undefined,
        version,
        installSource: version === null ? null : 'Sink',
        canUninstall: version !== null,
        updateInfo: {
          currentVersion: version,
          latestVersion: latest,
          updateAvailable: Boolean(version && latest && compareSemver(latest, version) > 0),
          checkedAt: lastUpdateCheck.checkedAt,
          canUpdate: version !== null,
        },
        warnings: [
          ...(version !== null && overlay === null
            ? [
                {
                  id: 'dsh-no-models',
                  code: 'gateway_warning' as const,
                  title: 'No provider in Settings → Providers lists models for dsh',
                },
              ]
            : []),
          // dsh reads Sink's providers only when it starts; closing it could stop work only dsh knows about.
          ...(running && !running.ended && running.providersStamp !== dshProvidersStamp(overlay)
            ? [
                {
                  id: 'dsh-providers-changed',
                  code: 'gateway_warning' as const,
                  title:
                    'Providers changed since dsh started. Close dsh here and open it again to use them.',
                },
              ]
            : []),
        ],
        capabilities: Object.fromEntries(
          CAPABILITY_METADATA.map(({ key }) => [key, 'unknown']),
        ) as Record<HarnessCapabilityKey, CapabilityState>,
        runningProcesses: processes(),
        lastCheckedAt: now,
      };
    },

    updateHarness: () => npm(false, 'Updated'),
    installHarness: () => npm(false, 'Installed'),
    async uninstallHarness() {
      await stop();
      return npm(true, 'Deleted');
    },

    // dsh's sessions live in its own page.
    async listSessions() {
      return [];
    },
    async loadSessionTranscript() {
      return { turns: [] };
    },
    async sendTurn() {
      throw new Error('dsh is used in its own page.');
    },
    async interruptTurn() {},

    async openWebUi(authority) {
      // A second address would need a restart, which could stop work only dsh knows about.
      if (running && running.authority !== authority) {
        throw new Error(
          `dsh already runs for ${running.authority}. Close it in Settings → Harnesses to open it here.`,
        );
      }
      let proc = running;
      if (!proc) {
        // One start at a time: a second open while dsh starts waits for the same one.
        starting ??= start(authority).finally(() => {
          starting = null;
        });
        proc = await starting;
      }
      if (proc.authority !== authority) {
        throw new Error(
          `dsh already runs for ${proc.authority}. Close it in Settings → Harnesses to open it here.`,
        );
      }
      return proc.ready;
    },
    webUiPort: () => (running ? port : null),

    listRunningProcesses: processes,
    listenProgramNews(listener) {
      programNews = listener;
    },
    async closeProcess(processId) {
      if (running?.processId === processId) await stop();
    },
    closeAllProcesses: stop,
    // Whether dsh is idle can't be known, so it isn't closed by itself.
    async reapIdle() {
      return [];
    },
  };
  return connector;
}
