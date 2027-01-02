import crypto from 'node:crypto';
import path from 'node:path';
import { addCodexModelList } from '../agents/sink-place.js';
import { ensureHarnessSettingsFolder, settingsFolderOf } from '../agents/config-files.js';
import { workspaceHost } from '../workspace/host.js';
import { buildAllowlistedHarnessEnv } from '../agents/env.js';
import { launchAgentProgram, type AgentProcess } from '../agents/launch.js';
import { getCodexHomeDir, getSinkGeneratedDir } from '../agents/paths.js';
import { firstRunnable, onPath } from '../workspace/look.js';
export { getCodexHomeDir };
import { SLOW_MODEL_MS, type LiteLLMRuntimeConfig } from './types.js';
import { gatewayProviderAddress } from '../model-gateway.js';
import {
  providerKeyEnv,
  providerName,
  providersOf,
  splitProviderModelId,
} from './harness-providers.js';
import { withoutTerminalCodes } from '../plain-text.js';
import { codexSandboxStarts } from './codex/sandbox.js';
import { codexCatalogAbilities } from './codex/abilities.js';
import {
  instructionsOf,
  loadCodexNativeList,
  resetCodexNativeModels,
  type CodexNativeList,
  type CodexNativeModel,
} from './codex/native-models.js';
import { codexWords } from './codex/words.js';

// ============================================================================
// Codex `codex app-server --stdio` JSON-RPC 2.0 Protocol Types & Client
// Verified against codex-cli 0.146.0 (`codex app-server generate-ts`)
// ============================================================================

export type JsonRpcId = string | number;

export interface CodexInitializeParams {
  clientInfo: {
    name: string;
    title?: string | null;
    version: string;
  };
  capabilities: {
    experimentalApi: boolean;
    requestAttestation: boolean;
    mcpServerOpenaiFormElicitation?: boolean;
    optOutNotificationMethods?: string[] | null;
  } | null;
}

export interface CodexInitializeResponse {
  userAgent: string;
  codexHome: string;
  platformFamily: string;
  platformOs: string;
}

export type CodexAskForApproval =
  | 'untrusted'
  | 'on-request'
  | 'never'
  | {
      granular: {
        sandbox_approval: boolean;
        rules: boolean;
        skill_approval: boolean;
        request_permissions: boolean;
        mcp_elicitations: boolean;
      };
    };

export type CodexUserInput =
  | { type: 'text'; text: string; text_elements: unknown[] }
  | { type: 'image'; url: string; detail?: string }
  | { type: 'localImage'; path: string; detail?: string }
  | { type: 'audio'; url: string }
  | { type: 'localAudio'; path: string }
  | { type: 'skill'; name: string; path: string }
  | { type: 'mention'; name: string; path: string };

export type CodexCommandAction =
  | { type: 'read'; command: string; name: string; path: string }
  | { type: 'listFiles'; command: string; path: string | null }
  | { type: 'search'; command: string; query: string | null; path: string | null }
  | { type: 'unknown'; command: string };

export type CodexPatchChangeKind =
  { type: 'add' } | { type: 'delete' } | { type: 'update'; move_path: string | null };

export interface CodexFileUpdateChange {
  path: string;
  kind: CodexPatchChangeKind;
  diff: string;
}

export type CodexCollabAgentTool =
  'spawnAgent' | 'sendInput' | 'resumeAgent' | 'wait' | 'closeAgent';

export type CodexCollabAgentStatus =
  'pendingInit' | 'running' | 'interrupted' | 'completed' | 'errored' | 'shutdown' | 'notFound';

export interface CodexCollabAgentState {
  status: CodexCollabAgentStatus;
  message: string | null;
}

export type CodexSubAgentActivityKind = 'started' | 'interacted' | 'interrupted';

export type CodexThreadItem =
  | {
      type: 'userMessage';
      id: string;
      clientId?: string | null;
      content: CodexUserInput[];
    }
  | {
      type: 'hookPrompt';
      id: string;
      fragments: unknown[];
    }
  | {
      type: 'agentMessage';
      id: string;
      text: string;
      phase?: string | null;
      memoryCitation?: unknown;
    }
  | {
      type: 'plan';
      id: string;
      text: string;
    }
  | {
      type: 'reasoning';
      id: string;
      summary: string[];
      content: string[];
    }
  | {
      type: 'commandExecution';
      id: string;
      command: string;
      cwd: string;
      processId?: string | null;
      source?: unknown;
      status: 'inProgress' | 'completed' | 'failed' | 'declined';
      commandActions: CodexCommandAction[];
      aggregatedOutput: string | null;
      exitCode: number | null;
      durationMs: number | null;
    }
  | {
      type: 'fileChange';
      id: string;
      changes: CodexFileUpdateChange[];
      status: 'inProgress' | 'completed' | 'failed' | 'declined';
    }
  | {
      type: 'mcpToolCall';
      id: string;
      server: string;
      tool: string;
      status: 'inProgress' | 'completed' | 'failed';
      arguments: unknown;
      result: {
        content: unknown[];
        structuredContent: unknown;
        _meta: unknown;
      } | null;
      error: { message: string } | null;
      durationMs: number | null;
    }
  | {
      type: 'dynamicToolCall';
      id: string;
      namespace: string | null;
      tool: string;
      arguments: unknown;
      status: 'inProgress' | 'completed' | 'failed';
      contentItems: Array<
        | { type: 'inputText'; text: string }
        | { type: 'inputImage'; imageUrl: string }
        | { type: 'inputAudio'; audioUrl: string }
      > | null;
      success: boolean | null;
      durationMs: number | null;
    }
  | {
      type: 'collabAgentToolCall';
      id: string;
      tool: CodexCollabAgentTool;
      status: 'inProgress' | 'completed' | 'failed';
      senderThreadId: string;
      receiverThreadIds: string[];
      prompt: string | null;
      model: string | null;
      reasoningEffort: string | null;
      agentsStates: Record<string, CodexCollabAgentState | undefined>;
    }
  | {
      type: 'subAgentActivity';
      id: string;
      kind: CodexSubAgentActivityKind;
      agentThreadId: string;
      agentPath: string;
    }
  | {
      type: 'webSearch';
      id: string;
      query: string;
      action?: unknown;
      results?: unknown[] | null;
    }
  | {
      type: 'imageView';
      id: string;
      path: string;
    }
  | {
      type: 'imageGeneration';
      id: string;
      [key: string]: unknown;
    }
  | {
      type: 'sleep';
      id: string;
      [key: string]: unknown;
    }
  | {
      type: 'enteredReviewMode';
      id: string;
      review: string;
    }
  | {
      type: 'exitedReviewMode';
      id: string;
      review: string;
    }
  | {
      type: 'contextCompaction';
      id: string;
    };

