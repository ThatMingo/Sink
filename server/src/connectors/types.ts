import type { Readable } from 'node:stream';
import type { AgentDoorPass } from '../agent-door.js';
import type { AgentGitPass } from '../agent-git.js';
import type { ModelGateway } from '../model-gateway.js';
import type {
  ApprovalFormField,
  ApprovalInputSpec,
  ApprovalKind,
  ApprovalMode,
  ApprovalOption,
  ApprovalResolution,
  Attachment,
  ClaudeModelRole,
  ContextUsage,
  FileDiff,
  HarnessBadge,
  HarnessCapabilitiesCache,
  HarnessFormat,
  HarnessId,
  HarnessStateEvent,
  ReportedAgentActivity,
  HarnessStatus,
  LimitScope,
  RateLimitInfo,
  UsageLimitBar,
  RunningHarnessProcess,
  StepItem,
  TokenCounts,
  ThinkingLevel,
  Turn,
  TurnPlanState,
  TurnStatus,
} from '@sink/shared';

// ============================================================================
// Sink Web — Harness-Agnostic Connector Contract
// ============================================================================
// Each harness implements its own official protocol (Claude Agent SDK,
// Codex `codex app-server` JSON-RPC over stdio, Pi `pi --mode rpc` JSONL)
// without dropping harness-specific capabilities, controls, or approval options.
// ============================================================================

/** How long a harness waits for a silent local model, where the harness has a setting for it: 30 minutes. */
export const SLOW_MODEL_MS = 30 * 60_000;

/**
 * A provider as the harnesses use it (PROVIDERS.md "Harnesses and providers"; going public, step 7): from Settings →
 * Providers and its latest check. Only providers with a harness format (OpenAI-compatible or Anthropic).
 */
export interface HarnessProvider {
  /** Lasting id (Settings → Providers). */
  id: string;
  name: string;
  type: 'cloud' | 'own';
  /** The provider's address, as saved (each harness adds its format's paths). */
  address: string;
  /** The key Sink sends to this provider, or null. */
  key: string | null;
  localModels: boolean;
  /** Its latest check says it can't be reached: its models are its last list. */
  offline: boolean;
  /** Its latest check got an answer with the key accepted (Online, Connected, Rate limited). */
  answered: boolean;
  /** Whether its latest check found the Responses API that Codex needs; null when not checked yet. */
  responsesApi: boolean | null;
  /** What it answered when asked for the Responses API and it didn't offer it, key removed (review B, finding 16). */
  responsesApiAnswer?: string;
  /** Its chat models per harness format, after the format's filter, with models added by name. */
  models: Partial<
    Record<
      HarnessFormat,
      Array<{
        name: string;
        contextWindow?: number;
        maxOutputTokens?: number;
        autoCompactWindow?: number;
        /** What the model can do: set by the user in Settings → Models, else the provider's Yes; unset is unknown. */
        thinks?: boolean;
        thinkingLevels?: ThinkingLevel[];
        seesImages?: boolean;
      }>
    >
  >;
}

/**
 * What Sink gives the harnesses (going public, step 10): Settings → Providers, the own sign-ins, the saved defaults and
 * Claude Code's one global setting. LiteLLM is one of the providers like any other.
 */
export interface LiteLLMRuntimeConfig {
  defaultCodexModel?: string;
  defaultPiModel?: string;
  /** Settings → Providers for the harnesses (going public, step 7). */
  providers?: HarnessProvider[];
  /** The harnesses whose own sign-in is On and signed in (going public, step 9): their sign-in models are offered. */
  signIns?: HarnessId[];
  /**
   * Claude Code's one role list (Settings → Models, M3): each role a provider's model (`sink-<id>/<model>`) or one of
   * its own sign-in models (`sink-signin/<model>`). A missing role is Claude Code's own choice.
   */
  claudeRoles?: Partial<Record<ClaudeModelRole, string>>;
  /** Sink's model gateway (M3): harnesses reach providers only through it, with a pass instead of a key. */
  gateway: ModelGateway;
}

