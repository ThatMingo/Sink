// Sink's HarnessConnector for Codex: the parts the rest of Sink calls (health, turns, sessions, install).
import path from 'node:path';
import {
  type ApprovalMode,
  type Attachment,
  DEFAULT_HARNESS_COLORS,
  type HarnessCapabilitiesCache,
  type HarnessStatus,
  type HarnessWarning,
  signInModelName,
} from '@sink/shared';
import { readHarnessConfigFile, settingsFolderOf } from '../../agents/config-files.js';
import {
  anyInWorkspace,
  prepareHarnessFolder,
  removeFromHarnessFolder,
} from '../../agents/harness-folder.js';
import { npmInstallLatest, npmUninstall } from '../../agents/install.js';
import { compareSemver } from '../../semver.js';
import { workspaceHost } from '../../workspace/host.js';
import {
  activeCodexTurnId,
  buildCodexUserInputs,
  codexTitleFromUserText,
  isCodexSubagent,
  mapCodexThreadToTranscript,
  safeCodexSessionName,
} from '../codex-mapper.js';
import {
  CodexRpcClient,
  type CodexThread,
  type CodexTurn,
  getCodexHomeDir,
  getHarnessInstallPrefix,
  loadCodexNativeModels,
  resetCodexBaseInstructionsCache,
  resolveCodexBinary,
} from '../codex-rpc.js';
import { pictureFile, picturesInChat } from '../step-pictures.js';
import type {
  DiscoveredExternalSession,
  HarnessConnector,
  HarnessUpdateResult,
  HealthCheckOptions,
  LiteLLMRuntimeConfig,
  LoadedSessionTranscript,
  PlanLimitsAnswer,
  SendTurnContext,
  TokenSourceRef,
} from '../types.js';
import { ChatStillNeededError } from '../types.js';
import {
  type ActiveTurnState,
  type CodexProcessEntry,
  buildCodexSandboxPolicy,
  CODEX_CAPABILITIES,
  CODEX_CAPABILITY_NOTES,
  resolveAskApprovalPolicy,
  resolveCodexSandboxMode,
  CODEX_FREEDOM,
} from './types.js';
import type { CodexRuntime } from './runtime.js';
import { handOffAttachment } from '../../agents/handoff.js';
import {
  hasUsableProvider,
  noModelChosen,
  noModelsYet,
  providerName,
  goneProviderError,
  oldModelNameError,
  providerOfModel,
} from '../harness-providers.js';
import { codexSandboxStarts, resetCodexSandboxCheck } from './sandbox.js';
import { createCodexSignIn } from './sign-in.js';
import { exportCodexChat } from './export-chat.js';
import { forkCodexChat } from './fork-chat.js';
import { importCodexChats } from './import-chats.js';
import { scanCodexSessionsOnDisk } from './session-files.js';
import { closeThreadPasses, CODEX_SIGN_IN_PROVIDER, openCodexThread } from './threads.js';
import { isNoPlanError, readCodexRateLimits } from './rate-limits.js';

/** How long the Usage Panel waits for Codex to say where its plan stands. */
const PLAN_LIMITS_WAIT_MS = 10_000;

/** The first line older Sinks wrote at the top of Codex's settings file, when they wrote the whole file. */
const OLD_SINK_HEADER = '# Managed by Sink Web';

/**
 * A note for Codex's card when its settings file still starts the way older Sinks wrote it (GPT's second M3 re-check).
 * Sink no longer writes the file and never removes anything from it: the owner decides. It says "may", since nothing
 * proves who wrote what is in it now.
 */
async function oldSinkSettingsNote(codexHome: string): Promise<HarnessWarning | null> {
  const file = path.join(codexHome, 'config.toml');
  const text = await readHarnessConfigFile(file, settingsFolderOf(codexHome)).catch(() => null);
  if (!text?.startsWith(OLD_SINK_HEADER)) return null;
  return {
    id: 'codex-old-settings',
    code: 'custom',
    title: 'Codex settings an older Sink may have written',
    detail: `Codex's settings file (${file}) starts with "${OLD_SINK_HEADER}": an older Sink may have written settings there. Sink no longer writes or changes that file: it gives its own settings each time it starts Codex, and those win over the file's. Settings there that you don't use can be deleted by hand; anything you add there stays.`,
  };
}

