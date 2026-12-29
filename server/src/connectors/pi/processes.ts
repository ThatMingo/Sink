// Starting Pi, keeping a ready one waiting, reading its output, and stopping it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type ApprovalMode,
  CHAT_MARK_ENV,
  type HarnessSlashCommand,
  type TurnStatus,
} from '@sink/shared';
import { launchAgentProgram } from '../../agents/launch.js';
import { getPiAgentDir } from '../../agents/paths.js';
import { lookAt } from '../../workspace/look.js';
import { PI_FORMATS, piApiOf, piProviders, writePiProvidersFile } from '../pi-models-config.js';
import { issueHarnessPass, modelsIn, passKeys, providerSecrets } from '../harness-providers.js';
import { chatMarkEnv } from '../chat-mark.js';
import { openGitFor } from '../github-for-agents.js';
import { openDoorFor } from '../ask-others.js';
import type { ConnectorTurnEvent, LiteLLMRuntimeConfig, SendTurnContext } from '../types.js';
import {
  ensurePiRulesFile,
  getHarnessesPrefixDir,
  resolvePiBinary,
  resolvePiPermissionsExtension,
  resolveSinkPiExtensionPath,
  resolveSinkSubagentBridgeExtensionPath,
  resolveSubagentsExtension,
} from './install.js';
import {
  buildPiChildEnv,
  buildPiPermissionModeGroups,
  type PiPermissionMode,
  verifyPiPermissionExtensionActivated,
} from './permissions.js';
import {
  collectProjectSessionFiles,
  deriveSessionIdFromFile,
  parseSessionHeader,
} from './session-files.js';
import {
  BASELINE_PI_COMMANDS,
  PI_EFFORT_LEVELS,
  PI_NPM_PACKAGE,
  PI_PERMISSIONS_PACKAGE,
  type PiManagedProcess,
  type PiRpcExtensionUiRequest,
  type PiRpcResponse,
} from './types.js';
import type { PiRuntime } from './runtime.js';
import { withoutTerminalCodes } from '../../plain-text.js';
import { removeKey } from '../../provider-keys.js';

