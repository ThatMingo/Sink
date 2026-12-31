import crypto from 'node:crypto';
import { RunningPrograms } from './running-programs.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CAPABILITY_METADATA,
  harnessInfo,
  type AddedHarness,
  type ApprovalOption,
  type Attachment,
  type CapabilityState,
  type FileDiff,
  type HarnessCapabilitiesCache,
  type HarnessCapabilityKey,
  type HarnessPermissionModeGroup,
  type PlanChecklistItem,
  type RunningHarnessProcess,
  type StepItem,
  type StepKind,
  type StepStatus,
  type HarnessFormat,
} from '@sink/shared';
import {
  ACP_PROTOCOL_VERSION,
  AcpClient,
  AcpError,
  AUTH_REQUIRED,
  METHOD_NOT_FOUND,
  splitCommand,
} from './acp-rpc.js';
import type { AgentDoorPass } from '../agent-door.js';
import { ASK_SERVER, openDoorFor } from './ask-others.js';
import { chatMarkEnv } from './chat-mark.js';
import { openGitFor } from './github-for-agents.js';
import { computeLineDiff } from './claude-utils.js';
import { getHarnessInstallPrefix } from './codex-rpc.js';
import { gatewayProviderAddress } from '../model-gateway.js';
import { buildAllowlistedHarnessEnv } from '../agents/env.js';
import { handOffAttachment } from '../agents/handoff.js';
import { firstRunnable, onPath } from '../workspace/look.js';
import type { ConnectorFactoryOptions } from './index.js';
import type {
  HarnessConnector,
  HarnessProvider,
  LiteLLMRuntimeConfig,
  SendTurnContext,
} from './types.js';

// ============================================================================
// A harness the owner added with an ACP start command: ACP features only, and only those the
// harness itself reports. Sink declares no client file or terminal access and never adds text: a
// prompt holds what the user wrote and attached. The one MCP server it gives is Sink's own, for
// asking other agents (ask-others.ts).
// ============================================================================

type Json = Record<string, unknown>;

interface ConfigOption {
  id: string;
  name: string;
  description?: string;
  category?: string;
  currentValue: string;
  options: { value: string; name: string; description?: string }[];
}

interface ToolCall {
  id: string;
  title: string;
  kind: string;
  status: string;
  content: Json[];
  locations: { path?: string }[];
  rawInput?: unknown;
  startedAt: string;
  diffs: FileDiff[];
}

interface Entry {
  processId: string;
  sinkSessionId: string;
  projectPath: string;
  startedAt: string;
  lastActivityAt: string;
  client: AcpClient;
  acpSessionId: string;
  agentCapabilities: Json;
  authMethods: { name?: string; description?: string }[];
  configOptions: ConfigOption[];
  modes: { currentModeId: string; availableModes: Json[] } | null;
  slashCommands: HarnessCapabilitiesCache['slashCommands'];
  /** What the user chose last, per option: a choice is sent again only when it changes. */
  applied: Map<string, string>;
  turn: TurnState | null;
  retired: boolean;
  /** The provider the program started with, and its formats. */
  providerStamp: string;
  /** Its pass to Sink's door for asking other agents. */
  door: AgentDoorPass | null;
  /** The PATH it was started with. */
  pathList: string | undefined;
  /** Ends the program's passes. */
  revokePass: () => void;
}

interface TurnState {
  ctx: SendTurnContext;
  tools: Map<string, ToolCall>;
  thinkingId: string | null;
  lastMessageId: string | null;
  cancelled: boolean;
}

const START_TIMEOUT_MS = 120_000;
const STOP_TIMEOUT_MS = 10_000;
const MODE_GROUP = 'mode';

/** Sink's program that passes an agent's calls on to the door, for one that takes no web address. */
const DOOR_PROGRAM = fileURLToPath(
  new URL(
    `./agent-side/sink-agents-stdio${path.extname(fileURLToPath(import.meta.url))}`,
    import.meta.url,
  ),
);

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const list = (v: unknown): Json[] =>
  Array.isArray(v) ? v.filter((x): x is Json => Boolean(x) && typeof x === 'object') : [];

const KINDS: Record<string, { kind: StepKind; verb: string }> = {
  read: { kind: 'read', verb: 'Read' },
  edit: { kind: 'edit', verb: 'Edit' },
  delete: { kind: 'other', verb: 'Delete' },
  move: { kind: 'other', verb: 'Move' },
  search: { kind: 'search', verb: 'Search' },
  execute: { kind: 'command', verb: 'Run' },
  fetch: { kind: 'web', verb: 'Fetch' },
};

function stepStatus(status: string): StepStatus {
  return status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : 'running';
}

/** An agent that names the MCP server and tool it calls, with what that tool takes inside (Antigravity 1.6.4). */
function mcpCall(rawInput: unknown): { toolName: string; input: unknown } | null {
  const { ServerName, ToolName, Arguments } = (rawInput ?? {}) as Json;
  if (!str(ServerName) || !str(ToolName)) return null;
  return { toolName: `mcp__${ServerName as string}__${ToolName as string}`, input: Arguments };
}