/** Whose tokens a chat used: the harness's own sign-in, or a provider from Settings → Providers. */
export type TokenSourceRef = { kind: 'sign-in' } | { kind: 'provider'; providerId: string };

export interface HealthCheckOptions {
  /** Only check npm/upstream registry for updates when explicitly requested (Settings open / Refresh). */
  checkUpdates?: boolean;
  dataDir?: string;
  harnessesDir?: string;
}

/** What a harness says about itself; `checkAgainMs` when it only waits for something and Sink should ask again. */
export type HarnessHealth = HarnessStatus & { checkAgainMs?: number };

export interface HarnessUpdateResult {
  ok: boolean;
  previousVersion?: string | null;
  newVersion?: string | null;
  version?: string | null;
  message?: string;
  output?: string;
  error?: string;
}

export interface DiscoveredExternalSession {
  externalSessionId: string;
  isSubagent?: boolean;
  activeExternalTurnId?: string;
  externalSessionPath?: string | null;
  title?: string;
  createdAt?: string;
  lastActivityAt: string;
  workingOutsideSink?: boolean;
  worktreeBranch?: string | null;
  model?: string | null;
  raw?: unknown;
}

/** One file of the chats someone imports, by its path in the harness's own folder for a project's chats. */
export interface ChatImportFile {
  relativePath: string;
  /** Reads it from the start; it can be opened more than once. */
  open(): Readable;
}

/** One file of a chat that goes to another Sink, under the name Import chats takes it in by. */
export interface ChatExportFile {
  relativePath: string;
  size: number;
  /** Gives exactly `size` bytes. */
  open(): Promise<Readable>;
}

export interface ChatImportResult {
  file: string;
  externalSessionId?: string;
  /** `there`: the harness has this chat for the project already; nothing was changed. */
  status: 'added' | 'there' | 'refused';
  message?: string;
}

/** Where a chat is forked, in the harness's own ids of its turns: the last one that comes along, and the one after it. */
export interface ChatForkPoint {
  last: string;
  /** Null: the whole chat comes along. */
  next: string | null;
}

export interface ForkedChat {
  externalSessionId: string;
  externalSessionPath?: string | null;
  /** The new ids of the turns that came along, by their old ones, where the harness gives new ones. */
  turnIds?: Map<string, string>;
  /** Where the running totals of `tokens_used` stand that the new chat goes on from; none: it counts from zero. */
  runningTotals?: Record<string, TokenCounts>;
}

export interface LoadedSessionTranscript {
  turns: Turn[];
  internalTurnIds?: string[];
  title?: string;
  model?: string | null;
  effort?: string | null;
  contextUsage?: ContextUsage | null;
  workingOutsideSink?: boolean;
}

export interface ConnectorApprovalRequest {
  id: string;
  kind: ApprovalKind;
  title: string;
  /** Only set when the harness itself supplied an agent reason; never synthesized by Sink. */
  agentReason?: string | null;
  command?: string | null;
  cwd?: string | null;
  toolName?: string | null;
  toolInput?: unknown;
  toolCallId?: string;
  diffs?: FileDiff[] | null;
  detail?: string | null;
  blockedWarning?: string | null;
  scopePreview?: string | null;
  options: ApprovalOption[];
  inputSpec?: ApprovalInputSpec | null;
  form?: ApprovalFormField[] | null;
  /** Only for a question the model itself asks; see `ApprovalRequest.agentQuestions`. */
  agentQuestions?: ApprovalFormField[];
  isFreeformQuestion?: boolean;
  raw?: unknown;
}

