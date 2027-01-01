// Sink's HarnessConnector for Pi: the parts the rest of Sink calls (health, turns, sessions, install).
import path from 'node:path';
import { exportFile } from '../export-files.js';
import { forkPiChat } from './fork-chat.js';
import { importPiChats } from './import-chats.js';
import {
  type ApprovalMode,
  type Attachment,
  type CapabilityState,
  DEFAULT_HARNESS_COLORS,
  firstFreeModel,
  type HarnessCapabilitiesCache,
  type HarnessCapabilityKey,
  type HarnessStatus,
  type HarnessWarning,
  type RunningHarnessProcess,
} from '@sink/shared';
import {
  anyInWorkspace,
  prepareHarnessFolder,
  removeFromHarnessFolder,
} from '../../agents/harness-folder.js';
import { npmInstallLatest, npmUninstall } from '../../agents/install.js';
import { getPiAgentDir } from '../../agents/paths.js';
import { compareSemver } from '../../semver.js';
import { WorkspaceCallError } from '../../workspace/errors.js';
import { workspaceHost } from '../../workspace/host.js';
import { openDoorFor } from '../ask-others.js';
import { openGitFor } from '../github-for-agents.js';
import {
  goneProviderError,
  hasUsableProvider,
  noModelChosen,
  noModelsYet,
  providerOfModel,
} from '../harness-providers.js';
import { PI_FORMATS, piModelsFileSinkNames } from '../pi-models-config.js';
import { picturesInChat } from '../step-pictures.js';
import type {
  DiscoveredExternalSession,
  HarnessConnector,
  HarnessUpdateResult,
  HealthCheckOptions,
  LiteLLMRuntimeConfig,
  LoadedSessionTranscript,
  SendTurnContext,
} from '../types.js';
import { buildUserPromptPayload, extractTextFromPiContent, undeliveredSteers } from './events.js';
import {
  fetchLatestNpmVersion,
  getHarnessesPrefixDir,
  isSinkManagedPiBinary,
  piRulesFile,
  piRulesLooserThan,
  readPiVersion,
  resolvePiBinary,
  resolvePiPermissionsExtension,
  resolveSubagentsExtension,
} from './install.js';
import {
  buildPiPermissionModeGroups,
  piFreedom,
  type PiPermissionMode,
  resolvePiPermissionMode,
} from './permissions.js';
import {
  collectProjectSessionFiles,
  deriveSessionIdFromFile,
  parsePiTranscriptFromFile,
  parseSessionEntries,
  piSessionsRootOf,
  readSessionFile,
  toIsoTimestamp,
} from './session-files.js';
import {
  type ActiveTurnState,
  BASELINE_PI_COMMANDS,
  COMPACT_TIMEOUT_MS,
  PI_EFFORT_LEVELS,
  PI_NPM_PACKAGE,
  PI_PERMISSIONS_PACKAGE,
  PI_SUBAGENTS_PACKAGE,
} from './types.js';
import { piSettingsStamp } from './processes.js';
import type { PiRuntime } from './runtime.js';

/** What Pi's card says about the owner's providers named like Sink's (`sink-…`) in Pi's models file. */
function sinkNamesDetail(names: { file: string; named: string[]; clashes: string[] }): string {
  const list = (all: string[]) => all.map((name) => `"${name}"`).join(', ');
  if (names.clashes.length)
    return `Your ${list(names.clashes)} in Pi's models file (${names.file}) has the name of one of Sink's providers, so Pi uses Sink's provider instead of yours. Give yours another name: names starting with "sink-" are kept for Sink.`;
  return `${list(names.named)} in Pi's models file (${names.file}) has a name starting with "sink-". An older Sink may have put it there; Sink no longer uses or changes that file. Those names are kept for Sink's providers: one you add in Settings could take its place. Delete it if you don't use it, or give it another name.`;
}

