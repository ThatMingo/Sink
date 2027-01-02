import fs from 'node:fs';
import path from 'node:path';
import type { SendTurnContext } from '../src/connectors/types.js';
import { defaultLiteLLMRuntime, testProvider, type TestWorkspace } from './test-helpers.js';

/** Runs with an environment variable set, and puts the old value back after. */
export async function withEnv<T>(vars: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    return await run();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

export interface FakePi {
  bin: string;
  /** Everything Sink sent to Pi, in order. */
  sent: () => Array<Record<string, unknown>>;
  /** Each start: its arguments, and what Pi found then: Sink's providers file and door (pi-extensions/). */
  starts: () => Array<{
    args: string[];
    providersFile?: string;
    providers?: unknown;
    door?: string;
    git?: string;
  }>;
}

/**
 * A Pi that takes the RPC commands Sink uses. `fail` names commands it refuses, `hold` keeps the
 * turn running until it is aborted, `steering` is what is still in its queue then.
 */
export function writeFakePi(
  ws: TestWorkspace,
  opts: {
    fail?: string[];
    hold?: boolean;
    steering?: string[];
    select?: { title: string; options: string[] };
    promptEvents?: object[];
    laterEvents?: object[];
  } = {},
): FakePi {
  const bin = path.join(ws.rootDir, 'fake-pi.mjs');
  const logPath = path.join(ws.rootDir, 'fake-pi.log');
  const startsPath = path.join(ws.rootDir, 'fake-pi-starts.log');
  fs.writeFileSync(logPath, '');
  fs.writeFileSync(startsPath, '');
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
if (process.argv.includes('--version')) { console.log('1.7.0'); process.exit(0); }
{
  const providersFile = process.env.SINK_PI_PROVIDERS_FILE;
  let providers;
  try { providers = providersFile ? JSON.parse(fs.readFileSync(providersFile, 'utf8')) : undefined; } catch {}
  fs.appendFileSync(${JSON.stringify(startsPath)}, JSON.stringify({ args: process.argv.slice(2), providersFile, providers, door: process.env.SINK_PI_AGENT_DOOR, git: process.env.GIT_CONFIG_VALUE_0 }) + '\\n');
}
const opts = ${JSON.stringify(opts)};
const out = (o) => console.log(JSON.stringify(o));
const end = () => { out({ type: 'agent_end' }); out({ type: 'agent_settled' }); };
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  fs.appendFileSync(${JSON.stringify(logPath)}, line + '\\n');
  const ok = (data) => out({ type: 'response', id: msg.id, command: msg.type, success: true, data });
  if ((opts.fail || []).includes(msg.type)) {
    out({ type: 'response', id: msg.id, command: msg.type, success: false, error: 'refused by the fake' });
  } else if (msg.type === 'get_state') ok({ sessionId: 'ext', sessionFile: '/tmp/ext.jsonl' });
  else if (msg.type === 'get_available_models') ok({ models: [] });
  else if (msg.type === 'get_commands') ok({ commands: process.argv.some((a) => a.includes('permissions')) ? [{ name: 'permissions', source: 'extension' }] : [] });
  else if (msg.type === 'clear_queue') ok({ steering: opts.steering || [], followUp: [] });
  else if (msg.type === 'extension_ui_response') end();
  else if (msg.type === 'prompt') {
    ok();
    if (msg.streamingBehavior === 'steer') return;
    out({ type: 'agent_start' });
    if (opts.select) out({ type: 'extension_ui_request', id: 'ui-1', method: 'select', ...opts.select });
    else if (opts.promptEvents) {
      opts.promptEvents.forEach(out);
      if (opts.laterEvents) setTimeout(() => opts.laterEvents.forEach(out), 30);
    } else if (!opts.hold) end();
  } else if (msg.type === 'abort') { ok(); end(); }
  else ok();
});
`,
    { mode: 0o755 },
  );
  return {
    bin,
    sent: () =>
      fs
        .readFileSync(logPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>),
    starts: () =>
      fs
        .readFileSync(startsPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(
          (l) =>
            JSON.parse(l) as {
              args: string[];
              providersFile?: string;
              providers?: unknown;
              door?: string;
            },
        ),
  };
}

/** The add-on that asks, for Follow Pi's rules, as an empty file: the fake Pi asks its questions itself. */
export function installFakePiAddOn(ws: TestWorkspace): void {
  const addOn = path.join(ws.harnessesDir, 'node_modules', '@pi-kit', 'permissions');
  fs.mkdirSync(path.join(addOn, 'extensions'), { recursive: true });
  fs.writeFileSync(
    path.join(addOn, 'package.json'),
    JSON.stringify({ name: '@pi-kit/permissions', pi: { extensions: ['./extensions'] } }),
  );
  fs.writeFileSync(path.join(addOn, 'extensions', 'index.ts'), '');
}

export interface FakeClaudeState {
  sent: Array<{
    model?: string;
    effort?: string;
    permissionMode?: string;
    resume?: string;
    priority?: string;
    content: unknown;
  }>;
  started: number;
  modelEnvironments: Array<{ opus?: string; sonnet?: string; haiku?: string; subagent?: string }>;
  /** The program each start runs in place of Claude Code, through Sink's launcher as the real SDK does; none when left out. */
  program?: { command: string; args: string[] };
  /** Each start's whole environment. */
  envs: Array<Record<string, string | undefined>>;
  /** The MCP servers Sink gave each start. */
  mcpServers: Array<Record<string, unknown> | undefined>;
  /** Claude Code's own login, sent as `authorization` by `{ ask_model }` (a signed-in Claude Code). */
  login?: string;
  refuse: Set<string>;
  /**
   * The model names its `setModel` accepts, when set: real Claude Code checks a name before it switches and refuses one
   * it doesn't know ("Unable to validate model"), such as Sink's picker name `sink-signin/haiku`.
   */
  knownModels?: string[];
  /** What `supportedModels()` answers (else nothing). */
  models?: unknown[];
  /** Models without Auto: a switch to one leaves Auto, as real Claude Code does. */
  noAuto?: string[];
  /** `askWhenAutoModeCannotCheck` of the last start. */
  askedWhenUnchecked?: boolean;
  /** Which instructions Sink asked for at the last start. */
  systemPrompt?: unknown;
  /** Called inside `setModel`, before it answers: a test changes something while Sink waits for the switch. */
  whileSettingModel?: () => void | Promise<void>;
  /** Claude Code's `/usage` answer when Sink asks (unset: no plan, as with a key); `usageAsked` counts the asks. */
  planUsage?: unknown;
  usageAsked: number;
  deleted: string[];
  /** Whether the last delete was given a session store (Sink's way to Claude Code's files in the Workspace). */
  deletedWithStore?: boolean;
  deleteError: Error | null;
  /** How often Sink told it to stop its reply (`interrupt`). */
  interrupted: number;
  /**
   * What Claude Code sends for the next prompt, in order, instead of a plain reply. `{ wait: ms }`
   * pauses, `{ until_stopped: true }` goes on only when Sink says stop and then ends the reply as Claude Code does, `{ ask: { tool, input } }` asks Sink's canUseTool and records the answer in `answers`, and
   * `{ ask_model: name }` asks its model address for that model the way Claude Code does (its key, its custom headers,
   * its login) and records `{ status, body }` in `answers`.
   */
  script: unknown[] | null;
  /** Scripts for the prompts after the next one, in order. */
  laterScripts: unknown[][];
  answers: unknown[];
}

/** Where the stand-in Claude Agent SDK goes; pass it to the connector as `sdkEntryForTests`. */
export function fakeClaudeSdkEntry(ws: TestWorkspace): string {
  return path.join(ws.rootDir, 'fake-claude-sdk', 'sdk.mjs');
}

/**
 * A stand-in Claude Agent SDK; what it does is steered through the returned state. It is not put in the harness
 * folder, because Sink never loads the SDK from there (docs/WORK/WALL-PLAN.md, step 1).
 */
export function writeFakeClaudeSdk(ws: TestWorkspace): FakeClaudeState {
  const dir = path.dirname(fakeClaudeSdkEntry(ws));
  fs.mkdirSync(dir, { recursive: true });
  const key = `__fakeClaude_${path.basename(ws.rootDir)}`;
  const state: FakeClaudeState = {
    sent: [],
    started: 0,
    modelEnvironments: [],
    envs: [],
    mcpServers: [],
    refuse: new Set(),
    usageAsked: 0,
    deleted: [],
    deleteError: null,
    interrupted: 0,
    script: null,
    laterScripts: [],
    answers: [],
  };
  (globalThis as Record<string, unknown>)[key] = state;
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: '@anthropic-ai/claude-agent-sdk',
      version: '9.9.9',
      type: 'module',
      exports: { '.': './sdk.mjs' },
    }),
  );
  fs.writeFileSync(
    path.join(dir, 'sdk.mjs'),
    `const state = globalThis[${JSON.stringify(key)}];