export type ConnectorTurnEvent =
  /** It goes on by itself with a reply that ended. That ends with `completed` again, also when its program crashes. */
  | { type: 'turn_resumed' }
  /** The main agent's next text is a new message, not more of the last one. */
  | { type: 'text_boundary' }
  | {
      type: 'agent_activity';
      agent: ReportedAgentActivity;
      active: boolean;
      /** It didn't finish: the harness program ended while it worked. */
      programEnded?: boolean;
    }
  /** The harness program is up and has the prompt: it no longer "starts". */
  | { type: 'harness_ready' }
  | {
      type: 'cold_start';
      message: string;
      notice?: string;
    }
  | {
      type: 'cold_start';
      notice: string;
      message?: string;
    }
  | {
      type: 'external_session_id';
      externalSessionId: string;
      externalSessionPath?: string | null;
    }
  | {
      type: 'external_turn_id';
      externalTurnId: string;
    }
  | {
      /** Steered messages the agent never took, because the turn was stopped before (the `steerId`s of `steerTurn`). */
      type: 'steer_undelivered';
      steerIds: string[];
    }
  | {
      type: 'session_title';
      title: string;
    }
  | {
      type: 'capabilities';
      capabilities: Partial<HarnessCapabilitiesCache>;
    }
  | {
      type: 'thinking_start';
      itemId: string;
      startedAt?: string;
      parentToolUseId?: string | null;
      subagentName?: string | null;
      subagentId?: string | null;
    }
  | {
      type: 'thinking_delta';
      itemId: string;
      delta: string;
      startedAt?: string;
      parentToolUseId?: string | null;
      subagentName?: string | null;
      subagentId?: string | null;
    }
  | {
      type: 'thinking_end';
      itemId: string;
      completedAt?: string;
      durationMs?: number;
    }
  | {
      type: 'text_delta';
      itemId?: string;
      delta: string;
      parentToolUseId?: string | null;
      subagentName?: string | null;
      subagentId?: string | null;
    }
  | {
      type: 'text_complete';
      itemId?: string;
      text: string;
      parentToolUseId?: string | null;
      subagentName?: string | null;
      subagentId?: string | null;
    }
  | {
      type: 'step_start';
      step: Omit<StepItem, 'sessionId' | 'turnId'>;
    }
  | {
      type: 'step_update';
      stepId: string;
      patch: Partial<StepItem>;
    }
  | {
      type: 'step_output_delta';
      stepId: string;
      delta: string;
      liveLine?: string;
    }
  | {
      type: 'step_complete';
      stepId: string;
      patch: Partial<StepItem>;
    }
  | {
      type: 'plan_updated';
      plan: TurnPlanState;
    }
  | {
      type: 'context_usage';
      usage: ContextUsage;
    }
  | {
      /**
       * Tokens the chat used (CHAT.md "Usage"), and whose they were: the harness's own sign-in, or a provider from
       * Settings → Providers. Without `runningTotal` they are new; with it they are the running total of that count in
       * this chat (since the chat began, or was cleared), and Sink takes only what grew since the total before.
       */
      type: 'tokens_used';
      source: TokenSourceRef;
      tokens: TokenCounts;
      runningTotal?: string;
    }
  | {
      type: 'rate_limit';
      /** null: the harness says the limit no longer holds (a warning or refusal earlier in the turn is gone). */
      rateLimit: RateLimitInfo | null;
      /**
       * With null: the "requests go through" names one family of models' limit (Claude's weekly Opus or Sonnet limit):
       * it ends only that family's limit (GPT's third M3 re-check). Absent: requests on the chat's model go through.
       */
      clearedScope?: LimitScope;
    }
  | {
      /** Where the plan's limits stand, as the harness reported them (the Usage Panel; CHAT.md "Usage"). */
      type: 'usage_limits';
      limits: Array<UsageLimitBar & { id: string }>;
    }
  | {
      type: 'harness_event';
      event: HarnessStateEvent;
      inWork?: boolean;
    }
  | {
      type: 'error';
      message: string;
      fatal?: boolean;
      raw?: unknown;
    }
  | {
      type: 'completed';
      status?: TurnStatus;
      answerText?: string;
      modelUsed?: string | null;
      effortUsed?: string | null;
      raw?: unknown;
    };