export function createCodexConnectorObject(codex: CodexRuntime): HarnessConnector {
  const { opts, log, processesByKey, processesById, sessionOverrides } = codex;

  const connector: HarnessConnector = {
    signIn: createCodexSignIn(codex),
    id: 'codex',
    displayName: DEFAULT_HARNESS_COLORS.codex.displayName,
    badge: DEFAULT_HARNESS_COLORS.codex.badge,
    defaultColor: DEFAULT_HARNESS_COLORS.codex.dark,

    async checkHealth(
      litellmConfig: LiteLLMRuntimeConfig,
      options?: HealthCheckOptions,
    ): Promise<HarnessStatus> {
      const dataDir = options?.dataDir ?? opts.dataDir;
      const harnessesDir = options?.harnessesDir ?? opts.harnessesDir;
      const nowIso = new Date().toISOString();
      const resolvedBin = await resolveCodexBinary(dataDir, harnessesDir);

      if (!resolvedBin) {
        return {
          id: 'codex',
          displayName: DEFAULT_HARNESS_COLORS.codex.displayName,
          badge: DEFAULT_HARNESS_COLORS.codex.badge,
          installed: false,
          connectionState: 'not_installed',
          statusLabel: 'Not installed',
          disconnectReason: 'Codex CLI (`codex`) was not found on PATH or in Sink harnesses.',
          version: null,
          installSource: null,
          canUninstall: false,
          updateInfo: {
            currentVersion: null,
            latestVersion: null,
            updateAvailable: false,
            checkedAt: null,
            canUpdate: true,
          },
          warnings: [],
          capabilities: { ...CODEX_CAPABILITIES },
          capabilityNotes: { ...CODEX_CAPABILITY_NOTES },
          runningProcesses: codex.listRunningProcesses(),
          lastCheckedAt: nowIso,
        };
      }

      const version = await codex.runCodexVersion(resolvedBin.binPath);
      // Its own sign-in, or a provider with the Responses API (review B, finding 14).
      const connected =
        Boolean(litellmConfig.signIns?.includes('codex')) ||
        hasUsableProvider(litellmConfig.providers, 'openai', true);
      const nothing = connected ? null : noModelsYet('Codex', 'openai', true);

      if (options?.checkUpdates === true) {
        const latest = await codex.fetchLatestNpmCodexVersion();
        codex.lastUpdateCheck = {
          latestVersion: latest,
          checkedAt: nowIso,
        };
      }

      const updateAvailable =
        Boolean(version && codex.lastUpdateCheck.latestVersion) &&
        compareSemver(codex.lastUpdateCheck.latestVersion!, version!) > 0;
      const oldSettings = await oldSinkSettingsNote(getCodexHomeDir(dataDir));

      return {
        id: 'codex',
        displayName: DEFAULT_HARNESS_COLORS.codex.displayName,
        badge: DEFAULT_HARNESS_COLORS.codex.badge,
        installed: true,
        connectionState: connected ? 'connected' : 'disconnected',
        statusLabel: nothing?.statusLabel ?? 'Connected',
        disconnectReason: nothing?.disconnectReason,
        modelsFrom: nothing?.modelsFrom,
        requiresLogin: false,
        version,
        installSource: resolvedBin.installSource,
        canUninstall: resolvedBin.managedBySink,
        uninstallDisabledReason: resolvedBin.managedBySink
          ? undefined
          : `Installed outside Sink (${resolvedBin.installSource}); remove it manually on the host.`,
        updateInfo: {
          currentVersion: version,
          latestVersion: codex.lastUpdateCheck.latestVersion,
          updateAvailable,
          checkedAt: codex.lastUpdateCheck.checkedAt,
          canUpdate: true,
        },
        warnings: [
          ...(oldSettings ? [oldSettings] : []),
          ...(codex.nativeModelsError && litellmConfig.signIns?.includes('codex')
            ? [
                {
                  id: 'codex-own-models',
                  code: 'custom' as const,
                  title: "Couldn't read Codex's own model list",
                  detail: codex.nativeModelsError,
                },
              ]
            : []),
        ],
        capabilities: { ...CODEX_CAPABILITIES },
        capabilityNotes: { ...CODEX_CAPABILITY_NOTES },
        runningProcesses: codex.listRunningProcesses(),
        lastCheckedAt: nowIso,
      };
    },

    async getCapabilities(litellmConfig: LiteLLMRuntimeConfig): Promise<HarnessCapabilitiesCache> {
      const resolvedBin = await resolveCodexBinary(opts.dataDir, opts.harnessesDir);
      codex.sandboxStarts = await codexSandboxStarts(resolvedBin?.binPath, opts.dataDir, log);
      if (litellmConfig.signIns?.includes('codex')) {
        const own = await loadCodexNativeModels(
          resolvedBin?.binPath,
          opts.dataDir,
          opts.harnessesDir,
        );
        // Codex's own words when it couldn't give its list: shown on its card (owner rule: the real error).
        codex.nativeModelsError = 'error' in own ? own.error : null;
        if ('models' in own) codex.nativeModels = own.models;
      } else codex.nativeModelsError = null;
      return codex.buildCapabilitiesSnapshot(litellmConfig);
    },

    async installHarness(options?: {
      dataDir?: string;
      harnessesDir?: string;
    }): Promise<HarnessUpdateResult> {
      const dataDir = options?.dataDir ?? opts.dataDir;
      const harnessesDir = options?.harnessesDir ?? opts.harnessesDir;
      const beforeBin = await resolveCodexBinary(dataDir, harnessesDir);
      const previousVersion = beforeBin ? await codex.runCodexVersion(beforeBin.binPath) : null;
      const prefix = getHarnessInstallPrefix(dataDir, harnessesDir);

      try {
        await prepareHarnessFolder(prefix);
        const { stdout, stderr } = await npmInstallLatest(prefix, ['@openai/codex']);

        resetCodexBaseInstructionsCache();
        resetCodexSandboxCheck();
        const afterBin = await resolveCodexBinary(dataDir, harnessesDir);
        const newVersion = afterBin ? await codex.runCodexVersion(afterBin.binPath) : null;

        for (const entry of [...processesById.values()]) {
          if (entry.activeTurnsByThread.size === 0) {
            await connector.closeProcess(entry.processId);
          }
        }

        return {
          ok: true,
          previousVersion,
          newVersion,
          version: newVersion,
          message: newVersion ? `Installed Codex ${newVersion}` : 'Installed Codex',
          output: `${stdout}\n${stderr}`.trim(),
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          previousVersion,
          newVersion: previousVersion,
          version: previousVersion,
          error: msg,
        };
      }
    },

    async uninstallHarness(options?: {
      dataDir?: string;
      harnessesDir?: string;
    }): Promise<HarnessUpdateResult> {
      const dataDir = options?.dataDir ?? opts.dataDir;
      const harnessesDir = options?.harnessesDir ?? opts.harnessesDir;
      const beforeBin = await resolveCodexBinary(dataDir, harnessesDir);
      const previousVersion = beforeBin ? await codex.runCodexVersion(beforeBin.binPath) : null;
      const prefix = getHarnessInstallPrefix(dataDir, harnessesDir);

      // Refuse while any Codex turn is actively running
      for (const entry of processesById.values()) {
        if (entry.activeTurnsByThread.size > 0) {
          return {
            ok: false,
            previousVersion,
            newVersion: previousVersion,
            version: previousVersion,
            error: 'Cannot delete Codex while a session is actively working.',
          };
        }
      }

      const managedPaths = [
        path.join(prefix, 'node_modules', '@openai', 'codex'),
        path.join(prefix, 'node_modules', '.bin', 'codex'),
        path.join(prefix, 'bin', 'codex'),
      ];
      const hasManagedInstall = await anyInWorkspace(managedPaths);

      if (!hasManagedInstall) {
        if (beforeBin) {
          return {
            ok: false,
            previousVersion,
            newVersion: previousVersion,
            version: previousVersion,
            error: `Codex was installed outside Sink (${beforeBin.installSource}: ${beforeBin.binPath}) and cannot be deleted from Sink.`,
          };
        }
        return {
          ok: true,
          previousVersion: null,
          newVersion: null,
          version: null,
          message: 'Codex is not installed.',
        };
      }

      try {
        await connector.closeAllProcesses();
        let output = '';
        try {
          const { stdout, stderr } = await npmUninstall(prefix, ['@openai/codex']);
          output = `${stdout}\n${stderr}`.trim();
        } catch (err) {
          log('warn', `npm uninstall @openai/codex reported warning: ${String(err)}`);
        }

        // Ensure managed package/shims in prefix are removed cleanly
        await removeFromHarnessFolder(prefix, managedPaths);

        codex.cachedSkills = [];
        resetCodexBaseInstructionsCache();
        resetCodexSandboxCheck();

        const afterBin = await resolveCodexBinary(dataDir, harnessesDir);
        const newVersion = afterBin ? await codex.runCodexVersion(afterBin.binPath) : null;

        return {
          ok: true,
          previousVersion,
          newVersion,
          version: newVersion,
          message: afterBin
            ? `Removed Sink-managed Codex (host ${afterBin.installSource} binary remains available).`
            : 'Deleted Codex from Sink harnesses.',
          output,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          previousVersion,
          newVersion: previousVersion,
          version: previousVersion,
          error: msg,
        };
      }
    },

    async updateHarness(options?: {
      dataDir?: string;
      harnessesDir?: string;
    }): Promise<HarnessUpdateResult> {
      const dataDir = options?.dataDir ?? opts.dataDir;
      const harnessesDir = options?.harnessesDir ?? opts.harnessesDir;
      const beforeBin = await resolveCodexBinary(dataDir, harnessesDir);
      const previousVersion = beforeBin ? await codex.runCodexVersion(beforeBin.binPath) : null;
      const prefix = getHarnessInstallPrefix(dataDir, harnessesDir);

      try {
        await prepareHarnessFolder(prefix);
        const { stdout, stderr } = await npmInstallLatest(prefix, ['@openai/codex']);

        resetCodexBaseInstructionsCache();
        resetCodexSandboxCheck();
        const afterBin = await resolveCodexBinary(dataDir, harnessesDir);
        const newVersion = afterBin ? await codex.runCodexVersion(afterBin.binPath) : null;

        // Close idle processes so next turn starts on the newly updated binary
        for (const entry of [...processesById.values()]) {
          if (entry.activeTurnsByThread.size === 0) {
            await connector.closeProcess(entry.processId);
          }
        }

        return {
          ok: true,
          previousVersion,
          newVersion,
          version: newVersion,
          message: newVersion ? `Updated Codex to ${newVersion}` : 'Updated Codex',
          output: `${stdout}\n${stderr}`.trim(),
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          previousVersion,
          newVersion: previousVersion,
          version: previousVersion,
          error: msg,
        };
      }
    },

    async listSessions(
      projectPath: string,
      options?: { dataDir?: string },
    ): Promise<DiscoveredExternalSession[]> {
      const dataDir = options?.dataDir ?? opts.dataDir;
      const resolvedProject = path.resolve(projectPath);

      const mapThreads = async (
        client: CodexRpcClient,
        threads: CodexThread[],
      ): Promise<DiscoveredExternalSession[]> =>
        Promise.all(
          threads.map(async (t) => {
            const isSubagent = isCodexSubagent(t);
            let activeExternalTurnId: string | undefined;
            if (!isSubagent && t.status?.type === 'active') {
              try {
                const res = await client.request<{ thread: CodexThread }>(
                  'thread/read',
                  { threadId: t.id, includeTurns: true },
                  15_000,
                );
                activeExternalTurnId = activeCodexTurnId(res.thread);
              } catch {
                // An active status without a verified in-progress turn does not block the Composer.
              }
            }
            return {
              externalSessionId: t.id,
              externalSessionPath: t.path ?? null,
              title: safeCodexSessionName(t.name) || codexTitleFromUserText(t.preview),
              isSubagent,
              createdAt: new Date(
                t.createdAt > 1e12 ? t.createdAt : t.createdAt * 1000,
              ).toISOString(),
              lastActivityAt: new Date(
                t.updatedAt > 1e12 ? t.updatedAt : t.updatedAt * 1000,
              ).toISOString(),
              workingOutsideSink: Boolean(activeExternalTurnId),
              activeExternalTurnId,
              worktreeBranch: t.gitInfo?.branch ?? null,
              raw: t,
            };
          }),
        );

      // Include child sources so discovery can flag a child already cached in Sink.
      const sourceKinds = [
        'cli',
        'vscode',
        'exec',
        'appServer',
        'subAgent',
        'subAgentReview',
        'subAgentCompact',
        'subAgentThreadSpawn',
        'subAgentOther',
        'unknown',
      ];

      // Without this Codex names only the chats on its own default provider, never one on a model from Settings →
      // Providers (tried with 0.180.0).
      const everyProvider: string[] = [];

      // 1. If a Codex app-server process is already running, query thread/list directly.
      const aliveClient = codex.findAnyAliveClient();
      if (aliveClient) {
        try {
          const res = await aliveClient.request<{ data?: CodexThread[] }>(
            'thread/list',
            {
              cwd: resolvedProject,
              modelProviders: everyProvider,
              sourceKinds,
              limit: 100,
              sortKey: 'updated_at',
              sortDirection: 'desc',
              archived: false,
            },
            15_000,
          );
          return await mapThreads(aliveClient, res?.data ?? []);
        } catch (err) {
          log(
            'warn',
            `Codex thread/list failed on live client, falling back to disk scan: ${String(err)}`,
          );
        }
      }

      // 2. Otherwise scan $CODEX_HOME/sessions on disk without spawning a long-lived process.
      const codexHome = getCodexHomeDir(dataDir);
      const diskSessions = await scanCodexSessionsOnDisk(codexHome, resolvedProject);
      if (diskSessions.length > 0) {
        return diskSessions;
      }

      // 3. If state DB exists on disk (threads stored without matching rollout scan), do one-shot query.
      let hasStateDb: boolean;
      try {
        const { client } = await workspaceHost();
        const { entries } = await client.list(codexHome);
        hasStateDb = entries.some((e) => e.name.startsWith('state') && e.name.endsWith('.sqlite'));
      } catch {
        return [];
      }

      if (!hasStateDb) {
        return [];
      }

      try {
        return await codex.withOneShotClient(resolvedProject, dataDir, async (client) => {
          const res = await client.request<{ data?: CodexThread[] }>(
            'thread/list',
            {
              cwd: resolvedProject,
              modelProviders: everyProvider,
              sourceKinds,
              limit: 100,
              sortKey: 'updated_at',
              sortDirection: 'desc',
              archived: false,
            },
            15_000,
          );
          return await mapThreads(client, res?.data ?? []);
        });
      } catch (err) {
        log('warn', `Codex one-shot thread/list failed: ${String(err)}`);
        return [];
      }
    },

    async loadSessionTranscript(
      projectPath: string,
      externalSessionId: string,
      options?: { dataDir?: string; externalSessionPath?: string | null },
    ): Promise<LoadedSessionTranscript> {
      const dataDir = options?.dataDir ?? opts.dataDir;
      const resolvedProject = path.resolve(projectPath);

      const readViaClient = async (client: CodexRpcClient): Promise<LoadedSessionTranscript> => {
        try {
          const res = await client.request<{ thread?: CodexThread }>(
            'thread/read',
            { threadId: externalSessionId, includeTurns: true },
            20_000,
          );
          if (!res?.thread) {
            return { turns: [] };
          }
          return mapCodexThreadToTranscript(res.thread, externalSessionId);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('not materialized yet')) {
            const res = await client.request<{ thread?: CodexThread }>(
              'thread/read',
              { threadId: externalSessionId, includeTurns: false },
              15_000,
            );
            return res?.thread
              ? mapCodexThreadToTranscript(res.thread, externalSessionId)
              : { turns: [] };
          }
          throw err;
        }
      };

      const aliveClient = codex.findAnyAliveClient();
      if (aliveClient) {
        try {
          return await readViaClient(aliveClient);
        } catch (err) {
          log('warn', `Codex thread/read failed on live client: ${String(err)}`);
        }
      }

      return codex.withOneShotClient(resolvedProject, dataDir, readViaClient);
    },

    async deleteSession(
      projectPath: string,
      externalSessionId: string,
      options?: { dataDir?: string; externalSessionPath?: string | null },
    ): Promise<void> {
      const dataDir = options?.dataDir ?? opts.dataDir;
      const resolvedProject = path.resolve(projectPath);

      const deleteViaClient = async (client: CodexRpcClient): Promise<void> => {
        // SINK-20: Delete never quietly becomes archive. A failure is shown to the user.
        await client
          .request('thread/delete', { threadId: externalSessionId }, 15_000)
          .catch((err: Error) => {
            // Codex 0.180.0's words: a forked chat reads its first part from the chat it was forked from.
            if (!/forked history still references it/i.test(err.message)) throw err;
            throw new ChatStillNeededError(
              'a chat that was forked from it still needs it. Delete that chat first.',
            );
          });
      };

      const aliveClient = codex.findAnyAliveClient();
      if (aliveClient) {
        await deleteViaClient(aliveClient);
        for (const entry of processesById.values()) {
          entry.loadedThreads.delete(externalSessionId);
          closeThreadPasses(entry, externalSessionId);
        }
        return;
      }

      await codex.withOneShotClient(resolvedProject, dataDir, deleteViaClient);
    },

    exportChat(_projectPath, threadId) {
      return exportCodexChat(getCodexHomeDir(opts.dataDir), threadId);
    },

    async stepPictures(_projectPath, threadId, step) {
      const id = step.toolCallId ?? step.id;
      // A subagent's work is in a chat of its own.
      for (const chat of new Set([threadId, step.subagentId ?? threadId])) {
        const files = await exportCodexChat(getCodexHomeDir(opts.dataDir), chat);
        const found = await picturesInChat(files, id, ({ payload }) => {
          const item = payload as Record<string, unknown> | undefined;
          return /_call_output$/.test(String(item?.type)) && item?.call_id === id
            ? item.output
            : null;
        });
        if (found.length > 0) return found;
      }
      const named = (step.input as { path?: unknown } | null | undefined)?.path;
      const isPicture = step.toolName === 'imageView' || step.toolName === 'imageGeneration';
      return isPicture && typeof named === 'string' ? pictureFile(named) : [];
    },

    async importChats(projectPath, files) {
      const { dataDir } = opts;
      const cwd = path.resolve(projectPath);
      const bin = await resolveCodexBinary(dataDir, opts.harnessesDir);
      const litellm = opts.litellm();
      const model = codex.resolveDefaultCodexModel(litellm);
      return importCodexChats({
        codexHome: getCodexHomeDir(dataDir),
        installedVersion: bin ? await codex.runCodexVersion(bin.binPath) : null,
        projectPath: cwd,
        files,
        // Without a model yet: Codex's built-in provider, which every Codex knows.
        route: model
          ? codexModelRoute(litellm, model)
          : { provider: CODEX_SIGN_IN_PROVIDER, model: null },
        // A Codex of its own: a running one would hold on to the new chats.
        withCodex: (use) => codex.withOneShotClient(cwd, dataDir, use),
      });
    },

    // async: a model whose login or provider is gone is a refusal like any other, not a throw in the face of the caller.
    async forkChat(projectPath, threadId, { last }, { model }) {
      const cwd = path.resolve(projectPath);
      return forkCodexChat({
        cwd,
        threadId,
        lastTurnId: last,
        route: model ? codexModelRoute(opts.litellm(), model) : null,
        // A Codex of its own: a running one would hold on to the new chat, without the chat's own tools.
        withCodex: (use, onNotification) =>
          codex.withOneShotClient(cwd, opts.dataDir, use, onNotification),
      });
    },

    async sendTurn(ctx: SendTurnContext): Promise<void> {
      const dataDir = ctx.dataDir || opts.dataDir;
      const overrides = sessionOverrides.get(ctx.sessionId);

      const explicitModel =
        (ctx.model && ctx.model.trim()) || overrides?.model?.trim() || undefined;
      const effectiveModel = explicitModel ?? codex.resolveDefaultCodexModel(ctx.litellm);
      // Going public, step 7b: a model from Settings → Providers is `sink-<id>/<model>`; the thread names the provider
      // and Codex gets the model's own name.
      const route = codexModelRoute(ctx.litellm, effectiveModel);
      // null is an answer: this turn has no level (sessions/helpers.ts, effortForTurn).
      const effectiveEffort = (ctx.effort === undefined ? overrides?.effort : ctx.effort) ?? null;
      const effectiveApprovalMode = ctx.approvalMode ?? overrides?.approvalMode ?? 'ask';
      const mergedPermissionModes = {
        ...(overrides?.permissionModes ?? {}),
        ...(ctx.permissionModes ?? {}),
      };
      const mergedExtraControls = {
        ...(overrides?.extraControlValues ?? {}),
        ...(ctx.extraControlValues ?? {}),
      };
      // When Codex asks, and who answers: the user, never Codex's own AI reviewer, which Codex 0.180.0 made its default
      // for OpenAI's models. Said with every request, because a saved chat keeps the answer it had.
      const approvals = {
        approvalPolicy: resolveAskApprovalPolicy(
          effectiveApprovalMode,
          mergedPermissionModes,
          mergedExtraControls,
          overrides,
        ),
        approvalsReviewer: 'user',
      };
      const sandboxStarts = await codexSandboxStarts(
        (await resolveCodexBinary(opts.dataDir, opts.harnessesDir))?.binPath,
        opts.dataDir,
        log,
      );
      codex.sandboxStarts = sandboxStarts;
      const sandboxMode = resolveCodexSandboxMode(
        mergedPermissionModes,
        mergedExtraControls,
        sandboxStarts,
      );
      const sandboxPolicy = buildCodexSandboxPolicy(sandboxMode);

      const emitEarlyInterrupted = (): void => {
        ctx.onEvent({
          type: 'completed',
          status: 'interrupted',
          answerText: '',
          modelUsed: effectiveModel,
          effortUsed: effectiveEffort,
        });
      };

      // SINK-74: Never spawn or dispatch turn/start if the turn was already cancelled.
      if (ctx.signal.aborted) {
        emitEarlyInterrupted();
        return;
      }

      let threadId = ctx.externalSessionId;
      let entry: CodexProcessEntry;
      let input: ReturnType<typeof buildCodexUserInputs>;
      // A Log in or Log out while the message was on its way (the awaits below) leaves this program on the login before:
      // checked again right before the message is handed over, and the work starts again on a program on the login
      // signed in now (GPT's fourth M3 re-check, high 4). The chat's thread is reopened there.
      for (let attempt = 1; ; attempt++) {
        entry = await codex.getOrSpawnProcess(
          ctx.projectPath,
          ctx.litellm,
          dataDir,
          effectiveModel,
          () => {
            ctx.onEvent({ type: 'cold_start', notice: 'Starting Codex…' });
          },
        );

        if (ctx.signal.aborted) {
          emitEarlyInterrupted();
          return;
        }

        // Query model/list and skills/list once per spawned process (non-fatal)
        if (!entry.capabilitiesFetched) {
          void codex.refreshCapabilitiesFromClient(entry, ctx.litellm).then((caps) => {
            ctx.onEvent({ type: 'capabilities', capabilities: caps });
          });
        }

        // Start or resume thread
        // PROVIDERS.md "Harnesses and providers": Codex uses one provider per chat, and refuses to reopen a chat under
        // another provider (checked with Codex 0.175.0). A chat moved to another provider continues as Codex's own copy
        // of it (a fork, history included) under the new provider; the old copy is archived so it doesn't show as a
        // second chat. The chat in Sink stays the same.
        if (threadId) {
          if (!entry.loadedThreads.has(threadId)) {
            // Reopened as it was saved: its answer says which provider it has.
            const resumeRes = await openCodexThread(
              entry,
              ctx,
              log,
              'thread/resume',
              {
                threadId,
                cwd: entry.projectPath,
                ...approvals,
                sandbox: sandboxMode,
              },
              route.provider,
            );
            threadId = resumeRes.thread.id;
            entry.loadedThreads.add(threadId);
            entry.threadProviders.set(threadId, resumeRes.modelProvider ?? 'litellm');
            ctx.onEvent({
              type: 'external_session_id',
              externalSessionId: threadId,
              externalSessionPath: resumeRes.thread.path ?? ctx.externalSessionPath ?? null,
            });
          }
          if ((entry.threadProviders.get(threadId) ?? 'litellm') !== route.provider) {
            const forkRes = await openCodexThread(
              entry,
              ctx,
              log,
              'thread/fork',
              {
                threadId,
                cwd: entry.projectPath,
                model: route.model,
                modelProvider: route.provider,
                ...approvals,
                sandbox: sandboxMode,
              },
              route.provider,
            );
            const oldThreadId = threadId;
            threadId = forkRes.thread.id;
            entry.loadedThreads.add(threadId);
            entry.threadProviders.set(threadId, route.provider);
            ctx.onEvent({
              type: 'external_session_id',
              externalSessionId: threadId,
              externalSessionPath: forkRes.thread.path ?? null,
            });
            await entry.client.request('thread/archive', { threadId: oldThreadId }, 15_000).then(
              () => {
                entry.loadedThreads.delete(oldThreadId);
                closeThreadPasses(entry, oldThreadId);
              },
              (err: unknown) =>
                log('warn', 'Could not archive the copy of a chat moved to another provider', {
                  threadId: oldThreadId,
                  error: err instanceof Error ? err.message : String(err),
                }),
            );
          }
        } else {
          const startRes = await openCodexThread(
            entry,
            ctx,
            log,
            'thread/start',
            {
              cwd: entry.projectPath,
              model: route.model,
              modelProvider: route.provider,
              ...approvals,
              sandbox: sandboxMode,
            },
            route.provider,
          );
          threadId = startRes.thread.id;
          entry.loadedThreads.add(threadId);
          entry.threadProviders.set(threadId, route.provider);
          ctx.onEvent({
            type: 'external_session_id',
            externalSessionId: threadId,
            externalSessionPath: startRes.thread.path ?? null,
          });
        }

        // SINK-74: Re-check abort signal after thread start/resume BEFORE dispatching turn/start!
        if (ctx.signal.aborted) {
          emitEarlyInterrupted();
          return;
        }

        // Register active turn BEFORE sending turn/start so no early streaming notifications are lost
        input = buildCodexUserInputs(
          ctx.text,
          await Promise.all(ctx.attachments.map((att) => handOffAttachment(ctx.dataDir, att))),
        );
        if (entry.signIn === codex.signIn) break;
        if (attempt >= 3)
          throw new Error(
            'The sign-in kept changing while this message was starting. Send it again.',
          );
        log(
          'info',
          'Codex login changed while a message was starting: handing it to a program on the current login',
        );
      }

      await new Promise<void>((resolveTurn, rejectTurn) => {
        const turnInitMs = Date.now();
        const turnState: ActiveTurnState = {
          ctx,
          threadId: threadId!,
          externalTurnId: null,
          modelUsed: effectiveModel,
          effortUsed: effectiveEffort,
          tokenSource: codexTokenSource(ctx.litellm, effectiveModel),
          turnStartedAtMs: turnInitMs,
          lastItemCompletedAtMs: turnInitMs,
          lastAgentMessageText: '',
          agentMessagesByItem: new Map(),
          openThinkingItems: new Map(),
          closedThinkingIds: new Set(),
          stepStartTimes: new Map(),
          commandOutputBuffers: new Map(),
          fileChangeDiffs: new Map(),
          emittedSubagentMessages: new Map(),
          pendingServerRequests: new Map(),
          settled: false,
          resolveTurn,
          rejectTurn,
        };

        const abortHandler = () => {
          if (turnState.settled || !entry.client.isAlive) return;
          if (turnState.externalTurnId) {
            void entry.client
              .request(
                'turn/interrupt',
                { threadId: turnState.threadId, turnId: turnState.externalTurnId },
                10_000,
              )
              .catch((err) => {
                log('warn', `Codex turn/interrupt failed on abort: ${String(err)}`);
              });
          }
        };
        turnState.abortHandler = abortHandler;
        ctx.signal.addEventListener('abort', abortHandler, { once: true });

        entry.activeTurnsByThread.set(threadId!, turnState);
        entry.activeTurnsBySession.set(ctx.sessionId, turnState);
        codex.holdChat(entry, ctx.sessionId);
        entry.lastActivityAt = new Date().toISOString();

        ctx.onEvent({ type: 'harness_ready' });
        void entry.client
          .request<{ turn: CodexTurn }>(
            'turn/start',
            {
              threadId,
              input,
              cwd: entry.projectPath,
              model: route.model,
              effort: effectiveEffort,
              summary: 'auto',
              ...approvals,
              sandboxPolicy,
            },
            30_000,
          )
          .then((res) => {
            if (res?.turn?.id && !turnState.externalTurnId) {
              turnState.externalTurnId = res.turn.id;
              ctx.onEvent({ type: 'external_turn_id', externalTurnId: res.turn.id });
            }
            if (ctx.signal.aborted && turnState.externalTurnId && !turnState.settled) {
              abortHandler();
            }
          })
          .catch((err) => {
            const error = err instanceof Error ? err : new Error(String(err));
            if (!turnState.settled) {
              codex.closeOpenThinkingItems(turnState);
              ctx.onEvent({ type: 'error', message: error.message, fatal: true });
              ctx.onEvent({
                type: 'completed',
                status: 'failed',
                answerText: turnState.lastAgentMessageText,
                modelUsed: turnState.modelUsed,
                effortUsed: turnState.effortUsed,
              });
              codex.finishTurn(entry, turnState);
            }
          });
      });
    },

    async steerTurn(
      sessionId: string,
      text: string,
      attachments: Attachment[] = [],
    ): Promise<boolean> {
      for (const entry of processesById.values()) {
        const turnState = entry.activeTurnsBySession.get(sessionId);
        if (!turnState || turnState.settled || !turnState.externalTurnId || !entry.client.isAlive) {
          continue;
        }
        try {
          await entry.client.request(
            'turn/steer',
            {
              threadId: turnState.threadId,
              expectedTurnId: turnState.externalTurnId,
              input: buildCodexUserInputs(
                text,
                await Promise.all(
                  attachments.map((att) => handOffAttachment(turnState.ctx.dataDir, att)),
                ),
              ),
            },
            15_000,
          );
          entry.lastActivityAt = new Date().toISOString();
          return true;
        } catch (err) {
          log('warn', `Codex turn/steer failed: ${String(err)}`);
          return false;
        }
      }
      return false;
    },

    async interruptTurn(sessionId: string): Promise<void> {
      for (const entry of processesById.values()) {
        const turnState = entry.activeTurnsBySession.get(sessionId);
        if (!turnState || turnState.settled || !entry.client.isAlive) continue;
        if (!turnState.externalTurnId) return;
        try {
          await entry.client.request(
            'turn/interrupt',
            {
              threadId: turnState.threadId,
              turnId: turnState.externalTurnId,
            },
            10_000,
          );
        } catch (err) {
          log('warn', `Codex turn/interrupt failed: ${String(err)}`);
        }
        return;
      }
    },

    async setModel(sessionId: string, model: string): Promise<void> {
      const prev = sessionOverrides.get(sessionId) ?? {};
      sessionOverrides.set(sessionId, { ...prev, model });
    },

    async setEffort(sessionId: string, effort: string): Promise<void> {
      const prev = sessionOverrides.get(sessionId) ?? {};
      sessionOverrides.set(sessionId, { ...prev, effort });
    },

    async setApprovalMode(sessionId: string, mode: ApprovalMode): Promise<void> {
      const prev = sessionOverrides.get(sessionId) ?? {};
      const prevExtras = { ...(prev.extraControlValues ?? {}) };
      if (mode === 'auto') {
        prevExtras.codexAskPolicy = 'never';
        sessionOverrides.set(sessionId, {
          ...prev,
          approvalMode: mode,
          extraControlValues: prevExtras,
          explicitAskPolicy: undefined,
          explicitAskAfterNever: false,
        });
      } else {
        const wasNever =
          prevExtras.codexAskPolicy === 'never' || prev.explicitAskPolicy === 'never';
        if (prevExtras.codexAskPolicy === 'never') {
          prevExtras.codexAskPolicy = 'on-request';
        }
        sessionOverrides.set(sessionId, {
          ...prev,
          approvalMode: mode,
          extraControlValues: prevExtras,
          explicitAskPolicy: undefined,
          explicitAskAfterNever: wasNever,
        });
      }
    },

    freedom: CODEX_FREEDOM,

    async setPermissionModes(sessionId: string, modes: Record<string, string>): Promise<void> {
      const prev = sessionOverrides.get(sessionId) ?? {};
      const mergedModes = {
        ...(prev.permissionModes ?? {}),
        ...modes,
      };
      const policy = mergedModes.codexAskPolicy;
      sessionOverrides.set(sessionId, {
        ...prev,
        permissionModes: mergedModes,
        ...(policy === 'never'
          ? { approvalMode: 'auto' as ApprovalMode, explicitAskPolicy: 'never' as const }
          : policy === 'on-request' || policy === 'untrusted'
            ? { approvalMode: 'ask' as ApprovalMode, explicitAskPolicy: policy }
            : {}),
      });
    },

    async setExtraControls(
      sessionId: string,
      values: Record<string, string | boolean>,
    ): Promise<void> {
      const prev = sessionOverrides.get(sessionId) ?? {};
      const mergedExtras = {
        ...(prev.extraControlValues ?? {}),
        ...values,
      };
      const policy = values.codexAskPolicy;
      if (policy === 'never') {
        sessionOverrides.set(sessionId, {
          ...prev,
          approvalMode: 'auto',
          extraControlValues: mergedExtras,
          explicitAskPolicy: 'never',
          explicitAskAfterNever: false,
        });
      } else if (policy === 'on-request' || policy === 'untrusted') {
        sessionOverrides.set(sessionId, {
          ...prev,
          approvalMode: 'ask',
          extraControlValues: mergedExtras,
          explicitAskPolicy: policy,
          explicitAskAfterNever: false,
        });
      } else {
        sessionOverrides.set(sessionId, {
          ...prev,
          extraControlValues: mergedExtras,
        });
      }
    },

    hasWarmProcess(projectPath: string, _sessionId?: string): boolean {
      const existing = processesByKey.get(path.resolve(projectPath));
      return Boolean(existing && existing.client.isAlive);
    },

    listRunningProcesses: codex.listRunningProcesses,

    async closeProcess(processId: string): Promise<void> {
      const entry = processesById.get(processId);
      if (!entry) return;
      processesById.delete(processId);
      if (processesByKey.get(entry.poolKey) === entry) processesByKey.delete(entry.poolKey);
      await entry.client.close();
    },

    /** Running turns end in the old program; every next turn starts in a new one. */
    retireProcesses(reason?: 'update' | 'login', login?: number): void {
      // Another login: programs started from now on are on it (each keeps the login it started on).
      if (reason === 'login') codex.signIn = login ?? codex.signIn + 1;
      processesByKey.clear();
    },

    listenProgramNews(listener) {
      codex.programNews = listener;
      processesById.onChange = listener;
    },

    async readPlanLimits(): Promise<PlanLimitsAnswer> {
      // Codex's account, asked of a program that already runs on the login signed in now; none is started for it.
      const programs = [...processesById.values()].filter(
        (e) => e.client.isAlive && e.signIn === codex.signIn,
      );
      if (!programs.length) return { none: 'no-chat' };
      let noPlan = 0;
      for (const entry of programs) {
        try {
          const answer = await entry.client.request(
            'account/rateLimits/read',
            { excludeResetCreditDetails: true },
            PLAN_LIMITS_WAIT_MS,
          );
          // A login that changed while it was asked: the answer is the last account's.
          if (entry.signIn !== codex.signIn) continue;
          const limits = readCodexRateLimits(answer);
          if (limits) return { limits };
        } catch (err) {
          if (isNoPlanError(err)) noPlan += 1;
          else log('warn', `Couldn't ask Codex where its plan's limits stand: ${String(err)}`);
        }
      }
      // Signed in with no ChatGPT plan (its chats use providers only): nothing to show, which is not a failure.
      return { none: noPlan === programs.length ? 'no-plan' : 'no-answer' };
    },

    async closeAllProcesses(): Promise<void> {
      const entries = [...processesById.values()];
      processesById.clear();
      processesByKey.clear();
      await Promise.allSettled(entries.map((entry) => entry.client.close()));
    },

    async reapIdle(idleMinutes: number): Promise<string[]> {
      if (idleMinutes <= 0) return [];
      const cutoffMs = Date.now() - idleMinutes * 60_000;
      const closedIds: string[] = [];

      for (const entry of [...processesById.values()]) {
        if (entry.activeTurnsByThread.size > 0) continue;
        const lastActiveMs = Date.parse(entry.lastActivityAt);
        if (Number.isFinite(lastActiveMs) && lastActiveMs <= cutoffMs) {
          await connector.closeProcess(entry.processId);
          closedIds.push(entry.processId);
        }
      }

      return closedIds;
    },
  };

  return connector;
}

