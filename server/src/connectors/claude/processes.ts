// Starting a Claude Code session, feeding it messages, changing its settings, and closing it.
import crypto from 'node:crypto';
import { claudeCodeSpawner } from '../claude-spawn.js';
import {
  buildClaudeApprovalRequest,
  type ClaudeCanUseToolContext,
  type ClaudeEffortLevel,
  type ClaudePermissionMode,
  type ClaudePermissionResult,
  claudePlanState,
  type ClaudeSdkOptions,
  type ClaudeSdkQuery,
  type ClaudeSdkUserMessage,
  claudeSecrets,
  redactSecrets,
  resolveClaudeApprovalToPermissionResult,
  trackClaudePlanInput,
} from '../claude-utils.js';
import { ASK_CALL_LIMIT_MS, ASK_SERVER, onlyLooks, openDoorFor } from '../ask-others.js';
import { chatMarkEnv } from '../chat-mark.js';
import { openGitFor } from '../github-for-agents.js';
import type { SendTurnContext } from '../types.js';
import { type IssuedPass, PASS_HEADER } from '../../model-gateway.js';
import type { ClaudeEnv } from './models.js';
import { AsyncMessageChannel, type SessionProcess, VALID_EXTRA_PERMISSION_MODES } from './types.js';
import type { ClaudeRuntime } from './runtime.js';
import { withoutTerminalCodes } from '../../plain-text.js';

/**
 * Whether Claude Code is started so that Bypass Permissions can be picked while it runs; the mode it starts in stays the
 * chat's own. Without this it refuses the switch ("not launched with --dangerously-skip-permissions", checked with
 * 2.1.358). Run as root it refuses to start with it, so there only a chat already in Bypass gets it. Sink's own user
 * tells: on one computer the agents run as the same one, and in the two boxes neither is root.
 */
function mayGetBypass(mode: ClaudePermissionMode): boolean {
  return mode === 'bypassPermissions' || process.getuid?.() !== 0;
}