export interface CodexTurnError {
  message: string;
  codexErrorInfo:
    | string
    | { httpConnectionFailed?: { httpStatusCode: number | null } }
    | { responseStreamConnectionFailed?: { httpStatusCode: number | null } }
    | { responseStreamDisconnected?: { httpStatusCode: number | null } }
    | { responseTooManyFailedAttempts?: { httpStatusCode: number | null } }
    | { activeTurnNotSteerable?: { turnKind: unknown } }
    | null;
  additionalDetails: string | null;
}

export interface CodexTurn {
  id: string;
  items: CodexThreadItem[];
  status: 'completed' | 'interrupted' | 'failed' | 'inProgress';
  error: CodexTurnError | null;
  startedAt: number | null;
  completedAt: number | null;
  durationMs: number | null;
}

export interface CodexThread {
  id: string;
  sessionId?: string;
  forkedFromId?: string | null;
  parentThreadId?: string | null;
  preview: string;
  ephemeral?: boolean;
  isPinned?: boolean;
  modelProvider?: string;
  createdAt: number;
  updatedAt: number;
  recencyAt?: number | null;
  status?: { type: string; activeFlags?: string[] };
  path: string | null;
  cwd: string;
  cliVersion?: string;
  source?: unknown;
  agentNickname?: string | null;
  agentRole?: string | null;
  gitInfo?: { sha: string | null; branch: string | null; originUrl: string | null } | null;
  name: string | null;
  turns: CodexTurn[];
}

export interface CodexModel {
  id: string;
  model: string;
  displayName: string;
  description: string;
  hidden: boolean;
  supportedReasoningEfforts: Array<{
    reasoningEffort: string;
    description: string;
  }>;
  defaultReasoningEffort: string;
  inputModalities?: string[];
  isDefault: boolean;
}

export interface CodexSkillMetadata {
  name: string;
  description: string;
  shortDescription?: string;
  path: string;
  scope?: string;
  enabled: boolean;
}

export interface CodexTokenUsageBreakdown {
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens?: number;
  outputTokens: number;
  reasoningOutputTokens: number;
}

export interface CodexThreadTokenUsage {
  total: CodexTokenUsageBreakdown;
  last: CodexTokenUsageBreakdown;
  modelContextWindow: number | null;
}

export interface CodexNetworkPolicyAmendment {
  host: string;
  action: 'allow' | 'deny' | string;
}

export interface CodexCommandExecutionRequestApprovalParams {
  threadId: string;
  turnId: string;
  itemId: string;
  startedAtMs?: number;
  approvalId?: string | null;
  environmentId?: string | null;
  reason?: string | null;
  networkApprovalContext?: { host?: string; protocol?: string; [key: string]: unknown } | null;
  command?: string | null;
  cwd?: string | null;
  commandActions?: CodexCommandAction[] | null;
  additionalPermissions?: unknown;
  proposedExecpolicyAmendment?: string[] | null;
  proposedNetworkPolicyAmendments?: CodexNetworkPolicyAmendment[] | null;
  availableDecisions?: unknown[] | null;
}

export interface CodexFileChangeRequestApprovalParams {
  threadId: string;
  turnId: string;
  itemId: string;
  startedAtMs?: number;
  reason?: string | null;
  grantRoot?: string | null;
}

export interface CodexPermissionsRequestApprovalParams {
  threadId: string;
  turnId: string;
  itemId: string;
  environmentId?: string | null;
  startedAtMs?: number;
  cwd: string;
  reason: string | null;
  permissions: {
    network?: Record<string, unknown> | null;
    fileSystem?: Record<string, unknown> | null;
  };
}

export interface CodexToolRequestUserInputQuestion {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: Array<{ label: string; description: string }> | null;
}

export interface CodexToolRequestUserInputParams {
  threadId: string;
  turnId: string;
  itemId: string;
  questions: CodexToolRequestUserInputQuestion[];
  autoResolutionMs?: number | null;
}

export interface CodexMcpServerElicitationRequestParams {
  threadId: string;
  turnId: string | null;
  serverName: string;
  mode: 'form' | 'openai/form' | 'url';
  message: string;
  url?: string;
  elicitationId?: string;
  requestedSchema?: unknown;
  _meta?: unknown;
}