/**
 * Whose tokens a turn on this model uses (the Usage Panel): Codex's own sign-in for its sign-in models, else the
 * Settings → Providers provider of the model; null when there is none (the turn then fails before it starts).
 */
export function codexTokenSource(
  litellm: LiteLLMRuntimeConfig,
  model: string | null,
): TokenSourceRef | null {
  if (signInModelName(model) !== null) return { kind: 'sign-in' };
  const found = model?.trim() ? providerOfModel(litellm, 'openai', model) : null;
  return found && found !== 'gone' ? { kind: 'provider', providerId: found.provider.id } : null;
}

/**
 * Which of Codex's providers a chat's model belongs to, and the model's own name (going public, step 7b). A
 * Settings → Providers model is `sink-<id>/<model>`; any other name is LiteLLM's. A provider removed since the model
 * was chosen fails the turn with a plain message instead of sending the model to another server.
 */
export function codexModelRoute(
  litellm: LiteLLMRuntimeConfig,
  model: string | null,
): { provider: string; model: string | null } {
  // Codex's own sign-in (step 9): its built-in `openai` provider, with the ChatGPT login.
  const own = signInModelName(model);
  if (own !== null) {
    if (!litellm.signIns?.includes('codex'))
      throw new Error(
        "Codex's own sign-in is off or signed out (Settings → Harnesses). Choose another model for this chat, or log in again.",
      );
    return { provider: CODEX_SIGN_IN_PROVIDER, model: own };
  }
  if (!model?.trim()) throw noModelChosen('Codex', 'openai', true, litellm.providers);
  const found = providerOfModel(litellm, 'openai', model);
  if (!found) throw oldModelNameError(model);
  if (found === 'gone') throw goneProviderError(model);
  return { provider: providerName(found.provider), model: found.model };
}