export interface SendTurnContext {
  sessionId: string;
  turnId: string;
  projectId: string;
  projectPath: string;
  externalSessionId: string | null;
  externalSessionPath?: string | null;
  /** Pure pass-through user text. Never prepend/append system prompts or instructions. */
  text: string;
  attachments: Attachment[];
  model?: string | null;
  effort?: string | null;
  approvalMode: ApprovalMode;
  permissionModes?: Record<string, string>;
  extraControlValues?: Record<string, string | boolean>;
  litellm: LiteLLMRuntimeConfig;
  /** Persistent Sink data directory for isolated harness configs (CODEX_HOME, PI_CODING_AGENT_DIR, etc.). */
  dataDir: string;
  detailedLog: boolean;
  /**
   * Lets this chat's agent ask other agents: a pass to Sink's door for them (agent-door.ts), for the harness's own way
   * of adding an MCP server. The connector ends it with the program (or the program's part) it gave it to. `waitMs`: how long one call may wait, when Sink set the
   * harness's own time limit for a tool call above it. `keep`: the pass its running program has from an earlier chat.
   */
  openAgentDoor?: (waitMs?: number, keep?: AgentDoorPass) => Promise<AgentDoorPass>;
  /** The chat may not ask others (it is a helper itself, say): behind the door it finds only Sink's help. */
  asksNobody?: boolean;
  /**
   * The mark this chat's program carries in its environment (chat-mark.ts), so Sink's own commands ask in this chat. `keep`:
   * the mark its running program has from an earlier chat. Absent where agents have no box of their own.
   */
  markChat?: (keep?: string) => string;
  /**
   * What makes Git, in the commands of this chat's agent, reach github.com through Sink (agent-git.ts), so with the
   * user's GitHub login where the user allowed it. The connector puts it in the program's environment and ends it with
   * the program (or the program's part). `keep`: what its running program has from an earlier chat.
   */
  openAgentGit?: (keep?: AgentGitPass) => Promise<AgentGitPass>;
  signal: AbortSignal;
  onEvent: (event: ConnectorTurnEvent) => void;
  requestApproval: (request: ConnectorApprovalRequest) => Promise<ApprovalResolution>;
}

/**
 * A running chat's answer about its plan's limits, or why there is none. `no-plan`: the harness is signed in with no
 * plan of its own (Codex with only providers), so there is nothing to show and nothing to say.
 */
export type PlanLimitsAnswer =
  { limits: Array<UsageLimitBar & { id: string }> } | { none: 'no-chat' | 'no-answer' | 'no-plan' };

/**
 * What a harness's chat program says between turns that concerns more than its chat (GPT's M3 re-check): where the
 * plan's limits stand, and whether requests are refused now. Only from a program on the login signed in now.
 */
export type ProgramNews =
  /** A program started, ended, or works for another chat now ({@link HarnessConnector.listRunningProcesses}). */
  | { type: 'programs_changed' }
  | { type: 'usage_limits'; limits: Array<UsageLimitBar & { id: string }> }
  /**
   * Whether the chat's requests are refused now: a refusal, or null when they go through (sessions/limits.ts). Only from
   * the program that holds the chat now.
   */
  | {
      type: 'limit_news';
      sessionId: string;
      rateLimit: Omit<RateLimitInfo, 'raw'> | null;
      /** As on the turn's `rate_limit` event. */
      clearedScope?: LimitScope;
    };

/**
 * How much an agent may do before the owner is asked, from the least: only look, ask before each change, change the
 * project's files, everything. A mode between two of them counts as the lower one.
 */
export const FREEDOMS = ['look', 'ask', 'edit', 'all'] as const;
export type Freedom = (typeof FREEDOMS)[number];