export interface CodexExecCommandApprovalLegacyParams {
  conversationId: string;
  callId: string;
  approvalId?: string | null;
  command: string[];
  cwd: string;
  reason: string | null;
  parsedCmd?: unknown[];
}

export interface CodexApplyPatchApprovalLegacyParams {
  conversationId: string;
  callId: string;
  fileChanges: Record<
    string,
    | { type: 'add'; content: string }
    | { type: 'delete'; content: string }
    | { type: 'update'; unified_diff: string; move_path: string | null }
    | undefined
  >;
  reason: string | null;
  grantRoot: string | null;
}

// ============================================================================
// Binary & Config Helpers
// ============================================================================

export function getHarnessInstallPrefix(dataDir?: string, harnessesDir?: string): string {
  const explicitDir = harnessesDir?.trim();
  if (explicitDir) {
    return path.resolve(explicitDir);
  }
  const envDir = process.env.SINK_HARNESSES_DIR?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  return path.join(dataDir || '/data', 'harnesses');
}

export function isPathInsideDir(targetPath: string, parentDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath);
  const resolvedParent = path.resolve(parentDir);
  return (
    resolvedTarget === resolvedParent || resolvedTarget.startsWith(`${resolvedParent}${path.sep}`)
  );
}

/** The inside of a TOML basic string ("…"): backslash, quote and every control character escaped. */
export function escapeTomlString(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(
      // eslint-disable-next-line no-control-regex -- control characters are exactly what TOML strings can't hold
      /[\u0000-\u001f\u007f]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
}

export type CodexSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export type CodexSandboxPolicy =
  | { type: 'dangerFullAccess' }
  | { type: 'readOnly'; networkAccess: boolean }
  | {
      type: 'workspaceWrite';
      writableRoots: string[];
      networkAccess: boolean;
      excludeTmpdirEnvVar: boolean;
      excludeSlashTmp: boolean;
    };

export interface CodexCatalogReasoningLevel {
  effort: 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
  description: string;
}

export interface CodexCatalogModelEntry {
  slug: string;
  display_name: string;
  default_reasoning_level?: string;
  default_reasoning_summary?: string;
  supports_reasoning_summaries?: boolean;
  supported_reasoning_levels: CodexCatalogReasoningLevel[];
  shell_type: 'shell_command' | 'default' | 'local' | 'unified_exec';
  visibility: 'list' | 'hide' | 'none';
  supported_in_api: boolean;
  priority: number;
  base_instructions: string;
  support_verbosity: boolean;
  truncation_policy: { mode: 'tokens' | 'bytes'; limit: number };
  supports_parallel_tool_calls: boolean;
  experimental_supported_tools: string[];
  input_modalities?: string[];
  context_window?: number;
  max_context_window?: number;
  auto_compact_token_limit?: number;
}

export interface CodexModelCatalog {
  models: CodexCatalogModelEntry[];
}

export interface EnsureCodexConfigOptions {
  extraModelSlugs?: Array<string | null | undefined>;
  /** The model the chat asks for (buildCodexModelCatalog's chosenModel). */
  chosenModel?: string | null;
  binPath?: string | null;
  /** Sink's data folder: where the name of Sink's own place in Codex's folder is kept (sink-place.ts). */
  dataDir: string;
  harnessesDir?: string;
  /**
   * When true (passive background sync before Codex is installed), skip writing
   * the model list instead of throwing if native Codex base_instructions
   * cannot be read yet. Never substitutes Sink-authored instructions (SINK-10).
   */
  allowSkipWhenCodexMissing?: boolean;
}

export interface EnsureCodexConfigResult {
  /** Sink's settings for each Codex it starts, as Codex's own `-c key=value` overrides (before `app-server`). */
  configArgs: string[];
  /** The model list Sink gives Codex; empty when there is none to give (Codex then has its own). */
  catalogPath: string;
  catalogHash: string;
  slugs: string[];
  /** The settings given (its providers included); empty when skipped. */
  configHash?: string;
  skipped?: boolean;
  skipReason?: string;
}

export type { CodexNativeModel };

/** Codex was installed or updated: forget every reading of its own list, also ones still running. */
export const resetCodexBaseInstructionsCache = resetCodexNativeModels;

function toPositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.floor(value);
}

/** Codex's own built-in model list, or Codex's words on why it couldn't give it (see codex/native-models.ts). */
export async function loadCodexNativeModels(
  binPath?: string | null,
  dataDir?: string,
  harnessesDir?: string,
): Promise<CodexNativeList> {
  const bin = binPath || (await resolveCodexBinary(dataDir, harnessesDir))?.binPath || null;
  if (!bin) return { error: 'Codex is not installed.' };
  return loadCodexNativeList(bin, dataDir);
}

/** Codex's own `base_instructions` (SINK-10): never Sink-authored; null when Codex couldn't give them. */
export async function loadCodexBaseInstructions(
  binPath?: string | null,
  dataDir?: string,
  harnessesDir?: string,
): Promise<string | null> {
  const list = await loadCodexNativeModels(binPath, dataDir, harnessesDir);
  return 'models' in list ? instructionsOf(list.models) : null;
}