/** A tool call as a step. The harness's own title is shown when it gives nothing more exact. */
function toStep(tool: ToolCall, cwd: string): Omit<StepItem, 'sessionId' | 'turnId'> {
  const known = KINDS[tool.kind];
  const input = tool.rawInput as { command?: unknown } | undefined;
  const file = str(tool.locations[0]?.path) ?? tool.diffs[0]?.path;
  const shownFile = file?.startsWith(`${cwd}/`) ? file.slice(cwd.length + 1) : file;
  const target = tool.kind === 'execute' ? str(input?.command) : shownFile;
  const exact = known && target;
  const mcp = mcpCall(tool.rawInput);
  return {
    id: tool.id,
    toolCallId: tool.id,
    kind: known?.kind ?? 'tool',
    ...(mcp ? { toolName: mcp.toolName } : { toolName: tool.title, toolTitle: true }),
    verb: exact ? known.verb : tool.title,
    target: exact ? target : undefined,
    note: exact && tool.title !== target ? tool.title : undefined,
    status: stepStatus(tool.status),
    startedAt: tool.startedAt,
    input: mcp ? mcp.input : tool.rawInput,
    output: toolOutput(tool) || null,
    diff: tool.diffs.length ? tool.diffs : null,
    additions: tool.diffs.length ? tool.diffs.reduce((n, d) => n + d.additions, 0) : undefined,
    deletions: tool.diffs.length ? tool.diffs.reduce((n, d) => n + d.deletions, 0) : undefined,
  };
}

function toolOutput(tool: ToolCall): string {
  return tool.content
    .filter((c) => c.type === 'content')
    .map((c) => blockText(c.content as Json))
    .filter(Boolean)
    .join('\n');
}

function blockText(block: Json | undefined): string {
  if (!block) return '';
  if (block.type === 'text') return typeof block.text === 'string' ? block.text : '';
  if (block.type === 'resource_link') {
    const uri = str(block.uri) ?? '';
    return `[${str(block.name) ?? uri}](${uri})`;
  }
  if (block.type === 'resource') return str((block.resource as Json | undefined)?.text) ?? '';
  return '';
}

function toolDiffs(content: Json[]): FileDiff[] {
  return content
    .filter((c) => c.type === 'diff' && str(c.path) && typeof c.newText === 'string')
    .map((c) => {
      const oldText = typeof c.oldText === 'string' ? c.oldText : '';
      // An empty or missing old text is a new file only when it's missing (ACP: null = new file).
      const status = typeof c.oldText === 'string' ? ('modified' as const) : ('added' as const);
      return computeLineDiff(oldText, c.newText as string, c.path as string, status);
    });
}

function parseConfigOptions(raw: unknown): ConfigOption[] {
  return list(raw)
    .filter((o) => o.type === 'select' && str(o.id) && typeof o.currentValue === 'string')
    .map((o) => ({
      id: o.id as string,
      name: str(o.name) ?? (o.id as string),
      description: str(o.description),
      category: str(o.category),
      currentValue: o.currentValue as string,
      options: list(o.options)
        .flatMap((x) => (Array.isArray(x.options) ? list(x.options) : [x]))
        .filter((x) => typeof x.value === 'string')
        .map((x) => ({
          value: x.value as string,
          name: str(x.name) ?? (x.value as string),
          description: str(x.description),
        })),
    }));
}

const APPROVAL: Record<string, Pick<ApprovalOption, 'style' | 'role' | 'shortcut'>> = {
  allow_once: { style: 'harness', role: 'approve', shortcut: 'approve' },
  allow_always: { style: 'secondary', role: 'allow_always' },
  reject_once: { style: 'destructive', role: 'deny', shortcut: 'deny' },
  reject_always: { style: 'destructive', role: 'custom' },
};

/** The formats an added harness may get a provider in: the ones the OpenAI and Anthropic libraries read. */
const ACP_FORMATS: readonly HarnessFormat[] = ['openai', 'anthropic'];

/**
 * The provider an added harness was given (going public, step 7d). Not chosen, null, a provider no longer in
 * Settings → Providers, or one with neither format: none, so the harness uses its own settings. LiteLLM is one of the
 * providers like any other (step 10b).
 */
export function acpProvider(
  litellm: Pick<LiteLLMRuntimeConfig, 'providers'>,
  provider: string | null | undefined,
): HarnessProvider | undefined {
  const chosen = provider ? (litellm.providers ?? []).find((p) => p.id === provider) : undefined;
  return chosen && ACP_FORMATS.some((f) => chosen.models[f] !== undefined) ? chosen : undefined;
}

/**
 * The provider's address and key by the names the OpenAI and Anthropic libraries read: the provider's door in Sink's
 * model gateway at `gateway`, and the program's pass (M3). The provider's own address and key stay in Core.
 */