export interface FreedomOfModes {
  of(modes: Record<string, string>): Freedom;
  /** The modes that come closest to it without more freedom, or asking the owner first where the harness has none. */
  modesFor(freedom: Freedom): Record<string, string>;
  /**
   * Where a file of the harness, not the mode, decides what is asked, and lets everything through now: why, in words
   * that go before "Only the owner can change that". Null otherwise.
   */
  letsAllThrough?(modes: Record<string, string>): Promise<string | null>;
}

/** A picture from a step's answer; null for one that can't be shown. */
export type StepPicture = { mimeType: string; data: Buffer } | null;

export interface HarnessConnector {
  readonly id: HarnessId;
  readonly displayName: string;
  readonly badge: HarnessBadge;
  readonly defaultColor: string;

  /**
   * Checks binary/SDK health, version, LiteLLM compatibility, warnings, and capabilities.
   * Must NEVER spawn a long-lived agent session process.
   */
  checkHealth(
    litellmConfig: LiteLLMRuntimeConfig,
    options?: HealthCheckOptions,
  ): Promise<HarnessHealth>;

  /**
   * Returns baseline/cached composer capabilities (models, effort levels, slash commands, extra controls)
   * without launching a harness session process.
   */
  getCapabilities?(
    litellmConfig: LiteLLMRuntimeConfig,
    options?: { dataDir?: string },
  ): Promise<HarnessCapabilitiesCache>;

  /**
   * Learns the effort levels of a model the harness hasn't reported yet, when the user opens the model and effort
   * picker on it. It may start the harness's program for a moment, with no message and no request to a model. Null when
   * there is nothing to ask; the promise never fails, and `getCapabilities` says what is known.
   */
  askModelEffort?(
    model: string,
    litellmConfig: LiteLLMRuntimeConfig,
    options?: { dataDir?: string },
  ): Promise<void> | null;

  /**
   * The harness's own undo of one turn, where it has one. Sink's own undo then reverses the turn's
   * file changes that this one left.
   */
  undoTurn?(params: {
    sessionId: string;
    externalSessionId: string | null;
    externalTurnId: string | null;
    projectPath: string;
    dataDir: string;
  }): Promise<void>;

  /**
   * Updates the harness package/CLI in-place (Settings -> Harnesses Update button).
   */
  updateHarness(options?: {
    dataDir?: string;
    harnessesDir?: string;
  }): Promise<HarnessUpdateResult>;

  /**
   * After an update or another sign-in: no process that runs now is used for another turn (HARNESSES.md). `login`: the
   * harness's login changed, so what those processes say about the account is the last account's.
   */
  retireProcesses?(reason?: 'update' | 'login', login?: number): void;

  /**
   * Installs the harness into the persistent Sink harnesses directory (Settings -> Harnesses Install button).
   */
  installHarness?(options?: {
    dataDir?: string;
    harnessesDir?: string;
  }): Promise<HarnessUpdateResult>;

  /**
   * Uninstalls the harness from the persistent Sink harnesses directory (Settings -> Harnesses Delete button).
   */
  uninstallHarness?(options?: {
    dataDir?: string;
    harnessesDir?: string;
  }): Promise<HarnessUpdateResult>;

  /**
   * Discovers past sessions for a project folder (including sessions created outside Sink).
   * Must NOT launch a long-lived session process if disk/SDK listing is available.
   */
  listSessions(
    projectPath: string,
    options?: { dataDir?: string },
  ): Promise<DiscoveredExternalSession[]>;

  /**
   * Loads historical turns from the harness's native session store without starting a turn.
   */
  loadSessionTranscript(
    projectPath: string,
    externalSessionId: string,
    options?: { dataDir?: string; externalSessionPath?: string | null },
  ): Promise<LoadedSessionTranscript>;

  /**
   * The pictures that came with a step's answer, in order, from the harness's own file of the chat. Absent: the harness
   * keeps none that Sink can read.
   */
  stepPictures?(
    projectPath: string,
    externalSessionId: string,
    step: StepItem,
    options?: { externalSessionPath?: string | null },
  ): Promise<StepPicture[]>;