export function buildCodexModelCatalog(
  litellmConfig: Pick<LiteLLMRuntimeConfig, 'providers'>,
  baseInstructions: string,
  extraModelSlugs: Array<string | null | undefined> = [],
  /** Codex's own models, for its ChatGPT sign-in (going public, step 9): each as Codex describes it. */
  signInModels: CodexNativeModel[] = [],
  /** The model the chat asks for, by its picker name: its provider's settings win for its name. */
  chosenModel?: string | null,
): { catalog: CodexModelCatalog; json: string; hash: string; slugs: string[] } {
  // SINK-10: Never substitute Sink-authored instructions.
  if (typeof baseInstructions !== 'string' || baseInstructions.trim().length === 0) {
    throw new Error(
      'Cannot build Codex model_catalog.json: native base_instructions from Codex (`codex debug models`) are unavailable.',
    );
  }

  const slugSet = new Set<string>();

  // Settings → Providers (going public, step 7b): each provider's OpenAI-compatible models, by their own names (the
  // thread names the provider). Codex's catalog is one entry per name, so a name offered more than once (two providers,
  // or a provider and Codex's own sign-in) gets the smallest context size, so Codex never expects more room than the
  // model has (review B, finding 9, and its re-check).
  const providerSizes = new Map<string, number>();
  const providerCompacts = new Map<string, number>();
  // What a model can do (Settings → Models): one entry per name. The chosen model's provider decides for its name,
  // also when nothing is set there, since the chat goes to it (GPT review of the recovery, 2); for any other name the
  // first provider that says something is used. A Codex program serves one model list, so a chat on the same name at
  // another provider gets a program of its own (a changed list starts one: codex/processes.ts).
  const chosen = chosenModel ? splitProviderModelId(chosenModel) : null;
  const providerAbilities = new Map<string, ReturnType<typeof codexCatalogAbilities>>();
  const decided = new Set<string>();
  for (const p of providersOf(litellmConfig.providers, 'openai')) {
    for (const m of p.models.openai ?? []) {
      if (!m.name) continue;
      slugSet.add(m.name);
      if (chosen && chosen.model === m.name && chosen.provider === providerName(p)) {
        providerAbilities.set(m.name, codexCatalogAbilities(m));
        decided.add(m.name);
      } else if (
        !decided.has(m.name) &&
        !providerAbilities.has(m.name) &&
        (m.thinks !== undefined || m.seesImages !== undefined)
      )
        providerAbilities.set(m.name, codexCatalogAbilities(m));
      if (m.contextWindow)
        providerSizes.set(m.name, Math.min(providerSizes.get(m.name) ?? Infinity, m.contextWindow));
      // The auto-compact point typed in Settings → Models (PROVIDERS.md "Model limits"), the earlier of two.
      if (m.autoCompactWindow)
        providerCompacts.set(
          m.name,
          Math.min(providerCompacts.get(m.name) ?? Infinity, m.autoCompactWindow),
        );
    }
  }
  const smallest = (...sizes: Array<number | undefined>): number | undefined => {
    const known = sizes.filter((n): n is number => typeof n === 'number' && n > 0);
    return known.length ? Math.min(...known) : undefined;
  };

  for (const raw of extraModelSlugs) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    // A provider's model asked by its picker name (`sink-<id>/<model>`) is in the catalog by its own name.
    const name = splitProviderModelId(id)?.model;
    if (name) slugSet.add(name);
  }

  // The sign-in's models keep Codex's own description of them (instructions, tools, reasoning levels), also for a name
  // that a provider offers too: the same name is one entry, with the smallest context size.
  const nativeBySlug = new Map<string, CodexNativeModel>();
  for (const m of signInModels) {
    if (typeof m.slug !== 'string' || m.visibility !== 'list') continue;
    nativeBySlug.set(m.slug, m);
    slugSet.add(m.slug);
  }

  const slugs = [...slugSet].sort((a, b) => a.localeCompare(b));

  const models: CodexCatalogModelEntry[] = slugs.map((slug, index) => {
    const contextWindow = providerSizes.get(slug);
    const native = nativeBySlug.get(slug);
    if (native) {
      const own = typeof native.context_window === 'number' ? native.context_window : undefined;
      const size = smallest(own, contextWindow);
      // Its auto-compact point, like every limit, never above that size (review B second re-check, finding 26).
      const ownCompact = toPositiveInt(native.auto_compact_token_limit);
      const compact = ownCompact === undefined ? undefined : smallest(ownCompact, size);
      return {
        ...native,
        priority: index + 1,
        ...(size !== undefined && size !== own
          ? { context_window: size, max_context_window: size }
          : {}),
        ...(ownCompact !== undefined && compact !== ownCompact
          ? { auto_compact_token_limit: compact }
          : {}),
      };
    }
    // Never above the context size Codex gets, which can be another place's smaller one (second re-check, 26).
    const compactAsked = providerCompacts.get(slug);
    const autoCompactLimit =
      compactAsked === undefined ? undefined : smallest(compactAsked, contextWindow);

    // SINK-15: Declare no capability a provider doesn't report (a provider's model list says nothing of reasoning,
    // pictures or parallel tool calls); use Codex's own schema defaults for fields its model_catalog.json needs. What
    // the user said in Settings → Models is added last (local-model recovery, plan PR 4).
    const entry: CodexCatalogModelEntry = {
      slug,
      display_name: slug,
      supported_reasoning_levels: [],
      shell_type: 'default',
      visibility: 'list',
      supported_in_api: true,
      priority: index + 1,
      base_instructions: baseInstructions,
      support_verbosity: false,
      truncation_policy: { mode: 'tokens', limit: 10000 },
      supports_parallel_tool_calls: false,
      experimental_supported_tools: [],
      ...providerAbilities.get(slug),
    };

    if (contextWindow !== undefined) {
      entry.context_window = contextWindow;
      entry.max_context_window = contextWindow;
    }
    if (autoCompactLimit !== undefined) {
      entry.auto_compact_token_limit = autoCompactLimit;
    }

    return entry;
  });

  const catalog: CodexModelCatalog = { models };
  const json = `${JSON.stringify(catalog, null, 2)}\n`;
  const hash = crypto.createHash('sha256').update(json).digest('hex');
  return { catalog, json, hash, slugs };
}

