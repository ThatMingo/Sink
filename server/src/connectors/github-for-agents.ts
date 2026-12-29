// How a chat's harness gets Git that reaches github.com through Sink, with the user's login where the user allowed it
// (agent-git.ts, GIT.md "GitHub"). It is all in the environment, so every command the agent runs has it.
import type { AgentGitPass } from '../agent-git.js';
import type { SendTurnContext } from './types.js';

/**
 * This chat's pass, or null when it can't be made: a chat works without it, so that never keeps a message from being
 * sent. `keep`: the pass its running program already has.
 */
export async function openGitFor(
  ctx: Pick<SendTurnContext, 'openAgentGit'>,
  log: (level: 'warn', message: string, detail?: unknown) => void,
  keep?: AgentGitPass,
): Promise<AgentGitPass | null> {
  if (!ctx.openAgentGit) return null;
  try {
    return await ctx.openAgentGit(keep);
  } catch (err) {
    log(
      'warn',
      'This chat starts without the GitHub login for its Git commands',
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
