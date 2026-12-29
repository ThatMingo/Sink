// How a chat's harness gets Sink's tools to ask other agents (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 2): Sink's door
// (agent-door.ts) as one more MCP server of that harness, for this chat only. Each connector hands it over in the
// harness's own way for one session, so nothing is written into a settings file.
import type { AgentDoorPass } from '../agent-door.js';
import type { SendTurnContext } from './types.js';

/** The name the server has inside the harnesses. An MCP server of the owner's own is unlikely to be called this. */
export const ASK_SERVER = 'sink_agents';

/** Its tools that only look, by Claude Code's names, which would ask about every tool. */
const LOOKS = ['list_agents', 'check_helper', 'sink_help'].map(
  (tool) => `mcp__${ASK_SERVER}__${tool}`,
);
export const onlyLooks = (claudeToolName: string) => LOOKS.includes(claudeToolName);

/** The words on the owner's card when a chat set to ask wants to bring in another agent; null for any other tool. */
export function askCardTitle(server: string, tool: string, input: unknown): string | null {
  if (server !== ASK_SERVER) return null;
  if (tool === 'answer_helper') return "Answer its helper's question";
  if (tool !== 'ask_agent') return null;
  const { agent, helper } = (input ?? {}) as { agent?: unknown; helper?: unknown };
  if (typeof helper === 'string' && helper) return 'Ask its helper again';
  return typeof agent === 'string' && agent ? `Ask another agent: ${agent}` : 'Ask another agent';
}

/** How long one call may wait for a helper, and the harness's own limit for it, which must be longer. */
const WAIT_MS = 240_000;
export const ASK_CALL_LIMIT_MS = 300_000;

/**
 * This chat's pass to the door, or null: the door could not open. A chat that may not ask others (`asksNobody`) finds
 * only Sink's help there.
 * A chat works without the tools, so that never keeps a message from being sent.
 *
 * `keep`: the pass its running program already has. `ownLimit`: the harness has its own time limit for a tool call,
 * which Sink can't set, so a call waits only as long as the shortest one known.
 */
export async function openDoorFor(
  ctx: Pick<SendTurnContext, 'openAgentDoor'>,
  log: (level: 'warn', message: string, detail?: unknown) => void,
  { keep, ownLimit }: { keep?: AgentDoorPass; ownLimit?: boolean } = {},
): Promise<AgentDoorPass | null> {
  if (!ctx.openAgentDoor) return null;
  try {
    return await ctx.openAgentDoor(ownLimit ? undefined : WAIT_MS, keep);
  } catch (err) {
    log(
      'warn',
      'This chat starts without the tools to ask other agents',
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