/**
 * Sink's settings for the Codex programs it starts (SINK-12; requires native Codex `base_instructions`, SINK-10).
 *
 * Sink never writes Codex's `config.toml` (GPT's second M3 re-check): it is Codex's own settings file, where the owner,
 * an agent or Codex itself (a trusted project, an MCP server) keeps settings, and Sink once rewrote all of it. Sink's
 * settings go on the command line of each Codex it starts instead, as Codex's own `-c key=value` overrides: they win
 * for the keys Sink names and leave everything else in `config.toml` as it is (checked with real Codex 0.179: a
 * provider and the model list given this way are used, and the file is untouched). The model list is a file of Sink's
 * own, in Sink's own folder for generated files, next to Codex's folder and never inside it (sink-place.ts; GPT's fourth
 * M3 re-check). `codexHome` is Codex's folder: it is made when there is none (Codex keeps its login there), and nothing
 * is written in it.
 */
export async function ensureCodexConfigToml(
  codexHome: string,
  litellmConfig: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns' | 'gateway'>,
  options: EnsureCodexConfigOptions,
): Promise<EnsureCodexConfigResult> {
  const native = await loadCodexNativeModels(
    options?.binPath,
    options?.dataDir,
    options?.harnessesDir,
  );
  const baseInstructions = 'models' in native ? instructionsOf(native.models) : null;
  if (!baseInstructions) {
    // Codex's own words, when it gave any (owner rule: show the real error).
    const said = 'error' in native ? ` Codex said: ${native.error}` : '';
    const reason = `Could not read native base_instructions from Codex (\`codex debug models --bundled\`). Install Codex or verify the Codex binary; Sink will not substitute custom instructions.${said}`;
    if (options?.allowSkipWhenCodexMissing) {
      return {
        configArgs: [],
        catalogPath: '',
        catalogHash: '',
        slugs: [],
        skipped: true,
        skipReason: reason,
      };
    }
    throw new Error(reason);
  }

  const sandboxStarts = await codexSandboxStarts(
    options?.binPath ||
      (await resolveCodexBinary(options?.dataDir, options?.harnessesDir))?.binPath,
    options?.dataDir,
  );

  // Codex's own models only while its own sign-in is On and signed in (going public, step 9).
  const signInModels =
    litellmConfig.signIns?.includes('codex') && 'models' in native ? native.models : [];

  // Codex's own folder, where it keeps its login and runs: made when there is none, nothing written in it.
  {
    const place = settingsFolderOf(codexHome);
    await ensureHarnessSettingsFolder(place);
    const { client } = await workspaceHost();
    await client.mkdir({ path: path.resolve(codexHome), recursive: true, within: place.within });
  }

  // Added to Sink's own folder for generated files, next to Codex's and never inside it (GPT's fourth M3 re-check),
  // named after its content, never changed, and deleted only when old and unused (sink-place.ts): Codex programs started with the same model list
  // share it, and nobody's edit can be lost. With no model to give (a new Sink: no provider, not signed in yet) Codex
  // gets no list, since it doesn't start with an empty one, and without Codex nobody can log in to it either.
  // Built only when it is its turn to be added, so many starts at once never hold a list each.
  let catalogHash = '';
  let slugs: string[] = [];
  const catalogPath = await addCodexModelList(
    options.dataDir,
    getSinkGeneratedDir(options.dataDir),
    () => {
      const built = buildCodexModelCatalog(
        litellmConfig,
        baseInstructions,
        options?.extraModelSlugs ?? [],
        signInModels,
        options?.chosenModel,
      );
      ({ hash: catalogHash, slugs } = built);
      return slugs.length ? built.json : null;
    },
  );

  const settings: Array<[string, string | boolean | number]> = [
    // Codex's own default when a session names none; full access when its sandbox can't start (codex/sandbox.ts).
    ['sandbox_mode', sandboxStarts === false ? 'danger-full-access' : 'workspace-write'],
    // The user answers approvals, also in a chat that Codex opens by itself (codex/connector.ts says it for Sink's own).
    ['approvals_reviewer', 'user'],
    ['show_raw_agent_reasoning', true],
    // Codex's own sign-in (step 9) is kept in its own folder: a server has no keychain, and Sink never reads it.
    ['cli_auth_credentials_store', 'file'],
  ];
  if (catalogPath) settings.push(['model_catalog_json', catalogPath]);
  // Settings → Providers (going public, step 7b): each OpenAI-compatible provider as Codex's own provider. Codex
  // reaches each through Sink's model gateway (M3), with its pass in the key variable: the provider's key stays in
  // Core. Each thread names its provider, so there is no default one.
  const gateway = await litellmConfig.gateway.address();
  for (const p of providersOf(litellmConfig.providers, 'openai')) {
    const table = `model_providers.${providerName(p)}`;
    settings.push(
      [`${table}.name`, p.name],
      [`${table}.base_url`, gatewayProviderAddress(gateway, p.id, 'openai')],
      [`${table}.wire_api`, 'responses'],
      [`${table}.env_key`, providerKeyEnv(p)],
    );
    // A local model can be silent for many minutes while it reads a long chat; Codex gives up after 5 by itself.
    if (p.localModels) settings.push([`${table}.stream_idle_timeout_ms`, SLOW_MODEL_MS]);
  }
  const configArgs = settings.flatMap(([name, value]) => ['-c', `${name}=${tomlValue(value)}`]);
  const configHash = crypto.createHash('sha256').update(JSON.stringify(configArgs)).digest('hex');
  return { configArgs, catalogPath, catalogHash, slugs, configHash };
}

