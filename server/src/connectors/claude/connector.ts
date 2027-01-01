// Sink's HarnessConnector for Claude Code: the parts the rest of Sink calls (health, turns, sessions, install).
import path from 'node:path';
import {
  type ApprovalMode,
  type Attachment,
  type CapabilityState,
  DEFAULT_HARNESS_COLORS,
  type HarnessCapabilitiesCache,
  type HarnessCapabilityKey,
  type HarnessStatus,
  type HarnessWarning,
  type RunningHarnessProcess,
  signInModelId,
  signInModelName,
} from '@sink/shared';
import { picturesInChat } from '../step-pictures.js';
import type { ClaudeModelRoute } from './models.js';
import {
  anyInWorkspace,
  prepareHarnessFolder,
  removeFromHarnessFolder,
} from '../../agents/harness-folder.js';
import { npmInstallLatest, npmUninstall } from '../../agents/install.js';
import { compareSemver } from '../../semver.js';
import {
  buildTurnsFromClaudeMessages,
  type ClaudeEffortLevel,
  type ClaudeSdkModule,
  claudeSecrets,
  claudeTranscriptFromLines,
  redactSecrets,
} from '../claude-utils.js';
import { hasUsableProvider, noModelsYet } from '../harness-providers.js';
import type {
  DiscoveredExternalSession,
  HarnessConnector,
  HarnessHealth,
  HarnessUpdateResult,
  HealthCheckOptions,
  LiteLLMRuntimeConfig,
  LoadedSessionTranscript,
  PlanLimitsAnswer,
  SendTurnContext,
} from '../types.js';
import type { ClaudePermissionMode } from './sdk-types.js';
import {
  assertClaudePermissionModeAvailable,
  type SessionProcess,
  buildClaudeUserContent,
  CLI_PACKAGE_NAME,
  SDK_PACKAGE_NAME,
  VALID_EFFORT_LEVELS,
  CLAUDE_FREEDOM,
} from './types.js';
import type { ClaudeRuntime } from './runtime.js';
import { readClaudePlanUsage } from './rate-limits.js';
import { createClaudeSignIn } from './sign-in.js';
import { exportClaudeChat } from './export-chat.js';
import { forkClaudeChat } from './fork-chat.js';
import { importClaudeChats } from './import-chats.js';
import { ClaudeSdkMissingError } from './sdk-download.js';
import {
  claudeProjectsDir,
  claudeSessionFolders,
  createWorkspaceSessionStore,
} from './session-store.js';

/**
 * Earlier Installs and Updates also put the Claude Agent SDK library into the harness folder, and Sink loaded it from
 * there. Sink now uses only its own copy (docs/WORK/WALL-PLAN.md, step 1), so an old copy is removed on the next
 * Install or Update. Best effort: a copy left behind is never loaded.
 */
async function removeOldSdkCopy(harnessesDir: string): Promise<void> {
  const sdkPkgDir = path.join(harnessesDir, 'node_modules', '@anthropic-ai', 'claude-agent-sdk');
  if (!(await anyInWorkspace([sdkPkgDir]))) return;
  try {
    await npmUninstall(harnessesDir, [SDK_PACKAGE_NAME]);
  } catch {
    // Never loaded anyway; Delete removes it too.
  }
}

/** How long Sink waits for Claude Code to say where its plan's limits stand. */
const PLAN_USAGE_WAIT_MS = 10_000;