export function createPiConnectorObject(pi: PiRuntime): HarnessConnector {
  const { dataDir, harnessesDir, processesBySession, processesById, permissionModeBySession, log } =
    pi;

  // --------------------------------------------------------------------------
  // HarnessConnector Implementation
  // --------------------------------------------------------------------------

  const connector: HarnessConnector = {
    id: 'pi',
    displayName: 'Pi',
    badge: 'Pi',
    defaultColor: DEFAULT_HARNESS_COLORS.pi.dark,

    async checkHealth(
      litellmConfig: LiteLLMRuntimeConfig,
      options?: HealthCheckOptions,
    ): Promise<HarnessStatus> {
      const effectiveDataDir = options?.dataDir || dataDir;
      const effectiveHarnessesDir = options?.harnessesDir || harnessesDir;
      const prefixDir = getHarnessesPrefixDir(effectiveDataDir, effectiveHarnessesDir);
      const piAgentDir = getPiAgentDir(effectiveDataDir);
      const nowIso = new Date().toISOString();

      // Pi's models file is the owner's: Sink only reads it, to say when providers there have Sink's names (GPT's
      // second M3 re-check: Sink never removes anything from it, not even what an older Sink may have written).
      const names = await piModelsFileSinkNames(piAgentDir, litellmConfig.providers);

      const resolvedBin = await resolvePiBinary(effectiveDataDir, effectiveHarnessesDir);
      const subagents = await resolveSubagentsExtension(
        effectiveDataDir,
        piAgentDir,
        effectiveHarnessesDir,
      );
      const permissionsExt = await resolvePiPermissionsExtension(
        effectiveDataDir,
        effectiveHarnessesDir,
      );
      const warnings: HarnessWarning[] = [];
      if (names.named.length)
        warnings.push({
          id: 'pi-models-file-names',
          code: 'custom',
          title: "Your Pi models file uses Sink's names",
          detail: sinkNamesDetail(names),
        });

      const buildCapabilities = (
        installed: boolean,
      ): Record<HarnessCapabilityKey, CapabilityState> => {
        const base: CapabilityState = installed ? 'available' : 'unavailable';
        return {
          streaming: base,
          thinking: base,
          toolCalls: base,
          approvals: installed && permissionsExt.installed ? 'available' : 'unavailable',
          approvalModes: installed && permissionsExt.installed ? 'available' : 'unavailable',
          modelSelection: base,
          effortControl: base,
          contextUsage: base,
          slashCommands: base,
          fileAttachments: base,
          imageAttachments: base,
          steerMidTurn: base,
          nativeQueue: 'unavailable',
          interrupt: base,
          resumeExternalSessions: base,
          deleteSession: base,
          subagents: installed && subagents.installed ? 'available' : 'unavailable',
          subagentTextForwarding: installed && subagents.installed ? 'available' : 'unavailable',
          editMessage: 'available',
          retryTurn: 'available',
          planEvents: 'unavailable',
          undoTurn: 'unavailable',
        };
      };

      if (!resolvedBin) {
        return {
          id: 'pi',
          displayName: 'Pi',
          badge: 'Pi',
          installed: false,
          connectionState: 'not_installed',
          statusLabel: 'Not installed',
          disconnectReason: `Pi binary ("pi") is not installed. Click Install in Settings -> Harnesses to install into ${prefixDir}.`,
          version: null,
          installSource: null,
          canUninstall: false,
          uninstallDisabledReason: 'Pi is not installed.',
          updateInfo: {
            currentVersion: null,
            latestVersion: pi.lastCheckedUpdateInfo.latestVersion,
            updateAvailable: false,
            checkedAt: pi.lastCheckedUpdateInfo.checkedAt,
            canUpdate: false,
          },
          warnings,
          capabilities: buildCapabilities(false),
          capabilityNotes: {
            subagents: `Install ${PI_SUBAGENTS_PACKAGE} alongside ${PI_NPM_PACKAGE} to enable subagents.`,
          },
          runningProcesses: connector.listRunningProcesses(),
          lastCheckedAt: nowIso,
        };
      }

      const version = await readPiVersion(resolvedBin.binPath);
      const managedBySink = isSinkManagedPiBinary(resolvedBin, prefixDir);

      // Amber warning if another approval extension is detected (HARNESSES.md)
      // Optional upstream npm check ONLY when explicitly requested
      if (options?.checkUpdates === true) {
        const latest = await fetchLatestNpmVersion(PI_NPM_PACKAGE);
        pi.lastCheckedUpdateInfo = {
          latestVersion: latest,
          checkedAt: nowIso,
        };
      }

      const updateAvailable = Boolean(
        version &&
        pi.lastCheckedUpdateInfo.latestVersion &&
        compareSemver(pi.lastCheckedUpdateInfo.latestVersion, version) > 0,
      );

      // A provider in Settings → Providers with models decides it, also while it is offline.
      const connected = Boolean(version) && hasUsableProvider(litellmConfig.providers, PI_FORMATS);
      const nothing = version && !connected ? noModelsYet('Pi', PI_FORMATS, false) : null;
      const disconnectReason = !version
        ? `Pi binary at ${resolvedBin.binPath} failed to execute "--version".`
        : !connected
          ? nothing?.disconnectReason
          : undefined;

      const capabilityNotes: Partial<Record<HarnessCapabilityKey, string>> = {};
      if (!permissionsExt.installed) {
        capabilityNotes.approvals = `Install ${PI_PERMISSIONS_PACKAGE} alongside ${PI_NPM_PACKAGE} to enable Ask-mode approvals in Pi.`;
        capabilityNotes.approvalModes = `Requires ${PI_PERMISSIONS_PACKAGE}.`;
      }
      if (!subagents.installed) {
        capabilityNotes.subagents = `Install ${PI_SUBAGENTS_PACKAGE} to enable subagents in Pi.`;
        capabilityNotes.subagentTextForwarding = `Requires ${PI_SUBAGENTS_PACKAGE}.`;
      }

      return {
        id: 'pi',
        displayName: 'Pi',
        badge: 'Pi',
        installed: true,
        connectionState: connected ? 'connected' : 'disconnected',
        statusLabel: connected ? 'Connected' : (nothing?.statusLabel ?? 'Disconnected'),
        disconnectReason,
        modelsFrom: nothing?.modelsFrom,
        requiresLogin: false,
        version,
        installSource: resolvedBin.installSource,
        canUninstall: managedBySink,
        uninstallDisabledReason: managedBySink
          ? undefined
          : `Installed externally (${resolvedBin.installSource}). Remove it with its own package manager.`,
        updateInfo: {
          currentVersion: version,
          latestVersion: pi.lastCheckedUpdateInfo.latestVersion,
          updateAvailable,
          checkedAt: pi.lastCheckedUpdateInfo.checkedAt,
          canUpdate: true,
        },
        warnings,
        capabilities: buildCapabilities(true),
        capabilityNotes,
        runningProcesses: connector.listRunningProcesses(),
        lastCheckedAt: nowIso,
      };
    },

    async getCapabilities(litellmConfig: LiteLLMRuntimeConfig): Promise<HarnessCapabilitiesCache> {
      const models = pi.mergeModels(litellmConfig);
      const defaultModel = pi.resolveDefaultPiModel(litellmConfig);

      const permsInstalled = (await resolvePiPermissionsExtension(dataDir, harnessesDir)).installed;
      const anyModelSupportsEffort = models.some((m) => m.supportsEffort);

      return {
        harnessId: 'pi',
        updatedAt: pi.cachedCapabilitiesAt || new Date().toISOString(),
        models,
        defaultModel,
        effortLevels: anyModelSupportsEffort ? PI_EFFORT_LEVELS : [],
        defaultEffort: null,
        slashCommands: pi.cachedCommands,
        approvalModes: ['ask', 'auto'],
        permissionModeGroups: buildPiPermissionModeGroups(permsInstalled),
        extraControls: [],
        supportsSteer: true,
        supportsNativeQueue: false,
        supportsEditMessage: true,
        supportsRetryTurn: true,
        supportsAttachments: true,
        supportedAttachmentTypes: ['image', 'text', 'file'],
        supportsContextUsage: true,
      };
    },

    async installHarness(options?: {
      dataDir?: string;
      harnessesDir?: string;
    }): Promise<HarnessUpdateResult> {
      const effectiveDataDir = options?.dataDir || dataDir;
      const effectiveHarnessesDir = options?.harnessesDir || harnessesDir;
      const beforeBin = await resolvePiBinary(effectiveDataDir, effectiveHarnessesDir);
      const previousVersion = beforeBin ? await readPiVersion(beforeBin.binPath) : null;

      const prefixDir = getHarnessesPrefixDir(effectiveDataDir, effectiveHarnessesDir);

      log('info', 'Installing Pi harness packages', { prefixDir });

      try {
        await prepareHarnessFolder(prefixDir);
        const { stdout, stderr } = await npmInstallLatest(prefixDir, [
          PI_NPM_PACKAGE,
          PI_SUBAGENTS_PACKAGE,
          PI_PERMISSIONS_PACKAGE,
        ]);

        pi.cachedCapabilitiesAt = null;

        const afterBin = await resolvePiBinary(effectiveDataDir, effectiveHarnessesDir);
        const newVersion = afterBin ? await readPiVersion(afterBin.binPath) : null;

        return {
          ok: true,
          previousVersion,
          newVersion,
          version: newVersion,
          message: newVersion ? `Installed Pi ${newVersion}` : 'Installed Pi',
          output: [stdout, stderr].filter(Boolean).join('\n').trim() || undefined,
        };
      } catch (err) {
        const e = err as Error & { stdout?: string; stderr?: string };
        return {
          ok: false,
          previousVersion,
          newVersion: previousVersion,
          version: previousVersion,
          message: e.message || 'Failed to install Pi harness packages.',
          output: [e.stdout, e.stderr].filter(Boolean).join('\n').trim() || undefined,
          error: e.message || 'Failed to install Pi harness packages.',
        };
      }
    },

    async uninstallHarness(options?: {
      dataDir?: string;
      harnessesDir?: string;
    }): Promise<HarnessUpdateResult> {
      const effectiveDataDir = options?.dataDir || dataDir;
      const effectiveHarnessesDir = options?.harnessesDir || harnessesDir;
      const prefixDir = getHarnessesPrefixDir(effectiveDataDir, effectiveHarnessesDir);

      // Refuse if any Pi process is actively working
      for (const proc of processesById.values()) {
        if (!proc.closed && proc.working) {
          return {
            ok: false,
            error: 'Cannot uninstall Pi while a Pi session is actively working.',
            message: 'Cannot uninstall Pi while a Pi session is actively working.',
          };
        }
      }

      // Close all idle Pi processes cleanly first
      await connector.closeAllProcesses();

      const beforeBin = await resolvePiBinary(effectiveDataDir, effectiveHarnessesDir);
      const previousVersion = beforeBin ? await readPiVersion(beforeBin.binPath) : null;

      const piPkgInPrefix = path.join(
        prefixDir,
        'node_modules',
        '@earendil-works',
        'pi-coding-agent',
      );
      const piBinInPrefix = path.join(prefixDir, 'node_modules', '.bin', 'pi');
      if (!(await anyInWorkspace([piPkgInPrefix, piBinInPrefix]))) {
        const reason = beforeBin
          ? `Pi is installed externally (${beforeBin.installSource}) and cannot be uninstalled from ${prefixDir}.`
          : `Pi is not installed in ${prefixDir}.`;
        return {
          ok: false,
          previousVersion,
          newVersion: previousVersion,
          version: previousVersion,
          message: reason,
          error: reason,
        };
      }

      log('info', 'Uninstalling Pi harness packages', { prefixDir });

      try {
        const { stdout, stderr } = await npmUninstall(prefixDir, [
          PI_NPM_PACKAGE,
          PI_SUBAGENTS_PACKAGE,
          PI_PERMISSIONS_PACKAGE,
        ]);

        // Remove any lingering bin shim inside prefixDir if npm uninstall left one behind
        await removeFromHarnessFolder(prefixDir, [piBinInPrefix]).catch(() => undefined);

        pi.cachedCommands = [...BASELINE_PI_COMMANDS];
        pi.cachedCapabilitiesAt = null;
        pi.lastCheckedUpdateInfo = { latestVersion: null, checkedAt: null };

        return {
          ok: true,
          previousVersion,
          newVersion: null,
          version: null,
          message: 'Uninstalled Pi',
          output: [stdout, stderr].filter(Boolean).join('\n').trim() || undefined,
        };
      } catch (err) {
        const e = err as Error & { stdout?: string; stderr?: string };
        return {
          ok: false,
          previousVersion,
          newVersion: previousVersion,
          version: previousVersion,
          message: e.message || 'Failed to uninstall Pi harness packages.',
          output: [e.stdout, e.stderr].filter(Boolean).join('\n').trim() || undefined,
          error: e.message || 'Failed to uninstall Pi harness packages.',
        };
      }
    },

    async updateHarness(options?: {
      dataDir?: string;
      harnessesDir?: string;
    }): Promise<HarnessUpdateResult> {
      const effectiveDataDir = options?.dataDir || dataDir;
      const effectiveHarnessesDir = options?.harnessesDir || harnessesDir;
      const beforeBin = await resolvePiBinary(effectiveDataDir, effectiveHarnessesDir);
      const previousVersion = beforeBin ? await readPiVersion(beforeBin.binPath) : null;

      const prefixDir = getHarnessesPrefixDir(effectiveDataDir, effectiveHarnessesDir);

      log('info', 'Updating Pi harness packages', { prefixDir });

      try {
        await prepareHarnessFolder(prefixDir);
        const { stdout, stderr } = await npmInstallLatest(prefixDir, [
          PI_NPM_PACKAGE,
          PI_SUBAGENTS_PACKAGE,
          PI_PERMISSIONS_PACKAGE,
        ]);

        const afterBin = await resolvePiBinary(effectiveDataDir, effectiveHarnessesDir);
        const newVersion = afterBin ? await readPiVersion(afterBin.binPath) : null;

        return {
          ok: true,
          previousVersion,
          newVersion,
          version: newVersion,
          message: newVersion ? `Updated Pi to ${newVersion}` : 'Updated Pi',
          output: [stdout, stderr].filter(Boolean).join('\n').trim() || undefined,
        };
      } catch (err) {
        const e = err as Error & { stdout?: string; stderr?: string };
        return {
          ok: false,
          previousVersion,
          newVersion: previousVersion,
          version: previousVersion,
          message: e.message || 'Failed to update Pi harness packages.',
          output: [e.stdout, e.stderr].filter(Boolean).join('\n').trim() || undefined,
          error: e.message || 'Failed to update Pi harness packages.',
        };
      }
    },

    async listSessions(
      projectPath: string,
      options?: { dataDir?: string },
    ): Promise<DiscoveredExternalSession[]> {
      const effectiveDataDir = options?.dataDir || dataDir;
      const piAgentDir = getPiAgentDir(effectiveDataDir);
      const files = await collectProjectSessionFiles(piAgentDir, projectPath);
      const sessionsById = new Map<string, DiscoveredExternalSession>();
      const recordedSubagentFiles = new Set<string>();

      for (const file of files) {
        try {
          const read = await readSessionFile(file);
          const mtimeIso = new Date(read.mtimeMs).toISOString();
          const { header, entries } = parseSessionEntries(read.text);
          const sessionId = deriveSessionIdFromFile(file, header);

          let title: string | undefined;
          let firstUserText: string | undefined;
          let model: string | null = null;
          let lastActivityAt = header?.timestamp
            ? toIsoTimestamp(header.timestamp, mtimeIso)
            : mtimeIso;

          for (const entry of entries) {
            if (
              entry.type === 'custom' &&
              entry.customType === 'subagents:record' &&
              typeof entry.data?.sessionFile === 'string'
            ) {
              recordedSubagentFiles.add(path.resolve(path.dirname(file), entry.data.sessionFile));
            }
            if (entry.timestamp) {
              const iso = toIsoTimestamp(entry.timestamp, lastActivityAt);
              if (iso > lastActivityAt) lastActivityAt = iso;
            }
            if (
              entry.type === 'session_info' &&
              typeof entry.name === 'string' &&
              entry.name.trim()
            ) {
              title = entry.name.trim();
            } else if (entry.type === 'model_change' && typeof entry.modelId === 'string') {
              model = entry.modelId;
            } else if (
              !firstUserText &&
              entry.type === 'message' &&
              entry.message?.role === 'user'
            ) {
              const text = extractTextFromPiContent(entry.message.content).trim();
              if (text) {
                firstUserText = text.split(/\r?\n/)[0].slice(0, 80);
              }
            }
          }

          if (mtimeIso > lastActivityAt) {
            lastActivityAt = mtimeIso;
          }

          const existing = sessionsById.get(sessionId);
          if (!existing || lastActivityAt > existing.lastActivityAt) {
            sessionsById.set(sessionId, {
              externalSessionId: sessionId,
              externalSessionPath: file,
              isSubagent: Boolean(
                header?.parentSession &&
                entries.some(
                  (entry) =>
                    entry.type === 'session_info' &&
                    typeof entry.name === 'string' &&
                    /#[a-f0-9]{8}$/i.test(entry.name),
                ),
              ),
              title: title || firstUserText || `Pi session ${sessionId.slice(0, 8)}`,
              createdAt: header?.timestamp ? toIsoTimestamp(header.timestamp, mtimeIso) : mtimeIso,
              lastActivityAt,
              model,
            });
          }
        } catch (err) {
          log('warn', 'Failed to read Pi session file', {
            file,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      const sessions = Array.from(sessionsById.values());
      for (const session of sessions) {
        if (
          session.externalSessionPath &&
          recordedSubagentFiles.has(path.resolve(session.externalSessionPath))
        ) {
          session.isSubagent = true;
        }
      }
      return sessions.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
    },

    async loadSessionTranscript(
      projectPath: string,
      externalSessionId: string,
      options?: { dataDir?: string; externalSessionPath?: string | null },
    ): Promise<LoadedSessionTranscript> {
      const effectiveDataDir = options?.dataDir || dataDir;
      const file = await pi.findSessionFileOnDisk(
        effectiveDataDir,
        projectPath,
        externalSessionId,
        options?.externalSessionPath,
      );
      if (!file) {
        return { turns: [] };
      }

      // A file that can't be read is an error, not an empty conversation.
      const loaded = await parsePiTranscriptFromFile(
        file,
        projectPath,
        externalSessionId,
        pi.getLiteLLM().providers,
      );
      // The file has no context window: use the model's real one (same as live turns).
      const cu = loaded.contextUsage;
      if (cu) {
        const window = pi.getModelContextWindow(loaded.model);
        if (window) {
          loaded.contextUsage = {
            ...cu,
            maxTokens: window,
            percentage: Math.min(100, Math.round((cu.usedTokens / window) * 1000) / 10),
          };
        } else {
          loaded.contextUsage = null;
        }
      }
      return loaded;
    },

    async deleteSession(
      projectPath: string,
      externalSessionId: string,
      options?: { dataDir?: string; externalSessionPath?: string | null },
    ): Promise<void> {
      const effectiveDataDir = options?.dataDir || dataDir;
      const file = await pi.findSessionFileOnDisk(
        effectiveDataDir,
        projectPath,
        externalSessionId,
        options?.externalSessionPath,
      );
      if (!file) return;

      // Only a file inside a Pi sessions folder is deleted (the Workspace checks links on the way too).
      const root = await piSessionsRootOf(getPiAgentDir(effectiveDataDir), file);
      if (!root) {
        throw new Error('Refusing to delete file outside Pi sessions directory.');
      }
      const { client } = await workspaceHost();
      try {
        await client.delete({ path: path.resolve(file), within: root });
      } catch (err) {
        if (!(err instanceof WorkspaceCallError && err.kind === 'not_found')) throw err;
      }
    },

    async exportChat(projectPath, externalSessionId, options) {
      const file = await pi.findSessionFileOnDisk(
        dataDir,
        projectPath,
        externalSessionId,
        options?.externalSessionPath,
      );
      const root = file && (await piSessionsRootOf(getPiAgentDir(dataDir), file));
      return root ? [await exportFile(file, path.basename(file), root)] : [];
    },

    async stepPictures(projectPath, externalSessionId, step, options) {
      const files = await this.exportChat!(projectPath, externalSessionId, options);
      const id = step.toolCallId ?? step.id;
      return picturesInChat(files, id, (line) => {
        const message = line.message as Record<string, unknown> | undefined;
        return message?.role === 'toolResult' && message.toolCallId === id ? message.content : null;
      });
    },

    async importChats(projectPath, files) {
      const bin = await resolvePiBinary(dataDir, harnessesDir);
      if (!bin) throw new Error('Pi is not installed.');
      return importPiChats({ dataDir, binPath: bin.binPath, projectPath, files });
    },

    async forkChat(projectPath, externalSessionId, { next }, options) {
      const bin = await resolvePiBinary(dataDir, harnessesDir);
      if (!bin) throw new Error('Pi is not installed.');
      const file = await pi.findSessionFileOnDisk(
        dataDir,
        projectPath,
        externalSessionId,
        options.externalSessionPath,
      );
      if (!file) throw new Error('Pi could not find the saved conversation file.');
      return forkPiChat({ dataDir, binPath: bin.binPath, projectPath, file, next });
    },

    async sendTurn(ctx: SendTurnContext): Promise<void> {
      if (ctx.signal.aborted) {
        ctx.onEvent({
          type: 'completed',
          status: 'interrupted',
          answerText: '',
          modelUsed: ctx.model ?? null,
          effortUsed: ctx.effort ?? null,
        });
        return;
      }

      // A model of a provider removed from Settings → Providers is never asked of a Pi that still knows it (review B,
      // finding 1).
      if (ctx.model?.trim() && providerOfModel(ctx.litellm, PI_FORMATS, ctx.model) === 'gone') {
        throw goneProviderError(ctx.model.trim());
      }
      const effectiveDataDir = ctx.dataDir || dataDir;
      // A Pi started with other providers, keys or LiteLLM settings is not used again (review B, finding 1).
      const settingsStamp = piSettingsStamp(ctx.litellm);
      const desiredPiMode: PiPermissionMode = ctx.permissionModes?.piPermissions
        ? resolvePiPermissionMode(ctx.permissionModes, ctx.approvalMode)
        : (permissionModeBySession.get(ctx.sessionId) ??
          resolvePiPermissionMode(ctx.permissionModes, ctx.approvalMode));
      permissionModeBySession.set(ctx.sessionId, desiredPiMode);

      // If this session was previously bound to an idle process with a different projectPath or
      // permission mode (Follow Pi's rules / Allow everything), terminate that stale idle process cleanly before re-pooling.
      const prevBound = processesBySession.get(ctx.sessionId);
      if (
        prevBound &&
        !prevBound.closed &&
        !prevBound.working &&
        (prevBound.retired ||
          prevBound.settingsStamp !== settingsStamp ||
          path.resolve(prevBound.projectPath) !== path.resolve(ctx.projectPath) ||
          prevBound.piPermissionMode !== desiredPiMode)
      ) {
        processesBySession.delete(ctx.sessionId);
        await pi.terminateProcess(prevBound);
      }

      let proc = pi.findReusableWarmProcess(
        ctx.projectPath,
        desiredPiMode,
        ctx.sessionId,
        settingsStamp,
        Boolean(ctx.openAgentDoor) && !ctx.asksNobody,
      );
      let freshlySpawned = false;
      let reusedFromOtherSession = false;

      if (!proc) {
        ctx.onEvent({ type: 'cold_start', message: 'Starting Pi…' });
        proc = await pi.spawnPiProcess(ctx, desiredPiMode);
        freshlySpawned = true;
      } else {
        // SINK-06: Reserve warm process synchronously BEFORE any await so concurrent turns cannot pick it.
        proc.working = true;
        reusedFromOtherSession = proc.sessionId !== ctx.sessionId;
        if (reusedFromOtherSession) {
          if (processesBySession.get(proc.sessionId) === proc) {
            processesBySession.delete(proc.sessionId);
          }
          proc.lastTurn = null;
          proc.sessionId = ctx.sessionId;
          proc.projectId = ctx.projectId;
          processesBySession.set(ctx.sessionId, proc);
          processesById.changed();
        }
      }

      try {
        // Its passes to the other agents and to GitHub, and its mark, are now this chat's.
        if (reusedFromOtherSession && proc.door) await openDoorFor(ctx, log, { keep: proc.door });
        if (reusedFromOtherSession && proc.chatMark) ctx.markChat?.(proc.chatMark);
        if (reusedFromOtherSession && proc.git) await openGitFor(ctx, log, proc.git);

        // SINK-02: Verify permission extension activated on freshly spawned processes BEFORE switching/prompting.
        if (freshlySpawned) {
          await pi.syncProcessStateAndCapabilities(proc, ctx.onEvent);
          if (desiredPiMode === 'rules' && !proc.permissionsActivated) {
            const reason =
              proc.permissionsActivationError ||
              `Permission extension (${PI_PERMISSIONS_PACKAGE}) did not activate in Pi.`;
            await pi.terminateProcess(proc);
            throw new Error(`Refusing to run Pi in Follow Pi's rules mode: ${reason}`);
          }
        } else if (desiredPiMode === 'rules' && !proc.permissionsActivated) {
          const reason =
            proc.permissionsActivationError ||
            `Permission extension (${PI_PERMISSIONS_PACKAGE}) is not active in this Pi process.`;
          await pi.terminateProcess(proc);
          throw new Error(`Refusing to run Pi in Follow Pi's rules mode: ${reason}`);
        }

        // Resume / switch session or start a fresh session on a reused warm Pi process
        const desiredSessionPath =
          ctx.externalSessionPath ||
          (ctx.externalSessionId
            ? await pi.findSessionFileOnDisk(
                effectiveDataDir,
                ctx.projectPath,
                ctx.externalSessionId,
              )
            : null);

        let switchedOrCreatedSession = false;

        if (
          !desiredSessionPath &&
          ctx.externalSessionId &&
          (freshlySpawned || reusedFromOtherSession)
        ) {
          throw new Error(
            'Pi could not find the saved conversation file. The message was not sent.',
          );
        }
        if (desiredSessionPath) {
          if (desiredSessionPath !== proc.externalSessionPath) {
            const switchResp = await pi.sendRpcCommand<{ cancelled?: boolean }>(
              proc,
              { type: 'switch_session', sessionPath: desiredSessionPath },
              15_000,
            );
            if (!switchResp.success || switchResp.data?.cancelled) {
              // SINK-07: Never send a prompt into the wrong Pi session after a failed switch_session.
              log('error', 'Pi switch_session failed; refusing to send turn into wrong session', {
                desiredSessionPath,
                error: switchResp.error,
              });
              throw new Error(
                `Failed to switch Pi session (${switchResp.error || 'switch_session failed'}). Refusing to send prompt to avoid mixing sessions.`,
              );
            }
            proc.externalSessionPath = desiredSessionPath;
            proc.externalSessionId = ctx.externalSessionId || proc.externalSessionId;
            switchedOrCreatedSession = true;
          }
        } else if (!freshlySpawned && reusedFromOtherSession) {
          const newResp = await pi.sendRpcCommand(proc, { type: 'new_session' }, 15_000);
          if (!newResp.success) {
            log('warn', 'Pi new_session failed; respawning fresh Pi process', {
              error: newResp.error,
            });
            await pi.terminateProcess(proc);
            ctx.onEvent({ type: 'cold_start', message: 'Starting Pi…' });
            proc = await pi.spawnPiProcess(ctx, desiredPiMode);
            freshlySpawned = true;
            await pi.syncProcessStateAndCapabilities(proc, ctx.onEvent);
            if (desiredPiMode === 'rules' && !proc.permissionsActivated) {
              const reason =
                proc.permissionsActivationError ||
                `Permission extension (${PI_PERMISSIONS_PACKAGE}) did not activate in Pi.`;
              await pi.terminateProcess(proc);
              throw new Error(`Refusing to run Pi in Follow Pi's rules mode: ${reason}`);
            }
          } else {
            proc.externalSessionId = null;
            proc.externalSessionPath = null;
            switchedOrCreatedSession = true;
          }
        }

        if (switchedOrCreatedSession) {
          // Refresh sessionId / sessionFile / model / thinkingLevel after switch_session or new_session
          try {
            const stateResp = await pi.sendRpcCommand<{
              model?: { id?: string; provider?: string } | null;
              thinkingLevel?: string;
              sessionFile?: string;
              sessionId?: string;
            }>(proc, { type: 'get_state' }, 10_000);
            if (stateResp.success && stateResp.data) {
              const d = stateResp.data;
              if (d.model?.id) {
                proc.currentModel = d.model.id;
                proc.currentProvider = d.model.provider || 'litellm';
              }
              if (typeof d.thinkingLevel === 'string') {
                proc.currentEffort = d.thinkingLevel;
              }
              if (
                desiredSessionPath &&
                (!d.sessionFile || path.resolve(d.sessionFile) !== path.resolve(desiredSessionPath))
              ) {
                throw new Error('Pi reported a different conversation file');
              }
              proc.externalSessionId = d.sessionId ?? null;
              proc.externalSessionPath = d.sessionFile ?? null;
              if (proc.externalSessionId && proc.externalSessionPath) {
                ctx.onEvent({
                  type: 'external_session_id',
                  externalSessionId: proc.externalSessionId,
                  externalSessionPath: proc.externalSessionPath,
                });
              }
            } else if (desiredSessionPath) {
              throw new Error('Pi could not confirm the requested conversation file');
            }
          } catch (err) {
            if (desiredSessionPath) {
              await pi.terminateProcess(proc);
              throw err;
            }
            log('warn', 'get_state failed after Pi session switch/new_session', {
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        // Consistent default-model rule:
        // 1. Explicit model selected in Composer/Session
        // 2. Saved settings.litellm.defaultPiModel if non-empty & still in LiteLLM compatible chat models
        // 3. First model of a provider that works, a cloud one only when it is its only model
        const defaultPiModel = pi.resolveDefaultPiModel(ctx.litellm);
        const requestedModel =
          (ctx.model && ctx.model.trim()) ||
          ((freshlySpawned || switchedOrCreatedSession || !proc.currentModel) && defaultPiModel) ||
          null;
        // Pi would take one of its own list by itself.
        if (!requestedModel && !desiredSessionPath) {
          const models = pi.mergeModels(ctx.litellm);
          if (models.length > 0 && !firstFreeModel(models, ctx.litellm.providers ?? []))
            throw noModelChosen('Pi', PI_FORMATS, false, ctx.litellm.providers);
        }
        // Provider and model both: the same short name at LiteLLM and at a provider are two models (review B, 12).
        const wanted = requestedModel
          ? pi.resolveProviderAndModelId(requestedModel, ctx.litellm)
          : null;
        if (
          wanted &&
          (wanted.modelId !== proc.currentModel ||
            wanted.provider !== (proc.currentProvider ?? 'litellm'))
        ) {
          const { provider, modelId } = wanted;
          const modelResp = await pi.sendRpcCommand(
            proc,
            { type: 'set_model', provider, modelId },
            10_000,
          );
          if (modelResp.success) {
            proc.currentModel = modelId;
            proc.currentProvider = provider;
            proc.currentEffort = null;
          } else {
            // SINK-18: The message is never sent to a model the user didn't choose.
            throw new Error(
              `Pi could not switch to ${modelId}, so the message was not sent${modelResp.error ? `: ${modelResp.error}` : '.'}`,
            );
          }
        }

        // The turn's level goes with every turn: Pi changes its level by itself (with the model, or by an add-on), so
        // what Sink gave it before says nothing about now (GPT's second re-check of the recovery).
        proc.chosenEffort = ctx.effort?.trim() || null;
        if (proc.chosenEffort) {
          const effortResp = await pi.sendRpcCommand(
            proc,
            { type: 'set_thinking_level', level: proc.chosenEffort },
            10_000,
          );
          if (!effortResp.success) {
            throw new Error(
              `Pi could not switch to the effort "${proc.chosenEffort}", so the message was not sent${effortResp.error ? `: ${effortResp.error}` : '.'}`,
            );
          }
          proc.currentEffort = proc.chosenEffort;
        }
      } catch (err) {
        if (proc && !proc.activeTurn && !proc.closed) {
          proc.working = false;
        }
        throw err;
      }

      // Set up active turn state
      let resolveDone!: () => void;
      const donePromise = new Promise<void>((resolve) => {
        resolveDone = resolve;
      });

      const turn: ActiveTurnState = {
        ctx,
        startedAtMs: Date.now(),
        aborted: false,
        hadFatalError: false,
        hadRateLimit: false,
        cutShort: null,
        sawAgentStart: false,
        sawAgentEnd: false,
        settled: false,
        pendingApprovalCount: 0,
        answerText: '',
        currentTextItemId: null,
        currentTextAccum: '',
        currentThinkingItemId: null,
        currentThinkingStartedAtMs: null,
        currentModel: proc.currentModel,
        currentEffort: proc.currentEffort,
        stepsByToolCallId: new Map(),
        activeSubagentToolCallIds: [],
        bridgedSubagents: new Map(),
        handledCheckTimer: null,
        resolveDone,
        donePromise,
      };

      proc.lastTurn = null;
      proc.activeTurn = turn;
      proc.steered = [];
      proc.working = true;
      proc.lastActivityMs = Date.now();
      proc.lastActivityAt = new Date(proc.lastActivityMs).toISOString();

      const onAbortSignal = () => {
        if (turn.settled || proc.closed) return;
        turn.aborted = true;
        void pi.sendRpcCommand(proc, { type: 'abort' }, 10_000).catch(() => {
          // ignore
        });
      };

      if (ctx.signal.aborted) {
        onAbortSignal();
        pi.finalizeTurn(proc, turn, 'interrupted');
        return;
      }
      ctx.signal.addEventListener('abort', onAbortSignal, { once: true });

      try {
        const { message, images } = buildUserPromptPayload(ctx.text, ctx.attachments);
        const promptPayload: Record<string, unknown> = {
          type: 'prompt',
          message,
        };
        if (images.length > 0) {
          promptPayload.images = images;
        }
        ctx.onEvent({ type: 'harness_ready' });
        // Pi runs its own `/compact` only in its terminal; sent as a message, the model would get it as plain text.
        const compact = images.length ? null : /^\/compact(?:\s+([\s\S]*))?$/.exec(message.trim());
        if (compact) {
          const instructions = compact[1]?.trim();
          const done = await pi.sendRpcCommand(
            proc,
            { type: 'compact', ...(instructions ? { customInstructions: instructions } : {}) },
            COMPACT_TIMEOUT_MS,
          );
          // The chat's compaction row says why there was nothing to do; anything else that went wrong is a failure.
          const failed =
            !done.success &&
            !turn.aborted &&
            !/nothing to compact|already compacted/i.test(done.error ?? '');
          if (failed)
            ctx.onEvent({ type: 'error', message: done.error || 'Pi could not compact the chat.' });
          pi.finalizeTurn(
            proc,
            turn,
            turn.aborted ? 'interrupted' : failed ? 'failed' : 'completed',
            done,
          );
          return;
        }
        // Pi requires streamingBehavior whenever it is currently streaming
        if (proc.isStreaming) {
          promptPayload.streamingBehavior = 'steer';
        }

        const resp = await pi.sendRpcCommand<{ disposition?: string }>(proc, promptPayload, 30_000);

        if (!resp.success) {
          const errMsg = resp.error || 'Pi rejected prompt command.';
          ctx.onEvent({ type: 'error', message: errMsg, fatal: true, raw: resp });
          pi.finalizeTurn(proc, turn, 'failed', resp);
          return;
        }

        // Handle synchronous slash commands where Pi returns disposition === 'handled'
        // without starting an LLM agent loop.
        if (resp.data?.disposition === 'handled' && !turn.sawAgentStart) {
          turn.handledCheckTimer = setTimeout(() => {
            turn.handledCheckTimer = null;
            if (!turn.settled && !turn.sawAgentStart && !proc.isStreaming) {
              pi.finalizeTurn(proc, turn, 'completed', resp);
            }
          }, 300);
        }

        await donePromise;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (!turn.settled) {
          ctx.onEvent({ type: 'error', message: errMsg, fatal: true });
          pi.finalizeTurn(proc, turn, turn.aborted ? 'interrupted' : 'failed');
        }
      } finally {
        ctx.signal.removeEventListener('abort', onAbortSignal);
      }
    },

    async steerTurn(
      sessionId: string,
      text: string,
      attachments: Attachment[] = [],
      steerId?: string,
    ): Promise<boolean> {
      const proc = processesBySession.get(sessionId);
      if (!proc || proc.closed || !proc.working) {
        return false;
      }

      const { message, images } = buildUserPromptPayload(text, attachments);
      const payload: Record<string, unknown> = {
        type: 'prompt',
        message,
        streamingBehavior: 'steer',
      };
      if (images.length > 0) {
        payload.images = images;
      }

      // Written down before it goes: Stop can get it back from Pi before Pi's answer is read here.
      const sent = steerId ? { steerId, message } : null;
      if (sent) proc.steered.push(sent);
      const notTaken = () => {
        proc.steered = proc.steered.filter((s) => s !== sent);
        return false;
      };
      try {
        const resp = await pi.sendRpcCommand(proc, payload, 15_000);
        if (resp.success) return true;
        // Fallback to dedicated `steer` command if Pi prefers it
        const fallback = await pi.sendRpcCommand(
          proc,
          { type: 'steer', message, ...(images.length > 0 ? { images } : {}) },
          15_000,
        );
        return fallback.success || notTaken();
      } catch {
        return notTaken();
      }
    },

    async interruptTurn(sessionId: string, expectedTurnId?: string): Promise<void> {
      const proc = processesBySession.get(sessionId);
      if (!proc || proc.closed) return;
      const turn = proc.activeTurn;
      if (expectedTurnId && turn?.ctx.turnId !== expectedTurnId) return;
      if (turn) turn.aborted = true;
      try {
        // Pi's abort goes on with messages still in Pi's queue, so Stop empties that first.
        const cleared = await pi
          .sendRpcCommand<{ steering?: string[]; followUp?: string[] }>(
            proc,
            { type: 'clear_queue' },
            5_000,
          )
          .catch(() => null);
        if (expectedTurnId && (proc.activeTurn !== turn || turn?.settled)) return;
        const steerIds = undeliveredSteers(proc.steered, cleared?.data?.steering ?? []);
        if (steerIds.length > 0) {
          proc.activeTurn?.ctx.onEvent({ type: 'steer_undelivered', steerIds });
        }
        await pi.sendRpcCommand(proc, { type: 'abort' }, 10_000);
      } catch (err) {
        log('warn', 'Pi abort command failed', {
          sessionId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },

    async setModel(sessionId: string, model: string): Promise<void> {
      const proc = processesBySession.get(sessionId);
      if (!proc || proc.closed) return;
      const { provider, modelId } = pi.resolveProviderAndModelId(model);
      const resp = await pi.sendRpcCommand(proc, { type: 'set_model', provider, modelId }, 10_000);
      if (!resp.success) {
        throw new Error(resp.error || `Pi failed to switch model to ${modelId}`);
      }
      proc.currentModel = modelId;
      proc.currentProvider = provider;
      proc.currentEffort = null;
      // A reply may be running: the rest of it keeps the chosen level where the new model has it. The next turn gives
      // its own level again, so a refusal here is only noted.
      const chosen = proc.chosenEffort;
      if (!chosen) return;
      const level = await pi.sendRpcCommand(
        proc,
        { type: 'set_thinking_level', level: chosen },
        10_000,
      );
      if (level.success) proc.currentEffort = chosen;
      else log('warn', 'Pi did not take the level again after a model switch', level.error);
    },

    async setEffort(sessionId: string, effort: string): Promise<void> {
      const proc = processesBySession.get(sessionId);
      if (!proc || proc.closed) return;
      const resp = await pi.sendRpcCommand(
        proc,
        { type: 'set_thinking_level', level: effort },
        10_000,
      );
      if (resp.success) {
        proc.currentEffort = effort;
        proc.chosenEffort = effort;
      } else {
        throw new Error(resp.error || `Pi failed to set thinking level to ${effort}`);
      }
    },

    async setApprovalMode(sessionId: string, mode: ApprovalMode): Promise<void> {
      const piMode: PiPermissionMode = mode === 'auto' ? 'allow' : 'rules';
      permissionModeBySession.set(sessionId, piMode);
      const proc = processesBySession.get(sessionId);
      if (!proc || proc.closed) return;
      if (proc.piPermissionMode !== piMode && !proc.working) {
        processesBySession.delete(sessionId);
        await pi.terminateProcess(proc);
      }
    },

    rulesFile: piRulesFile(dataDir),

    async permissionChangeRefusal(saved, next) {
      // A chat saved with the older Ask or Deny follows Pi's rules file now: never less strictly without the owner
      // choosing (owner, 2026-12-20). Told once; the chat then follows Pi's rules.
      const old = saved.piPermissions;
      if (old !== 'ask' && old !== 'deny') return null;
      if (resolvePiPermissionMode(next) !== 'rules') return null;
      const message = await piRulesLooserThan(getPiAgentDir(dataDir), old);
      return message ? { message, adopt: { piPermissions: 'rules' } } : null;
    },

    freedom: piFreedom(getPiAgentDir(dataDir)),

    async setPermissionModes(sessionId: string, modes: Record<string, string>): Promise<void> {
      const piMode = resolvePiPermissionMode(modes);
      permissionModeBySession.set(sessionId, piMode);
      const proc = processesBySession.get(sessionId);
      if (!proc || proc.closed) return;
      // Switching between Follow Pi's rules and Allow everything requires reloading `@pi-kit/permissions` config or omitting `-e` on Pi spawn.
      if (proc.piPermissionMode !== piMode && !proc.working) {
        processesBySession.delete(sessionId);
        await pi.terminateProcess(proc);
      }
    },

    hasWarmProcess(projectPath: string, sessionId?: string): boolean {
      const resolvedTarget = path.resolve(projectPath);
      const desiredMode = sessionId ? permissionModeBySession.get(sessionId) : undefined;

      if (sessionId) {
        const bound = processesBySession.get(sessionId);
        if (
          bound &&
          !bound.closed &&
          path.resolve(bound.projectPath) === resolvedTarget &&
          (desiredMode === undefined || bound.piPermissionMode === desiredMode)
        ) {
          return true;
        }
      }

      for (const proc of processesById.values()) {
        if (proc.closed) continue;
        if (path.resolve(proc.projectPath) !== resolvedTarget) continue;
        if (sessionId && proc.working) continue;
        if (desiredMode !== undefined && proc.piPermissionMode !== desiredMode) continue;
        return true;
      }

      return false;
    },

    listRunningProcesses(): RunningHarnessProcess[] {
      const list: RunningHarnessProcess[] = [];
      for (const proc of processesById.values()) {
        if (proc.closed) continue;
        list.push({
          processId: proc.processId,
          harnessId: 'pi',
          projectPath: proc.projectPath,
          projectId: proc.projectId,
          pid: proc.child.pid,
          startedAt: proc.startedAt,
          lastActivityAt: proc.lastActivityAt,
          working: proc.working || proc.subagentOwners.size > 0,
          activeSessionIds: [proc.sessionId],
        });
      }
      return list;
    },

    async closeProcess(processId: string): Promise<void> {
      const proc = processesById.get(processId);
      if (!proc) return;
      await pi.terminateProcess(proc);
    },

    listenProgramNews(listener) {
      processesById.onChange = listener;
    },

    retireProcesses(): void {
      for (const proc of processesById.values()) proc.retired = true;
    },

    async closeAllProcesses(): Promise<void> {
      const procs = Array.from(processesById.values());
      await Promise.all(procs.map((p) => pi.terminateProcess(p)));
    },

    async reapIdle(idleMinutes: number): Promise<string[]> {
      if (idleMinutes <= 0) return [];
      const cutoffMs = Date.now() - idleMinutes * 60_000;
      const reaped: string[] = [];

      for (const proc of Array.from(processesById.values())) {
        if (proc.closed || proc.working || proc.subagentOwners.size) continue;
        if (proc.lastActivityMs <= cutoffMs) {
          reaped.push(proc.processId);
          await pi.terminateProcess(proc);
        }
      }

      return reaped;
    },
  };

  return connector;
}
