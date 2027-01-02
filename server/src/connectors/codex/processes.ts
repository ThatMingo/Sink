// Starting Codex's app server, keeping one per project, and short one-off connections.
import path from 'node:path';
import type { HarnessCapabilitiesCache } from '@sink/shared';
import {
  buildCodexChildEnv,
  CodexRpcClient,
  type CodexSkillMetadata,
  ensureCodexConfigToml,
  getCodexHomeDir,
  resolveCodexBinary,
} from '../codex-rpc.js';
import { issueHarnessPass, passKeys, providerSecrets } from '../harness-providers.js';
import { HarnessNotInstalledError, type LiteLLMRuntimeConfig } from '../types.js';
import type { ActiveTurnState, CodexProcessEntry } from './types.js';
import type { CodexRuntime } from './runtime.js';

export function createCodexProcesses(codex: CodexRuntime): CodexProcesses {
  const { opts, log, processesByKey, processesById, seenRequestedModels } = codex;

  async function refreshCapabilitiesFromClient(
    entry: CodexProcessEntry,
    litellmConfig: LiteLLMRuntimeConfig,
  ): Promise<HarnessCapabilitiesCache> {
    try {
      // Codex's models come from Settings → Providers and its own sign-in, never from its model/list (step 10).
      const [skillsRes] = await Promise.allSettled([
        entry.client.request<{ data?: Array<{ cwd: string; skills: CodexSkillMetadata[] }> }>(
          'skills/list',
          { cwds: [entry.projectPath] },
          15_000,
        ),
      ]);

      if (skillsRes.status === 'fulfilled' && Array.isArray(skillsRes.value?.data)) {
        const allSkills: CodexSkillMetadata[] = [];
        for (const group of skillsRes.value.data) {
          if (Array.isArray(group.skills)) {
            allSkills.push(...group.skills);
          }
        }
        codex.cachedSkills = allSkills;
      }

      codex.capabilitiesUpdatedAt = new Date().toISOString();
      entry.capabilitiesFetched = true;
    } catch (err) {
      log('warn', `Failed to query Codex model/list or skills/list: ${String(err)}`);
    }

    return codex.buildCapabilitiesSnapshot(litellmConfig);
  }

  async function getOrSpawnProcess(
    projectPath: string,
    litellmConfig: LiteLLMRuntimeConfig,
    dataDir: string,
    requestedModel?: string | null,
    onColdStart?: () => void,
  ): Promise<CodexProcessEntry> {
    const resolvedProject = path.resolve(projectPath);
    // One program per project; the providers it got are in its catalogHash.
    const poolKey = resolvedProject;

    if (requestedModel && requestedModel.trim()) {
      seenRequestedModels.add(requestedModel.trim());
    }

    const resolvedBin = await resolveCodexBinary(dataDir, opts.harnessesDir);
    const codexHome = getCodexHomeDir(dataDir);
    const ensured = await ensureCodexConfigToml(codexHome, litellmConfig, {
      extraModelSlugs: [...seenRequestedModels],
      chosenModel: requestedModel,
      binPath: resolvedBin?.binPath,
      dataDir,
    });
    // The catalog and Sink's settings on its command line: a change restarts an idle process. A provider's address and key
    // aren't in them: the model gateway uses the ones Settings has now on each call (M3).
    const catalogHash = `${ensured.catalogHash}:${ensured.configHash ?? ''}`;

    const existing = processesByKey.get(poolKey);
    // A program on an older login never serves work on this one (GPT's third M3 re-check): treated as changed settings.
    if (existing && existing.client.isAlive) {
      const configChanged =
        existing.catalogHash !== catalogHash || existing.signIn !== codex.signIn;
      if (!configChanged) {
        existing.lastActivityAt = new Date().toISOString();
        return existing;
      }
      processesByKey.delete(poolKey);
      if (existing.activeTurnsByThread.size > 0) {
        // A running turn finishes in the old program (closed once idle, like a retired one); this turn and every
        // next one get a new program with the new settings and keys (review B, finding 2).
        log('info', `Codex settings changed while ${existing.processId} works: starting a new one`);
      } else {
        log(
          'info',
          `Restarting idle warm Codex process (${existing.processId}) to load updated model catalog/config`,
        );
        processesById.delete(existing.processId);
        await existing.client.close();
      }
    } else if (existing) {
      processesByKey.delete(poolKey);
      processesById.delete(existing.processId);
    }

    if (!resolvedBin) {
      throw new Error('Codex CLI (`codex`) is not installed or not executable.');
    }

    onColdStart?.();

    // This program's model gateway pass, in each provider's key variable; it stops working when the program ends.
    const pass = issueHarnessPass(litellmConfig, 'Codex', 'openai');
    const env = buildCodexChildEnv({
      codexHome,
      dataDir,
      harnessesDir: opts.harnessesDir,
      providerKeys: passKeys(litellmConfig.providers, 'openai', pass.pass),
    });

    const processId = `codex-${++codex.processSeq}-${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();

    let client: CodexRpcClient;
    try {
      client = new CodexRpcClient({
        binPath: resolvedBin.binPath,
        configArgs: ensured.configArgs,
        cwd: resolvedProject,
        env,
        moreSecretsToRedact: [pass.pass, ...providerSecrets(litellmConfig.providers, 'openai')],
        passes: [pass],
        onNotification: (method, params) => codex.handleNotification(entry, method, params),
        onServerRequest: (id, method, params) =>
          codex.handleServerRequest(entry, id, method, params),
        onLog: log,
        onExit: ({ code, signal, error, lost }) => {
          pass.revoke();
          for (const pass of [...entry.threadPasses.values()].flat()) pass.revoke();
          entry.threadPasses.clear();
          if (processesByKey.get(poolKey) === entry) processesByKey.delete(poolKey);
          processesById.delete(processId);

          const reason = error
            ? `Codex process failed: ${error.message}`
            : lost
              ? `Codex stopped: ${lost}`
              : `Codex process exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'null'})`;

          for (const turnState of [...entry.activeTurnsByThread.values()]) {
            codex.closeOpenThinkingItems(turnState);
            turnState.ctx.onEvent({ type: 'error', message: reason, fatal: true });
            turnState.ctx.onEvent({
              type: 'completed',
              status: 'failed',
              answerText: turnState.lastAgentMessageText,
              modelUsed: turnState.modelUsed,
              effortUsed: turnState.effortUsed,
            });
            codex.finishTurn(entry, turnState);
          }
        },
      });
    } catch (err) {
      pass.revoke();
      throw err;
    }

    const entry: CodexProcessEntry = {
      processId,
      poolKey,
      projectPath: resolvedProject,
      catalogHash,
      client,
      startedAt: nowIso,
      lastActivityAt: nowIso,
      loadedThreads: new Set<string>(),
      threadProviders: new Map<string, string>(),
      threadPasses: new Map<string, Array<{ revoke(): void }>>(),
      activeTurnsByThread: new Map<string, ActiveTurnState>(),
      activeTurnsBySession: new Map<string, ActiveTurnState>(),
      chats: new Set<string>(),
      knownSubagentNames: new Map<string, string>(),
      capabilitiesFetched: false,
      signIn: codex.signIn,
    };

    try {
      await client.initialize(20_000);
    } catch (err) {
      await client.close();
      pass.revoke();
      throw err;
    }

    // The login changed while it started: it holds the old one, so it serves nothing; this work gets a program on the
    // login signed in now (GPT's third M3 re-check: starting and running programs pass the same check).
    if (entry.signIn !== codex.signIn) {
      log(
        'info',
        `Codex ${processId} started on the login before; starting one on the current login`,
      );
      await client.close();
      return getOrSpawnProcess(projectPath, litellmConfig, dataDir, requestedModel, onColdStart);
    }

    processesByKey.set(poolKey, entry);
    processesById.set(processId, entry);
    return entry;
  }

  function holdChat(entry: CodexProcessEntry, sessionId: string): void {
    if (entry.chats.has(sessionId)) return;
    for (const other of processesById.values()) other.chats.delete(sessionId);
    entry.chats.add(sessionId);
    processesById.changed();
  }

  function findAnyAliveClient(): CodexRpcClient | null {
    for (const entry of processesById.values()) {
      if (entry.client.isAlive) {
        return entry.client;
      }
    }
    return null;
  }

  /**
   * What a sign-in's Codex writes stays out of Sink's log: it can hold the device code, even before Sink has it to
   * take out (review B second re-check, 22). One line says that it wrote a warning or error, without its words.
   */
  function privateLog(): (level: 'info' | 'warn' | 'error', msg: string) => void {
    let told = false;
    return (level) => {
      if (level === 'info' || told) return;
      told = true;
      log(
        level,
        'Codex sign-in: Codex wrote a diagnostic line; not shown, as it may hold a sign-in code.',
      );
    };
  }

  async function withOneShotClient<T>(
    cwd: string,
    dataDir: string,
    fn: (client: CodexRpcClient) => Promise<T>,
    onNotification?: (method: string, params: unknown) => void,
    oneShot: OneShotOptions = {},
  ): Promise<T> {
    const resolvedBin = await resolveCodexBinary(dataDir, opts.harnessesDir);
    if (!resolvedBin) {
      throw new HarnessNotInstalledError('Codex CLI (`codex`) is not installed.');
    }
    const litellmConfig = opts.litellm();
    const codexHome = getCodexHomeDir(dataDir);
    const { configArgs } = await ensureCodexConfigToml(codexHome, litellmConfig, {
      extraModelSlugs: [...seenRequestedModels],
      binPath: resolvedBin.binPath,
      dataDir,
    });
    const pass = issueHarnessPass(litellmConfig, 'Codex', 'openai');
    const env = buildCodexChildEnv({
      codexHome,
      dataDir,
      harnessesDir: opts.harnessesDir,
      providerKeys: passKeys(litellmConfig.providers, 'openai', pass.pass),
    });

    try {
      const client = new CodexRpcClient({
        binPath: resolvedBin.binPath,
        configArgs,
        cwd,
        env,
        moreSecretsToRedact: [pass.pass, ...providerSecrets(litellmConfig.providers, 'openai')],
        passes: [pass],
        onLog: oneShot.privateOutput ? privateLog() : log,
        ...(onNotification ? { onNotification } : {}),
      });
      try {
        try {
          await client.initialize(15_000);
        } catch (err) {
          // Why it didn't start may be in the log, also for a sign-in: Sink asks for a code only after this.
          if (oneShot.privateOutput)
            log('error', `Codex sign-in: ${err instanceof Error ? err.message : String(err)}`);
          throw err;
        }
        return await fn(client);
      } finally {
        await client.close();
      }
    } finally {
      pass.revoke();
    }
  }

  /** Questions waiting for the one program below, and whether it runs. */
  const questions: Array<{
    ask: (client: CodexRpcClient) => Promise<void>;
    fail: (err: unknown) => void;
  }> = [];
  let answering = false;

  function withSharedClient<T>(
    dataDir: string,
    fn: (client: CodexRpcClient) => Promise<T>,
  ): Promise<T> {
    const answer = new Promise<T>((resolve, reject) =>
      questions.push({ ask: (client) => fn(client).then(resolve, reject), fail: reject }),
    );
    if (!answering) {
      answering = true;
      let done = false;
      // In Codex's own folder, as for the sign-in: the program belongs to no project.
      void withOneShotClient(getCodexHomeDir(dataDir), dataDir, async (client) => {
        while (questions.length > 0)
          await Promise.all(questions.splice(0).map(({ ask }) => ask(client)));
        // From here on the program ends: the next question starts a new one.
        done = true;
        answering = false;
      }).catch((err: unknown) => {
        // All were answered and only its end failed: what waits now is for the next program.
        if (done) return;
        answering = false;
        for (const { fail } of questions.splice(0)) fail(err);
      });
    }
    return answer;
  }

  return {
    refreshCapabilitiesFromClient,
    getOrSpawnProcess,
    holdChat,
    findAnyAliveClient,
    withOneShotClient,
    withSharedClient,
  };
}

export interface CodexProcesses {
  refreshCapabilitiesFromClient(
    entry: CodexProcessEntry,
    litellmConfig: LiteLLMRuntimeConfig,
  ): Promise<HarnessCapabilitiesCache>;
  getOrSpawnProcess(
    projectPath: string,
    litellmConfig: LiteLLMRuntimeConfig,
    dataDir: string,
    requestedModel?: string | null,
    onColdStart?: () => void,
  ): Promise<CodexProcessEntry>;
  /** This chat runs in this program from now on. */
  holdChat(entry: CodexProcessEntry, sessionId: string): void;
  findAnyAliveClient(): CodexRpcClient | null;
  withOneShotClient<T>(
    cwd: string,
    dataDir: string,
    fn: (client: CodexRpcClient) => Promise<T>,
    onNotification?: (method: string, params: unknown) => void,
    oneShot?: OneShotOptions,
  ): Promise<T>;
  /**
   * A question that belongs to no project's folder. Those asked at the same time share one short-lived program: opening
   * Sink asks for the chats of every project at once.
   */
  withSharedClient<T>(dataDir: string, fn: (client: CodexRpcClient) => Promise<T>): Promise<T>;
}

export interface OneShotOptions {
  /** Codex's own output (its log lines) never reaches Sink's log: a sign-in, whose output can hold its code. */
  privateOutput?: boolean;
}