  /**
   * Deletes a session from the harness's native store where supported.
   */
  deleteSession?(
    projectPath: string,
    externalSessionId: string,
    options?: { dataDir?: string; externalSessionPath?: string | null },
  ): Promise<void>;

  /**
   * Adds chats from someone's own computer to the harness's own chats of this project, where it can continue them.
   * Only ever new files: nothing that is there is changed. Absent: the harness offers no way.
   */
  importChats?(projectPath: string, files: ChatImportFile[]): Promise<ChatImportResult[]>;

  /**
   * The harness's own files of a chat, unchanged, as `importChats` of another Sink takes them in: the chat's own first.
   * Empty when the harness has none. Absent: the harness offers no way.
   */
  exportChat?(
    projectPath: string,
    externalSessionId: string,
    options?: { externalSessionPath?: string | null },
  ): Promise<ChatExportFile[]>;

  /**
   * Makes a new chat of this one with everything up to a turn, in the harness's own way. The chat itself stays as it
   * is, and no message is sent. Absent: the harness offers no way.
   */
  forkChat?(
    projectPath: string,
    externalSessionId: string,
    point: ChatForkPoint,
    options: { externalSessionPath?: string | null; model?: string | null; title: string },
  ): Promise<ForkedChat>;

  /**
   * Lazily starts a harness process if needed, sends the pure pass-through turn,
   * streams normalized + raw events via ctx.onEvent, and resolves approvals via ctx.requestApproval.
   */
  sendTurn(ctx: SendTurnContext): Promise<void>;

  /**
   * Sends a mid-turn steering message where the harness supports it (e.g. Codex turn/steer, Pi steer). `steerId` is
   * Sink's name for it: a harness that can hand it back later (`steer_undelivered`) says which one by that name.
   */
  steerTurn?(
    sessionId: string,
    text: string,
    attachments?: Attachment[],
    steerId?: string,
  ): Promise<boolean>;

  /**
   * Interrupts / aborts the currently active turn cleanly
   * (Claude SDK interrupt(), Codex turn/interrupt, Pi abort).
   */
  interruptTurn(sessionId: string, expectedTurnId?: string): Promise<void>;

  /** Dynamic mid-session model update where supported. */
  setModel?(sessionId: string, model: string): Promise<void>;

  /**
   * Where the plan's limits stand now, asked of a chat program of this harness that is already running; never starts
   * one (LAYOUT.md "Usage"). Only when the Usage Panel opens or its Refresh is pressed, never on a timer.
   */
  readPlanLimits?(): Promise<PlanLimitsAnswer>;

  /** Where the harness's programs tell {@link ProgramNews} between turns (set once by the session manager). */
  listenProgramNews?(listener: (news: ProgramNews) => void): void;

  /** Dynamic mid-session effort/thinking level update where supported. */
  setEffort?(sessionId: string, effort: string): Promise<void>;

  /** Dynamic mid-session approval mode update where supported. */
  setApprovalMode?(sessionId: string, mode: ApprovalMode): Promise<void>;

  /** Dynamic mid-session harness-native permission modes update where supported. */
  setPermissionModes?(
    sessionId: string,
    modes: Record<string, string>,
    /** The chat's model: a mode can depend on it. */
    model?: string | null,
  ): Promise<void>;

  /** How much its permission modes let an agent do, for helpers that have the permissions of a chat on another harness. */
  freedom?: FreedomOfModes;

  /**
   * Before a message is sent with `next` permission modes in place of the chat's `saved` ones: the words that ask the
   * owner to choose again when the change would make the harness less strict without the owner saying so (a choice an
   * older Sink saved that now means something looser), with the choice to save once the owner was told; else null.
   */
  permissionChangeRefusal?(
    saved: Record<string, string>,
    next: Record<string, string>,
  ): Promise<{ message: string; adopt: Record<string, string> } | null>;

  /** Dynamic mid-session extra controls update where supported (e.g. Claude permission mode). */
  setExtraControls?(sessionId: string, values: Record<string, string | boolean>): Promise<void>;

