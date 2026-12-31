// A model server for the checks with the real agents: it speaks the three formats Claude Code, Codex and Pi use, costs
// nothing and needs no key. To a message with "please run: <command>" it answers with one use of the agent's own
// command tool, and to "please ask: <agent>" with one use of Sink's tool for asking another agent, if the agent shows it
// that tool. "please patch: <file>" makes that file with Codex's own way to change files. "please delegate: <command>" starts a subagent in the background that is told to run that command. After
// "please stop short" gets an answer that ends at its length limit before a word of it (Pi's format only). After
// the tool's result, and to anything else, it answers "The stand-in answered.".
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const ANSWER = 'The stand-in answered.';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- what the agents send has no fixed shape
type Json = Record<string, any>;

/** The agent's own tool for running a command, by the names the agents have given it. */
const COMMAND_TOOLS = ['exec_command', 'shell_command', 'shell', 'local_shell', 'Bash', 'bash'];

export interface StandInModel {
  address: string;
  /** The body of every request for an answer, in order. */
  asked: Json[];
  /** How many tokens it says it read, in Pi's format; unset: it says nothing about tokens. */
  read?: number;
  /** What to wait for before the answer that follows on starting a subagent. */
  afterDelegating?: () => Promise<void>;
  close(): Promise<void>;
}

/** What the last thing said asks for, when it was not done yet. */
function wanted(body: Json, request: RegExp): string | null {
  const said: Json[] = body.messages ?? body.input ?? [];
  const last = JSON.stringify(
    said.filter((m) => m.role !== 'system' && m.role !== 'developer').slice(-1),
  );
  return request.exec(last)?.[1]?.trim() ?? null;
}

/**
 * Sink's tool for asking another agent, as the model is shown it: among its tools, or (Codex) in a group of them, which
 * Codex gives OpenAI's newer models as a message. Null when the model would have to look for it first.
 */
export function askTool(body: Json): { name: string; namespace?: string } | null {
  const tools: Json[] = [
    ...(body.tools ?? []),
    ...(Array.isArray(body.input) ? body.input : [])
      .filter((i: Json) => i.type === 'additional_tools')
      .flatMap((i: Json) => i.tools),
  ];
  // Most agents call it `mcp__sink_agents__ask_agent`; some leave out the first part or use one line between.
  const plain = tools
    .map((t) => String(t.name ?? t.function?.name ?? ''))
    .find((name) => /(^|_)sink_agents_+ask_agent$/.test(name));
  if (plain) return { name: plain };
  const group = tools.find((t) => t.type === 'namespace' && t.name === 'mcp__sink_agents');
  return group?.tools.some((t: Json) => t.name === 'ask_agent')
    ? { name: 'ask_agent', namespace: group.name }
    : null;
}

function commandTool(body: Json): Json {
  const tools: Json[] = body.tools ?? [];
  const named = tools.map((t): [string, Json] => [
    t.name ?? t.function?.name ?? t.type,
    t.input_schema ?? t.parameters ?? t.function?.parameters ?? {},
  ]);
  for (const name of COMMAND_TOOLS) {
    const found = named.find(([n]) => n === name);
    if (found) return { name, properties: found[1].properties ?? {} };
  }
  throw new Error(`No command tool among: ${named.map(([n]) => n).join(', ')}`);
}

/** The tool's arguments: the command under the name this version gives it, as one line or as a list. */
function commandArguments(tool: Json, command: string): Json {
  const key = 'cmd' in tool.properties ? 'cmd' : 'command';
  const list = tool.properties[key]?.type === 'array';
  return { [key]: list ? ['bash', '-lc', command] : command };
}

