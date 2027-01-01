// Pi's versions and packages, and the shapes the Pi connector works with.
import type { ApprovalMode, EffortLevelOption, HarnessSlashCommand, StepKind } from '@sink/shared';
import type { AgentDoorPass } from '../../agent-door.js';
import type { AgentGitPass } from '../../agent-git.js';
import type { AgentProcess } from '../../agents/launch.js';
import type { LiteLLMRuntimeConfig, SendTurnContext } from '../types.js';
import type { PiPermissionMode } from './permissions.js';

export const PI_NPM_PACKAGE = '@earendil-works/pi-coding-agent';
export const PI_SUBAGENTS_PACKAGE = '@tintinweb/pi-subagents';
export const PI_PERMISSIONS_PACKAGE = '@pi-kit/permissions';
export const PI_PERMISSIONS_CONFIG_FILENAME = 'pi-kit-permissions.json';

export const PI_EFFORT_LEVELS: EffortLevelOption[] = [
  { id: 'off', label: 'Off', description: 'Disable extended thinking' },
  { id: 'minimal', label: 'Minimal', description: 'Minimal reasoning budget' },
  { id: 'low', label: 'Low', description: 'Light reasoning budget' },
  { id: 'medium', label: 'Medium', description: 'Balanced reasoning budget' },
  { id: 'high', label: 'High', description: 'Deep reasoning budget' },
  { id: 'xhigh', label: 'Extra high', description: 'Maximum reasoning budget' },
];

export const BASELINE_PI_COMMANDS: HarnessSlashCommand[] = [
  {
    name: '/compact',
    description: 'Compact session context to free up tokens',
    source: 'builtin',
  },
];

/** A local model may take many minutes to summarize a full chat; Stop ends it at any time. */
export const COMPACT_TIMEOUT_MS = 60 * 60_000;

export interface PiConnectorOptions {
  dataDir: string;
  harnessesDir?: string;
  litellm: () => LiteLLMRuntimeConfig;
  onLog?: (level: 'info' | 'warn' | 'error', msg: string, meta?: unknown) => void;
}

export interface ResolvedPiBinary {
  binPath: string;
  installSource: string;
  harnessesDir: string | null;
}

export interface ResolvedSubagentsInfo {
  installed: boolean;
  extensionPath: string | null;
  alreadyAutoLoaded: boolean;
}

export interface PiRpcResponse<T = unknown> {
  type: 'response';
  id?: string;
  command: string;
  success: boolean;
  data?: T;
  error?: string;
}

export interface PiRpcExtensionUiRequest {
  type: 'extension_ui_request';
  id: string;
  method: string;
  title?: string;
  message?: string;
  options?: unknown[];
  placeholder?: string;
  prefill?: string;
  defaultValue?: string;
  notifyType?: 'info' | 'warning' | 'error';
  statusKey?: string;
  statusText?: string;
  widgetKey?: string;
  widgetLines?: string[];
  text?: string;
  timeout?: number;
}

export interface PiImageContent {
  type: 'image';
  data: string;
  mimeType: string;
}

interface PendingRpcCommand {
  command: string;
  resolve: (resp: PiRpcResponse) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface TrackedStep {
  stepId: string;
  toolCallId: string;
  toolName: string;
  kind: StepKind;
  startedAtMs: number;
  /** What the tool was given. */
  input?: Record<string, unknown>;
  /** The user was asked about it: a question belongs to one call only. */
  asked?: boolean;
  lastOutputText: string;
  lastLiveNote?: string;
  lastActivityLine?: string;
  target?: string;
  subagentName?: string | null;
  subagentId?: string | null;
  parentToolUseId?: string | null;
}

export interface TrackedSubagent {
  stepId: string;
  subagentId: string;
  subagentName: string;
  parentToolUseId: string | null;
  startedAtMs: number;
  streamedText: string;
  completed: boolean;
}

export interface ActiveTurnState {
  ctx: SendTurnContext;
  startedAtMs: number;
  aborted: boolean;
  hadFatalError: boolean;
  hadRateLimit: boolean;
  /** The provider of the newest error, as Pi names it: Pi's retry news doesn't say which one it was. */
  errorProvider?: unknown;
  /** Why the model's newest message ended before it was finished, in words for the chat; null when it wasn't cut. */
  cutShort: string | null;
  sawAgentStart: boolean;
  sawAgentEnd: boolean;
  nativeUserId?: string;
  settled: boolean;
  pendingApprovalCount: number;
  answerText: string;
  currentTextItemId: string | null;
  currentTextAccum: string;
  currentThinkingItemId: string | null;
  currentThinkingStartedAtMs: number | null;
  currentModel: string | null;
  currentEffort: string | null;
  stepsByToolCallId: Map<string, TrackedStep>;
  activeSubagentToolCallIds: string[];
  bridgedSubagents: Map<string, TrackedSubagent>;
  handledCheckTimer: NodeJS.Timeout | null;
  resolveDone: () => void;
  donePromise: Promise<void>;
}

/** The choices of `@pi-kit/permissions`' dialog. */
export const PI_PERMISSION_CHOICES = [
  'Allow once',
  'Allow for this session',
  'Deny',
  'Deny with message…',
];

export interface SteeredMessage {
  steerId: string;
  /** The whole text Pi got: the message with the text of its attachments. */
  message: string;
}

export interface PiManagedProcess {
  /** The harness was updated: closed before its session's next turn. */
  retired: boolean;
  processId: string;
  sessionId: string;
  projectId: string;
  projectPath: string;
  child: AgentProcess;
  startedAt: string;
  lastActivityAt: string;
  lastActivityMs: number;
  working: boolean;
  isStreaming: boolean;
  isCompacting: boolean;
  isRetrying: boolean;
  externalSessionId: string | null;
  externalSessionPath: string | null;
  currentModel: string | null;
  currentProvider: string | null;
  /** The level Pi has now, or null when it isn't known: Pi changes it by itself with the model. */
  currentEffort: string | null;
  /** The level the user chose, given to Pi again after each change of model. */
  chosenEffort: string | null;
  approvalMode: ApprovalMode;
  piPermissionMode: PiPermissionMode;
  /** What Pi was started with (LiteLLM, the providers, their keys and models): a change needs a new Pi. */
  settingsStamp: string;
  /** Whether it was started for a chat that may ask other agents: a helper chat never gets one that may. */
  mayAsk: boolean;
  /** Its pass to Sink's door for asking other agents; it is always that of the chat it works for now. */
  door: AgentDoorPass | null;
  /** The mark in its environment (chat-mark.ts); it is always that of the chat it works for now. */
  chatMark?: string;
  /** The messages steered into the running turn, as Pi got them: what Stop gets back from Pi is only their text. */
  steered: SteeredMessage[];
  /** Its pass to GitHub through Sink (github-for-agents.ts); it is always that of the chat it works for now. */
  git: AgentGitPass | null;
  permissionsActivated: boolean;
  permissionsActivationError: string | null;
  startupExtensionErrors: string[];
  stdoutBuffer: string;
  stderrLines: string[];
  cmdSeq: number;
  pendingCommands: Map<string, PendingRpcCommand>;
  activeTurn: ActiveTurnState | null;
  lastTurn: ActiveTurnState | null;
  subagentOwners: Map<string, ActiveTurnState>;
  closed: boolean;
}