export function createClaudeConnectorObject(claude: ClaudeRuntime): HarnessConnector {
  const {
    opts,
    log,
    processesBySession,
    processesById,
    sessionModelOverrides,
    sessionEffortOverrides,
    sessionModeOverrides,
    sessionPermissionModes,
    sessionExtraControls,
  } = claude;

  // ==========================================================================
  // Public HarnessConnector Interface
  // ==========================================================================

  const signIn = createClaudeSignIn(claude);
  const sessionStore = createWorkspaceSessionStore(async () => (await claude.loadClaudeSdk()).mod, {
    onSkipped: (message) => log('error', message),
  });

  /** Claude Code's own model list, asked once while its sign-in is On and signed in. */
  async function loadSignInModels(litellm: LiteLLMRuntimeConfig, dataDir?: string): Promise<void> {
    if (!litellm.signIns?.includes('claude') || claude.signInModels.length > 0) return;
    try {
      claude.signInModels = await signIn.listSignInModels(dataDir ?? opts.dataDir);
    } catch (err) {
      log('warn', `Couldn't ask Claude Code for its own models: ${(err as Error).message}`);
    }
  }

  /** Where a chat's model goes. The full names come from Claude Code's list: asked first when they are needed. */
  async function routeOfChat(
    model: string | null,
    litellm: LiteLLMRuntimeConfig,
    dataDir?: string,
  ): Promise<ClaudeModelRoute> {
    const own = model ? signInModelName(model) : null;
    if (own !== null && claude.roleCanChange(own, litellm))
      await loadSignInModels(litellm, dataDir);
    return claude.chatModelRoute(model, litellm);
  }

  /** Whether a chat can have Auto: by its model, else the one its running program is on. */
  function autoSupportOf(sessionId: string, model?: string | null) {
    const running = processesBySession.get(sessionId);
    const id =
      model ||
      (running && !running.closed ? modelIdOf(running) : sessionModelOverrides.get(sessionId));
    const litellm = opts.litellm();
    return claude.autoSupport(id || claude.resolveDefaultClaudeModel(litellm), litellm);
  }

  /** The picker's name for the model a program is on. */
  function modelIdOf(proc: SessionProcess): string | null {
    const name = proc.currentModel;
    return name && (proc.anthropicRoutes[name] ? name : signInModelId(name));
  }

  /** The mode a running program gets: Default while its model can't have the chat's Auto. */
  function modeOn(proc: SessionProcess, mode: ClaudePermissionMode): ClaudePermissionMode {
    if (mode !== 'auto') return mode;
    return typeof claude.autoSupport(modelIdOf(proc), opts.litellm()) === 'string'
      ? 'default'
      : mode;
  }

  /**
   * After a running program got another model: Claude Code leaves Auto by itself for a model without it and doesn't go
   * back (checked with 2.1.357), so Sink says the mode for the new model. A refusal leaves it to the next message,
   * which starts Claude Code again with the right one.
   */
  async function followModelWithAuto(proc: SessionProcess): Promise<void> {
    const wanted = claude.resolvePermissionMode(
      proc.currentApprovalMode,
      sessionPermissionModes.get(proc.sessionId),
      sessionExtraControls.get(proc.sessionId),
    );
    if (wanted !== 'auto') return;
    await claude.applyPermissionModeToProcess(proc, modeOn(proc, wanted)).catch(() => undefined);
  }

  const connector: HarnessConnector = {
    signIn,
    id: 'claude',
    displayName: 'Claude Code',
    badge: 'CC',
    defaultColor: DEFAULT_HARNESS_COLORS.claude.dark,

    async checkHealth(
      litellmConfig: LiteLLMRuntimeConfig,
      options?: HealthCheckOptions,
    ): Promise<HarnessHealth> {
      const checkedAt = new Date().toISOString();
      const warnings: HarnessWarning[] = [];

      const cli = await claude.probeClaudeCli(options?.dataDir, options?.harnessesDir);

      let sdkLoaded = false;
      let sdkVersion: string | null = null;
      let sdkSource: string | null = null;
      let sdkError: string | null = null;
      let checkAgainMs: number | undefined;

      // Without Claude Code nothing of Anthropic's is needed, so nothing is downloaded.
      if (cli.found) {
        try {
          const sdk = await claude.loadClaudeSdk();
          sdkLoaded = true;
          sdkVersion = sdk.version;
          sdkSource = sdk.source;
        } catch (err) {
          sdkError = err instanceof Error ? err.message : String(err);
          if (err instanceof ClaudeSdkMissingError) checkAgainMs = err.checkAgainMs;
        }
      }

      // Strictly require the `claude` CLI binary (do NOT treat workspace SDK alone as installed!)
      const installed = cli.found;
      const effectiveVersion = installed ? cli.version || sdkVersion : null;
      const installSource = installed
        ? cli.binaryPath
          ? `${cli.binaryPath}${sdkVersion ? ` (SDK ${sdkVersion})` : ''}`
          : sdkSource
        : null;
      const canUninstall = cli.found && cli.installedInHarnessesDir;
      const uninstallDisabledReason =
        cli.found && !cli.installedInHarnessesDir
          ? `Installed outside Sink (${cli.binaryPath || 'on PATH'}) and cannot be deleted from Sink.`
          : undefined;

      // Only hit npm registry when explicitly requested (Settings open / Check for updates button)
      if (options?.checkUpdates && installed) {
        const latest = await claude.fetchLatestNpmVersion(CLI_PACKAGE_NAME);
        const updateAvailable =
          Boolean(latest && cli.version) && compareSemver(latest, cli.version) > 0;
        claude.lastUpdateInfo = {
          currentVersion: cli.version || sdkVersion,
          latestVersion: latest,
          updateAvailable,
          checkedAt,
          canUpdate: true,
        };
      } else {
        claude.lastUpdateInfo = {
          ...claude.lastUpdateInfo,
          currentVersion: effectiveVersion,
          updateAvailable: installed ? claude.lastUpdateInfo.updateAvailable : false,
          canUpdate: installed,
        };
      }

      // Its own sign-in (step 9) or a provider with models (review B, finding 14) gives it models.
      const hasModels =
        Boolean(litellmConfig.signIns?.includes('claude')) ||
        hasUsableProvider(litellmConfig.providers, 'anthropic');
      let connectionState: HarnessStatus['connectionState'] = 'connected';
      let statusLabel = 'Connected';
      let disconnectReason: string | undefined;
      let modelsFrom: HarnessStatus['modelsFrom'];

      if (!cli.found) {
        connectionState = 'not_installed';
        statusLabel = 'Not installed';
        disconnectReason = 'Claude Code CLI (`claude`) was not found in Sink harnesses or on PATH.';
      } else if (!sdkLoaded) {
        connectionState = 'disconnected';
        statusLabel = 'Not ready';
        disconnectReason = sdkError ?? `Sink could not load ${SDK_PACKAGE_NAME}.`;
      } else if (!hasModels) {
        ({ connectionState, statusLabel, disconnectReason, modelsFrom } = noModelsYet(
          'Claude Code',
          'anthropic',
          true,
        ));
      }

      const capabilities: Record<HarnessCapabilityKey, CapabilityState> = {
        streaming: 'available',
        thinking: 'available',
        toolCalls: 'available',
        approvals: 'available',
        approvalModes: 'available',
        modelSelection: 'available',
        effortControl: 'available',
        contextUsage: 'available',
        slashCommands: 'available',
        fileAttachments: 'available',
        imageAttachments: 'available',
        steerMidTurn: 'available',
        nativeQueue: 'unavailable',
        interrupt: 'available',
        resumeExternalSessions: 'available',
        deleteSession: 'available',
        subagents: 'available',
        subagentTextForwarding: 'available',
        editMessage: 'available',
        retryTurn: 'available',
        planEvents: 'available',
        undoTurn: 'unavailable',
      };

      const capabilityNotes: Partial<Record<HarnessCapabilityKey, string>> = {
        slashCommands:
          'Skills, custom commands, and /model work; TUI-only commands like /login are omitted.',
        subagents:
          'Subagents run with parent_tool_use_id forwarding. Agent Teams and Remote Control are unavailable in SDK/gateway sessions.',
        steerMidTurn:
          'Steer sends the message into the running turn (priority "next"); Claude Code reads it at its next step.',
        nativeQueue: 'Follow-up messages are queued by Sink and sent when the turn completes.',
      };

      return {
        id: 'claude',
        displayName: 'Claude Code',
        badge: 'CC',
        installed,
        connectionState,
        statusLabel,
        disconnectReason,
        modelsFrom,
        requiresLogin: false,
        version: effectiveVersion,
        installSource,
        canUninstall,
        uninstallDisabledReason,
        updateInfo: claude.lastUpdateInfo,
        warnings,
        capabilities,
        capabilityNotes,
        checkAgainMs,
        runningProcesses: connector.listRunningProcesses(),
        lastCheckedAt: checkedAt,
      };
    },

    async getCapabilities(
      litellmConfig: LiteLLMRuntimeConfig,
      options?: { dataDir?: string },
    ): Promise<HarnessCapabilitiesCache> {
      // Its own sign-in's models, asked once while it is On and signed in (going public, step 9).
      await loadSignInModels(litellmConfig, options?.dataDir);
      return claude.buildCapabilitiesCache(litellmConfig);
    },

    askModelEffort: (model, litellmConfig, options) =>
      claude.askProviderEffort(model, litellmConfig, options?.dataDir ?? opts.dataDir),

    async installHarness(options?: {
      dataDir?: string;
      harnessesDir?: string;
    }): Promise<HarnessUpdateResult> {
      const before = await claude.probeClaudeCli(options?.dataDir, options?.harnessesDir);
      const previousVersion = before.version;
      const harnessesDir = claude.getHarnessesDir(options?.dataDir, options?.harnessesDir);

      try {
        await prepareHarnessFolder(harnessesDir);
        const { stdout, stderr } = await npmInstallLatest(harnessesDir, [CLI_PACKAGE_NAME]);
        await removeOldSdkCopy(harnessesDir);

        claude.forgetClaudeSdk();
        const after = await claude.probeClaudeCli(options?.dataDir, options?.harnessesDir);
        const newVersion = after.version;

        if (!after.found) {
          return {
            ok: false,
            previousVersion,
            newVersion: null,
            version: null,
            error: `Installed packages into ${harnessesDir}, but the claude CLI binary was not found.`,
            output: [stdout, stderr].filter(Boolean).join('\n').trim(),
          };
        }

        claude.lastUpdateInfo = {
          currentVersion: newVersion,
          latestVersion: newVersion,
          updateAvailable: false,
          checkedAt: new Date().toISOString(),
          canUpdate: true,
        };

        return {
          ok: true,
          previousVersion,
          newVersion,
          version: newVersion,
          message: newVersion ? `Installed Claude Code ${newVersion}` : 'Installed Claude Code',
          output: [stdout, stderr].filter(Boolean).join('\n').trim(),
        };
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          previousVersion,
          newVersion: previousVersion,
          version: previousVersion,
          error: redactSecrets(errorMsg, claudeSecrets(opts.litellm())),
        };
      }
    },

    async uninstallHarness(options?: {
      dataDir?: string;
      harnessesDir?: string;
    }): Promise<HarnessUpdateResult> {
      for (const proc of processesById.values()) {
        if (!proc.closed && proc.working) {
          return {
            ok: false,
            previousVersion: null,
            newVersion: null,
            version: null,
            error: 'Cannot delete Claude Code while a Claude Code session is actively working.',
          };
        }
      }

      const before = await claude.probeClaudeCli(options?.dataDir, options?.harnessesDir);
      const previousVersion = before.version;
      const harnessesDir = claude.getHarnessesDir(options?.dataDir, options?.harnessesDir);

      const cliPkgDir = path.join(harnessesDir, 'node_modules', '@anthropic-ai', 'claude-code');
      const sdkPkgDir = path.join(
        harnessesDir,
        'node_modules',
        '@anthropic-ai',
        'claude-agent-sdk',
      );
      const cliBinPath = path.join(harnessesDir, 'node_modules', '.bin', 'claude');

      const hasSinkInstall = await anyInWorkspace([cliPkgDir, sdkPkgDir, cliBinPath]);

      if (!hasSinkInstall) {
        if (before.found) {
          return {
            ok: false,
            previousVersion,
            newVersion: previousVersion,
            version: previousVersion,
            error: `Claude Code (${before.binaryPath || 'on PATH'}) was installed outside Sink and cannot be deleted from Sink.`,
          };
        }
        return {
          ok: true,
          previousVersion: null,
          newVersion: null,
          version: null,
          message: 'Claude Code is not installed in Sink.',
        };
      }

      // Close any idle Claude processes cleanly before removing binaries
      for (const proc of Array.from(processesById.values())) {
        if (!proc.working) {
          await claude.closeSessionProcess(proc);
        }
      }

      let npmOutput: string;
      try {
        const { stdout, stderr } = await npmUninstall(harnessesDir, [
          CLI_PACKAGE_NAME,
          SDK_PACKAGE_NAME,
        ]);
        npmOutput = [stdout, stderr].filter(Boolean).join('\n').trim();
      } catch (err) {
        // If package.json is absent or npm uninstall returned an error, fall through to direct cleanup
        const msg = err instanceof Error ? err.message : String(err);
        npmOutput = redactSecrets(msg, claudeSecrets(opts.litellm()));
      }

      // Ensure binaries & package dirs in harnessesDir are cleanly removed
      // A failure here shows below: Claude Code is then still there.
      await removeFromHarnessFolder(harnessesDir, [cliBinPath, cliPkgDir, sdkPkgDir]).catch(
        () => undefined,
      );

      const after = await claude.probeClaudeCli(options?.dataDir, options?.harnessesDir);
      const stillInHarnesses = await anyInWorkspace([cliPkgDir, cliBinPath]);

      if (!after.found) await claude.removeClaudeSdk();

      if (stillInHarnesses) {
        return {
          ok: false,
          previousVersion,
          newVersion: after.version,
          version: after.version,
          error: `Failed to remove Claude Code from ${harnessesDir}.`,
          output: npmOutput || undefined,
        };
      }

      claude.lastUpdateInfo = {
        currentVersion: after.version,
        latestVersion: null,
        updateAvailable: false,
        checkedAt: new Date().toISOString(),
        canUpdate: after.found,
      };

      const message = after.found
        ? `Deleted Sink-managed Claude Code. An external installation remains at ${after.binaryPath || 'PATH'}.`
        : 'Deleted Claude Code.';

      return {
        ok: true,
        previousVersion,
        newVersion: after.version,
        version: after.version,
        message,
        output: npmOutput || undefined,
      };
    },

    async updateHarness(options?: {
      dataDir?: string;
      harnessesDir?: string;
    }): Promise<HarnessUpdateResult> {
      const before = await claude.probeClaudeCli(options?.dataDir, options?.harnessesDir);
      const previousVersion = before.version;
      const harnessesDir = claude.getHarnessesDir(options?.dataDir, options?.harnessesDir);

      // Close idle processes cleanly so the next turn picks up the updated binary
      for (const proc of Array.from(processesById.values())) {
        if (!proc.working) {
          await claude.closeSessionProcess(proc);
        }
      }

      try {
        await prepareHarnessFolder(harnessesDir);
        const { stdout, stderr } = await npmInstallLatest(harnessesDir, [CLI_PACKAGE_NAME]);
        await removeOldSdkCopy(harnessesDir);

        claude.forgetClaudeSdk();
        const after = await claude.probeClaudeCli(options?.dataDir, options?.harnessesDir);
        const newVersion = after.version;

        claude.lastUpdateInfo = {
          currentVersion: newVersion,
          latestVersion: newVersion,
          updateAvailable: false,
          checkedAt: new Date().toISOString(),
          canUpdate: after.found,
        };

        return {
          ok: true,
          previousVersion,
          newVersion,
          version: newVersion,
          message: newVersion ? `Updated Claude Code to ${newVersion}` : 'Updated Claude Code',
          output: [stdout, stderr].filter(Boolean).join('\n').trim(),
        };
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          previousVersion,
          newVersion: previousVersion,
          version: previousVersion,
          error: redactSecrets(errorMsg, claudeSecrets(opts.litellm())),
        };
      }
    },

    async listSessions(
      projectPath: string,
      _options?: { dataDir?: string },
    ): Promise<DiscoveredExternalSession[]> {
      // The SDK's own list, from Claude Code's files read through the Workspace: the project folder and its worktrees.
      // No Claude Code chat anywhere, as in a Sink that never had Claude Code: the SDK isn't needed, nor downloaded.
      if (!(await anyInWorkspace([claudeProjectsDir()]))) return [];
      let mod: ClaudeSdkModule;
      try {
        ({ mod } = await claude.loadClaudeSdk());
      } catch (err) {
        // Its card says why, and its chats open again once it is there.
        if (err instanceof ClaudeSdkMissingError) return [];
        throw err;
      }
      if (typeof mod.listSessions !== 'function') return [];
      const found = new Map<string, DiscoveredExternalSession>();
      for (const dir of await claudeSessionFolders(projectPath)) {
        let projectKey = '';
        const store = {
          ...sessionStore,
          listSessionSummaries: (key: string) => {
            projectKey = key;
            return sessionStore.listSessionSummaries(key);
          },
        };
        for (const s of await mod.listSessions({ dir, sessionStore: store })) {
          // Not the file's time, which also moves when Claude Code's program closes.
          const at =
            sessionStore.lastMessageAt({ projectKey, sessionId: s.sessionId }) ?? s.lastModified;
          const session: DiscoveredExternalSession = {
            externalSessionId: s.sessionId,
            title: s.customTitle || s.summary || s.firstPrompt?.slice(0, 80) || undefined,
            createdAt: s.createdAt ? new Date(s.createdAt).toISOString() : undefined,
            lastActivityAt: new Date(at || Date.now()).toISOString(),
            // Claude Code writes "HEAD" for a folder without a branch: one that is no Git repository, or that stands on a
            // commit instead of a branch (tried with 2.1.358). Git allows no branch of that name.
            worktreeBranch: s.gitBranch && s.gitBranch !== 'HEAD' ? s.gitBranch : null,
            raw: s,
          };
          const before = found.get(s.sessionId);
          if (!before || Date.parse(session.lastActivityAt) > Date.parse(before.lastActivityAt)) {
            found.set(s.sessionId, session);
          }
        }
      }
      // Newest first; the SDK's own order for the same time.
      return [...found.values()].sort(
        (a, b) =>
          Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt) ||
          (b.externalSessionId < a.externalSessionId ? -1 : 1),
      );
    },

    async loadSessionTranscript(
      projectPath: string,
      externalSessionId: string,
      _options?: { dataDir?: string; externalSessionPath?: string | null },
    ): Promise<LoadedSessionTranscript> {
      const { mod } = await claude.loadClaudeSdk();
      if (typeof mod.getSessionMessages !== 'function') return { turns: [] };
      for (const dir of await claudeSessionFolders(projectPath)) {
        // The lines the SDK was given, for a compacted chat (below).
        let lines: Record<string, unknown>[] | null = null;
        const store = {
          ...sessionStore,
          load: async (key: Parameters<typeof sessionStore.load>[0]) =>
            (lines = await sessionStore.load(key)),
        };
        const messages = await mod.getSessionMessages(externalSessionId, {
          dir,
          sessionStore: store,
        });
        if (!Array.isArray(messages) || messages.length === 0) continue;
        // The SDK gives the part after the last compaction. The session file also has the earlier messages and the
        // compaction that joins them, and Sink shows those too.
        if (lines && messages.some((message) => message.isCompactSummary)) {
          return claudeTranscriptFromLines(lines, projectPath, externalSessionId);
        }
        return await buildTurnsFromClaudeMessages({
          messages,
          sessionId: externalSessionId,
          projectPath,
        });
      }
      return { turns: [] };
    },

    async deleteSession(
      projectPath: string,
      externalSessionId: string,
      _options?: { dataDir?: string; externalSessionPath?: string | null },
    ): Promise<void> {
      // Close any active process associated with this external session first
      for (const proc of Array.from(processesById.values())) {
        if (proc.externalSessionId === externalSessionId && !proc.working) {
          await claude.closeSessionProcess(proc);
        }
      }
      const { mod } = await claude.loadClaudeSdk();
      if (typeof mod.deleteSession !== 'function') {
        throw new Error('This Claude Agent SDK cannot delete sessions');
      }
      // Removed through the Workspace, where Claude Code keeps them. A session that is already gone is fine.
      for (const dir of await claudeSessionFolders(projectPath)) {
        await mod.deleteSession(externalSessionId, { dir, sessionStore });
      }
    },

    async exportChat(projectPath, sessionId) {
      const { mod } = await claude.loadClaudeSdk();
      return exportClaudeChat({ mod, sessionStore, projectPath, sessionId });
    },

    async stepPictures(projectPath, sessionId, step) {
      const { mod } = await claude.loadClaudeSdk();
      const files = await exportClaudeChat({ mod, sessionStore, projectPath, sessionId });
      const id = step.toolCallId ?? step.id;
      return picturesInChat(files, id, (line) => {
        const content = (line.message as { content?: unknown } | undefined)?.content;
        if (!Array.isArray(content)) return null;
        return (content as Record<string, unknown>[]).find(
          (block) => block?.type === 'tool_result' && block.tool_use_id === id,
        )?.content;
      });
    },

    async importChats(projectPath, files) {
      const { mod } = await claude.loadClaudeSdk();
      const cli = await claude.probeClaudeCli(
        opts.dataDir ?? undefined,
        opts.harnessesDir ?? undefined,
      );
      return importClaudeChats({
        mod,
        sessionStore,
        installedVersion: cli.version,
        projectPath,
        files,
      });
    },

    async forkChat(projectPath, sessionId, point, { title }) {
      const { mod } = await claude.loadClaudeSdk();
      return forkClaudeChat({ mod, sessionStore, projectPath, sessionId, point, title });
    },

    async sendTurn(ctx: SendTurnContext): Promise<void> {
      const explicitModel =
        (ctx.model && ctx.model.trim()) || sessionModelOverrides.get(ctx.sessionId) || null;
      const effectiveModel = explicitModel || claude.resolveDefaultClaudeModel(ctx.litellm);
      // A Settings → Providers model goes to Claude Code by its own name (going public, step 8).
      const route = await routeOfChat(effectiveModel, ctx.litellm, ctx.dataDir);
      const sdkModel = route.name;
      const modelPrefix = route.prefix;
      // null is an answer: this turn has no level (sessions/helpers.ts, effortForTurn).
      const rawEffort =
        ctx.effort === undefined ? sessionEffortOverrides.get(ctx.sessionId) : ctx.effort;
      const effectiveEffort: ClaudeEffortLevel | null =
        rawEffort && VALID_EFFORT_LEVELS.has(rawEffort as ClaudeEffortLevel)
          ? (rawEffort as ClaudeEffortLevel)
          : null;
      const effectiveApprovalMode =
        ctx.approvalMode ?? sessionModeOverrides.get(ctx.sessionId) ?? 'ask';
      if (ctx.permissionModes !== undefined) {
        sessionPermissionModes.set(ctx.sessionId, {
          ...(sessionPermissionModes.get(ctx.sessionId) ?? {}),
          ...ctx.permissionModes,
        });
      }
      const effectivePermissionModes = sessionPermissionModes.get(ctx.sessionId);
      if (ctx.extraControlValues !== undefined) {
        sessionExtraControls.set(ctx.sessionId, { ...ctx.extraControlValues });
      }
      const effectiveExtraControls =
        ctx.extraControlValues ?? sessionExtraControls.get(ctx.sessionId);
      const effectivePermissionMode = claude.resolvePermissionMode(
        effectiveApprovalMode,
        effectivePermissionModes,
        effectiveExtraControls,
      );
      // SINK-01: Reject unavailable native modes before spawning or modifying a warm process.
      assertClaudePermissionModeAvailable(
        effectivePermissionMode,
        claude.autoSupport(effectiveModel, ctx.litellm),
      );

      if (ctx.signal.aborted) {
        ctx.onEvent({
          type: 'completed',
          status: 'interrupted',
          answerText: '',
          modelUsed: effectiveModel,
          effortUsed: effectiveEffort,
        });
        return;
      }

      const started = await claude.buildClaudeEnv(ctx.litellm, effectiveModel, ctx.dataDir);
      const { fingerprint, limitsSignature } = started;
      const userContent = await buildClaudeUserContent(ctx.text, ctx.attachments);

      let proc = processesBySession.get(ctx.sessionId);

      // Only respawn a warm Claude process if it's stuck working, cwd changed,
      // LiteLLM URL/key/roles changed, or the active model's env limits changed.
      // Effort and permission mode changes stay warm without respawning!
      if (proc && !proc.closed) {
        const needsRestart =
          proc.working ||
          proc.retired ||
          proc.projectPath !== ctx.projectPath ||
          proc.envFingerprint !== fingerprint ||
          proc.appliedLimitsSignature !== limitsSignature;

        if (needsRestart) {
          const prevExternalId = proc.externalSessionId;
          await claude.closeSessionProcess(proc);
          proc = undefined;
          if (!ctx.externalSessionId && prevExternalId) {
            ctx = { ...ctx, externalSessionId: prevExternalId };
          }
        }
      }

      if (!proc || proc.closed) {
        proc = await claude.spawnSessionProcess(
          ctx,
          started,
          effectivePermissionMode,
          effectiveEffort,
          sdkModel,
        );
      } else {
        // Apply mid-session changes to the warm process. SINK-18: When Claude Code refuses one, the
        // process is restarted with the chosen values, so the turn never runs with others.
        try {
          if (sdkModel && sdkModel !== proc.currentModel) {
            if (typeof proc.query.setModel !== 'function') {
              throw new Error('setModel() is not available');
            }
            await proc.query.setModel(sdkModel);
            proc.currentModel = sdkModel;
          }
          if (effectivePermissionMode !== proc.currentPermissionMode) {
            await claude.applyPermissionModeToProcess(proc, effectivePermissionMode);
          }
          if (effectiveEffort && effectiveEffort !== proc.currentEffort) {
            await claude.applyEffortToProcess(proc, effectiveEffort);
          }
          proc.currentApprovalMode = effectiveApprovalMode;
        } catch (err) {
          log(
            'warn',
            'A change was refused by the warm Claude process; restarting it with the chosen values',
            err instanceof Error ? err.message : String(err),
          );
          const prevExternalId = proc.externalSessionId;
          await claude.closeSessionProcess(proc);
          proc = await claude.spawnSessionProcess(
            { ...ctx, externalSessionId: ctx.externalSessionId || prevExternalId },
            started,
            effectivePermissionMode,
            effectiveEffort,
            sdkModel,
          );
        }
      }
      // Checked again right before the message is handed over: a Log in or Log out, or an update, during the waits above
      // leaves this program on what was before, and the message goes to a new one (GPT's fourth M3 re-check, high 4).
      for (let attempt = 1; proc.retired || proc.signIn !== claude.signIn; attempt++) {
        if (attempt > 3)
          throw new Error(
            'The sign-in kept changing while this message was starting. Send it again.',
          );
        log(
          'info',
          'Claude Code login changed while a message was starting: starting a program on the current one',
        );
        const prevExternalId = proc.externalSessionId;
        await claude.closeSessionProcess(proc);
        proc = await claude.spawnSessionProcess(
          { ...ctx, externalSessionId: ctx.externalSessionId || prevExternalId },
          started,
          effectivePermissionMode,
          effectiveEffort,
          sdkModel,
        );
      }
      proc.modelPrefix = modelPrefix;

      const turn = claude.createActiveTurnState(ctx);
      turn.modelUsed = effectiveModel || (proc.currentModel && modelPrefix + proc.currentModel);
      turn.effortUsed = effectiveEffort || proc.currentEffort;

      // Wire AbortSignal to official interruptTurn
      const onAbort = () => {
        void connector.interruptTurn(ctx.sessionId);
      };
      turn.abortHandler = onAbort;
      if (ctx.signal.aborted) {
        turn.interrupted = true;
        claude.settleTurn(proc, turn, { status: 'interrupted' });
        return;
      }
      ctx.signal.addEventListener('abort', onAbort, { once: true });

      claude.clearResumedIdleTimer(proc);
      proc.lastTurn = null;
      proc.activeTurn = turn;
      proc.working = true;
      proc.lastActivityAt = new Date().toISOString();

      try {
        // Claude Code keeps the message under this id: Fork finds it by that.
        const uuid = crypto.randomUUID();
        ctx.onEvent({ type: 'external_turn_id', externalTurnId: uuid });
        proc.inputChannel.push({
          type: 'user',
          uuid,
          message: {
            role: 'user',
            content: userContent,
          },
          parent_tool_use_id: null,
          session_id: proc.externalSessionId ?? ctx.externalSessionId ?? undefined,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        claude.settleTurn(proc, turn, {
          status: 'failed',
          errorMessage: `Failed to send turn to Claude Code: ${message}`,
        });
        return;
      }

      await turn.donePromise;
    },

    async steerTurn(
      sessionId: string,
      text: string,
      attachments: Attachment[] = [],
    ): Promise<boolean> {
      const proc = processesBySession.get(sessionId);
      const turn = proc?.activeTurn;
      if (!proc || proc.closed || !turn || turn.settled) return false;
      const content = await buildClaudeUserContent(text, attachments);
      // Checked again: the turn may have ended while the attachments were read.
      if (proc.closed || proc.activeTurn !== turn || turn.settled) return false;
      try {
        // Claude Code's own way to add a message to a running turn: it reads it at its next
        // step. If the turn ends first, Claude Code answers it right after, and Sink keeps
        // that reply in the same turn.
        proc.inputChannel.push({
          type: 'user',
          message: { role: 'user', content },
          parent_tool_use_id: null,
          priority: 'next',
          session_id: proc.externalSessionId ?? undefined,
        });
        proc.lastActivityAt = new Date().toISOString();
        return true;
      } catch (err) {
        log(
          'warn',
          'Steer could not be sent to Claude Code',
          err instanceof Error ? err.message : String(err),
        );
        return false;
      }
    },

    async interruptTurn(sessionId: string, expectedTurnId?: string): Promise<void> {
      const proc = processesBySession.get(sessionId);
      if (!proc || proc.closed) return;

      const turn = proc.activeTurn;
      if (expectedTurnId && turn?.ctx.turnId !== expectedTurnId) return;
      if (turn) {
        turn.interrupted = true;
      }

      try {
        if (typeof proc.query.interrupt === 'function') {
          await proc.query.interrupt();
        } else {
          await claude.closeSessionProcess(proc);
          return;
        }
      } catch (err) {
        if (expectedTurnId && (proc.activeTurn !== turn || turn?.settled)) return;
        log(
          'warn',
          'Query.interrupt() failed, closing process',
          err instanceof Error ? err.message : String(err),
        );
        await claude.closeSessionProcess(proc);
        return;
      }

      // Safety fallback: if Claude SDK does not yield a result within 8s after interrupt(), force-close
      if (turn && !turn.settled) {
        setTimeout(() => {
          if (proc.activeTurn === turn && !turn.settled) {
            log('warn', 'Claude interrupt timed out waiting for result; closing process');
            void claude.closeSessionProcess(proc);
          }
        }, 8000).unref?.();
      }
    },

    listenProgramNews(listener) {
      claude.programNews = listener;
      processesById.onChange = listener;
    },

    async readPlanLimits(): Promise<PlanLimitsAnswer> {
      // Only a chat on Claude Code's own sign-in has a plan; a provider's chat (a key) has none.
      let running = false;
      for (const proc of processesBySession.values()) {
        const ask = proc.query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
        if (proc.closed || !proc.anthropicLogin || typeof ask !== 'function') continue;
        running = true;
        // A chat started before another sign-in still runs on the old one: its answer is the last account's.
        if (proc.signIn !== claude.signIn) continue;
        let timer: NodeJS.Timeout | undefined;
        try {
          const answer = await Promise.race([
            ask.call(proc.query, { skipBehaviors: true }),
            new Promise<never>((_, reject) => {
              timer = setTimeout(
                () => reject(new Error(`no answer in ${PLAN_USAGE_WAIT_MS / 1000} s`)),
                PLAN_USAGE_WAIT_MS,
              );
            }),
          ]);
          const limits = readClaudePlanUsage(answer);
          if (limits) return { limits };
        } catch (err) {
          log('warn', `Couldn't ask Claude Code for its plan's limits: ${(err as Error).message}`);
        } finally {
          clearTimeout(timer);
        }
      }
      return { none: running ? 'no-answer' : 'no-chat' };
    },

    async setModel(sessionId: string, model: string): Promise<void> {
      const trimmed = model.trim();
      if (!trimmed) return;
      const proc = processesBySession.get(sessionId);
      if (proc && !proc.closed) {
        const litellm = opts.litellm();
        // The rule sendTurn() uses: a model that needs Claude Code started otherwise (another provider, address, roles
        // or limits) is left to the next message, which starts it again; any other model is switched now. Claude Code
        // knows the model by its own name ("haiku"), never by the picker's (`sink-signin/haiku`).
        const next = await claude.buildClaudeEnv(litellm, trimmed, opts.dataDir);
        if (
          next.fingerprint === proc.envFingerprint &&
          next.limitsSignature === proc.appliedLimitsSignature &&
          typeof proc.query.setModel === 'function'
        ) {
          const sdkModel = (await routeOfChat(trimmed, litellm)).name;
          await proc.query.setModel(sdkModel);
          proc.currentModel = sdkModel;
          await followModelWithAuto(proc);
          if (next.appliedLimits.contextWindow) {
            proc.knownContextWindow = next.appliedLimits.contextWindow;
            proc.configuredContextWindow = next.appliedLimits.contextWindow;
          }
        }
      }
      sessionModelOverrides.set(sessionId, trimmed);
    },

    async setEffort(sessionId: string, effort: string): Promise<void> {
      const normalized = effort.trim().toLowerCase() as ClaudeEffortLevel;
      if (!VALID_EFFORT_LEVELS.has(normalized)) return;
      const proc = processesBySession.get(sessionId);
      if (proc && !proc.closed) {
        await claude.applyEffortToProcess(proc, normalized);
      }
      sessionEffortOverrides.set(sessionId, normalized);
    },

    async setApprovalMode(sessionId: string, mode: ApprovalMode): Promise<void> {
      const permModes = sessionPermissionModes.get(sessionId);
      const extra = sessionExtraControls.get(sessionId);
      const permMode = claude.resolvePermissionMode(mode, permModes, extra);
      assertClaudePermissionModeAvailable(permMode, autoSupportOf(sessionId));

      const proc = processesBySession.get(sessionId);
      if (proc && !proc.closed) {
        // SINK-73: Apply to live process FIRST; only record mode if Claude SDK accepts it.
        await claude.applyPermissionModeToProcess(proc, permMode);
        proc.currentApprovalMode = mode;
      }
      sessionModeOverrides.set(sessionId, mode);
    },

    freedom: CLAUDE_FREEDOM,

    async setPermissionModes(
      sessionId: string,
      modes: Record<string, string>,
      model?: string | null,
    ): Promise<void> {
      const merged = {
        ...(sessionPermissionModes.get(sessionId) ?? {}),
        ...modes,
      };
      const proc = processesBySession.get(sessionId);
      const approvalMode =
        sessionModeOverrides.get(sessionId) ?? proc?.currentApprovalMode ?? 'ask';
      const extra = sessionExtraControls.get(sessionId);
      const nextPermMode = claude.resolvePermissionMode(approvalMode, merged, extra);
      assertClaudePermissionModeAvailable(nextPermMode, autoSupportOf(sessionId, model));

      if (proc && !proc.closed) {
        // SINK-73: Apply to live process FIRST; only record mode if Claude SDK accepts it.
        await claude.applyPermissionModeToProcess(proc, modeOn(proc, nextPermMode));
      }
      sessionPermissionModes.set(sessionId, merged);
    },

    async setExtraControls(
      sessionId: string,
      values: Record<string, string | boolean>,
    ): Promise<void> {
      const nextValues = { ...values };
      const proc = processesBySession.get(sessionId);
      const approvalMode =
        sessionModeOverrides.get(sessionId) ?? proc?.currentApprovalMode ?? 'ask';
      const permModes = sessionPermissionModes.get(sessionId);
      const nextPermMode = claude.resolvePermissionMode(approvalMode, permModes, nextValues);
      assertClaudePermissionModeAvailable(nextPermMode, autoSupportOf(sessionId));

      if (proc && !proc.closed) {
        // SINK-73: Apply to live process FIRST; only record controls if Claude SDK accepts them.
        await claude.applyPermissionModeToProcess(proc, nextPermMode);
      }
      sessionExtraControls.set(sessionId, nextValues);
    },

    hasWarmProcess(projectPath: string, sessionId?: string): boolean {
      const resolvedTarget = path.resolve(projectPath);
      if (sessionId) {
        const proc = processesBySession.get(sessionId);
        return Boolean(
          proc &&
          !proc.closed &&
          !proc.working &&
          path.resolve(proc.projectPath) === resolvedTarget,
        );
      }
      for (const proc of processesById.values()) {
        if (!proc.closed && path.resolve(proc.projectPath) === resolvedTarget) {
          return true;
        }
      }
      return false;
    },

    listRunningProcesses(): RunningHarnessProcess[] {
      return Array.from(processesById.values())
        .filter((p) => !p.closed)
        .map((p) => ({
          processId: p.processId,
          harnessId: 'claude',
          projectPath: p.projectPath,
          projectId: p.projectId,
          pid: p.pid(),
          startedAt: p.startedAt,
          lastActivityAt: p.lastActivityAt,
          // Its subagents work on after the reply: not idle, so it isn't closed for an update or for waiting too long.
          working: p.working || p.reportedAgents.size > 0,
          activeSessionIds: [p.sessionId],
        }));
    },

    async stopSubagents(sessionId: string, ids: string[]): Promise<boolean> {
      const proc = processesBySession.get(sessionId);
      if (!proc || proc.closed) return true;
      if (typeof proc.query.stopTask !== 'function') return false;
      const working = ids.filter((id) => proc.reportedAgents.has(id));
      await Promise.all(working.map((id) => proc.query.stopTask!(id)));
      return true;
    },

    async closeProcess(processId: string): Promise<void> {
      const proc = processesById.get(processId);
      if (!proc) return;
      await claude.closeSessionProcess(proc);
    },

    retireProcesses(reason?: 'update' | 'login', login?: number): void {
      // Another login: programs started from now on are on it (each keeps the login it started on).
      if (reason === 'login') claude.signIn = login ?? claude.signIn + 1;
      for (const proc of processesById.values()) proc.retired = true;
      // Another login or another Claude Code: its own models are asked again.
      claude.signInModels = [];
    },

    async closeAllProcesses(): Promise<void> {
      const all = Array.from(processesById.values());
      await Promise.allSettled([
        claude.stopEffortAsks(),
        ...all.map((p) => claude.closeSessionProcess(p)),
      ]);
    },

    async reapIdle(idleMinutes: number): Promise<string[]> {
      if (idleMinutes <= 0) return [];
      const cutoff = Date.now() - idleMinutes * 60_000;
      const closedIds: string[] = [];

      for (const proc of Array.from(processesById.values())) {
        if (proc.closed || proc.working || proc.reportedAgents.size) continue;
        const lastMs = Date.parse(proc.lastActivityAt);
        if (!Number.isNaN(lastMs) && lastMs <= cutoff) {
          await claude.closeSessionProcess(proc);
          closedIds.push(proc.processId);
        }
      }

      return closedIds;
    },
  };

  return connector;
}
