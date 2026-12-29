// Opening a Codex thread (new, reopened, or a copy) with Sink's tools for asking other agents.
import { chatMarkEnv } from '../chat-mark.js';
import { openGitFor } from '../github-for-agents.js';
import { ASK_CALL_LIMIT_MS, ASK_SERVER, openDoorFor } from '../ask-others.js';
import type { CodexThread } from '../codex-rpc.js';
import type { SendTurnContext } from '../types.js';
import type { CodexRuntime } from './runtime.js';
import type { CodexProcessEntry } from './types.js';

export interface OpenedCodexThread {
  thread: CodexThread;
  model?: string;
  modelProvider?: string;
  reasoningEffort?: string | null;
}

/**
 * One Codex program serves every chat of a project, so each thread gets its own pass, in its own `config` (added to
 * the owner's settings for this thread only; Codex doesn't save it). It must be given each time a thread is loaded: a
 * reopened thread without it has no such tools (checked with Codex 0.180.0).
 *
 * `omit_tools_from`: with OpenAI's newer models Codex keeps the tools of MCP servers out of the model's sight, behind a
 * search and the scripts the model writes, and shows only the server's own few words. GPT-6-Luna didn't look there: asked
 * to ask Claude Code, it started `claude` in the shell, around Sink (owner's first real test, 2026-12-23). Like this the
 * model gets the tools themselves, as the ones of Codex's own subagents. Codex 0.150.0 to 0.180.0 take the setting.
 *
 * Whether the owner is asked before another agent is brought in stays Codex's own rule for tools that aren't read-only:
 * it asks, except with full access and approvals off; with approvals off inside its sandbox it refuses. That fits: a
 * Codex that is kept inside the project can't get out by asking an agent that isn't.
 */
export async function openCodexThread(
  entry: CodexProcessEntry,
  ctx: SendTurnContext,
  log: CodexRuntime['log'],
  method: 'thread/start' | 'thread/resume' | 'thread/fork',
  params: Record<string, unknown>,
): Promise<OpenedCodexThread> {
  const door = await openDoorFor(ctx, log);
  const git = await openGitFor(ctx, log);
  const passes = [door, git].filter((p) => p !== null);
  const env = { ...chatMarkEnv(ctx), ...git?.env };
  const config = {
    ...(door
      ? {
          mcp_servers: {
            [ASK_SERVER]: {
              url: door.url,
              http_headers: { Authorization: `Bearer ${door.pass}` },
              tool_timeout_sec: ASK_CALL_LIMIT_MS / 1000,
              omit_tools_from: ['deferred', 'code_mode'],
            },
          },
        }
      : {}),
    // Added to the owner's own `set`, for the commands of this thread.
    ...(Object.keys(env).length ? { shell_environment_policy: { set: env } } : {}),
  };
  let opened: OpenedCodexThread;
  try {
    opened = await entry.client.request<OpenedCodexThread>(
      method,
      { ...params, ...(Object.keys(config).length ? { config } : {}) },
      30_000,
    );
  } catch (err) {
    for (const pass of passes) pass.revoke();
    throw err;
  }
  if (passes.length) {
    closeThreadPasses(entry, opened.thread.id);
    if (entry.client.isAlive) entry.threadPasses.set(opened.thread.id, passes);
    else for (const pass of passes) pass.revoke();
  }
  return opened;
}

/** The thread is gone from this program: its passes end. */
export function closeThreadPasses(entry: CodexProcessEntry, threadId: string): void {
  for (const pass of entry.threadPasses.get(threadId) ?? []) pass.revoke();
  entry.threadPasses.delete(threadId);
}