export function query({ prompt, options }) {
  state.started += 1;
  state.envs.push({ ...options.env });
  state.mcpServers.push(options.mcpServers);
  state.askedWhenUnchecked = options.askWhenAutoModeCannotCheck;
  state.systemPrompt = options.systemPrompt;
  if (state.program) options.spawnClaudeCodeProcess({ ...state.program, cwd: options.cwd, env: options.env, signal: options.abortController.signal }).on("error", () => {});
  state.modelEnvironments.push({
    opus: options.env.ANTHROPIC_DEFAULT_OPUS_MODEL,
    sonnet: options.env.ANTHROPIC_DEFAULT_SONNET_MODEL,
    haiku: options.env.ANTHROPIC_DEFAULT_HAIKU_MODEL,
    subagent: options.env.CLAUDE_CODE_SUBAGENT_MODEL,
  });
  const now = { model: options.model, effort: options.effort, permissionMode: options.permissionMode, resume: options.resume };
  const check = (name) => { if (state.refuse.has(name)) throw new Error(name + ' refused by the fake'); };
  let stopped = () => {};
  async function* run() {
    for await (const msg of prompt) {
      state.sent.push({ ...now, priority: msg.priority, content: msg.message.content });
      yield { type: 'system', subtype: 'init', session_id: 'claude-ext', model: now.model };
      const script = state.script;
      state.script = state.laterScripts.shift() ?? null;
      if (!script) {
        yield { type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 'claude-ext', usage: {} };
        continue;
      }
      for (const item of script) {
        if (item.wait) await new Promise((r) => setTimeout(r, item.wait));
        else if (item.until_stopped) {
          await new Promise((r) => { stopped = r; });
          yield { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [], session_id: 'claude-ext', usage: {} };
        }
        else if (item.ask) state.answers.push(await options.canUseTool(item.ask.tool, item.ask.input, { signal: new AbortController().signal, toolUseID: item.ask.id }));
        else if (item.ask_model) {
          const headers = { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' };
          if (options.env.ANTHROPIC_API_KEY) headers['x-api-key'] = options.env.ANTHROPIC_API_KEY;
          else if (state.login) headers.authorization = state.login;
          for (const line of (options.env.ANTHROPIC_CUSTOM_HEADERS ?? '').split('\\n')) {
            const at = line.indexOf(':');
            if (at > 0) headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
          }
          const base = options.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com';
          const res = await fetch(base + '/v1/messages?beta=true', { method: 'POST', headers, body: JSON.stringify({ model: item.ask_model, max_tokens: 5, messages: [] }) });
          state.answers.push({ status: res.status, body: await res.text() });
        }
        else yield { session_id: 'claude-ext', ...item };
      }
    }
  }
  const gen = run();
  gen.setModel = async (m) => { check('setModel'); await state.whileSettingModel?.(); if (state.knownModels && !state.knownModels.includes(m)) throw new Error('Unable to validate model: ' + m); now.model = m; if (now.permissionMode === 'auto' && state.noAuto?.includes(m)) now.permissionMode = 'default'; };
  gen.applyFlagSettings = async (s) => { check('effort'); now.effort = s.effortLevel; };
  gen.setPermissionMode = async (m) => {
    check('permission');
    // As Claude Code 2.1.358 does.
    if (m === 'bypassPermissions' && !options.allowDangerouslySkipPermissions) throw new Error('Cannot set permission mode to bypassPermissions because the session was not launched with --dangerously-skip-permissions');
    now.permissionMode = m;
  };
  gen.interrupt = async () => { state.interrupted += 1; check('interrupt'); stopped(); };
  gen.close = () => { stopped(); void gen.return(); };
  gen.supportedCommands = async () => [];
  gen.supportedModels = async () => [];
  if (state.models) gen.supportedModels = async () => state.models;
  gen.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET = async () => {
    state.usageAsked += 1;
    return state.planUsage ?? { subscription_type: null, rate_limits_available: false, rate_limits: null };
  };
  return gen;
}
export async function deleteSession(id, options) {
  if (state.deleteError) throw state.deleteError;
  state.deleted.push(id);
  state.deletedWithStore = Boolean(options?.sessionStore);
}
export async function listSessions() { return []; }
export async function getSessionMessages() { return []; }
`,
  );
  return state;
}

export interface FakeCodex {
  bin: string;
  sent: () => Array<Record<string, unknown>>;
  /** The command line of each start (after the program's name). */
  starts: () => string[][];
}

/**
 * A `codex app-server` that answers; `fail` names methods it refuses, `results` gives a method's answer (else `{}`).
 * It never ends a turn by itself.
 */
export function writeFakeCodex(
  ws: TestWorkspace,
  opts: {
    fail?: string[];
    /** The words of a refusal (else "refused by the fake"). */
    failMessage?: string;
    results?: Record<string, unknown>;
    /** Notifications sent right after answering a method; one with an `id` is a question that Sink answers. */
    notify?: Record<string, Array<{ id?: string; method: string; params: unknown }>>;
    /** How long it takes to answer `initialize` (a slow start). */
    initializeDelayMs?: number;
    /** Codex's own instructions, which Sink puts next to each model in the list it gives Codex. */
    instructions?: string;
    /** Keeps threads: a new or copied one gets an id of its own (`t1`, `t2`…), and each turn ends at once. */
    threads?: boolean;
    /** The provider a reopened thread says it has. */
    resumeProvider?: string;
    /** How long it takes to answer other methods, by name. */
    delayMs?: Record<string, number>;
  } = {},
): FakeCodex {
  const bin = path.join(ws.rootDir, 'fake-codex.mjs');
  const logPath = path.join(ws.rootDir, 'fake-codex.log');
  const startsPath = path.join(ws.rootDir, 'fake-codex-starts.log');
  fs.writeFileSync(logPath, '');
  fs.writeFileSync(startsPath, '');
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
fs.appendFileSync(${JSON.stringify(startsPath)}, JSON.stringify(process.argv.slice(2)) + '\\n');
if (process.argv[2] === 'debug' && process.argv[3] === 'models') {
  console.log(JSON.stringify({ models: [{ base_instructions: ${JSON.stringify(opts.instructions ?? 'native codex instructions')} }] }));
  process.exit(0);
}
// \`codex sandbox -- true\`: Sink asks whether Codex's own sandbox starts; this one does.
if (process.argv[2] === 'sandbox') process.exit(0);
const opts = ${JSON.stringify(opts)};
let threads = 0;
const threadAnswer = (msg) => {
  if (!opts.threads) return undefined;
  if (msg.method === 'thread/start' || msg.method === 'thread/fork') return { thread: { id: 't' + ++threads }, modelProvider: msg.params.modelProvider };
  if (msg.method === 'thread/resume') return { thread: { id: msg.params.threadId }, modelProvider: opts.resumeProvider };
  if (msg.method !== 'turn/start') return undefined;
  const { threadId } = msg.params;
  const turn = { id: 'turn-' + msg.id, status: 'completed', items: [] };
  setTimeout(() => console.log(JSON.stringify({ jsonrpc: '2.0', method: 'turn/completed', params: { threadId, turn } })), 20);
  return { turn: { ...turn, status: 'inProgress' } };
};
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  fs.appendFileSync(${JSON.stringify(logPath)}, line + '\\n');
  if (msg.id === undefined || !msg.method) return;
  if ((opts.fail || []).includes(msg.method)) {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: opts.failMessage || 'refused by the fake' } }));
  } else if (msg.method === 'initialize') {
    const answer = () => console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { serverInfo: { name: 'codex', version: '0.146.0' } } }));
    if (opts.initializeDelayMs) setTimeout(answer, opts.initializeDelayMs);
    else answer();
  } else {
    const answer = () => console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: threadAnswer(msg) || (opts.results || {})[msg.method] || {} }));
    const delay = (opts.delayMs || {})[msg.method];
    if (delay) setTimeout(answer, delay);
    else answer();
  }
  for (const n of (opts.notify || {})[msg.method] || []) console.log(JSON.stringify({ jsonrpc: '2.0', ...n }));
});
`,
    { mode: 0o755 },
  );
  return {
    bin,
    sent: () =>
      fs
        .readFileSync(logPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>),
    starts: () =>
      fs
        .readFileSync(startsPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as string[]),
  };
}

export function turnContext(
  ws: TestWorkspace,
  project: { id: string; path: string },
  patch: Partial<SendTurnContext> = {},
): SendTurnContext {
  return {
    sessionId: 'sess',
    projectId: project.id,
    projectPath: project.path,
    externalSessionId: null,
    externalSessionPath: null,
    text: 'hello',
    attachments: [],
    model: null,
    effort: null,
    approvalMode: 'ask',
    permissionModes: {},
    extraControlValues: {},
    // One provider with the model `qwen` (going public, step 10: plain model names are refused).
    litellm: defaultLiteLLMRuntime({ providers: [testProvider()] }),
    dataDir: ws.dataDir,
    detailedLog: false,
    signal: new AbortController().signal,
    onEvent: () => {},
    requestApproval: async () => ({ approvalId: 'a', optionId: 'cancel', cancelled: true }),
    ...patch,
  } as SendTurnContext;
}