  /** Returns true when a warm harness process is already running for this project/session. */
  hasWarmProcess?(projectPath: string, sessionId?: string): boolean;

  /** Lists currently running harness processes owned by this connector. */
  listRunningProcesses(): RunningHarnessProcess[];

  /**
   * Stops these background subagents of a chat and nothing else in its program, where the harness can (true when they
   * end). They go by the ids of their `agent_activity`.
   */
  stopSubagents?(sessionId: string, ids: string[]): Promise<boolean>;

  /** Closes a specific idle harness process cleanly. */
  closeProcess(processId: string): Promise<void>;

  /** Closes all running harness processes owned by this connector (e.g. Stop all running work / shutdown). */
  closeAllProcesses(): Promise<void>;

  /** Closes processes idle longer than `idleMinutes` (0 = never reap). Returns closed processIds. */
  reapIdle(idleMinutes: number): Promise<string[]>;

  /** The harness's own sign-in, where it has one (HARNESSES.md "Harness sign-in"). */
  signIn?: HarnessSignIn;

  /** The harness's own rules file the owner edits in Settings → Harnesses, where it has one (Pi's rules). */
  rulesFile?: HarnessRulesFile;
}

/**
 * A harness's own rules file (Pi's, read by @pi-kit/permissions): the one place its permission rules are set. Sink
 * shows it and saves it only when the owner presses Save, and only over the exact text the owner opened (else the
 * save is refused and the owner sees the new text); Sink never changes it by itself.
 */
export interface HarnessRulesFile {
  /** Its name in words ("Pi's rules"). */
  label: string;
  /** Its path and text, or null when there is none. */
  read(): Promise<{ path: string; text: string | null }>;
  /** Saves the owner's `text` if the file still holds `base` (null: still none). Throws when it changed. */
  save(text: string, base: string | null): Promise<void>;
}

/** Who the harness says is signed in. */
export interface HarnessSignInAccount {
  signedIn: boolean;
  /** "you@example.com · plus": never a token. */
  account?: string;
  /** Who is signed in ("you@example.com"), when the harness says it: the plan alone could be anyone's. */
  identity?: string;
}

/** A started sign-in: what the user opens and types, and how it ends. */
export interface StartedHarnessSignIn {
  url: string;
  /** A code to type on that page (Codex's device code). */
  userCode?: string;
  /** Whether the user pastes a code from that page back (Claude Code). */
  needsCode: boolean;
  /** How long the code works. */
  expiresInMs: number;
  /** Ends when the harness says the sign-in worked or failed and its program has closed; `error` is its own words. */
  done: Promise<{ ok: boolean; error?: string }>;
  /** Hands the pasted code to the harness (only when `needsCode`). */
  sendCode?(code: string): void;
  /** Stops the sign-in; ends once its program has closed, even when the harness refuses to stop. `done` ends too. */
  cancel(): Promise<void>;
}

/** A question a harness can't answer because it isn't installed: nothing went wrong, so nothing is reported. */
export class HarnessNotInstalledError extends Error {}

/** `deleteSession`: a chat that was forked from this one reads its first part there, so the harness keeps it. */
export class ChatStillNeededError extends Error {}

/** The harness's own way of signing in, run as the agents' user with the harness's own folder. */
export interface HarnessSignIn {
  /** How it works, in plain words, for the card. */
  readonly howTo: string;
  /**
   * The service whose plan the sign-in is ("Claude", "ChatGPT"): the Usage Panel's card is named after it (the
   * harness's own name when left out).
   */
  readonly service?: string;
  /** Who is signed in. Throws {@link HarnessNotInstalledError} when there is no harness to ask. */
  read(options: { dataDir: string }): Promise<HarnessSignInAccount>;
  start(options: { dataDir: string }): Promise<StartedHarnessSignIn>;
  logOut(options: { dataDir: string }): Promise<void>;
}