export function createClaudeProcesses(claude: ClaudeRuntime): ClaudeProcesses {
  const { opts, log, processesBySession, processesById } = claude;

  // ==========================================================================
  // Session Process Lifecycle
  // ==========================================================================

  async function closeSessionProcess(proc: SessionProcess): Promise<void> {
    if (proc.closed) return;
    proc.closed = true;
    proc.working = false;
    claude.clearResumedIdleTimer(proc);
    claude.endReportedAgents(proc);
    proc.lastTurn = null;

    processesById.delete(proc.processId);
    if (processesBySession.get(proc.sessionId) === proc) {
      processesBySession.delete(proc.sessionId);
    }

    proc.inputChannel.close();
    proc.revokePasses();

    try {
      if (proc.activeTurn && !proc.activeTurn.settled) {
        proc.activeTurn.interrupted = true;
        if (typeof proc.query.interrupt === 'function') {
          await proc.query.interrupt().catch(() => {});
        }
      }
    } catch {
      // ignore interrupt errors during shutdown
    }

    try {
      proc.abortController.abort();
    } catch {
      // ignore
    }

    try {
      if (typeof proc.query.close === 'function') {
        proc.query.close();
      } else if (typeof proc.query.return === 'function') {
        await proc.query.return(undefined).catch(() => {});
      }
    } catch {
      // ignore
    }

    if (proc.activeTurn && !proc.activeTurn.settled) {
      claude.settleTurn(proc, proc.activeTurn, {
        status: 'interrupted',
      });
    }
  }

  function startPumpLoop(proc: SessionProcess): void {
    void (async () => {
      try {
        for await (const msg of proc.query) {
          if (proc.closed) break;
          if (msg && typeof msg === 'object') {
            await claude.handleSdkMessage(proc, msg);
          }
        }
      } catch (err) {
        if (!proc.closed) {
          const rawMsg = err instanceof Error ? err.message : String(err);
          const stderrInfo = withoutTerminalCodes(proc.stderrTail).trim();
          const detail =
            stderrInfo && !rawMsg.includes(stderrInfo) ? `${rawMsg}\n${stderrInfo}` : rawMsg;
          log(
            'error',
            `Claude query stream error (session=${proc.sessionId})`,
            redactSecrets(detail, claudeSecrets(opts.litellm())),
          );

          if (proc.activeTurn && !proc.activeTurn.settled) {
            const isAbort =
              proc.activeTurn.interrupted ||
              proc.abortController.signal.aborted ||
              rawMsg.toLowerCase().includes('abort');
            claude.settleTurn(proc, proc.activeTurn, {
              status: isAbort ? 'interrupted' : 'failed',
              errorMessage: isAbort ? undefined : detail,
            });
          }
        }
      } finally {
        proc.closed = true;
        proc.working = false;
        proc.revokePasses();
        processesById.delete(proc.processId);
        if (processesBySession.get(proc.sessionId) === proc) {
          processesBySession.delete(proc.sessionId);
        }
        proc.inputChannel.close();
        claude.endReportedAgents(proc);

        if (proc.activeTurn && !proc.activeTurn.settled) {
          const stderrInfo = withoutTerminalCodes(proc.stderrTail).trim();
          claude.settleTurn(proc, proc.activeTurn, {
            status: proc.activeTurn.interrupted ? 'interrupted' : 'failed',
            errorMessage: proc.activeTurn.interrupted
              ? undefined
              : stderrInfo || 'Claude Code process ended before completing the turn.',
          });
        }
      }
    })();
  }

  /** SINK-17: Throws when Claude Code didn't take the effort; it's never recorded as applied then. */
  async function applyEffortToProcess(
    proc: SessionProcess,
    effort: ClaudeEffortLevel,
  ): Promise<void> {
    if (proc.closed || proc.currentEffort === effort) return;
    if (typeof proc.query.applyFlagSettings === 'function') {
      await proc.query.applyFlagSettings({ effortLevel: effort });
    } else if (typeof proc.query.setEffort === 'function') {
      await proc.query.setEffort(effort);
    } else {
      throw new Error("This Claude Code version can't change the effort of a running session.");
    }
    proc.currentEffort = effort;
  }

  async function applyPermissionModeToProcess(
    proc: SessionProcess,
    mode: ClaudePermissionMode,
  ): Promise<void> {
    if (proc.closed) {
      throw new Error('Claude Code process is closed');
    }
    if (mode === proc.currentPermissionMode) return;
    if (typeof proc.query.setPermissionMode !== 'function') {
      throw new Error('Claude Code SDK process does not support live setPermissionMode()');
    }

    try {
      const res = await proc.query.setPermissionMode(mode);
      const reported =
        res && typeof res === 'object' && typeof (res as Record<string, unknown>).mode === 'string'
          ? ((res as Record<string, unknown>).mode as ClaudePermissionMode)
          : mode;
      // SINK-73: Verify SDK did not reject or silently downgrade the requested mode.
      if (VALID_EXTRA_PERMISSION_MODES.has(reported) && reported !== mode) {
        proc.currentPermissionMode = reported;
        throw new Error(
          `Claude Code applied permission mode "${reported}" instead of requested "${mode}"`,
        );
      }
      proc.currentPermissionMode = mode;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log('warn', `setPermissionMode(${mode}) failed on warm Claude process`, msg);
      throw new Error(`Claude Code rejected permission mode "${mode}": ${msg}`, { cause: err });
    }
  }

  async function spawnSessionProcess(
    ctx: SendTurnContext,
    started: ClaudeEnv,
    permissionMode: ClaudePermissionMode,
    effort: ClaudeEffortLevel | null,
    model: string | null,
  ): Promise<SessionProcess> {
    ctx.onEvent({ type: 'cold_start', message: 'Starting Claude Code…' });
    // The login it starts on, taken before any wait: a login change while it starts makes it one on the login before.
    const signIn = claude.signIn;
    const {
      fingerprint: envFingerprint,
      appliedLimits,
      limitsSignature: appliedLimitsSignature,
    } = started;

    const { mod } = await claude.loadClaudeSdk();
    const claudeExe = await claude.resolveClaudeExecutable(ctx.dataDir);
    const abortController = new AbortController();
    const inputChannel = new AsyncMessageChannel<ClaudeSdkUserMessage>();
    const processId = `claude-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();

    // Forward-declared process reference for canUseTool & stderr closures
    let procRef: SessionProcess | null = null;

    const canUseTool = async (
      toolName: string,
      input: Record<string, unknown>,
      context: ClaudeCanUseToolContext,
    ): Promise<ClaudePermissionResult> => {
      if (onlyLooks(toolName))
        return { behavior: 'allow', updatedInput: input, toolUseID: context.toolUseID };
      // A background subagent can ask after its turn ended: the turn is reopened for it.
      const activeTurn = procRef
        ? procRef.activeTurn && !procRef.activeTurn.settled
          ? procRef.activeTurn
          : claude.resumeLastTurn(procRef)
        : null;
      if (!activeTurn) {
        return {
          behavior: 'deny',
          message: 'No active turn available to handle tool approval.',
          toolUseID: context.toolUseID,
        };
      }

      if (toolName === 'ExitPlanMode' && !context.agentID) {
        const plan = claude.planTrackerFor(activeTurn.ctx.sessionId);
        if (trackClaudePlanInput(plan, toolName, input, context.toolUseID ?? '')) {
          activeTurn.ctx.onEvent({ type: 'plan_updated', plan: claudePlanState(plan) });
        }
      }

      const approvalId = `claude-appr-${crypto.randomUUID()}`;
      const request = await buildClaudeApprovalRequest({
        approvalId,
        toolName,
        input,
        context,
        projectPath: activeTurn.ctx.projectPath,
      });

      // Wait for user decision OR SDK abort signal
      const abortPromise = new Promise<never>((_, reject) => {
        if (context.signal.aborted) {
          reject(new Error('Approval aborted'));
          return;
        }
        const onAbort = () => reject(new Error('Approval aborted'));
        context.signal.addEventListener('abort', onAbort, { once: true });
      });

      try {
        const resolution = await Promise.race([
          activeTurn.ctx.requestApproval(request),
          abortPromise,
        ]);
        return resolveClaudeApprovalToPermissionResult(
          request,
          input,
          resolution,
          context.toolUseID,
        );
      } catch {
        return {
          behavior: 'deny',
          message: 'Tool approval cancelled.',
          interrupt: true,
          toolUseID: context.toolUseID,
        };
      }
    };

    const onStderr = (chunk: string) => {
      const clean = redactSecrets(chunk, claudeSecrets(ctx.litellm));
      if (procRef) {
        procRef.stderrTail = (procRef.stderrTail + clean).slice(-4096);
      }
      if (ctx.detailedLog && clean.trim()) {
        log('info', `stderr: ${withoutTerminalCodes(clean).trim()}`);
      }
    };

    // The program's own model gateway pass (M3), made now and ended with the program: never a provider's key.
    const env = { ...started.env, ...chatMarkEnv(ctx) };
    let issued: IssuedPass | null = null;
    if (started.gateway) {
      issued = started.gateway.door.issue(started.gateway.grant);
      if (started.gateway.passIn === 'key') env.ANTHROPIC_API_KEY = issued.pass;
      else env.ANTHROPIC_CUSTOM_HEADERS = `${PASS_HEADER}: ${issued.pass}`;
    }

    // Sink's tools to ask other agents, for this chat only. The pass travels over the program's input, not on its command
    // line or in its environment (checked with Claude Code 2.1.357).
    const door = await openDoorFor(ctx, log);
    const git = await openGitFor(ctx, log);
    Object.assign(env, git?.env);
    const passes = [issued, door, git].filter((p) => p !== null);
    const revokePasses = () => passes.forEach((p) => p.revoke());

    // The SDK starts Claude Code and doesn't tell which process it is; Sink's launcher does.
    const launch = claudeCodeSpawner(onStderr, passes);
    let program: ReturnType<typeof launch> | null = null;

    const sdkOptions: ClaudeSdkOptions = {
      cwd: ctx.projectPath,
      env,
      // Claude Code's own standard instructions, as in the Terminal. Left out, the SDK sends a minimal prompt without them.
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      includePartialMessages: true,
      forwardSubagentText: true,
      thinking: { type: 'adaptive', display: 'summarized' },
      permissionMode,
      allowDangerouslySkipPermissions: mayGetBypass(permissionMode),
      canUseTool,
      askWhenAutoModeCannotCheck: true,
      settingSources: ['user', 'project', 'local'],
      abortController,
      stderr: onStderr,
      // Through Sink's agent launcher, which ends the passes when Claude Code ends.
      spawnClaudeCodeProcess: (options) => (program = launch(options)),
    };

    if (door) {
      sdkOptions.mcpServers = {
        [ASK_SERVER]: {
          type: 'http',
          url: door.url,
          headers: { Authorization: `Bearer ${door.pass}` },
          timeout: ASK_CALL_LIMIT_MS,
          alwaysLoad: true,
        },
      };
    }

    if (claudeExe) {
      sdkOptions.pathToClaudeCodeExecutable = claudeExe;
    }

    if (ctx.externalSessionId) {
      sdkOptions.resume = ctx.externalSessionId;
    }

    if (model) {
      sdkOptions.model = model;
    }

    if (effort) {
      sdkOptions.effort = effort;
    }

    let query: ClaudeSdkQuery;
    try {
      query = mod.query({
        prompt: inputChannel,
        options: sdkOptions,
      });
    } catch (err) {
      revokePasses();
      throw err;
    }

    const configuredContextWindow = appliedLimits.contextWindow ?? null;

    const proc: SessionProcess = {
      retired: false,
      signIn,
      limitRefusal: null,
      processId,
      pid: () => program?.pid,
      sessionId: ctx.sessionId,
      projectId: ctx.projectId,
      projectPath: ctx.projectPath,
      startedAt: nowIso,
      lastActivityAt: nowIso,
      working: false,
      closed: false,
      externalSessionId: ctx.externalSessionId,
      envFingerprint,
      appliedLimitsSignature,
      currentModel: model,
      askedModel: null,
      modelPrefix: '',
      anthropicRoutes: started.gateway?.grant.anthropicRoutes ?? {},
      // Without a gateway pass Claude Code runs on its own sign-in, exactly as by hand.
      anthropicLogin: started.gateway?.grant.anthropicLogin ?? true,
      reportsOwnModels: started.ownModels,
      currentEffort: effort,
      currentApprovalMode: ctx.approvalMode,
      currentPermissionMode: permissionMode,
      knownContextWindow: configuredContextWindow,
      configuredContextWindow,
      capabilitiesQueried: false,
      abortController,
      inputChannel,
      query,
      activeTurn: null,
      lastTurn: null,
      backgroundTasks: new Set(),
      reportedAgents: new Set(),
      otherTasks: new Set(),
      resumedIdleTimer: null,
      stderrTail: '',
      revokePasses,
    };

    procRef = proc;
    processesBySession.set(ctx.sessionId, proc);
    processesById.set(processId, proc);

    startPumpLoop(proc);
    return proc;
  }

  return {
    closeSessionProcess,
    startPumpLoop,
    applyEffortToProcess,
    applyPermissionModeToProcess,
    spawnSessionProcess,
  };
}

export interface ClaudeProcesses {
  closeSessionProcess(proc: SessionProcess): Promise<void>;
  startPumpLoop(proc: SessionProcess): void;
  applyEffortToProcess(proc: SessionProcess, effort: ClaudeEffortLevel): Promise<void>;
  applyPermissionModeToProcess(proc: SessionProcess, mode: ClaudePermissionMode): Promise<void>;
  spawnSessionProcess(
    ctx: SendTurnContext,
    started: ClaudeEnv,
    permissionMode: ClaudePermissionMode,
    effort: ClaudeEffortLevel | null,
    model: string | null,
  ): Promise<SessionProcess>;
}