export async function startStandInModel(): Promise<StandInModel> {
  const asked: Json[] = [];
  let n = 0;
  const model = {} as StandInModel;
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => (text += c));
    req.on('end', async () => {
      const url = req.url ?? '';
      if (req.method !== 'POST' || url.includes('count_tokens')) {
        res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
        return;
      }
      const body = JSON.parse(text) as Json;
      asked.push(body);
      n += 1;
      let call: Call = null;
      try {
        const command = wanted(body, /please run: ([\w ./-]+)/);
        if (command) {
          const tool = commandTool(body);
          call = { name: tool.name, args: JSON.stringify(commandArguments(tool, command)) };
        }
        const task = wanted(body, /please delegate: ([\w ./-]+)/);
        const delegate = (body.tools ?? [])
          .map((t: Json) => t.name ?? t.function?.name)
          .find((name: string) => name === 'Agent');
        if (task && delegate) {
          const args = {
            description: 'a job',
            prompt: `please run: ${task}`,
            subagent_type: 'general-purpose',
            run_in_background: true,
          };
          call = { name: delegate, args: JSON.stringify(args) };
        }
        const file = wanted(body, /please patch: ([\w./-]+)/);
        if (file) {
          const patch = `*** Begin Patch\n*** Add File: ${file}\n+patched\n*** End Patch`;
          const args = commandArguments(commandTool(body), `apply_patch <<'EOF'\n${patch}\nEOF`);
          call = { name: commandTool(body).name, args: JSON.stringify(args) };
        }
        const other = wanted(body, /please ask: ([\w-]+)/);
        const ask = other ? askTool(body) : null;
        if (ask) call = { ...ask, args: JSON.stringify({ agent: other, task: 'say hello' }) };
      } catch (err) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: (err as Error).message } }));
        return;
      }
      if (wanted(body, /(agent launched)/i)) await model.afterDelegating?.();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (url.endsWith('/responses')) responses(res, n, call);
      else if (url.includes('/messages')) messages(res, n, body.model, call);
      else {
        const short = wanted(body, /(please stop short)/) !== null;
        completions(res, n, body.model, call, { short, read: model.read });
      }
      res.end();
    });
  });
  // With OpenAI's models Codex tries a WebSocket first; told that there is none, it goes on without at once.
  server.on('upgrade', (_req, socket) =>
    socket.end('HTTP/1.1 426 Upgrade Required\r\nContent-Length: 0\r\n\r\n'),
  );
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return Object.assign(model, {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    close: () =>
      new Promise((r) => {
        server.close(() => r());
        server.closeAllConnections();
      }),
  });
}

type Call = { name: string; namespace?: string; args: string } | null;

function event(res: http.ServerResponse, data: Json): void {
  res.write(`event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** OpenAI's Responses format (Codex). */
function responses(res: http.ServerResponse, n: number, call: Call): void {
  const id = `resp_${n}`;
  const item = call
    ? {
        type: 'function_call',
        id: `fc_${n}`,
        call_id: `call_${n}`,
        name: call.name,
        ...(call.namespace ? { namespace: call.namespace } : {}),
        arguments: call.args,
      }
    : {
        type: 'message',
        role: 'assistant',
        id: `msg_${n}`,
        content: [{ type: 'output_text', text: ANSWER }],
      };
  event(res, { type: 'response.created', response: { id } });
  event(res, { type: 'response.output_item.done', output_index: 0, item });
  const usage = {
    input_tokens: 10,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 5,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: 15,
  };
  event(res, { type: 'response.completed', response: { id, output: [], usage } });
}

/** Anthropic's Messages format (Claude Code). */
function messages(res: http.ServerResponse, n: number, model: string, call: Call): void {
  const usage = { input_tokens: 10, output_tokens: 5 };
  const message = { id: `msg_${n}`, type: 'message', role: 'assistant', model, content: [], usage };
  event(res, { type: 'message_start', message: { ...message, stop_reason: null } });
  const block = call
    ? { type: 'tool_use', id: `toolu_${n}`, name: call.name, input: {} }
    : { type: 'text', text: '' };
  event(res, { type: 'content_block_start', index: 0, content_block: block });
  const delta = call
    ? { type: 'input_json_delta', partial_json: call.args }
    : { type: 'text_delta', text: ANSWER };
  event(res, { type: 'content_block_delta', index: 0, delta });
  event(res, { type: 'content_block_stop', index: 0 });
  const stop = { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null };
  event(res, { type: 'message_delta', delta: stop, usage: { output_tokens: 5 } });
  event(res, { type: 'message_stop' });
}

/** OpenAI's Chat Completions format (Pi). */
function completions(
  res: http.ServerResponse,
  n: number,
  model: string,
  call: Call,
  { short, read }: { short: boolean; read?: number },
): void {
  const send = (more: Json) =>
    res.write(
      `data: ${JSON.stringify({ id: `c${n}`, object: 'chat.completion.chunk', model, ...more })}\n\n`,
    );
  const chunk = (choice: Json) => send({ choices: [{ index: 0, ...choice }] });
  const delta = call
    ? {
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            id: `call_${n}`,
            type: 'function',
            function: { name: call.name, arguments: call.args },
          },
        ],
      }
    : { role: 'assistant', content: short ? '' : ANSWER };
  chunk({ delta });
  chunk({ delta: {}, finish_reason: call ? 'tool_calls' : short ? 'length' : 'stop' });
  if (read !== undefined)
    send({
      choices: [],
      usage: { prompt_tokens: read, completion_tokens: 5, total_tokens: read + 5 },
    });
  res.write('data: [DONE]\n\n');
}
