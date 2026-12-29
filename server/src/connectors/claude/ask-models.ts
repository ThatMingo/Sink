// Asks Claude Code which models it offers, with no message sent: Claude Code starts, answers, and is closed. No model
// is asked anything, so it costs nothing. Used for its own sign-in's models (going public, step 9) and for the effort
// levels of a provider's model when the user opens the model and effort picker (owner, 2026-12-22).
import { ensureHarnessSettingsFolder, settingsFolderOf } from '../../agents/config-files.js';
import { getAgentTempDir } from '../../agents/paths.js';
import { PASS_HEADER } from '../../model-gateway.js';
import { workspaceHost } from '../../workspace/host.js';
import { claudeCodeSpawner } from '../claude-spawn.js';
import { providerModelId, providerOfModel } from '../harness-providers.js';
import type { ClaudeRuntime } from './runtime.js';
import type { ClaudeSdkModelInfo, ClaudeSdkOptions } from './sdk-types.js';
import { rememberProviderEfforts } from './turn-state.js';

/** How long Claude Code may take to start and answer. */
const ASK_WAIT_MS = 30_000;

export async function askClaudeModels(
  claude: ClaudeRuntime,
  dataDir: string,
  options: Pick<ClaudeSdkOptions, 'env' | 'model' | 'settingSources'>,
  {
    abortController = new AbortController(),
    passes = [],
  }: {
    abortController?: AbortController;
    /** Ended with the program, like a chat's (M3). */
    passes?: Parameters<typeof claudeCodeSpawner>[1];
  } = {},
): Promise<ClaudeSdkModelInfo[]> {
  const { signal } = abortController;
  const ended = new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
  const timer = setTimeout(() => abortController.abort(), ASK_WAIT_MS);
  try {
    const { mod } = await claude.loadClaudeSdk();
    const found = await claude.resolveClaudeExecutable(dataDir);
    const cwd = getAgentTempDir(dataDir);
    // A folder on the agents' side, made in the Workspace.
    const place = settingsFolderOf(cwd);
    await ensureHarnessSettingsFolder(place);
    await (
      await workspaceHost()
    ).client.mkdir({ path: cwd, recursive: true, within: place.within });
    if (signal.aborted) throw new Error('Claude Code was not asked in time.');
    // A conversation that never sends a message.
    const never: AsyncIterable<never> = {
      [Symbol.asyncIterator]: () => ({
        next: () => ended.then((): IteratorResult<never> => ({ done: true, value: undefined })),
      }),
    };
    const query = mod.query({
      prompt: never,
      options: {
        ...options,
        cwd,
        abortController,
        ...(found ? { pathToClaudeCodeExecutable: found } : {}),
        spawnClaudeCodeProcess: claudeCodeSpawner(() => {}, passes),
      },
    });
    const models = await Promise.race([
      query.supportedModels?.(),
      ended.then(() => {
        throw new Error('Claude Code did not answer in time.');
      }),
    ]);
    return Array.isArray(models) ? models : [];
  } finally {
    clearTimeout(timer);
    abortController.abort();
    for (const pass of passes) pass.revoke();
  }
}

export interface ClaudeEffortAsks {
  /**
   * Learns the effort levels of a provider's model from Claude Code itself, before any message (owner, 2026-12-22).
   * Asked once per model, one model at a time; null when they are known. The ask never fails: without an answer the
   * levels come with the first message, as before.
   */
  askProviderEffort(
    model: string,
    litellm: Parameters<ClaudeRuntime['buildClaudeEnv']>[0],
    dataDir: string,
  ): Promise<void> | null;
  /** Stops the asks that are running or waiting. */
  stopEffortAsks(): Promise<void>;
}

export function createClaudeEffortAsks(claude: ClaudeRuntime): ClaudeEffortAsks {
  const { effortAsks } = claude;
  let last: Promise<void> = Promise.resolve();
  const stopped = new WeakSet<AbortController>();

  return {
    askProviderEffort(model, litellm, dataDir) {
      if (claude.providerModelEfforts.has(model)) return null;
      // Its own sign-in's models already say their levels, and a model no provider has can't be asked about.
      const found = providerOfModel(litellm, 'anthropic', model);
      if (!found || found === 'gone') return null;
      const running = effortAsks.get(model);
      if (running) return running.done;
      const abortController = new AbortController();
      const ask = async () => {
        try {
          // A chat may have reported it while this one waited.
          if (abortController.signal.aborted || claude.providerModelEfforts.has(model)) return;
          // The same way in as a chat on this model, with a pass of its own.
          const { env, gateway } = await claude.buildClaudeEnv(litellm, model, dataDir);
          if (!gateway || abortController.signal.aborted) return;
          const pass = gateway.door.issue(gateway.grant);
          rememberProviderEfforts(
            claude,
            await askClaudeModels(
              claude,
              dataDir,
              {
                env:
                  gateway.passIn === 'key'
                    ? { ...env, ANTHROPIC_API_KEY: pass.pass }
                    : { ...env, ANTHROPIC_CUSTOM_HEADERS: `${PASS_HEADER}: ${pass.pass}` },
                model: providerModelId(found.provider, found.model),
                // No add-ons, hooks or MCP servers of the user's: they aren't needed to say the levels.
                settingSources: [],
              },
              { abortController, passes: [pass] },
            ),
          );
        } catch (err) {
          if (!stopped.has(abortController))
            claude.log(
              'warn',
              `Couldn't ask Claude Code for the effort levels of ${model}: ${(err as Error).message}`,
            );
        } finally {
          effortAsks.delete(model);
        }
      };
      const done = last.then(ask);
      last = done;
      effortAsks.set(model, { done, abortController });
      return done;
    },

    async stopEffortAsks() {
      const all = [...effortAsks.values()];
      for (const a of all) {
        stopped.add(a.abortController);
        a.abortController.abort();
      }
      await Promise.allSettled(all.map((a) => a.done));
    },
  };
}