/** A value for Codex's `-c key=value`, which Codex reads as TOML. */
function tomlValue(value: string | boolean | number): string {
  return typeof value !== 'string' ? String(value) : `"${escapeTomlString(value)}"`;
}

export interface ResolvedCodexBinary {
  binPath: string;
  installSource: string;
  managedBySink: boolean;
}

/** Where Codex is commonly installed outside Sink, asked before the PATH. */
export const CODEX_FIXED_PLACES: ReadonlyArray<ResolvedCodexBinary> = [
  { binPath: '/opt/homebrew/bin/codex', installSource: 'Homebrew', managedBySink: false },
  { binPath: '/usr/local/bin/codex', installSource: 'Global CLI', managedBySink: false },
  { binPath: '/usr/bin/codex', installSource: 'System CLI', managedBySink: false },
];

export async function resolveCodexBinary(
  dataDir?: string,
  harnessesDir?: string,
  /** Tests pass their own, so a Codex installed on the machine running them doesn't win (review M2, finding 10). */
  fixedPlaces: ReadonlyArray<ResolvedCodexBinary> = CODEX_FIXED_PLACES,
): Promise<ResolvedCodexBinary | null> {
  const candidates: Array<ResolvedCodexBinary> = [];
  const hasManagedPrefix = Boolean(
    harnessesDir?.trim() || process.env.SINK_HARNESSES_DIR?.trim() || dataDir,
  );
  const prefix = hasManagedPrefix ? getHarnessInstallPrefix(dataDir, harnessesDir) : null;

  if (prefix) {
    candidates.push(
      {
        binPath: path.join(prefix, 'node_modules', '.bin', 'codex'),
        installSource: 'Sink managed',
        managedBySink: true,
      },
      {
        binPath: path.join(prefix, 'bin', 'codex'),
        installSource: 'Sink managed',
        managedBySink: true,
      },
    );
  }

  if (process.env.CODEX_BIN) {
    const codexBin = process.env.CODEX_BIN;
    const isManaged = Boolean(prefix && isPathInsideDir(codexBin, prefix));
    candidates.push({
      binPath: codexBin,
      installSource: isManaged ? 'Sink managed' : 'Custom (CODEX_BIN)',
      managedBySink: isManaged,
    });
  }

  candidates.push(...fixedPlaces);

  // Then the PATH, in its order.
  for (const candidatePath of onPath('codex', process.env.PATH)) {
    const isManaged = Boolean(prefix && isPathInsideDir(candidatePath, prefix));
    const source = isManaged
      ? 'Sink managed'
      : candidatePath.includes('/homebrew/')
        ? 'Homebrew'
        : 'PATH';
    candidates.push({ binPath: candidatePath, installSource: source, managedBySink: isManaged });
  }

  // Asked in the Workspace, where Codex runs.
  const found = await firstRunnable(candidates.map((c) => c.binPath));
  return candidates.find((c) => c.binPath === found) ?? null;
}

