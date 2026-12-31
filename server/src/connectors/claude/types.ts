// Claude Code connector: constants, the permission modes, the child environment, and the shapes the parts share.
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import type {
  ApprovalMode,
  Attachment,
  HarnessPermissionModeGroup,
  RateLimitInfo,
} from '@sink/shared';
import { buildAllowlistedHarnessEnv } from '../../agents/env.js';
import type { Freedom, FreedomOfModes } from '../types.js';
import {
  buildFileDiffsFromToolInput,
  type ClaudeEffortLevel,
  type ClaudePermissionMode,
  type ClaudeSdkQuery,
  type ClaudeSdkUserMessage,
} from '../claude-utils.js';
import type { ClaudeSdkFile } from './sdk-download.js';
import type { GatewayModelRoute } from '../../model-gateway.js';
import { SLOW_MODEL_MS, type LiteLLMRuntimeConfig, type SendTurnContext } from '../types.js';

export const nodeRequire = createRequire(import.meta.url);
export const SDK_PACKAGE_NAME = '@anthropic-ai/claude-agent-sdk';
export const CLI_PACKAGE_NAME = '@anthropic-ai/claude-code';

export const VALID_EFFORT_LEVELS = new Set<ClaudeEffortLevel>([
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);
export const SUPPORTED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);
export const VALID_EXTRA_PERMISSION_MODES = new Set<ClaudePermissionMode>([
  'default',
  'acceptEdits',
  'plan',
  'auto',
  'dontAsk',
  'bypassPermissions',
]);

/** Why a provider's model has no Auto (DECISIONS.md, "Claude Code's Auto mode"). */
export const CLAUDE_AUTO_NEEDS_SIGN_IN =
  "Only for Claude models on Claude Code's own sign-in, where Anthropic checks each action";

export const CLAUDE_PERMISSION_MODE_GROUPS: HarnessPermissionModeGroup[] = [
  {
    id: 'permissionMode',
    options: [
      {
        id: 'default',
        label: 'Default',
        description: 'Asks before edits and most commands',
        icon: 'hand',
      },
      {
        id: 'acceptEdits',
        label: 'Accept Edits',
        description: 'Auto-accepts file edits; commands still ask',
        icon: 'pencil',
      },
      {
        id: 'plan',
        label: 'Plan',
        description: 'Read-only planning mode; no edits or commands',
        icon: 'layers',
      },
      {
        id: 'dontAsk',
        label: "Don't Ask",
        description: 'Denies any tool not already allowed',
        icon: 'lock',
      },
      {
        id: 'bypassPermissions',
        label: 'Bypass Permissions',
        description: 'Runs all tools without asking',
        icon: 'bolt',
        isAutoLike: true,
      },
      {
        id: 'auto',
        label: 'Auto',
        description: 'Runs on its own; Anthropic checks each action and blocks risky ones',
        icon: 'bolt',
        isAutoLike: true,
        dependsOnModel: true,
        unavailable: true,
        unavailableReason: CLAUDE_AUTO_NEEDS_SIGN_IN,
      },
    ],
    defaultValue: 'default',
  },
];

const FREEDOM_OF: Record<string, Freedom> = {
  plan: 'look',
  default: 'ask',
  dontAsk: 'ask',
  acceptEdits: 'edit',
  // Anthropic checks each action in Auto; no other harness has that check, so it isn't "everything" there.
  auto: 'edit',
  bypassPermissions: 'all',
};
const MODE_FOR: Record<Freedom, string> = {
  look: 'plan',
  ask: 'default',
  edit: 'acceptEdits',
  all: 'bypassPermissions',
};
export const CLAUDE_FREEDOM: FreedomOfModes = {
  of: (modes) => FREEDOM_OF[modes.permissionMode] ?? 'ask',
  modesFor: (freedom) => ({ permissionMode: MODE_FOR[freedom] }),
};

/**
 * Whether a model can have Claude Code's Auto: true, why not, or null when Claude Code hasn't listed the model yet (it
 * then decides itself, and starts in Default when it can't).
 */
export type ClaudeAutoSupport = true | string | null;

export function assertClaudePermissionModeAvailable(
  mode: ClaudePermissionMode,
  auto: ClaudeAutoSupport = CLAUDE_AUTO_NEEDS_SIGN_IN,
): void {
  if (mode === 'auto' && typeof auto === 'string') throw new Error(`Auto is unavailable: ${auto}`);
}

/** A context of a million tokens or more: Claude Code's 1M context fits it. */
const ONE_MILLION = 1_000_000;