export function acpProviderEnv(
  chosen: HarnessProvider,
  gateway: string,
  pass: string,
): Record<string, string> {
  return {
    ...(chosen.models.openai
      ? {
          OPENAI_BASE_URL: gatewayProviderAddress(gateway, chosen.id, 'openai'),
          OPENAI_API_KEY: pass,
        }
      : {}),
    // Sent as `x-api-key`, the way Sink's own check asks an Anthropic-format provider.
    ...(chosen.models.anthropic
      ? {
          ANTHROPIC_BASE_URL: gatewayProviderAddress(gateway, chosen.id, 'anthropic'),
          ANTHROPIC_API_KEY: pass,
        }
      : {}),
  };
}

export function buildAcpEnv(
  dataDir: string,
  harnessesDir?: string,
  providerEnv: Record<string, string> = {},
) {
  const prefix = getHarnessInstallPrefix(dataDir, harnessesDir);
  return buildAllowlistedHarnessEnv({
    prependPaths: [
      path.join(prefix, 'node_modules', '.bin'),
      path.join(prefix, 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
    ],
    extra: providerEnv,
  });
}

/**
 * What a harness program got from Sink's providers: it reads them only when it starts. The provider's address and key
 * aren't in it: the model gateway uses the ones Settings has now on each call (M3).
 */
function providerStamp(litellm: LiteLLMRuntimeConfig, provider: string | null | undefined) {
  const chosen = acpProvider(litellm, provider);
  return JSON.stringify(chosen ? [chosen.id, ACP_FORMATS.filter((f) => chosen.models[f])] : []);
}

/** Whether a command can be run in the Workspace, on the PATH it gets: nothing is started to find out. */
export async function commandExists(
  program: string,
  env: Record<string, string>,
): Promise<boolean> {
  return (await firstRunnable(onPath(program, env.PATH))) !== null;
}

export function createAcpConnector(
  harness: AddedHarness,
  opts: ConnectorFactoryOptions,
): HarnessConnector {
  const info = harnessInfo(harness.id, [harness]);
  const entries = new RunningPrograms<Entry>();
  /** What this harness has shown it can do, from real sessions only. */
  const discovered = new Map<HarnessCapabilityKey, CapabilityState>();
  const log = (msg: string) => opts.onLog?.('warn', `[${harness.name}] ${msg}`);

  const capabilityMap = (): Record<HarnessCapabilityKey, CapabilityState> =>
    Object.fromEntries(
      CAPABILITY_METADATA.map(({ key }) => [key, discovered.get(key) ?? 'unknown']),
    ) as Record<HarnessCapabilityKey, CapabilityState>;

  const runningProcesses = (): RunningHarnessProcess[] =>
    [...entries.values()].map((e) => ({
      processId: e.processId,
      harnessId: harness.id,
      projectPath: e.projectPath,
      pid: e.client.pid,
      startedAt: e.startedAt,
      lastActivityAt: e.lastActivityAt,
      working: e.turn !== null,
      activeSessionIds: [e.sinkSessionId],
    }));

  async function closeEntry(entry: Entry): Promise<void> {
    if (entries.get(entry.sinkSessionId) === entry) entries.delete(entry.sinkSessionId);
    await entry.client.close();
    entry.revokePass();
  }

  // --------------------------------------------------------------------------
  // What the harness reports
  // --------------------------------------------------------------------------

  function publishCapabilities(entry: Entry): void {
    if (!entry.turn) return;
    const prompt = (entry.agentCapabilities.promptCapabilities ?? {}) as Json;
    const model = entry.configOptions.find((o) => o.category === 'model');
    const effort = entry.configOptions.find((o) => o.category === 'thought_level');
    const groups: HarnessPermissionModeGroup[] = [];
    const modeOption = entry.configOptions.find((o) => o.category === 'mode');
    if (!modeOption && entry.modes) {
      groups.push({
        id: MODE_GROUP,
        defaultValue: entry.modes.currentModeId,
        options: entry.modes.availableModes
          .filter((m) => str(m.id))
          .map((m) => ({
            id: m.id as string,
            label: str(m.name) ?? (m.id as string),
            description: str(m.description),
            fromNextTurn: true,
          })),
      });
    }
    const others = entry.configOptions.filter((o) => o !== model && o !== effort);
    for (const o of [...others].sort(
      (a, b) => Number(b === modeOption) - Number(a === modeOption),
    )) {
      groups.push({
        id: o.id,
        label: o === modeOption ? undefined : o.name,
        defaultValue: o.currentValue,
        options: o.options.map((x) => ({
          id: x.value,
          label: x.name,
          description: x.description,
          fromNextTurn: true,
        })),
      });
    }
    entry.turn.ctx.onEvent({
      type: 'capabilities',
      capabilities: {
        models: model
          ? model.options.map((x) => ({ id: x.value, label: x.name, description: x.description }))
          : [],
        defaultModel: model?.currentValue ?? null,
        effortLevels: effort
          ? effort.options.map((x) => ({ id: x.value, label: x.name, description: x.description }))
          : [],
        defaultEffort: effort?.currentValue ?? null,
        slashCommands: entry.slashCommands,
        permissionModeGroups: groups,
        supportsAttachments: true,
        supportedAttachmentTypes:
          prompt.image === true ? ['image', 'text', 'file'] : ['text', 'file'],
        supportsContextUsage: discovered.get('contextUsage') === 'available',
      },
    });
    const set = (key: HarnessCapabilityKey, on: boolean) =>
      discovered.set(key, on ? 'available' : 'unavailable');
    set('imageAttachments', prompt.image === true);
    set('fileAttachments', true);
    set('modelSelection', Boolean(model));
    set('effortControl', Boolean(effort));
    set('interrupt', true);
    // ACP v1 has no such messages.
    for (const key of [
      'steerMidTurn',
      'nativeQueue',
      'editMessage',
      'retryTurn',
      'undoTurn',
    ] as const) {
      set(key, false);
    }
    set('approvalModes', Boolean(modeOption || entry.modes));
  }

  function endThinking(turn: TurnState): void {
    if (!turn.thinkingId) return;
    turn.ctx.onEvent({ type: 'thinking_end', itemId: turn.thinkingId });
    turn.thinkingId = null;
  }

  function updateTool(entry: Entry, turn: TurnState, update: Json): ToolCall | null {
    const id = str(update.toolCallId);
    if (!id) return null;
    const existing = turn.tools.get(id);
    const tool: ToolCall = existing ?? {
      id,
      title: 'Tool',
      kind: 'other',
      status: 'pending',
      content: [],
      locations: [],
      startedAt: new Date().toISOString(),
      diffs: [],
    };
    if (str(update.title)) tool.title = update.title as string;
    if (str(update.kind)) tool.kind = update.kind as string;
    if (str(update.status)) tool.status = update.status as string;
    if (Array.isArray(update.content)) {
      tool.content = list(update.content);
      tool.diffs = toolDiffs(tool.content);
    }
    if (Array.isArray(update.locations)) tool.locations = list(update.locations);
    if (update.rawInput !== undefined) tool.rawInput = update.rawInput;
    turn.tools.set(id, tool);
    const step = toStep(tool, entry.projectPath);
    if (!existing) {
      endThinking(turn);
      turn.ctx.onEvent({ type: 'step_start', step });
    }
    if (tool.status === 'completed' || tool.status === 'failed') {
      const rawOutput = update.rawOutput;
      const output = step.output ?? (typeof rawOutput === 'string' ? rawOutput : null);
      turn.ctx.onEvent({ type: 'step_complete', stepId: id, patch: { ...step, output } });
    } else if (existing) {
      turn.ctx.onEvent({ type: 'step_update', stepId: id, patch: step });
    }
    discovered.set('toolCalls', 'available');
    return tool;
  }

  function onUpdate(entry: Entry, update: Json): void {
    entry.lastActivityAt = new Date().toISOString();
    const kind = str(update.sessionUpdate);
    // Session facts are kept even between turns; a replayed or late message isn't part of any turn.
    if (kind === 'available_commands_update') {
      entry.slashCommands = list(update.availableCommands)
        .filter((c) => str(c.name))
        .map((c) => ({
          name: c.name as string,
          description: str(c.description),
          argumentHint: str((c.input as Json | undefined)?.hint),
        }));
      discovered.set('slashCommands', entry.slashCommands.length ? 'available' : 'unavailable');
      publishCapabilities(entry);
      return;
    }
    if (kind === 'current_mode_update' && entry.modes && str(update.currentModeId)) {
      entry.modes.currentModeId = update.currentModeId as string;
      publishCapabilities(entry);
      const mode = entry.modes.availableModes.find((m) => m.id === update.currentModeId);
      entry.turn?.ctx.onEvent({
        type: 'harness_event',
        event: {
          id: crypto.randomUUID(),
          type: 'mode',
          label: `Mode: ${str(mode?.name) ?? (update.currentModeId as string)}`,
          timestamp: new Date().toISOString(),
        },
      });
      return;
    }
    if (kind === 'config_option_update') {
      entry.configOptions = parseConfigOptions(update.configOptions);
      publishCapabilities(entry);
      return;
    }
    const turn = entry.turn;
    if (!turn) return;
    const { onEvent } = turn.ctx;
    switch (kind) {
      case 'agent_message_chunk': {
        endThinking(turn);
        const text = blockText(update.content as Json);
        if (!text) break;
        const messageId = str(update.messageId) ?? null;
        const next = messageId && turn.lastMessageId && messageId !== turn.lastMessageId;
        if (messageId) turn.lastMessageId = messageId;
        discovered.set('streaming', 'available');
        onEvent({ type: 'text_delta', delta: next ? `\n\n${text}` : text });
        break;
      }
      case 'agent_thought_chunk': {
        const text = blockText(update.content as Json);
        if (!text) break;
        if (!turn.thinkingId) {
          turn.thinkingId = crypto.randomUUID();
          onEvent({ type: 'thinking_start', itemId: turn.thinkingId });
        }
        discovered.set('thinking', 'available');
        onEvent({ type: 'thinking_delta', itemId: turn.thinkingId, delta: text });
        break;
      }
      case 'tool_call':
      case 'tool_call_update':
        updateTool(entry, turn, update);
        break;
      case 'plan':
        discovered.set('planEvents', 'available');
        onEvent({
          type: 'plan_updated',
          plan: {
            items: list(update.entries).map((e) => ({
              text: str(e.content) ?? '',
              status: (['pending', 'in_progress', 'completed'].includes(e.status as string)
                ? e.status
                : 'pending') as PlanChecklistItem['status'],
            })),
            updatedAt: new Date().toISOString(),
          },
        });
        break;
      case 'session_info_update':
        if (str(update.title)) onEvent({ type: 'session_title', title: update.title as string });
        break;
      case 'usage_update': {
        const { used, size } = update as { used?: unknown; size?: unknown };
        if (typeof used !== 'number' || typeof size !== 'number' || size <= 0) break;
        discovered.set('contextUsage', 'available');
        onEvent({
          type: 'context_usage',
          usage: {
            usedTokens: used,
            maxTokens: size,
            percentage: Math.min(100, (used / size) * 100),
            updatedAt: new Date().toISOString(),
          },
        });
        break;
      }
    }
  }

  async function onPermission(entry: Entry, params: Json): Promise<unknown> {
    const turn = entry.turn;
    if (!turn || turn.cancelled) return { outcome: { outcome: 'cancelled' } };
    const call = (params.toolCall ?? {}) as Json;
    const tool = updateTool(entry, turn, call);
    const options = list(params.options)
      .filter((o) => str(o.optionId))
      .map((o): ApprovalOption => ({
        id: o.optionId as string,
        label: str(o.name) ?? (o.optionId as string),
        ...(APPROVAL[o.kind as string] ?? { style: 'secondary', role: 'custom' }),
      }));
    discovered.set('approvals', 'available');
    const input = tool?.rawInput as { command?: unknown } | undefined;
    const resolution = await turn.ctx.requestApproval({
      id: crypto.randomUUID(),
      kind: tool?.kind === 'execute' ? 'command' : tool?.diffs.length ? 'file_change' : 'tool_use',
      title: tool?.title ?? 'Permission',
      command: tool?.kind === 'execute' ? (str(input?.command) ?? null) : null,
      cwd: entry.projectPath,
      toolInput: tool?.rawInput,
      toolCallId: tool?.id,
      diffs: tool?.diffs.length ? tool.diffs : null,
      detail: tool ? toolOutput(tool) || null : null,
      options,
      raw: params,
    });
    if (resolution.cancelled || !options.some((o) => o.id === resolution.optionId)) {
      return { outcome: { outcome: 'cancelled' } };
    }
    return { outcome: { outcome: 'selected', optionId: resolution.optionId } };
  }

  // --------------------------------------------------------------------------
  // Starting a process and its session
  // --------------------------------------------------------------------------

  async function startEntry(ctx: SendTurnContext, turn: TurnState): Promise<Entry> {
    const command = splitCommand(harness.command);
    const chosen = acpProvider(ctx.litellm, harness.provider);
    const gateway = chosen ? await ctx.litellm.gateway.address() : '';
    // A pass for the chosen provider only, while this program runs.
    const pass = chosen
      ? ctx.litellm.gateway.issue({
          label: harness.name,
          providers: [chosen.id],
          formats: ACP_FORMATS,
        })
      : null;
    const warn = (_level: string, message: string, why?: unknown) =>
      log(`${message}: ${String(why)}`);
    const door = await openDoorFor(ctx, warn, { ownLimit: true });
    const git = await openGitFor(ctx, warn);
    const passes = [pass, door, git].filter((p) => p !== null);
    const revokePass = () => passes.forEach((p) => p.revoke());
    const env = buildAcpEnv(opts.dataDir, opts.harnessesDir, {
      ...(chosen && pass ? acpProviderEnv(chosen, gateway, pass.pass) : {}),
      ...chatMarkEnv(ctx),
      ...git?.env,
    });
    if (!(await commandExists(command[0], env))) {
      revokePass();
      throw new Error(`${harness.name}'s start command wasn't found: ${command[0]}`);
    }
    const now = new Date().toISOString();
    let replaying = true;
    let client: AcpClient;
    try {
      client = new AcpClient({
        command,
        cwd: ctx.projectPath,
        env,
        passes,
        onLog: log,
        onNotification: (method, params) => {
          if (method !== 'session/update') return;
          const update = (params.update ?? {}) as Json;
          // session/load sends the whole conversation again: Sink has it already.
          const fact = ['available_commands_update', 'current_mode_update', 'config_option_update'];
          if (replaying && !fact.includes(update.sessionUpdate as string)) return;
          onUpdate(entry, update);
        },
        onRequest: async (method, params) => {
          if (method === 'session/request_permission') return onPermission(entry, params);
          throw new AcpError(`Sink does not offer ${method}.`, METHOD_NOT_FOUND);
        },
        onExit: () => {
          revokePass();
          if (entries.get(entry.sinkSessionId) === entry) entries.delete(entry.sinkSessionId);
        },
      });
    } catch (err) {
      revokePass();
      throw err;
    }
    const entry: Entry = {
      processId: crypto.randomUUID(),
      sinkSessionId: ctx.sessionId,
      projectPath: ctx.projectPath,
      startedAt: now,
      lastActivityAt: now,
      client,
      acpSessionId: '',
      agentCapabilities: {},
      authMethods: [],
      configOptions: [],
      modes: null,
      slashCommands: [],
      applied: new Map(),
      turn,
      retired: false,
      providerStamp: providerStamp(ctx.litellm, harness.provider),
      door,
      pathList: env.PATH,
      revokePass,
    };
    entries.set(ctx.sessionId, entry);
    const onAbort = () => void client.close();
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    try {
      const init = await client.request(
        'initialize',
        {
          protocolVersion: ACP_PROTOCOL_VERSION,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: { name: 'sink', title: 'Sink', version: '1' },
        },
        START_TIMEOUT_MS,
      );
      if (init.protocolVersion !== ACP_PROTOCOL_VERSION) {
        throw new Error(
          `${harness.name} speaks ACP version ${String(init.protocolVersion)}; Sink speaks version ${ACP_PROTOCOL_VERSION}.`,
        );
      }
      entry.agentCapabilities = (init.agentCapabilities ?? {}) as Json;
      entry.authMethods = list(init.authMethods) as Entry['authMethods'];
      await openSession(entry, ctx);
      replaying = false;
      publishCapabilities(entry);
      return entry;
    } catch (err) {
      await closeEntry(entry);
      throw explain(err, entry);
    } finally {
      ctx.signal.removeEventListener('abort', onAbort);
    }
  }

  /** Sink's door as an MCP server of this session: by its address, or as a program for an agent that takes no address. */
  async function askServer(entry: Entry): Promise<Json[]> {
    const { door } = entry;
    if (!door) return [];
    const pairs = (values: Record<string, string>) =>
      Object.entries(values).map(([name, value]) => ({ name, value }));
    const mcp = (entry.agentCapabilities.mcpCapabilities ?? {}) as Json;
    if (mcp.http === true) {
      const headers = pairs({ Authorization: `Bearer ${door.pass}` });
      return [{ type: 'http', name: ASK_SERVER, url: door.url, headers }];
    }
    const node = await firstRunnable(onPath('node', entry.pathList));
    if (!node) return [];
    const env = pairs({ SINK_DOOR_URL: door.url, SINK_DOOR_PASS: door.pass });
    return [{ name: ASK_SERVER, command: node, args: [DOOR_PROGRAM], env }];
  }

  /** Opens the chat's session. An agent that refuses it with Sink's tools gets it without them: a chat works so too. */
  async function openSession(entry: Entry, ctx: SendTurnContext): Promise<void> {
    const mcpServers = await askServer(entry);
    try {
      await openSessionWith(entry, ctx, mcpServers);
    } catch (err) {
      if (!mcpServers.length || !(err instanceof AcpError) || err.code === AUTH_REQUIRED) throw err;
      await openSessionWith(entry, ctx, []);
      log(`works without the tools to ask other agents, which it refused: ${err.message}`);
    }
  }

  async function openSessionWith(
    entry: Entry,
    ctx: SendTurnContext,
    mcpServers: Json[],
  ): Promise<void> {
    const params = { cwd: ctx.projectPath, mcpServers };
    const caps = entry.agentCapabilities;
    const sessionCaps = (caps.sessionCapabilities ?? {}) as Json;
    let result: Json;
    if (ctx.externalSessionId) {
      const method = sessionCaps.resume
        ? 'session/resume'
        : caps.loadSession === true
          ? 'session/load'
          : null;
      if (!method) {
        throw new Error(
          `${harness.name} can't continue a session after its process has ended, so this session can only be read. Start a new one to go on.`,
        );
      }
      entry.acpSessionId = ctx.externalSessionId;
      result = await entry.client.request(
        method,
        { ...params, sessionId: ctx.externalSessionId },
        START_TIMEOUT_MS,
      );
    } else {
      result = await entry.client.request('session/new', params, START_TIMEOUT_MS);
      const id = str(result.sessionId);
      if (!id) throw new Error(`${harness.name} started no session.`);
      entry.acpSessionId = id;
      ctx.onEvent({ type: 'external_session_id', externalSessionId: id });
    }
    entry.configOptions = parseConfigOptions(result.configOptions);
    const modes = result.modes as Json | null | undefined;
    entry.modes =
      modes && str(modes.currentModeId)
        ? {
            currentModeId: modes.currentModeId as string,
            availableModes: list(modes.availableModes),
          }
        : null;
  }

  function explain(err: unknown, entry: Entry): Error {
    if (err instanceof AcpError && err.code === AUTH_REQUIRED) {
      const ways = entry.authMethods.map((m) => m.name).filter(Boolean);
      return new Error(
        `${harness.name} asks you to sign in first: ${err.message}${ways.length ? ` (${ways.join(', ')})` : ''}`,
      );
    }
    return err instanceof Error ? err : new Error(String(err));
  }

  /**
   * Sends what the user chose, when the harness offers that choice. The model and the thinking level go whenever the
   * harness has another one now: a new model can change the level by itself (GPT's second re-check of the recovery).
   * The other choices go only when the user changed them, since an agent may switch its own mode.
   */
  async function applyChoices(entry: Entry, ctx: SendTurnContext): Promise<void> {
    const choose = async (
      key: string,
      value: string | null | undefined,
      send: () => Promise<unknown>,
    ) => {
      if (!value || entry.applied.get(key) === value) return;
      await send();
      entry.applied.set(key, value);
    };
    const setOption = async (
      option: ConfigOption | undefined,
      value: string | null | undefined,
    ) => {
      if (!option || !value || !option.options.some((o) => o.value === value)) return;
      if (option.category === 'model' || option.category === 'thought_level')
        entry.applied.delete(`option:${option.id}`);
      await choose(`option:${option.id}`, value, async () => {
        if (option.currentValue === value) return;
        const result = await entry.client.request(
          'session/set_config_option',
          { sessionId: entry.acpSessionId, configId: option.id, value },
          START_TIMEOUT_MS,
        );
        // The answer is the whole new list: one choice can change another's values.
        if (Array.isArray(result.configOptions)) {
          entry.configOptions = parseConfigOptions(result.configOptions);
        }
      });
    };
    const byCategory = (c: string) => entry.configOptions.find((o) => o.category === c);
    await setOption(byCategory('model'), ctx.model);
    await setOption(byCategory('thought_level'), ctx.effort);
    for (const [id, value] of Object.entries(ctx.permissionModes ?? {})) {
      const option = entry.configOptions.find((o) => o.id === id);
      if (option) {
        await setOption(option, value);
      } else if (id === MODE_GROUP && entry.modes?.availableModes.some((m) => m.id === value)) {
        await choose(`mode:${MODE_GROUP}`, value, async () => {
          if (entry.modes!.currentModeId === value) return;
          await entry.client.request(
            'session/set_mode',
            { sessionId: entry.acpSessionId, modeId: value },
            START_TIMEOUT_MS,
          );
          entry.modes!.currentModeId = value;
        });
      }
    }
    publishCapabilities(entry);
  }

  async function promptBlocks(
    entry: Entry,
    text: string,
    attachments: Attachment[],
  ): Promise<Json[]> {
    const caps = (entry.agentCapabilities.promptCapabilities ?? {}) as Json;
    const blocks: Json[] = text ? [{ type: 'text', text }] : [];
    for (const att of attachments) {
      if (att.kind === 'pasted_text' && att.textContent !== undefined) {
        blocks.push({ type: 'text', text: att.textContent });
        continue;
      }
      if (!att.storagePath) throw new Error(`"${att.name}" is no longer there.`);
      // A link for the agent to open itself: a copy on the agents' side (docs/WORK/WALL-PLAN.md, step 2).
      const uri = pathToFileURL(
        (await handOffAttachment(opts.dataDir, att)).storagePath ?? att.storagePath,
      ).href;
      if (att.kind === 'image') {
        if (caps.image !== true) {
          throw new Error(`${harness.name} can't take images, so "${att.name}" wasn't sent.`);
        }
        const data = fs.readFileSync(att.storagePath).toString('base64');
        blocks.push({ type: 'image', mimeType: att.mimeType, data });
      } else if (caps.embeddedContext === true && att.textContent !== undefined) {
        blocks.push({
          type: 'resource',
          resource: { uri, mimeType: att.mimeType, text: att.textContent },
        });
      } else {
        blocks.push({
          type: 'resource_link',
          uri,
          name: att.name,
          mimeType: att.mimeType,
          size: att.sizeBytes,
        });
      }
    }
    return blocks;
  }

  return {
    id: harness.id,
    displayName: harness.name,
    badge: info.badge,
    defaultColor: info.dark,

    async checkHealth() {
      const litellm = opts.litellm();
      // Only the start command's PATH matters here: no pass is made to look.
      const env = buildAcpEnv(opts.dataDir, opts.harnessesDir);
      let problem: string | undefined;
      try {
        const [program] = splitCommand(harness.command);
        if (!(await commandExists(program, env))) problem = `Start command not found: ${program}`;
      } catch (err) {
        problem = (err as Error).message;
      }
      return {
        id: harness.id,
        displayName: harness.name,
        badge: info.badge,
        installed: true,
        connectionState: problem ? 'disconnected' : 'connected',
        statusLabel: problem ? 'Disconnected' : 'Connected',
        disconnectReason: problem,
        version: null,
        installSource: harness.command,
        canUninstall: true,
        updateInfo: {
          currentVersion: null,
          latestVersion: null,
          updateAvailable: false,
          checkedAt: null,
          canUpdate: false,
          disabledReason: 'Added with a start command: update it where it was installed.',
        },
        warnings:
          typeof harness.provider === 'string' &&
          !(litellm.providers ?? []).some((p) => p.id === harness.provider)
            ? [
                {
                  id: 'acp-provider-gone',
                  code: 'gateway_warning',
                  title: `Its provider is no longer in Settings → Providers, so ${harness.name} uses its own settings. Choose another provider here.`,
                },
              ]
            : [],
        capabilities: capabilityMap(),
        runningProcesses: runningProcesses(),
        lastCheckedAt: new Date().toISOString(),
      };
    },

    async updateHarness() {
      return { ok: false, error: 'Added with a start command: update it where it was installed.' };
    },

    retireProcesses() {
      for (const entry of entries.values()) entry.retired = true;
    },

    // ACP can only list sessions through a running process, and the tree never starts one.
    async listSessions() {
      return [];
    },

    // Sink's own copy is the history: ACP has no way to read one without starting the harness.
    async loadSessionTranscript() {
      return { turns: [] };
    },

    async sendTurn(ctx) {
      const turn: TurnState = {
        ctx,
        tools: new Map(),
        thinkingId: null,
        lastMessageId: null,
        cancelled: false,
      };
      let entry = entries.get(ctx.sessionId);
      if (
        entry &&
        (!entry.client.alive ||
          entry.projectPath !== ctx.projectPath ||
          entry.retired ||
          // Another provider reaches the program only when it starts again; the chat continues there.
          entry.providerStamp !== providerStamp(ctx.litellm, harness.provider))
      ) {
        await closeEntry(entry);
        entry = undefined;
      }
      if (entry) {
        entry.turn = turn;
        entry.lastActivityAt = new Date().toISOString();
      } else {
        ctx.onEvent({ type: 'cold_start', message: `Starting ${harness.name}…` });
        entry = await startEntry(ctx, turn);
      }
      const current = entry;
      try {
        await applyChoices(current, ctx);
        const prompt = await promptBlocks(current, ctx.text, ctx.attachments);
        if (turn.cancelled || ctx.signal.aborted) {
          ctx.onEvent({ type: 'completed', status: 'interrupted' });
          return;
        }
        ctx.onEvent({ type: 'harness_ready' });
        const result = await current.client.request('session/prompt', {
          sessionId: current.acpSessionId,
          prompt,
        });
        endThinking(turn);
        const model = current.configOptions.find((o) => o.category === 'model')?.currentValue;
        const effort = current.configOptions.find(
          (o) => o.category === 'thought_level',
        )?.currentValue;
        switch (turn.cancelled ? 'cancelled' : result.stopReason) {
          case 'cancelled':
            ctx.onEvent({ type: 'completed', status: 'interrupted' });
            break;
          case 'max_tokens':
            ctx.onEvent({
              type: 'error',
              message: `${harness.name} stopped: the model reached its output limit.`,
            });
            break;
          case 'max_turn_requests':
            ctx.onEvent({
              type: 'error',
              message: `${harness.name} stopped: too many model requests in one turn.`,
            });
            break;
          case 'refusal':
            ctx.onEvent({ type: 'error', message: `${harness.name} refused to continue.` });
            break;
          default:
            ctx.onEvent({
              type: 'completed',
              status: 'completed',
              modelUsed: model,
              effortUsed: effort,
            });
        }
      } catch (err) {
        throw explain(err, current);
      } finally {
        endThinking(turn);
        current.turn = null;
        current.lastActivityAt = new Date().toISOString();
      }
    },

    async interruptTurn(sessionId) {
      const entry = entries.get(sessionId);
      const turn = entry?.turn;
      if (!entry || !turn) return;
      turn.cancelled = true;
      if (!entry.acpSessionId) {
        await closeEntry(entry);
        return;
      }
      entry.client.notify('session/cancel', { sessionId: entry.acpSessionId });
      // Stop always stops: a harness that doesn't answer is closed.
      const timer = setTimeout(() => {
        if (entry.turn === turn) void closeEntry(entry);
      }, STOP_TIMEOUT_MS);
      timer.unref();
    },

    hasWarmProcess(projectPath, sessionId) {
      const entry = sessionId ? entries.get(sessionId) : undefined;
      return Boolean(entry && entry.client.alive && entry.projectPath === projectPath);
    },

    listRunningProcesses: runningProcesses,

    listenProgramNews(listener) {
      entries.onChange = listener;
    },

    async closeProcess(processId) {
      const entry = [...entries.values()].find((e) => e.processId === processId);
      if (entry) await closeEntry(entry);
    },

    async closeAllProcesses() {
      await Promise.all([...entries.values()].map(closeEntry));
    },

    async reapIdle(idleMinutes) {
      if (idleMinutes <= 0) return [];
      const before = Date.now() - idleMinutes * 60_000;
      const idle = [...entries.values()].filter(
        (e) => !e.turn && Date.parse(e.lastActivityAt) < before,
      );
      await Promise.all(idle.map(closeEntry));
      return idle.map((e) => e.processId);
    },
  };
}
