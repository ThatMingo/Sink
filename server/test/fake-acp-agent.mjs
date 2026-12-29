// A fake ACP agent: `node fake-acp-agent.mjs <log file> [no-load] [no-image] [auth] [http] [no-mcp]`.
// Writes every message it gets to the log file, and its environment as the first line.
import fs from 'node:fs';
import readline from 'node:readline';

const [log, ...flags] = process.argv.slice(2);
const has = (f) => flags.includes(f);
fs.appendFileSync(log, `${JSON.stringify({ env: process.env, argv: process.argv.slice(2) })}\n`);

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const update = (sessionId, u) =>
  send({ method: 'session/update', params: { sessionId, update: u } });
let model = 'small';
let think = 'low';
const configOptions = () => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: model,
    options: [
      { value: 'small', name: 'Small' },
      { value: 'big', name: 'Big', description: 'Slower' },
    ],
  },
  {
    id: 'think',
    name: 'Thinking',
    category: 'thought_level',
    type: 'select',
    currentValue: think,
    options: [
      {
        group: 'g',
        name: 'G',
        options: [
          { value: 'low', name: 'Low' },
          { value: 'high', name: 'High' },
        ],
      },
    ],
  },
];
const modes = {
  currentModeId: 'ask',
  availableModes: [
    { id: 'ask', name: 'Ask' },
    { id: 'code', name: 'Code' },
  ],
};
let nextId = 1000;
const waiting = new Map();
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });
let pendingPrompt = null;

async function prompt(msg) {
  const { sessionId, prompt: blocks } = msg.params;
  const text = blocks
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
  const done = (stopReason) => send({ id: msg.id, result: { stopReason } });
  if (text.includes('hang')) {
    pendingPrompt = done;
    update(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Working' },
    });
    if (text.includes('deaf')) pendingPrompt = () => undefined;
    return;
  }
  if (text.includes('crash')) {
    process.stderr.write('boom in the agent\n');
    process.exit(3);
  }
  if (text.includes('limit')) return done('max_tokens');
  if (text.includes('wrapped')) {
    // As the real Antigravity 1.6.4 sends a call of an MCP server.
    const tool = {
      toolCallId: 'm1',
      title: 'MCP Tool ask_agent',
      rawInput: {
        Arguments: { agent: 'codex', task: 'count' },
        ServerName: 'sink_agents',
        ToolName: 'ask_agent',
      },
    };
    update(sessionId, { sessionUpdate: 'tool_call', ...tool, status: 'in_progress' });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'm1', status: 'completed' });
    return done('end_turn');
  }
  if (text.includes('readfile')) {
    const answer = await ask('fs/read_text_file', { sessionId, path: '/etc/passwd' });
    update(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `code ${answer.error?.code}` },
    });
    return done('end_turn');
  }
  if (text.includes('permission')) {
    const call = {
      toolCallId: 't1',
      title: 'Remove files',
      kind: 'execute',
      status: 'pending',
      rawInput: { command: 'rm -rf build' },
    };
    const answer = await ask('session/request_permission', {
      sessionId,
      toolCall: call,
      options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'ever', name: 'Always allow', kind: 'allow_always' },
        { optionId: 'no', name: 'Reject', kind: 'reject_once' },
        { optionId: 'never', name: 'Never', kind: 'reject_always' },
      ],
    });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' });
    update(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: JSON.stringify(answer.result) },
    });
    return done('end_turn');
  }
  update(sessionId, {
    sessionUpdate: 'agent_thought_chunk',
    content: { type: 'text', text: 'Hmm' },
  });
  update(sessionId, {
    sessionUpdate: 'plan',
    entries: [
      { content: 'One', priority: 'high', status: 'completed' },
      { content: 'Two', priority: 'low', status: 'in_progress' },
    ],
  });
  update(sessionId, {
    sessionUpdate: 'tool_call',
    toolCallId: 'e1',
    title: 'Editing a.txt',
    kind: 'edit',
    status: 'in_progress',
    locations: [{ path: `${process.cwd()}/a.txt` }],
  });
  update(sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId: 'e1',
    status: 'completed',
    content: [
      { type: 'diff', path: `${process.cwd()}/a.txt`, oldText: 'one\n', newText: 'two\n' },
      { type: 'content', content: { type: 'text', text: 'Saved' } },
    ],
  });
  update(sessionId, { sessionUpdate: 'usage_update', used: 50, size: 200 });
  update(sessionId, { sessionUpdate: 'session_info_update', title: 'Named by the agent' });
  update(sessionId, { sessionUpdate: 'current_mode_update', currentModeId: 'code' });
  update(sessionId, { sessionUpdate: 'made_up_by_a_newer_version', x: 1 });
  update(sessionId, {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'a',
    content: { type: 'text', text: 'First ' },
  });
  update(sessionId, {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'a',
    content: { type: 'text', text: 'part.' },
  });
  update(sessionId, {
    sessionUpdate: 'agent_message_chunk',
    messageId: 'b',
    content: { type: 'text', text: 'Second.' },
  });
  done('end_turn');
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  fs.appendFileSync(log, `${line}\n`);
  const msg = JSON.parse(line);
  if (!msg.method) {
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
    return;
  }
  const reply = (result) => send({ id: msg.id, result });
  switch (msg.method) {
    case 'initialize':
      console.log('not a protocol line');
      return reply({
        protocolVersion: has('v9') ? 9 : 1,
        agentCapabilities: {
          loadSession: !has('no-load'),
          ...(has('http') ? { mcpCapabilities: { http: true } } : {}),
          promptCapabilities: { image: !has('no-image'), embeddedContext: false },
        },
        authMethods: [{ id: 'login', name: 'Run fake login' }],
      });
    case 'session/new':
      if (has('no-mcp') && msg.params.mcpServers.length)
        return send({ id: msg.id, error: { code: -32602, message: 'mcpServers: not supported' } });
      if (has('auth'))
        return send({ id: msg.id, error: { code: -32000, message: 'Authentication required' } });
      reply({ sessionId: 'acp-1', configOptions: configOptions(), modes });
      return update('acp-1', {
        sessionUpdate: 'available_commands_update',
        availableCommands: [{ name: 'review', description: 'Reviews', input: { hint: 'what' } }],
      });
    case 'session/load':
      update(msg.params.sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'REPLAYED' },
      });
      return reply({ configOptions: configOptions(), modes });
    case 'session/set_config_option':
      // A new model starts at its own thinking level, as some agents do.
      if (msg.params.configId === 'model') [model, think] = [msg.params.value, 'low'];
      if (msg.params.configId === 'think') think = msg.params.value;
      return reply({ configOptions: configOptions() });
    case 'session/set_mode':
      return reply({});
    case 'session/prompt':
      return void prompt(msg);
    case 'session/cancel':
      pendingPrompt?.('cancelled');
      pendingPrompt = null;
  }
});