/**
 * Time for a local model, which can be silent for many minutes while it reads a long chat: Claude Code gives up after 5
 * by itself, tries again, and the model starts from the beginning (the audit of 2026-12-27, fault 4). 30 minutes is the
 * most its own limits take (code.claude.com/docs, network-config "Streaming idle watchdogs", read 2026-12-27). The last
 * one is for Claude Code before 2.1.328, whose third limit doesn't follow the second; the 30 minutes still hold.
 */
const SLOW_MODEL_SETTINGS = Object.freeze({
  API_TIMEOUT_MS: String(SLOW_MODEL_MS),
  CLAUDE_STREAM_IDLE_TIMEOUT_MS: String(SLOW_MODEL_MS),
  API_FORCE_IDLE_TIMEOUT: '0',
});

/**
 * Pure helper for building the allowlisted environment passed to Claude Code (SINK-44).
 * Exported for automated security testing.
 */
export function buildClaudeSubprocessEnv(params: {
  sourceEnv?: NodeJS.ProcessEnv;
  harnessesBin?: string | null;
  /** Sink's model gateway (M3): Claude Code never gets a provider's address or key. */
  baseUrl?: string;
  /**
   * PROVIDERS.md "Model limits": settings that only fit local models (no 1M context, no auto-mode server, no
   * experimental betas) only for a provider with **Local models** On. Left out: On, as before providers.
   */
  localModels?: boolean;
  /**
   * Whether a model this Claude Code may ask, the chat's own or a role's, is a local one: those get time to think. Left
   * out: as `localModels`.
   */
  slowModels?: boolean;
  validRoles?: {
    opus?: string;
    sonnet?: string;
    haiku?: string;
    subagent?: string;
  };
  limits?: {
    contextWindow?: number;
    maxOutputTokens?: number;
    autoCompactWindow?: number;
  };
}): Record<string, string> {
  const local = params.localModels !== false;
  const extra: Record<string, string | undefined> = local
    ? {
        // Local model safety limits (SINK-WEB.md "Local model limits"). "No 1M context" only for a model whose
        // context is under 1M (owner, 2026-12-10): a local model with 1M keeps it.
        ...((params.limits?.contextWindow ?? 0) >= ONE_MILLION
          ? {}
          : { CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' }),
        CLAUDE_CODE_AUTO_MODE_SERVER: '0',
      }
    : {};

  if (params.baseUrl) {
    extra.ANTHROPIC_BASE_URL = params.baseUrl;
  }
  if (params.validRoles?.opus) {
    extra.ANTHROPIC_DEFAULT_OPUS_MODEL = params.validRoles.opus;
  }
  if (params.validRoles?.sonnet) {
    extra.ANTHROPIC_DEFAULT_SONNET_MODEL = params.validRoles.sonnet;
  }
  if (params.validRoles?.haiku) {
    extra.ANTHROPIC_DEFAULT_HAIKU_MODEL = params.validRoles.haiku;
  }
  if (params.validRoles?.subagent) {
    extra.CLAUDE_CODE_SUBAGENT_MODEL = params.validRoles.subagent;
  }
  if (local) {
    extra.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS = '1';
  }
  if (params.slowModels ?? local) Object.assign(extra, SLOW_MODEL_SETTINGS);
  if (params.limits?.contextWindow) {
    extra.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(params.limits.contextWindow);
  }
  if (params.limits?.maxOutputTokens) {
    extra.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(params.limits.maxOutputTokens);
  }
  if (params.limits?.autoCompactWindow) {
    extra.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(params.limits.autoCompactWindow);
  }

  return buildAllowlistedHarnessEnv({
    sourceEnv: params.sourceEnv,
    prependPaths: params.harnessesBin ? [params.harnessesBin] : undefined,
    extra,
  });
}

// ============================================================================
// Factory Options
// ============================================================================

export interface ClaudeConnectorFactoryOptions {
  dataDir: string;
  harnessesDir?: string | null;
  litellm: () => LiteLLMRuntimeConfig;
  onLog?: (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
  /**
   * Tests only: a stand-in SDK file to load instead of Sink's own copy, used when the file exists. Sink itself never
   * sets this; the SDK is never loaded from the harness folder (docs/WORK/WALL-PLAN.md, step 1).
   */
  sdkEntryForTests?: string;
  /** Tests only: take the library from this download, also when `npm install` put one beside Sink. */
  sdkDownloadForTests?: ClaudeSdkFile;
}

// ============================================================================
// Async Message Channel for Multi-Turn Streaming Input
// ============================================================================

export class AsyncMessageChannel<T> implements AsyncIterable<T> {
  private readonly queue: T[] = [];
  private readonly waiters: Array<(result: IteratorResult<T>) => void> = [];
  private closed = false;

  push(item: T): void {
    if (this.closed) {
      throw new Error('Cannot push to a closed AsyncMessageChannel');
    }
    const waiter = this.waiters.shift();
    if (waiter) {
      waiter({ value: item, done: false });
    } else {
      this.queue.push(item);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      waiter({ value: undefined as unknown as T, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: (): Promise<IteratorResult<T>> => {
        if (this.queue.length > 0) {
          return Promise.resolve({ value: this.queue.shift()!, done: false });
        }
        if (this.closed) {
          return Promise.resolve({ value: undefined as unknown as T, done: true });
        }
        return new Promise<IteratorResult<T>>((resolve) => {
          this.waiters.push(resolve);
        });
      },
      return: (): Promise<IteratorResult<T>> => {
        this.close();
        return Promise.resolve({ value: undefined as unknown as T, done: true });
      },
    };
  }
}

// ============================================================================
// Per-Turn & Per-Session Runtime State
// ============================================================================

export interface ActiveBlockTracker {
  kind: 'thinking' | 'text' | 'tool_use';
  itemId: string;
  startedAtMs: number;
  text: string;
  messageId: string | null;
  blockIndex: number;
  thinkingStarted: boolean;
  hasStreamedDelta: boolean;
  toolId?: string;
  inputJsonBuffer: string;
  parentToolUseId: string | null;
  subagentName: string | null;
  subagentId: string | null;
}

export interface SubagentEntry {
  name: string;
  subagentId: string | null;
  description?: string;
  /** The model it runs on, as last told to the screen; `modelAsked`: from the name Claude Code asked for. */
  model?: string;
  modelAsked?: boolean;
}

export interface StepTracker {
  id: string;
  toolName: string;
  startedAtMs: number;
  parentToolUseId: string | null;
  subagentName: string | null;
  subagentId: string | null;
  inputParsed: boolean;
  completed: boolean;
  diffs: Awaited<ReturnType<typeof buildFileDiffsFromToolInput>>;
}

export interface ActiveTurnState {
  ctx: SendTurnContext;
  startedAtMs: number;
  seq: number;
  activeBlocks: Map<string, ActiveBlockTracker>;
  steps: Map<string, StepTracker>;
  subagents: Map<string, SubagentEntry>;
  currentStreamMessageIdByParent: Map<string, string>;
  /** Usage of the latest main-agent model call (one call = real context fill). */
  lastRootCallUsage: Record<string, unknown> | null;
  streamedBlockKeys: Set<string>;
  streamedBlockTextsByMessage: Map<string, string[]>;
  lastRootText: string;
  /** The message the main agent's last text belongs to: text of another one is a new message to the user. */
  lastRootTextMessageId?: string | null;
  modelUsed: string | null;
  effortUsed: string | null;
  interrupted: boolean;
  rateLimited: boolean;
  settled: boolean;
  /** Claude Code went on with this turn by itself after it ended (background subagents). */
  resumed: boolean;
  resolve: () => void;
  donePromise: Promise<void>;
  abortHandler?: () => void;
}

export interface AppliedClaudeModelLimits {
  resolvedModelId: string | null;
  contextWindow?: number;
  maxOutputTokens?: number;
  autoCompactWindow?: number;
}

export interface SessionProcess {
  /** Claude Code was updated, or signed in again: restarted before its session's next turn. */
  retired: boolean;
  /**
   * The login this program started on ({@link ClaudeState.signIn}): a program that started before another login still
   * runs on the last one, so what it says about limits is that account's, never the current one's.
   */
  signIn: number;
  processId: string;
  /** The Claude Code program's process number, once it runs: Running Processes finds its row's program by it. */
  pid(): number | undefined;
  sessionId: string;
  projectId: string;
  projectPath: string;
  startedAt: string;
  lastActivityAt: string;
  working: boolean;
  closed: boolean;
  externalSessionId: string | null;
  envFingerprint: string;
  appliedLimitsSignature: string;
  currentModel: string | null;
  /** The model this message asks for, as Claude Code named it when the message began (`init`); null before that. */
  askedModel: string | null;
  /**
   * `sink-<id>/` when the chat's model is a Settings → Providers model (going public, step 8): Claude Code knows the
   * model by its own name, the chat by this prefix and that name.
   */
  modelPrefix: string;
  /** The names the program's model gateway pass sends to Settings → Providers models (M3), as Claude Code asks. */
  anthropicRoutes: Readonly<Record<string, GatewayModelRoute>>;
  /** Models outside those names go to Anthropic with Claude Code's own login (own sign-in, or a role on it). */
  anthropicLogin: boolean;
  /** The models it reports are Claude Code's own list (`ClaudeEnv.ownModels`). */
  reportsOwnModels: boolean;
  currentEffort: ClaudeEffortLevel | null;
  currentApprovalMode: ApprovalMode;
  currentPermissionMode: ClaudePermissionMode;
  knownContextWindow: number | null;
  configuredContextWindow: number | null;
  /**
   * The plan's refusal as Claude Code last said it (its newest `rate_limit_event`), null once it said requests go
   * through. Kept across turns: Claude Code says it again only when it changes, and its refused reply carries no reset.
   */
  limitRefusal: Omit<RateLimitInfo, 'raw'> | null;
  capabilitiesQueried: boolean;
  abortController: AbortController;
  inputChannel: AsyncMessageChannel<ClaudeSdkUserMessage>;
  query: ClaudeSdkQuery;
  activeTurn: ActiveTurnState | null;
  /**
   * The turn that ended last. Claude Code keeps working on it by itself when its background
   * subagents report, and runs its main agent again when they finish.
   */
  lastTurn: ActiveTurnState | null;
  /** Background tasks Claude Code reports as still running. */
  backgroundTasks: Set<string>;
  /** Subagents Sink shows as running (Agent Activity), by task id. */
  reportedAgents: Set<string>;
  /** Shell commands Claude Code reports as tasks, by task id: they show as steps, with no subagent notice. */
  otherTasks: Set<string>;
  resumedIdleTimer: ReturnType<typeof setTimeout> | null;
  stderrTail: string;
  /** Ends the program's passes: to the model gateway (M3) and to the tools for asking other agents. */
  revokePasses: () => void;
}

// ============================================================================
// Helper: Build User Content Blocks (Pure Pass-Through + Explicit Attachments)
// ============================================================================

/** A message that starts with a command of Claude Code's, such as "/goal" or "/plugin:review". */
const STARTS_WITH_COMMAND = /^\/[\w][\w:./-]*(?=\s|$)/;

/**
 * Claude Code reads a command from the last piece of text, and only that piece is what the command is given. So text
 * pasted with a command goes into the command's own piece, as if it had been typed there (issue 215).
 */
export async function buildClaudeUserContent(
  text: string,
  attachments: Attachment[],
): Promise<string | Array<Record<string, unknown>>> {
  if (!attachments || attachments.length === 0) {
    return text;
  }

  const blocks: Array<Record<string, unknown>> = [];
  const isCommand = STARTS_WITH_COMMAND.test(text);
  let typed = text;

  for (const att of attachments) {
    if (att.kind === 'image') {
      if (!SUPPORTED_IMAGE_MIMES.has(att.mimeType)) {
        throw new Error(
          `Claude Code does not support image attachment type "${att.mimeType}" (supported: JPEG, PNG, GIF, WebP).`,
        );
      }
      if (!att.storagePath) {
        throw new Error(`Image attachment "${att.name}" is missing storagePath.`);
      }
      const bytes = await fs.readFile(att.storagePath);
      blocks.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: att.mimeType,
          data: bytes.toString('base64'),
        },
      });
    } else if (att.kind === 'pasted_text') {
      let pasted = att.textContent;
      if (pasted === undefined && att.storagePath) {
        pasted = await fs.readFile(att.storagePath, 'utf8');
      }
      if (pasted && isCommand) {
        typed += `\n\n${pasted}`;
      } else if (pasted) {
        blocks.push({ type: 'text', text: pasted });
      }
    } else if (att.kind === 'file') {
      if (att.mimeType === 'application/pdf' && att.storagePath) {
        const bytes = await fs.readFile(att.storagePath);
        blocks.push({
          type: 'document',
          source: {
            type: 'base64',
            media_type: 'application/pdf',
            data: bytes.toString('base64'),
          },
        });
      } else if (att.textContent !== undefined) {
        blocks.push({
          type: 'text',
          text: `File: ${att.name}\n\n${att.textContent}`,
        });
      } else {
        // SINK-34: never replaced by a mention of the file.
        throw new Error(`The attached file "${att.name}" can't be sent to Claude Code.`);
      }
    }
  }

  if (typed.length > 0) {
    blocks.push({ type: 'text', text: typed });
  }

  if (blocks.length === 0) {
    return text;
  }

  return blocks;
}