export function buildCodexChildEnv(opts: {
  codexHome: string;
  dataDir: string;
  harnessesDir?: string;
  /** Each Settings → Providers provider's key, by the variable config.toml names (going public, step 7b). */
  providerKeys?: Record<string, string>;
  sourceEnv?: NodeJS.ProcessEnv;
}): NodeJS.ProcessEnv {
  const prefix = getHarnessInstallPrefix(opts.dataDir, opts.harnessesDir);
  const extraPaths = [
    path.join(prefix, 'node_modules', '.bin'),
    path.join(prefix, 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];

  // SINK-44: Explicit allowlist only; never forward Sink secrets or unrelated env vars.
  return buildAllowlistedHarnessEnv({
    sourceEnv: opts.sourceEnv,
    prependPaths: extraPaths,
    extra: {
      ...opts.providerKeys,
      CODEX_HOME: opts.codexHome,
    },
  });
}

function redactSecret(text: string, secret: string): string {
  if (!secret || secret.length < 4) return text;
  return text.split(secret).join('[REDACTED]');
}

// ============================================================================
// JSON-RPC 2.0 Stdio Client for `codex app-server --stdio`
// ============================================================================

interface PendingRpcRequest {
  method: string;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface CodexRpcClientOptions {
  binPath: string;
  /** Sink's settings, as Codex's own `-c key=value` overrides ({@link ensureCodexConfigToml}). */
  configArgs?: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  secretToRedact?: string;
  /** More keys to take out of what Codex writes (Settings → Providers' keys). */
  moreSecretsToRedact?: string[];
  onNotification?: (method: string, params: unknown) => void;
  onServerRequest?: (id: JsonRpcId, method: string, params: unknown) => void;
  /** `lost`: why it ended although it didn't say so (the Workspace lost it), as `AgentProcess.lostReason`. */
  onExit?: (info: CodexExit) => void;
  onLog?: (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
  /** Model gateway passes that end when the program itself ends (launch.ts). */
  passes?: readonly { revoke(): void }[];
}

export interface CodexExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
  lost?: string;
}

export class CodexRpcClient {
  private readonly child: AgentProcess;
  private readonly pending = new Map<string, PendingRpcRequest>();
  private readonly onNotification?: (method: string, params: unknown) => void;
  private readonly onServerRequest?: (id: JsonRpcId, method: string, params: unknown) => void;
  private readonly onExit?: (info: CodexExit) => void;
  private readonly onLog?: (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
  private readonly secretToRedact: string;
  private readonly moreSecretsToRedact: string[];

  private nextId = 1;
  private stdoutBuf = '';
  private stderrBuf = '';
  /** What Codex wrote before it answered for the first time: the reason, when it doesn't start. */
  private startText = '';
  private closed = false;
  private exitNotified = false;
  private initResponse: CodexInitializeResponse | null = null;
  private markExited: () => void = () => undefined;
  /** Ends once the program has exited (or never started): only then is it really gone. */
  readonly exited: Promise<void> = new Promise<void>((resolve) => {
    this.markExited = resolve;
  });

  constructor(opts: CodexRpcClientOptions) {
    this.onNotification = opts.onNotification;
    this.onServerRequest = opts.onServerRequest;
    this.onExit = opts.onExit;
    this.onLog = opts.onLog;
    this.secretToRedact = opts.secretToRedact ?? '';
    this.moreSecretsToRedact = opts.moreSecretsToRedact ?? [];

    this.child = launchAgentProgram(
      opts.binPath,
      [...(opts.configArgs ?? []), 'app-server', '--stdio'],
      {
        cwd: opts.cwd,
        env: opts.env,
        passes: opts.passes,
      },
    );

    this.child.stdout.setEncoding('utf8');
    this.child.stderr.setEncoding('utf8');

    this.child.stdout.on('data', (chunk: string) => {
      this.handleStdoutChunk(chunk);
    });

    this.child.stderr.on('data', (chunk: string) => {
      this.handleStderrChunk(chunk);
    });

    this.child.stdin.on('error', (err) => {
      this.log('warn', `Codex stdin error: ${this.safe(err.message)}`);
    });

    this.child.on('error', (err) => {
      this.log('error', `Codex process spawn/runtime error: ${this.safe(err.message)}`);
      this.handleTermination(null, null, err);
      // A program that never started has nothing left to stop.
      if (this.child.pid === undefined) this.markExited();
    });

    this.child.on('exit', (code, signal) => {
      this.handleTermination(code, signal);
      this.markExited();
    });

    this.child.on('close', (code, signal) => {
      this.handleTermination(code, signal, undefined, true);
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  get isAlive(): boolean {
    return !this.closed && this.child.exitCode === null && this.child.signalCode === null;
  }

  get initializeInfo(): CodexInitializeResponse | null {
    return this.initResponse;
  }

  async initialize(timeoutMs = 20_000): Promise<CodexInitializeResponse> {
    const params: CodexInitializeParams = {
      clientInfo: {
        name: 'sink-web',
        title: 'Sink Web',
        version: '0.1.0',
      },
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
      },
    };

    const result = await this.request<CodexInitializeResponse>('initialize', params, timeoutMs);
    this.initResponse = result;
    this.notify('initialized');
    return result;
  }

  request<T = unknown>(method: string, params?: unknown, timeoutMs = 60_000): Promise<T> {
    if (!this.isAlive) {
      return Promise.reject(new Error(`Codex app-server is not running (cannot call ${method})`));
    }

    const id = this.nextId++;
    const key = String(id);

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(key);
        reject(new Error(`Codex RPC request "${method}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();

      this.pending.set(key, {
        method,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });

      const payload: Record<string, unknown> = {
        jsonrpc: '2.0',
        id,
        method,
      };
      if (params !== undefined) {
        payload.params = params;
      }

      this.writeLine(payload).catch((err) => {
        const entry = this.pending.get(key);
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(key);
          entry.reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
  }

  notify(method: string, params?: unknown): void {
    if (!this.isAlive) return;
    const payload: Record<string, unknown> = {
      jsonrpc: '2.0',
      method,
    };
    if (params !== undefined) {
      payload.params = params;
    }
    void this.writeLine(payload).catch((err) => {
      this.log('warn', `Failed to send Codex notification ${method}: ${this.safe(String(err))}`);
    });
  }

  respond(id: JsonRpcId, result: unknown): void {
    if (!this.isAlive) return;
    void this.writeLine({
      jsonrpc: '2.0',
      id,
      result,
    }).catch((err) => {
      this.log('warn', `Failed to send Codex response for id=${id}: ${this.safe(String(err))}`);
    });
  }

  respondError(id: JsonRpcId, code: number, message: string): void {
    if (!this.isAlive) return;
    void this.writeLine({
      jsonrpc: '2.0',
      id,
      error: { code, message },
    }).catch((err) => {
      this.log(
        'warn',
        `Failed to send Codex error response for id=${id}: ${this.safe(String(err))}`,
      );
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;

    this.rejectAllPending(new Error('Codex app-server closed'));

    if (this.child.exitCode !== null || this.child.signalCode !== null) {
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        resolve();
      };

      this.child.once('exit', done);
      this.child.once('close', done);

      try {
        this.child.stdin.end();
      } catch {
        // ignore
      }
      try {
        this.child.kill('SIGTERM');
      } catch {
        done();
        return;
      }

      // Made to stop after 3 s; then it is waited for until it has exited (review B third re-check, 32), at most 5 s
      // more: `exited` says when it really has.
      let killTimer = setTimeout(() => {
        try {
          this.child.kill('SIGKILL');
        } catch {
          done();
          return;
        }
        killTimer = setTimeout(done, 5000);
        killTimer.unref?.();
      }, 3000);
      killTimer.unref?.();
    });
  }

  private writeLine(payload: Record<string, unknown>): Promise<void> {
    const serialized = `${JSON.stringify(payload)}\n`;
    return new Promise<void>((resolve, reject) => {
      if (!this.isAlive || this.child.stdin.destroyed) {
        reject(new Error('Codex stdin is closed'));
        return;
      }
      this.child.stdin.write(serialized, 'utf8', (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  private handleStdoutChunk(chunk: string): void {
    this.stdoutBuf += chunk;
    let newlineIdx = this.stdoutBuf.indexOf('\n');
    while (newlineIdx !== -1) {
      const rawLine = this.stdoutBuf.slice(0, newlineIdx).replace(/\r$/, '').trim();
      this.stdoutBuf = this.stdoutBuf.slice(newlineIdx + 1);
      if (rawLine.length > 0) {
        this.handleJsonLine(rawLine);
      }
      newlineIdx = this.stdoutBuf.indexOf('\n');
    }
  }

  private handleStderrChunk(chunk: string): void {
    if (!this.initResponse) this.startText = (this.startText + chunk).slice(-8000);
    this.stderrBuf += chunk;
    let newlineIdx = this.stderrBuf.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = withoutTerminalCodes(this.stderrBuf.slice(0, newlineIdx))
        .replace(/\r$/, '')
        .trim();
      this.stderrBuf = this.stderrBuf.slice(newlineIdx + 1);
      if (line.length > 0) {
        const lower = line.toLowerCase();
        const level =
          lower.includes('error') || lower.includes('panic') || lower.includes('fatal')
            ? 'error'
            : lower.includes('warn')
              ? 'warn'
              : 'info';
        this.log(level, `[codex stderr] ${this.safe(line)}`);
      }
      newlineIdx = this.stderrBuf.indexOf('\n');
    }
  }

  private handleJsonLine(rawLine: string): void {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawLine) as Record<string, unknown>;
    } catch {
      this.log('warn', `[codex stdout non-JSON] ${this.safe(rawLine.slice(0, 300))}`);
      return;
    }

    if (!parsed || typeof parsed !== 'object') return;

    const hasId = parsed.id !== undefined && parsed.id !== null;
    const hasMethod = typeof parsed.method === 'string';

    // 1. Bidirectional Server Request (server -> client, requires response with matching id)
    if (hasId && hasMethod) {
      const id = parsed.id as JsonRpcId;
      const method = parsed.method as string;
      const params = parsed.params;
      if (this.onServerRequest) {
        try {
          this.onServerRequest(id, method, params);
        } catch (err) {
          this.log(
            'error',
            `Error handling Codex server request ${method}: ${this.safe(String(err))}`,
          );
          this.respondError(id, -32603, 'Internal handler error in Sink Web');
        }
      } else {
        this.respondError(id, -32601, `No handler registered for ${method}`);
      }
      return;
    }

    // 2. Response to our outgoing client request
    if (hasId && !hasMethod) {
      const key = String(parsed.id);
      const pending = this.pending.get(key);
      if (!pending) return;
      this.pending.delete(key);
      clearTimeout(pending.timer);

      if (parsed.error && typeof parsed.error === 'object') {
        const rpcErr = parsed.error as { code?: number; message?: string; data?: unknown };
        const msg = rpcErr.message || `Codex RPC error (${rpcErr.code ?? 'unknown'})`;
        const err = new Error(this.safe(msg));
        (err as Error & { code?: number; data?: unknown }).code = rpcErr.code;
        (err as Error & { code?: number; data?: unknown }).data = rpcErr.data;
        pending.reject(err);
      } else {
        pending.resolve(parsed.result);
      }
      return;
    }

    // 3. Server Notification
    if (hasMethod) {
      const method = parsed.method as string;
      if (this.onNotification) {
        try {
          this.onNotification(method, parsed.params);
        } catch (err) {
          this.log(
            'error',
            `Error handling Codex notification ${method}: ${this.safe(String(err))}`,
          );
        }
      }
    }
  }

  private handleTermination(
    code: number | null,
    signal: NodeJS.Signals | null,
    error?: Error,
    /** All it wrote has been read. */
    allRead = false,
  ): void {
    this.closed = true;
    // It ended before its first answer: its own words say why. They can come after its exit, so they are waited for, but
    // not for long (a program it left behind can keep its output open). A sign-in's code can't be in them: Sink asks
    // for one only after that answer.
    const starting = !this.initResponse && !error && !this.child.lostReason;
    if (starting && !allRead && this.pending.size > 0) {
      const wait = setTimeout(() => this.handleTermination(code, signal, undefined, true), 2000);
      this.child.once('close', () => clearTimeout(wait));
    } else {
      const said = starting ? codexWords(this.startText).slice(-1000) : '';
      const reason = error
        ? `Codex process error: ${error.message}`
        : this.child.lostReason
          ? `Codex app-server stopped: ${this.child.lostReason}`
          : said
            ? `Codex didn't start. Codex said: ${said}`
            : `Codex app-server exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})`;
      this.rejectAllPending(new Error(this.safe(reason)));
    }

    if (!this.exitNotified) {
      this.exitNotified = true;
      this.onExit?.({ code, signal, error, lost: this.child.lostReason ?? undefined });
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [key, req] of this.pending.entries()) {
      clearTimeout(req.timer);
      this.pending.delete(key);
      req.reject(err);
    }
  }

  private safe(text: string): string {
    return this.moreSecretsToRedact.reduce(
      (out, secret) => redactSecret(out, secret),
      redactSecret(text, this.secretToRedact),
    );
  }

  private log(level: 'info' | 'warn' | 'error', msg: string, meta?: unknown): void {
    this.onLog?.(level, msg, meta);
  }
}
