// A new chat of Codex that holds another one up to a turn: Codex's own `thread/fork` with `lastTurnId` (tried with
// 0.180.0). The turns keep their ids. The new chat reads its first part from the chat it was forked from, so Codex
// doesn't delete that one while this one is there.
import type { TokenCounts } from '@sink/shared';
import { codexTokenCounts } from '../codex-mapper.js';
import type { CodexRpcClient, CodexThreadTokenUsage } from '../codex-rpc.js';
import type { ForkedChat } from '../types.js';

/** A Codex that never says `thread/started` costs only this wait. */
const SAID_ALL_MS = 3_000;

export async function forkCodexChat(opts: {
  cwd: string;
  threadId: string;
  lastTurnId: string;
  /** What the chat runs on now: Codex can't open a copy under a provider that isn't there any more. */
  route: { model: string | null; provider: string } | null;
  withCodex<T>(
    use: (client: CodexRpcClient) => Promise<T>,
    onNotification: (method: string, params: unknown) => void,
  ): Promise<T>;
}): Promise<ForkedChat> {
  // Codex goes on with the first chat's running total. It says so only after its answer, and then `thread/started`.
  let total: TokenCounts | null = null;
  let started = (): void => undefined;
  const saidAll = new Promise<void>((resolve) => (started = resolve));
  const thread = await opts.withCodex(
    async (codex) => {
      const answer = await codex.request<{ thread: { id: string; path?: string | null } }>(
        'thread/fork',
        {
          threadId: opts.threadId,
          lastTurnId: opts.lastTurnId,
          cwd: opts.cwd,
          ...(opts.route
            ? {
                modelProvider: opts.route.provider,
                ...(opts.route.model ? { model: opts.route.model } : {}),
              }
            : {}),
        },
        60_000,
      );
      const late = setTimeout(started, SAID_ALL_MS);
      await saidAll;
      clearTimeout(late);
      return answer.thread;
    },
    (method, params) => {
      const usage = (params as { tokenUsage?: CodexThreadTokenUsage } | undefined)?.tokenUsage;
      if (method === 'thread/tokenUsage/updated' && usage?.total)
        total = codexTokenCounts(usage.total);
      if (method === 'thread/started') started();
    },
  );
  return {
    externalSessionId: thread.id,
    externalSessionPath: thread.path ?? null,
    ...(total ? { runningTotals: { 'codex-chat': total } } : {}),
  };
}
