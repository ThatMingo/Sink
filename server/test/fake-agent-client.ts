// What a harness does with Sink's door for agents: the small part of an MCP client the fakes and the tests need.
import type { AgentDoorPass } from '../src/agent-door.js';
import type { SendTurnContext } from '../src/connectors/types.js';

export interface ToolAnswer {
  text: string;
  isError: boolean;
}

export async function rpc(
  door: Pick<AgentDoorPass, 'url' | 'pass'>,
  body: unknown,
  opts: { headers?: Record<string, string>; signal?: AbortSignal; method?: string } = {},
): Promise<{ status: number; body: any }> {
  const res = await fetch(door.url, {
    method: opts.method ?? 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${door.pass}`,
      ...opts.headers,
    },
    ...(opts.method === 'GET'
      ? {}
      : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    signal: opts.signal,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

let lastId = 0;

export async function callTool(
  door: Pick<AgentDoorPass, 'url' | 'pass'>,
  name: string,
  args: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<ToolAnswer> {
  const { body } = await rpc(
    door,
    { jsonrpc: '2.0', id: ++lastId, method: 'tools/call', params: { name, arguments: args } },
    { headers: { 'mcp-protocol-version': '2025-06-18' }, signal },
  );
  if (body.error) throw new Error(body.error.message);
  return { text: body.result.content[0].text, isError: body.result.isError === true };
}

export const helperName = (answer: ToolAnswer): string =>
  /^helper: (\S+)$/m.exec(answer.text)?.[1] ?? '';

/** Asks an agent and waits until it is done, the way the tools tell a boss to, each call as a step of the reply. `waits` false: it
 * ends its reply right after asking, as some models do. */
export async function fakeAsk(
  ctx: SendTurnContext,
  agent: string,
  task: string,
  waits = true,
  name?: string,
): Promise<string> {
  if (!ctx.openAgentDoor) return 'I have no tools to ask another agent.';
  const door = await ctx.openAgentDoor(1_000);
  const call = async (tool: string, input: Record<string, unknown>) => {
    const id = crypto.randomUUID();
    const now = () => new Date().toISOString();
    ctx.onEvent({
      type: 'step_start',
      step: {
        id,
        toolCallId: id,
        kind: 'mcp',
        toolName: `sink_agents/${tool}`,
        verb: 'Called sink_agents',
        target: tool,
        status: 'running',
        startedAt: now(),
        input,
      },
    } as never);
    const answer = await callTool(door, tool, input, ctx.signal);
    ctx.onEvent({
      type: 'step_complete',
      stepId: id,
      patch: {
        status: answer.isError ? 'failed' : 'completed',
        completedAt: now(),
        ...(answer.isError ? { error: answer.text } : { output: answer.text }),
      },
    });
    return answer;
  };
  try {
    let answer = await call('ask_agent', { agent, task, name });
    if (!waits) return 'I will go on when the helper is done.';
    for (;;) {
      const helper = helperName(answer);
      // The last option of its question will do.
      const options = [...answer.text.matchAll(/^ +- ([^:\n]+)/gm)].map((m) => m[1]);
      if (/^state: it asks you/m.test(answer.text))
        answer = await call('answer_helper', { helper, answers: options.slice(-1) });
      else if (/^state: still working/m.test(answer.text))
        answer = await call('check_helper', { helper });
      else break;
    }
    return answer.text;
  } finally {
    door.revoke();
  }
}
