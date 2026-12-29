// ============================================================================
// Sink Web: the tools to ask other agents, for an added agent that only takes a program
// ============================================================================
// ACP makes an MCP server at a web address optional for an agent, one that is a program on its own machine isn't
// (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 3). So this small program stands in: the agent starts it in the Workspace,
// and it passes each message on to Sink's door (agent-door.ts) and the answer back. It adds and changes nothing.
//
// The door's address and pass come in this program's own environment, which only the agent gives it: they are not in
// the agent's environment, so the commands it runs don't get them.
// ============================================================================
import readline from 'node:readline';

type Message = Record<string, unknown> & { id?: string | number; method?: string };

const url = process.env.SINK_DOOR_URL ?? '';
const pass = process.env.SINK_DOOR_PASS ?? '';
const waiting = new Map<string | number, AbortController>();
let version: string | undefined;

const say = (message: Message) => process.stdout.write(`${JSON.stringify(message)}\n`);

async function passOn(message: Message): Promise<void> {
  const { id, method } = message;
  if (method === 'notifications/cancelled') {
    const { requestId } = (message.params ?? {}) as { requestId?: string | number };
    if (requestId !== undefined) waiting.get(requestId)?.abort();
    return;
  }
  const gone = new AbortController();
  if (id !== undefined) waiting.set(id, gone);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${pass}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(version ? { 'mcp-protocol-version': version } : {}),
      },
      body: JSON.stringify(message),
      signal: gone.signal,
    });
    const text = await res.text();
    if (id === undefined) return;
    const answer = JSON.parse(text) as Message & { result?: { protocolVersion?: string } };
    if (method === 'initialize') version = answer.result?.protocolVersion;
    // An error from before the door knew the request has no id of its own.
    say({ ...answer, id });
  } catch (err) {
    // An asker that hung up waits for nothing.
    if (id === undefined || gone.signal.aborted) return;
    const why = err instanceof Error ? err.message : String(err);
    say({ jsonrpc: '2.0', id, error: { code: -32000, message: `Sink can't be reached: ${why}` } });
  } finally {
    if (id !== undefined) waiting.delete(id);
  }
}

readline
  .createInterface({ input: process.stdin })
  .on('line', (line) => {
    if (!line.trim()) return;
    let message: Message;
    try {
      message = JSON.parse(line) as Message;
    } catch {
      return;
    }
    void passOn(message);
  })
  // The agent is gone or done with it: so is every call still waiting.
  .on('close', () => process.exit(0));