export function createPiProcesses(pi: PiRuntime): PiProcesses {
  const { dataDir, harnessesDir, getLiteLLM, processesBySession, processesById, log } = pi;

  // --------------------------------------------------------------------------
  // Process Spawn, Warm Pooling & Lifecycle Management
  // --------------------------------------------------------------------------

  function findReusableWarmProcess(
    projectPath: string,
    piPermissionMode: PiPermissionMode,
    sessionId: string,
    settingsStamp: string,
    mayAsk: boolean,
  ): PiManagedProcess | undefined {
    const resolvedTarget = path.resolve(projectPath);
    const requiresPerms = piPermissionMode === 'rules';

    // 1. Prefer the process already bound to this session if it matches (projectPath, piPermissionMode) and is idle
    const bound = processesBySession.get(sessionId);
    if (
      bound &&
      !bound.closed &&
      !bound.working &&
      !bound.retired &&
      path.resolve(bound.projectPath) === resolvedTarget &&
      bound.piPermissionMode === piPermissionMode &&
      bound.settingsStamp === settingsStamp &&
      bound.mayAsk === mayAsk &&
      (!requiresPerms || bound.permissionsActivated)
    ) {
      return bound;
    }

    // 2. Otherwise reuse the most recently active idle warm process for the same (projectPath, piPermissionMode)
    let best: PiManagedProcess | undefined;
    for (const proc of processesById.values()) {
      if (proc.closed || proc.working || proc.retired || proc.subagentOwners.size) continue;
      if (path.resolve(proc.projectPath) !== resolvedTarget) continue;
      if (proc.piPermissionMode !== piPermissionMode) continue;
      if (proc.settingsStamp !== settingsStamp) continue;
      if (proc.mayAsk !== mayAsk) continue;
      if (requiresPerms && !proc.permissionsActivated) continue;
      if (!best || proc.lastActivityMs > best.lastActivityMs) {
        best = proc;
      }
    }
    return best;
  }

  async function spawnPiProcess(
    ctx: SendTurnContext,
    piPermissionMode: PiPermissionMode,
  ): Promise<PiManagedProcess> {
    const effectiveDataDir = ctx.dataDir || dataDir;
    const resolvedBin = await resolvePiBinary(effectiveDataDir, harnessesDir);
    if (!resolvedBin) {
      throw new Error(
        `Pi CLI ("pi") is not installed. Install ${PI_NPM_PACKAGE} from Settings -> Harnesses.`,
      );
    }

    const piAgentDir = getPiAgentDir(effectiveDataDir);

    const processId = `pi-${crypto.randomUUID().slice(0, 8)}`;
    const legacyApprovalMode: ApprovalMode = piPermissionMode === 'allow' ? 'auto' : 'ask';

    const args: string[] = ['--mode', 'rpc', '-e', resolveSinkPiExtensionPath('sink-providers')];

    // SINK-02: With Follow Pi's rules, fail closed if @pi-kit/permissions is missing, or if Pi's rules file can't be
    // used (it is made, set to Ask, only when there is none; Sink never changes it).
    // In Allow everything: omit `-e` for permissions so Pi runs without permission prompts.
    let permissionsLoaded = false;
    if (piPermissionMode === 'rules') {
      const perms = await resolvePiPermissionsExtension(effectiveDataDir, harnessesDir);
      if (!perms.installed || !perms.extensionPath) {
        throw new Error(
          `Cannot start Pi with Follow Pi's rules: permission extension (${PI_PERMISSIONS_PACKAGE}) is not installed. Install Pi from Settings → Harnesses or switch permission mode.`,
        );
      }
      await ensurePiRulesFile(piAgentDir);
      args.push('-e', perms.extensionPath);
      permissionsLoaded = true;
    }

    // Auto-load `@tintinweb/pi-subagents` (and pure read-only subagent event bridge) when installed
    const subagents = await resolveSubagentsExtension(effectiveDataDir, piAgentDir, harnessesDir);
    if (subagents.installed) {
      if (subagents.extensionPath && !subagents.alreadyAutoLoaded) {
        args.push('-e', subagents.extensionPath);
      }
      const bridgeExtPath = resolveSinkSubagentBridgeExtensionPath();
      if (fs.existsSync(bridgeExtPath)) {
        args.push('-e', bridgeExtPath);
      }
    }

    // SINK-44: Build allowlisted child env with isolated PI_CODING_AGENT_DIR and this Pi's model gateway pass in each
    // provider's key variable (M3): the providers' keys stay in Core.
    const harnessesBin = path.join(
      getHarnessesPrefixDir(effectiveDataDir, harnessesDir),
      'node_modules',
      '.bin',
    );
    const harnessesBinFound = (await lookAt(harnessesBin))?.type === 'directory';
    // Pi's models file is the owner's: Sink never writes it (GPT's M3 re-checks). Sink's providers go to this Pi
    // through Sink's own add-on and a providers file Sink adds to its own place in Pi's folder (named after its
    // content, never changed or removed). Made last, right before the start.
    const providersFile = await writePiProvidersFile(effectiveDataDir, ctx.litellm);
    const pass = issueHarnessPass(ctx.litellm, 'Pi', PI_FORMATS);
    const door = await openDoorFor(ctx, log);
    if (door) args.push('-e', resolveSinkPiExtensionPath('sink-agents'));
    const git = await openGitFor(ctx, log);
    const passes = [pass, door, git].filter((p) => p !== null);
    const revokePasses = () => passes.forEach((p) => p.revoke());
    const chatMark = chatMarkEnv(ctx);
    const childEnv = buildPiChildEnv({
      chatMark,
      git: git?.env,
      harnessesBin: harnessesBinFound ? harnessesBin : undefined,
      piAgentDir,
      providersFile,
      providerKeys: passKeys(ctx.litellm.providers, PI_FORMATS, pass.pass),
      door,
    });

    log('info', 'Spawning Pi RPC process', {
      processId,
      binPath: resolvedBin.binPath,
      cwd: ctx.projectPath,
      piPermissionMode,
      permissionsLoaded,
      subagentsLoaded: subagents.installed,
    });

    let child: ReturnType<typeof launchAgentProgram>;
    try {
      child = launchAgentProgram(resolvedBin.binPath, args, {
        cwd: ctx.projectPath,
        env: childEnv,
        passes,
      });
    } catch (err) {
      revokePasses();
      throw err;
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const proc: PiManagedProcess = {
      retired: false,
      processId,
      sessionId: ctx.sessionId,
      projectId: ctx.projectId,
      projectPath: ctx.projectPath,
      child,
      startedAt: nowIso,
      lastActivityAt: nowIso,
      lastActivityMs: nowMs,
      // SINK-06: Reserve process immediately so concurrent sendTurn calls cannot select it during setup.
      working: true,
      isStreaming: false,
      isCompacting: false,
      isRetrying: false,
      externalSessionId: null,
      externalSessionPath: null,
      currentModel: null,
      currentProvider: null,
      currentEffort: null,
      chosenEffort: null,
      approvalMode: legacyApprovalMode,
      piPermissionMode,
      settingsStamp: piSettingsStamp(ctx.litellm),
      mayAsk: Boolean(ctx.openAgentDoor) && !ctx.asksNobody,
      door,
      chatMark: chatMark[CHAT_MARK_ENV],
      steered: [],
      git,
      permissionsActivated: false,
      permissionsActivationError: null,
      startupExtensionErrors: [],
      stdoutBuffer: '',
      stderrLines: [],
      cmdSeq: 0,
      pendingCommands: new Map(),
      activeTurn: null,
      lastTurn: null,
      subagentOwners: new Map(),
      closed: false,
    };

    processesBySession.set(ctx.sessionId, proc);
    processesById.set(processId, proc);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      proc.stdoutBuffer += chunk;
      let newlineIdx = proc.stdoutBuffer.indexOf('\n');
      while (newlineIdx >= 0) {
        const line = proc.stdoutBuffer.slice(0, newlineIdx).trim();
        proc.stdoutBuffer = proc.stdoutBuffer.slice(newlineIdx + 1);
        if (line.length > 0) {
          handleStdoutLine(proc, line);
        }
        newlineIdx = proc.stdoutBuffer.indexOf('\n');
      }
    });

    child.stderr.setEncoding('utf8');
    // Whole lines only, so a key cut across two pieces of output is still found (review B, finding 3). Pi has only its
    // pass; the providers' keys are removed too, in case a provider sends one back in an error.
    const keys = [
      ...passes.map((p) => p.pass),
      ...providerSecrets(ctx.litellm.providers, PI_FORMATS),
    ];
    let partLine = '';
    const keepLines = (lines: string[]) => {
      for (const line of lines) {
        const trimmed = keys
          .reduce((text, key) => removeKey(text, key || null), withoutTerminalCodes(line))
          .trim();
        if (!trimmed) continue;
        proc.stderrLines.push(trimmed);
        if (proc.stderrLines.length > 40) {
          proc.stderrLines.shift();
        }
        if (proc.activeTurn?.ctx.detailedLog) {
          log('warn', `stderr: ${trimmed}`, { processId });
        }
      }
    };
    child.stderr.on('data', (chunk: string) => {
      const lines = (partLine + chunk).split(/\r?\n/);
      partLine = lines.pop() ?? '';
      keepLines(lines);
    });
    const keepLastLine = () => {
      keepLines([partLine]);
      partLine = '';
    };
    child.stderr.on('end', keepLastLine);

    const cleanupOnExit = (reason: string) => {
      if (proc.closed) return;
      proc.closed = true;
      // The passes work only while this Pi runs.
      revokePasses();

      if (processesBySession.get(proc.sessionId) === proc) {
        processesBySession.delete(proc.sessionId);
      }
      processesById.delete(proc.processId);

      // Reject all in-flight RPC commands
      for (const [id, pending] of proc.pendingCommands.entries()) {
        clearTimeout(pending.timer);
        pending.reject(
          new Error(`Pi process exited (${reason}) while waiting for "${pending.command}"`),
        );
        proc.pendingCommands.delete(id);
      }

      for (const [id, owner] of proc.subagentOwners) {
        owner.ctx.onEvent({
          type: 'agent_activity',
          active: false,
          programEnded: true,
          agent: { id, name: id, startedAt: proc.lastActivityAt },
        });
      }
      proc.subagentOwners.clear();

      // Settle active turn if any
      const turn = proc.activeTurn;
      if (turn && !turn.settled) {
        if (turn.sawAgentEnd) {
          // Process exited after agent_end: treat as settled cleanly
          const status: TurnStatus = turn.aborted
            ? 'interrupted'
            : turn.hadFatalError
              ? 'failed'
              : 'completed';
          pi.finalizeTurn(proc, turn, status, { exitAfterAgentEnd: reason });
        } else {
          const stderrTail = proc.stderrLines.slice(-6).join('\n');
          const errMessage = stderrTail
            ? `Pi process exited unexpectedly (${reason}): ${stderrTail}`
            : `Pi process exited unexpectedly (${reason}).`;
          if (!turn.aborted) {
            turn.ctx.onEvent({ type: 'error', message: errMessage, fatal: true });
          }
          pi.finalizeTurn(proc, turn, turn.aborted ? 'interrupted' : 'failed', {
            exitReason: reason,
          });
        }
      }
    };

    child.on('error', (err) => {
      log('error', 'Pi process error', { processId, error: err.message });
      cleanupOnExit(err.message);
    });

    child.on('exit', (code, signal) => {
      const reason =
        child.lostReason ?? (signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`);
      log('info', 'Pi process exited', { processId, reason });
      keepLastLine();
      cleanupOnExit(reason);
    });

    return proc;
  }

  function handleStdoutLine(proc: PiManagedProcess, line: string): void {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(line) as Record<string, unknown>;
    } catch {
      if (proc.activeTurn?.ctx.detailedLog) {
        log('warn', `Non-JSON stdout line from Pi: ${line.slice(0, 200)}`, {
          processId: proc.processId,
        });
      }
      return;
    }

    if (parsed.type === 'response') {
      const resp = parsed as unknown as PiRpcResponse;
      if (resp.id && proc.pendingCommands.has(resp.id)) {
        const pending = proc.pendingCommands.get(resp.id)!;
        clearTimeout(pending.timer);
        proc.pendingCommands.delete(resp.id);
        pending.resolve(resp);
      }
      return;
    }

    if (parsed.type === 'extension_ui_request') {
      pi.handleExtensionUiRequest(proc, parsed as unknown as PiRpcExtensionUiRequest);
      return;
    }

    pi.handleRpcEvent(proc, parsed);
  }

  async function syncProcessStateAndCapabilities(
    proc: PiManagedProcess,
    onEvent?: (event: ConnectorTurnEvent) => void,
  ): Promise<void> {
    // 1. Fetch state
    try {
      const stateResp = await pi.sendRpcCommand<{
        model?: { id?: string; provider?: string } | null;
        thinkingLevel?: string;
        isStreaming?: boolean;
        isCompacting?: boolean;
        sessionFile?: string;
        sessionId?: string;
      }>(proc, { type: 'get_state' }, 10_000);

      if (stateResp.success && stateResp.data) {
        const d = stateResp.data;
        proc.isStreaming = Boolean(d.isStreaming);
        proc.isCompacting = Boolean(d.isCompacting);
        if (d.model?.id) {
          proc.currentModel = d.model.id;
          proc.currentProvider = d.model.provider || 'litellm';
        }
        if (typeof d.thinkingLevel === 'string') {
          proc.currentEffort = d.thinkingLevel;
        }
        proc.externalSessionId = d.sessionId ?? null;
        proc.externalSessionPath = d.sessionFile ?? null;
        if (proc.externalSessionId && proc.externalSessionPath && onEvent) {
          onEvent({
            type: 'external_session_id',
            externalSessionId: proc.externalSessionId,
            externalSessionPath: proc.externalSessionPath,
          });
        }
      }
    } catch (err) {
      log('warn', 'get_state failed during Pi init', {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    // 2. Fetch live commands (best-effort, non-blocking for turn failure). Pi's models come from Settings → Providers.
    const [commandsResult] = await Promise.allSettled([
      pi.sendRpcCommand<{
        commands?: Array<{
          name: string;
          description?: string;
          source?: string;
        }>;
      }>(proc, { type: 'get_commands' }, 8000),
    ]);

    let updatedCaps = false;

    let rawCommands: Array<{ name: string; description?: string; source?: string }> | null = null;
    if (
      commandsResult.status === 'fulfilled' &&
      commandsResult.value.success &&
      Array.isArray(commandsResult.value.data?.commands)
    ) {
      rawCommands = commandsResult.value.data.commands;
      const mappedCommands: HarnessSlashCommand[] = commandsResult.value.data.commands.map((c) => {
        const name = c.name.startsWith('/') ? c.name : `/${c.name}`;
        let source: HarnessSlashCommand['source'] = 'custom';
        if (c.source === 'extension') source = 'extension';
        else if (c.source === 'skill') source = 'skill';
        else if (c.source === 'builtin') source = 'builtin';
        return {
          name,
          description: c.description,
          source,
          raw: c,
        };
      });
      // Merge with baseline `/compact` if not already listed
      if (!mappedCommands.some((c) => c.name === '/compact')) {
        mappedCommands.unshift(...BASELINE_PI_COMMANDS);
      }
      pi.cachedCommands = mappedCommands;
      updatedCaps = true;
    }

    // SINK-02: Verify that @pi-kit/permissions actually loaded and activated when required.
    if (proc.piPermissionMode === 'rules') {
      const check = verifyPiPermissionExtensionActivated({
        commands: rawCommands,
        extensionErrors: proc.startupExtensionErrors,
        stderrLines: proc.stderrLines,
      });
      proc.permissionsActivated = check.activated;
      proc.permissionsActivationError = check.reason ?? null;
    } else {
      proc.permissionsActivated = false;
      proc.permissionsActivationError = null;
    }

    if (updatedCaps) {
      pi.cachedCapabilitiesAt = new Date().toISOString();
      if (onEvent) {
        const litellmCfg = getLiteLLM();
        const permsInstalled = (await resolvePiPermissionsExtension(dataDir, harnessesDir))
          .installed;
        const merged = pi.mergeModels(litellmCfg);
        const anyModelSupportsEffort = merged.some((m) => m.supportsEffort);
        onEvent({
          type: 'capabilities',
          capabilities: {
            harnessId: 'pi',
            updatedAt: pi.cachedCapabilitiesAt,
            models: merged,
            defaultModel: pi.resolveDefaultPiModel(litellmCfg),
            effortLevels: anyModelSupportsEffort ? PI_EFFORT_LEVELS : [],
            defaultEffort: anyModelSupportsEffort ? proc.currentEffort || 'medium' : null,
            slashCommands: pi.cachedCommands,
            permissionModeGroups: buildPiPermissionModeGroups(permsInstalled),
          },
        });
      }
    }
  }

  async function findSessionFileOnDisk(
    effectiveDataDir: string,
    projectPath: string,
    externalSessionId: string,
    externalSessionPath?: string | null,
  ): Promise<string | null> {
    if (externalSessionPath && (await lookAt(externalSessionPath))?.type === 'file') {
      return externalSessionPath;
    }
    const piAgentDir = getPiAgentDir(effectiveDataDir);
    const files = await collectProjectSessionFiles(piAgentDir, projectPath);
    for (const file of files) {
      const header = await parseSessionHeader(file);
      const id = deriveSessionIdFromFile(file, header);
      if (id === externalSessionId || path.basename(file).includes(externalSessionId)) {
        return file;
      }
    }
    return null;
  }

  async function terminateProcess(proc: PiManagedProcess): Promise<void> {
    if (proc.closed) return;
    try {
      proc.child.stdin.end();
    } catch {
      // ignore
    }

    await new Promise<void>((resolve) => {
      if (proc.closed) {
        resolve();
        return;
      }
      const forceTimer = setTimeout(() => {
        if (!proc.closed) {
          try {
            proc.child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }
        resolve();
      }, 2500);

      proc.child.once('exit', () => {
        clearTimeout(forceTimer);
        resolve();
      });

      try {
        // Send SIGTERM to Pi itself (not process group, so background agent processes keep running per HARNESSES.md)
        proc.child.kill('SIGTERM');
      } catch {
        clearTimeout(forceTimer);
        resolve();
      }
    });
  }

  return {
    findReusableWarmProcess,
    spawnPiProcess,
    handleStdoutLine,
    syncProcessStateAndCapabilities,
    findSessionFileOnDisk,
    terminateProcess,
  };
}

/**
 * What a Pi reads only when it starts: each provider's format and models (its models file). A Pi with another stamp
 * is never used again (review B, finding 1). A provider's address and key aren't in it: the model gateway uses the ones
 * Settings has now on each call (M3), so changing them needs no new Pi.
 */
export function piSettingsStamp(litellm: LiteLLMRuntimeConfig): string {
  const providers = piProviders(litellm.providers).map((p) => {
    const { format } = piApiOf(p, '');
    return [p.id, format, modelsIn(p, format)];
  });
  return crypto.createHash('sha256').update(JSON.stringify(providers)).digest('hex');
}

export interface PiProcesses {
  findReusableWarmProcess(
    projectPath: string,
    piPermissionMode: PiPermissionMode,
    sessionId: string,
    settingsStamp: string,
    mayAsk: boolean,
  ): PiManagedProcess | undefined;
  spawnPiProcess(
    ctx: SendTurnContext,
    piPermissionMode: PiPermissionMode,
  ): Promise<PiManagedProcess>;
  handleStdoutLine(proc: PiManagedProcess, line: string): void;
  syncProcessStateAndCapabilities(
    proc: PiManagedProcess,
    onEvent?: (event: ConnectorTurnEvent) => void,
  ): Promise<void>;
  findSessionFileOnDisk(
    effectiveDataDir: string,
    projectPath: string,
    externalSessionId: string,
    externalSessionPath?: string | null,
  ): Promise<string | null>;
  terminateProcess(proc: PiManagedProcess): Promise<void>;
}
