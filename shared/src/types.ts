import type { AddedHarness } from './added-harnesses.js';
import type { AgentsBoxStatus } from './agents-box.js';
import type { AskedThroughSink, SettingAsks, SettingAsksEvent } from './setting-asks.js';
import type { PackageQuestion, PackageQuestionsEvent } from './system-packages.js';
import type { GitWorktreeInfo } from './git-worktree-info.js';
import type { SinkTheme } from './themes.js';
import type { HarnessStatus, RunningHarnessProcess } from './harness-status.js';
import type { StatsRow } from './inference.js';
import type { LimitScope, SessionLimitHold } from './queue-wait.js';
import type { ApprovalFormAnswers, ApprovalFormField } from './approval-form.js';
import type { ApprovalOption } from './approval-option.js';
// ============================================================================
// Sink Web — Shared TypeScript Contracts (Step 1 + Step 2)
// ============================================================================

import type { LayoutState } from './layout.js';
import type { UpdateModulesSettingsRequest } from './modules.js';
import type { AskingSettings, LiteLLMSettings, SinkSettings } from './settings.js';
export * from './layout.js';
export * from './modules.js';

// ----------------------------------------------------------------------------
// 1. Harnesses, Capabilities, Status & Running Processes
// ----------------------------------------------------------------------------

export type AcpHarnessId = `acp:${string}`;
export type HarnessId = 'claude' | 'codex' | 'pi' | 'dsh' | AcpHarnessId;

/**
 * The harnesses Sink knows by itself, in the order of the Default harness setting
 * (Pi -> Codex -> Claude Code, per Step 1 spec). Harnesses added over ACP come after them:
 * use listHarnessIds wherever every harness counts.
 */
export const HARNESS_IDS = ['pi', 'codex', 'claude', 'dsh'] as const satisfies readonly HarnessId[];

export type KnownHarnessId = (typeof HARNESS_IDS)[number];

export type HarnessBadge = string;

export interface HarnessColorConfig {
  dark: string;
  light: string;
  badge: HarnessBadge;
  displayName: string;
}

export const DEFAULT_HARNESS_COLORS: Record<KnownHarnessId, HarnessColorConfig> = {
  pi: {
    dark: '#A391FF',
    light: '#654BE7',
    badge: 'Pi',
    displayName: 'Pi',
  },
  codex: {
    dark: '#64A2FF',
    light: '#1863D2',
    badge: 'Cx',
    displayName: 'Codex',
  },
  claude: {
    dark: '#F2915F',
    light: '#AB4B18',
    badge: 'CC',
    displayName: 'Claude Code',
  },
  dsh: {
    dark: '#4FB8A8',
    light: '#0F766E',
    badge: 'ds',
    displayName: 'dsh',
  },
};

/** Every harness that can be chosen: the known ones, then the added ones. */
export function listHarnessIds(added: readonly AddedHarness[] | undefined): HarnessId[] {
  return [...HARNESS_IDS, ...(added ?? []).filter((h) => !h.removed).map((h) => h.id)];
}

/** Name, badge and colour of any harness, including an added or a removed one. */
export function harnessInfo(
  id: HarnessId,
  added: readonly AddedHarness[] | undefined,
): HarnessColorConfig {
  const known = (DEFAULT_HARNESS_COLORS as Record<string, HarnessColorConfig | undefined>)[id];
  if (known) return known;
  const name = added?.find((h) => h.id === id)?.name ?? id.replace(/^acp:/, '');
  const letters = Array.from(name.replace(/[^\p{L}\p{N}]/gu, ''));
  return {
    dark: '#9AA3B2',
    light: '#5B6472',
    badge: letters.slice(0, 2).join('') || '?',
    displayName: name,
  };
}

/** The colour chosen in Settings, else the harness's default. */
export function harnessColor(
  id: HarnessId,
  harnesses: { colors: Partial<Record<HarnessId, string>>; added?: readonly AddedHarness[] },
): string {
  return harnesses.colors[id] ?? harnessInfo(id, harnesses.added).dark;
}

export type CapabilityState = 'available' | 'unavailable' | 'unknown';

export type HarnessCapabilityKey =
  | 'streaming'
  | 'thinking'
  | 'toolCalls'
  | 'approvals'
  | 'approvalModes'
  | 'modelSelection'
  | 'effortControl'
  | 'contextUsage'
  | 'slashCommands'
  | 'fileAttachments'
  | 'imageAttachments'
  | 'steerMidTurn'
  | 'nativeQueue'
  | 'interrupt'
  | 'resumeExternalSessions'
  | 'deleteSession'
  | 'subagents'
  | 'subagentTextForwarding'
  | 'editMessage'
  | 'retryTurn'
  | 'planEvents'
  | 'undoTurn';

export interface CapabilityMetadataEntry {
  key: HarnessCapabilityKey;
  label: string;
  description: string;
}

export const CAPABILITY_METADATA: readonly CapabilityMetadataEntry[] = [
  { key: 'streaming', label: 'Live streaming', description: 'Streams text deltas while working' },
  { key: 'thinking', label: 'Thinking / reasoning', description: 'Exposes model reasoning text' },
  {
    key: 'toolCalls',
    label: 'Tool steps',
    description: 'Reports individual tool executions and outputs',
  },
  {
    key: 'approvals',
    label: 'Action approvals',
    description: 'Pauses for user approval before actions',
  },
  {
    key: 'approvalModes',
    label: 'Ask / Auto modes',
    description: 'Supports switching Ask vs Auto approval mode',
  },
  {
    key: 'modelSelection',
    label: 'Model selection',
    description: 'Allows choosing the active model',
  },
  {
    key: 'effortControl',
    label: 'Effort / thinking level',
    description: 'Exposes reasoning effort or thinking depth control',
  },
  {
    key: 'contextUsage',
    label: 'Context fullness',
    description: 'Reports context window token usage',
  },
  {
    key: 'slashCommands',
    label: 'Slash commands',
    description: 'Exposes built-in or custom slash commands and skills',
  },
  {
    key: 'fileAttachments',
    label: 'File attachments',
    description: 'Accepts attached files or pasted text blocks',
  },
  {
    key: 'imageAttachments',
    label: 'Image attachments',
    description: 'Accepts attached image inputs',
  },
  {
    key: 'steerMidTurn',
    label: 'Steer mid-turn',
    description: 'Accepts steering messages while a turn is running',
  },
  {
    key: 'nativeQueue',
    label: 'Native message queue',
    description: 'Supports harness-native follow-up queuing',
  },
  { key: 'interrupt', label: 'Stop / interrupt', description: 'Cleanly interrupts an active turn' },
  {
    key: 'resumeExternalSessions',
    label: 'Resume external sessions',
    description: 'Discovers and continues sessions created outside Sink',
  },
  {
    key: 'deleteSession',
    label: 'Delete session',
    description: 'Deletes session history from the harness store',
  },
  {
    key: 'subagents',
    label: 'Subagents',
    description: 'Runs delegated subagents and reports their steps',
  },
  {
    key: 'subagentTextForwarding',
    label: 'Subagent live text',
    description: 'Streams nested subagent text and thinking live',
  },
  {
    key: 'editMessage',
    label: 'Edit sent message',
    description: 'Supports editing a previously sent message',
  },
  {
    key: 'retryTurn',
    label: 'Retry turn',
    description: 'Supports retrying a completed or failed turn',
  },
  {
    key: 'planEvents',
    label: 'Live plan / checklist',
    description: 'Emits structured plan or checklist updates',
  },
  { key: 'undoTurn', label: 'Undo turn', description: 'Supports rolling back changes from a turn' },
] as const;

export type HarnessConnectionState = 'connected' | 'disconnected' | 'not_installed' | 'checking';

// ----------------------------------------------------------------------------
// 2. Composer Capabilities Cache & Harness-Native Controls
// ----------------------------------------------------------------------------

export type ApprovalMode = 'ask' | 'auto';

export interface EffortLevelOption {
  id: string;
  label: string;
  description?: string;
  raw?: unknown;
}

export interface HarnessModelOption {
  id: string;
  label: string;
  provider?: string;
  group?: string;
  description?: string;
  contextWindow?: number;
  supportsEffort?: boolean;
  effortLevels?: EffortLevelOption[];
  defaultEffort?: string;
  /**
   * Why the effort picker is grayed out for this model: the harness reports its levels only once it has run it (CHAT.md:
   * grayed out, and says why, until the harness has reported once). Unset when the model simply has no levels.
   */
  effortPendingReason?: string;
  /** Modes that depend on the model, by group and option: true when this model can have it, else why not. */
  permissionModes?: Record<string, Record<string, true | string>>;
  isDefault?: boolean;
  raw?: unknown;
}

export interface HarnessSlashCommand {
  name: string;
  description?: string;
  argumentHint?: string;
  source?: 'builtin' | 'skill' | 'custom' | 'extension';
  raw?: unknown;
}

export interface HarnessExtraControlOption {
  value: string;
  label: string;
  description?: string;
}

export interface HarnessExtraControl {
  id: string;
  label: string;
  kind: 'select' | 'toggle' | 'segmented';
  value: string | boolean;
  options?: HarnessExtraControlOption[];
  description?: string;
  placement?: 'permissions' | 'model';
  disabled?: boolean;
  disabledReason?: string;
}

export interface ContextUsage {
  usedTokens: number;
  maxTokens: number;
  percentage: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  updatedAt: string;
}

export interface HarnessPermissionModeOption {
  id: string;
  label: string;
  description?: string;
  icon?: string; // SinkIcon name e.g. 'hand' | 'bolt' | 'shield' | 'lock' | 'pencil' | 'layers'
  isAutoLike?: boolean;
  /** When true, this harness mode cannot be used in the current environment (e.g. local models). */
  unavailable?: boolean;
  /** Human-readable reason shown in the UI when unavailable is true. */
  unavailableReason?: string;
  /**
   * Whether it can be had depends on the chat's model: the model says so (`HarnessModelOption.permissionModes`), and
   * `unavailable` with its reason holds for a model that says nothing.
   */
  dependsOnModel?: boolean;
  /** Chosen while the agent works, it counts only from the next turn. Set where the harness can't switch at once. */
  fromNextTurn?: boolean;
}

export interface HarnessPermissionModeGroup {
  id: string; // e.g. 'permissionMode' | 'codexAskPolicy' | 'codexSandboxMode' | 'piPermissions'
  label?: string; // optional subtle heading for secondary groups (e.g. 'Sandbox')
  options: HarnessPermissionModeOption[];
  defaultValue: string;
}

export interface HarnessCapabilitiesCache {
  harnessId: HarnessId;
  updatedAt: string | null;
  models: HarnessModelOption[];
  defaultModel?: string | null;
  effortLevels: EffortLevelOption[];
  defaultEffort?: string | null;
  slashCommands: HarnessSlashCommand[];
  approvalModes: ApprovalMode[];
  permissionModeGroups?: HarnessPermissionModeGroup[];
  extraControls: HarnessExtraControl[];
  supportsSteer: boolean;
  supportsNativeQueue: boolean;
  supportsEditMessage: boolean;
  supportsRetryTurn: boolean;
  supportsAttachments: boolean;
  supportedAttachmentTypes: ('image' | 'text' | 'file')[];
  supportsContextUsage: boolean;
  raw?: unknown;
}

/** A harness whose capabilities Sink hasn't discovered yet: nothing is assumed. */
export function unknownCapabilities(harnessId: HarnessId): HarnessCapabilitiesCache {
  return {
    harnessId,
    updatedAt: null,
    models: [],
    defaultModel: null,
    effortLevels: [],
    defaultEffort: null,
    slashCommands: [],
    approvalModes: [],
    extraControls: [],
    supportsSteer: false,
    supportsNativeQueue: false,
    supportsEditMessage: false,
    supportsRetryTurn: false,
    supportsAttachments: false,
    supportedAttachmentTypes: [],
    supportsContextUsage: false,
  };
}

// ----------------------------------------------------------------------------
// 3. Projects, Sessions, Drafts, Attachments & Queue
// ----------------------------------------------------------------------------

export interface Project {
  id: string;
  name: string;
  path: string;
  order: number;
  missing: boolean;
  createdAt: string;
  updatedAt: string;
  dshOpened?: boolean;
  /** The project's own icon (Change Icon): a small PNG as a data: URL. Without one, the name's first letter shows. */
  icon?: string;
}

export type SessionSignType = 'approval' | 'working' | 'outside' | 'failed' | 'new' | 'lock';

export interface SessionSigns {
  approval: boolean;
  approvalCount: number;
  working: boolean;
  /** Its reply ended, but its subagents still work and it goes on after them. A message can be sent all the same. */
  agentsWorking?: boolean;
  workingOutside: boolean;
  failed: boolean;
  newMessages: boolean;
  readOnly: boolean;
}

export type AttachmentKind = 'image' | 'file' | 'pasted_text';

export interface Attachment {
  id: string;
  kind: AttachmentKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  lineCount?: number;
  storagePath?: string;
  url?: string;
  textContent?: string;
  width?: number;
  height?: number;
  createdAt: string;
}

export interface SessionDraft {
  text: string;
  attachments: Attachment[];
  updatedAt: string;
}

export interface QueuedMessage {
  id: string;
  sessionId: string;
  text: string;
  attachments: Attachment[];
  createdAt: string;
  updatedAt: string;
  sendOnRateLimitReset?: boolean;
}

export interface SessionNativeAction {
  id: string;
  label: string;
  destructive?: boolean;
  disabled?: boolean;
  disabledReason?: string;
}

/** Which chat a helper chat works for (docs/WORK/ASK-ANY-AGENT-PLAN.md). */
export interface HelperMark {
  /** The chat whose agent asked (the boss chat). When it is deleted, this mark goes too: the helper chat is a chat like any other. */
  sessionId: string;
  /** The reply of the boss chat in which it asked last. */
  askedInTurnId: string;
  /** The turn here that answers what it asked last. A turn the owner started here is not the boss's. */
  turnId: string;
  /**
   * The boss hasn't been given the answer yet. It gets it when it checks, and else Sink sends it once the boss stopped
   * working. It is owed again when the helper goes on by itself after that (`HelperChats.goesOn`). Missing on marks from
   * before Sink did this, so those wake nobody.
   */
  owed?: boolean;
  /** How the task it asked last begins: the asking step finds its helper by it until the answer names the helper. */
  task?: string;
  /**
   * The permission modes it was given because helpers of its harness have those of the chat that asks (Settings →
   * Harnesses). While the chat still has them, the next task brings the asking chat's modes of that moment.
   */
  likeMainChat?: Record<string, string>;
}

/** How much of a task a HelperMark keeps. */
export const HELPER_TASK_CHARS = 200;

export interface Session {
  id: string;
  projectId: string;
  harnessId: HarnessId;
  externalSessionId: string | null;
  externalSessionPath?: string | null;
  title: string;
  customLabel?: string | null;
  pinned: boolean;
  worktreeBranch?: string | null;
  createdAt: string;
  lastActivityAt: string;
  approvalMode: ApprovalMode;
  permissionModes?: Record<string, string>;
  model?: string | null;
  effort?: string | null;
  extraControlValues?: Record<string, string | boolean>;
  contextUsage?: ContextUsage | null;
  signs: SessionSigns;
  readOnly: boolean;
  readOnlyReason?: string | null;
  /** Why it is locked, where that can pass by itself (server/src/sessions/locks.ts). */
  readOnlyCause?: 'harness' | 'look';
  createdOutsideSink?: boolean;
  /** Retain the historical Sink copy without listing a harness-owned child as a session. */
  hiddenSubagent?: boolean;
  supportsDelete?: boolean;
  nativeActions?: SessionNativeAction[];
  lastReadTurnId?: string | null;
  scrollTop?: number;
  activeTurnId?: string | null;
  queuedMessages: QueuedMessage[];
  /**
   * Whether a limit holds this chat back now, as the server worked it out from every limit that covers the chat's
   * requests (`server/src/limit-holds.ts`): the one answer the queue, the Composer and the phone follow. Set by the
   * server only.
   */
  limitHold?: SessionLimitHold | null;
  /** Recent accepted phone sends, including messages removed from the queue. */
  phoneMessageIds?: string[];
  /** A retry at or before this phone message timestamp may have been accepted already. */
  phoneMessageIdFloor?: number;
  phoneLegacyIdsTrimmed?: boolean;
  draft: SessionDraft;
  /** Set when an agent opened this chat to get help (a helper chat); set by the server only. */
  helperOf?: HelperMark | null;
  /** Grows with every stored change of this session (an older snapshot never replaces a newer one). */
  rev?: number;
}

// ----------------------------------------------------------------------------
// 4. Turns, Transcript, Work Block Items, Steps & Diffs
// ----------------------------------------------------------------------------

export type TurnStatus =
  'starting' | 'running' | 'completed' | 'failed' | 'interrupted' | 'rate_limited';

export type StepKind =
  'read' | 'search' | 'edit' | 'write' | 'command' | 'mcp' | 'web' | 'subagent' | 'tool' | 'other';

export type StepStatus =
  | 'running'
  | 'completed'
  | 'failed'
  | 'denied'
  | 'cancelled'
  /** The turn ended and the harness never said how this step went. */
  | 'unknown';

export interface DiffLine {
  type: 'context' | 'add' | 'remove' | 'hunk';
  content: string;
  oldLineNumber?: number | null;
  newLineNumber?: number | null;
}

export interface FileDiff {
  path: string;
  oldPath?: string;
  status?: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  unifiedDiff?: string;
  lines?: DiffLine[];
}

export interface FilesChangedEntry {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  undone?: boolean;
}

export interface LineCounts {
  additions: number;
  deletions: number;
}

/** A file in the Changed Files Panel. Its counts are asked for separately, once it's on screen. */
export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted';
}

/** What Undo turn changes, or changed, and what it skips. */
export interface UndoPreview {
  files: { name: string; action: 'restore' | 'bring back' | 'remove' }[];
  skippedFiles: { name: string; reason: string }[];
  branches: { name: string; action: 'move back' }[];
  skippedBranches: { name: string; reason: string }[];
}

export interface StepItem {
  id: string;
  turnId: string;
  sessionId: string;
  toolCallId?: string;
  parentToolUseId?: string | null;
  subagentName?: string | null;
  subagentId?: string | null;
  /** For a step that started a subagent: the model it runs on, by its picker name, once the harness has said it. */
  subagentModel?: string | null;
  kind: StepKind;
  toolName?: string;
  /** `toolName` is a title in the agent's own words, not the name of a tool (added agents give nothing else). */
  toolTitle?: boolean;
  verb: string;
  target?: string;
  note?: string;
  status: StepStatus;
  startedAt: string;
  completedAt?: string | null;
  durationMs?: number | null;
  input?: unknown;
  output?: string | null;
  diff?: FileDiff | FileDiff[] | null;
  additions?: number;
  deletions?: number;
  error?: string | null;
  liveOutput?: string | null;
  exitCode?: number | null;
  cwd?: string | null;
}

export interface WorkBlockThinkingItem {
  id: string;
  type: 'thinking';
  text: string;
  streaming: boolean;
  startedAt: string;
  completedAt?: string | null;
  durationMs?: number | null;
  parentToolUseId?: string | null;
  subagentName?: string | null;
  subagentId?: string | null;
}

export interface WorkBlockStepItem {
  id: string;
  type: 'step';
  step: StepItem;
}

export interface WorkBlockProseItem {
  id: string;
  type: 'prose';
  text: string;
  streaming?: boolean;
  harnessEvent?: HarnessStateEvent;
  createdAt: string;
  /**
   * Set on a reply the agent ended a run with, before it started again by itself in the same turn (a background
   * subagent finished): the time that run ended. The reply stays shown as a reply, never folded into the Work;
   * the work after it gets its own Work block (owner, 2026-12-08).
   */
  replyEndedAt?: string;
}

export interface WorkBlockSubagentProseItem {
  id: string;
  type: 'subagent_prose';
  text: string;
  streaming?: boolean;
  parentToolUseId?: string | null;
  subagentName: string;
  subagentId?: string | null;
  createdAt: string;
}

/** A message the user sent into the running turn with Steer. */
export interface WorkBlockSteerItem {
  id: string;
  type: 'steer';
  text: string;
  attachments: Attachment[];
  createdAt: string;
  /**
   * Sent while the agent was writing a message, which isn't in the Work items yet (`Turn.answerText`): that message
   * stands before this one. Gone once the agent goes on after it and the message has its own place.
   */
  duringMessage?: boolean;
}

export type WorkBlockItem =
  | WorkBlockThinkingItem
  | WorkBlockStepItem
  | WorkBlockProseItem
  | WorkBlockSubagentProseItem
  | WorkBlockSteerItem;

export interface PlanChecklistItem {
  id?: string;
  text: string;
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
}

export interface TurnPlanState {
  explanation?: string;
  /** A written plan (Markdown), e.g. Claude Code's plan from plan mode. */
  text?: string;
  items: PlanChecklistItem[];
  updatedAt: string;
}

export interface RateLimitInfo {
  message: string;
  resetsAt?: string | null;
  retryAfterSeconds?: number | null;
  /**
   * Only close to the limit, not at it: the turn goes on, and the Chat says so without calling it a reached limit.
   * Absent for a limit that was reached.
   */
  warning?: boolean;
  /** Which limit, in plain words ("weekly limit"), when the harness says. */
  limitName?: string | null;
  /** Absent: the limit holds back every model of the subscription (queue-wait.ts). */
  scope?: LimitScope;
  /**
   * The subscription's own limit (the harness's sign-in plan, such as Claude's 5-hour or weekly limit): it holds back
   * every chat on that sign-in whose model it covers. Absent: only this request was refused (a provider's or a server's
   * refusal, a refusal with no named limit), which holds back only this chat on this model (owner, 2026-12-20).
   */
  planLimit?: boolean;
  /** How much of that limit is used, 0 to 100, when the harness says. */
  percent?: number | null;
  raw?: unknown;
}

export interface HarnessStateEvent {
  id: string;
  type: string;
  label: string;
  detail?: string;
  timestamp: string;
  raw?: unknown;
}

export interface TurnUserMessage {
  id: string;
  text: string;
  attachments: Attachment[];
  createdAt: string;
  editable?: boolean;
  /** The agent of this chat wrote the message, not the owner (a helper chat's task). */
  fromSessionId?: string;
  /** Sink wrote the message: what these helpers of the chat answered, or ask, after its agent had stopped waiting. */
  helperAnswers?: Array<{
    sessionId: string;
    turnId: string;
    question?: true;
    /** Which end of that reply it tells (its `completedAt`): a helper can go on by itself and end again. */
    endedAt?: string | null;
  }>;
}

export interface ReportedAgentActivity {
  id: string;
  name: string;
  startedAt: string;
  action?: string;
  /** The tool call that started it, where the harness says (Claude Code's Agent tool). */
  toolUseId?: string;
}

export interface Turn {
  /** Orders live updates against responses already on the way to a screen. */
  liveRevision?: number;
  id: string;
  sessionId: string;
  harnessId: HarnessId;
  externalTurnId?: string | null;
  userMessage: TurnUserMessage;
  status: TurnStatus;
  coldStartNotice?: string | null;
  startedAt: string;
  completedAt?: string | null;
  durationMs?: number | null;
  preWorkText: string;
  workItems: WorkBlockItem[];
  answerText: string;
  filesChanged?: FilesChangedEntry[];
  plan?: TurnPlanState | null;
  rateLimit?: RateLimitInfo | null;
  error?: string | null;
  interruptedByServerRestart?: boolean;
  notSaved?: string; // Why Sink's copy of this turn can't be saved yet. Never saved itself.
  harnessEvents?: HarnessStateEvent[];
  agents?: ReportedAgentActivity[];
  /** The reply ended, but it still waits for its background agents. Saved, so that a restart can't pass it as done. */
  waitsForAgents?: boolean;
  modelUsed?: string | null;
  effortUsed?: string | null;
  /** The chat's permission modes when the turn started; empty where the harness's defaults counted. */
  permissionModesUsed?: Record<string, string>;
  canRetry?: boolean;
  canUndo?: boolean;
  undone?: boolean;
  /** After Undo turn: the files and branches it skipped, each with the reason. */
  undoSkipped?: { name: string; reason: string }[];
}

// ----------------------------------------------------------------------------
// 5. Approvals (Harness-Native Options, Never Forced to Binary Yes/No)
// ----------------------------------------------------------------------------

export type ApprovalKind =
  'command' | 'file_change' | 'permissions' | 'tool_use' | 'extension_ui' | 'user_input' | 'other';

export interface ApprovalInputSpec {
  kind: 'text' | 'editor' | 'select';
  placeholder?: string;
  defaultValue?: string;
  title?: string;
  /** Typed hidden. */
  secret?: boolean;
}

export interface ApprovalRequest extends AskedThroughSink {
  id: string;
  harnessId: HarnessId;
  projectId: string;
  projectName: string;
  sessionId: string;
  sessionTitle: string;
  turnId?: string;
  toolCallId?: string;
  kind: ApprovalKind;
  title: string;
  /**
   * Only populated when the harness explicitly provides an agent reason/description.
   * Sink never synthesizes descriptions.
   */
  agentReason?: string | null;
  command?: string | null;
  cwd?: string | null;
  toolName?: string | null;
  toolInput?: unknown;
  diffs?: FileDiff[] | null;
  detail?: string | null;
  blockedWarning?: string | null;
  /** Exact scope shown for "Allow this session" (e.g. Pi's `git commit`). */
  scopePreview?: string | null;
  options: ApprovalOption[];
  inputSpec?: ApprovalInputSpec | null;
  /** The harness's own questions; answered together by the option with `submitsForm`. */
  form?: ApprovalFormField[] | null;
  /**
   * The model itself asks these, so the agent it works for may answer (sessions/helper-questions.ts). Never set for a
   * permission, whatever it looks like: those are the owner's. For a question answered with a button, the options here
   * have the ids of the buttons.
   */
  agentQuestions?: ApprovalFormField[];
  isFreeformQuestion?: boolean;
  createdAt: string;
  expiresAt?: string | null;
  status: 'pending' | 'resolved' | 'expired' | 'cancelled';
  raw?: unknown;
}

export interface ApprovalResolution {
  approvalId: string;
  optionId: string;
  /** True when the approval was cancelled by Sink (e.g. turn interrupted/ended) rather than answered by a user. */
  cancelled?: boolean;
  inputValue?: string;
  formAnswers?: ApprovalFormAnswers;
  updatedInput?: Record<string, unknown>;
  resolvedAt?: string;
  resolvedBy?: string;
}

// ----------------------------------------------------------------------------
// 6. Settings & Diagnostics
// ----------------------------------------------------------------------------

/** A thinking level the user can tick for a model in Settings → Models (local-model recovery, plan PR 2). */
export type ThinkingLevel = 'off' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * A model's own settings in Settings → Models: the numbers the user typed, and what the user says the model can do
 * (PROVIDERS.md "Model limits", "What a model can do"). Each is unset until the user sets it: unset means unknown, and
 * a harness then gets what it got before.
 */
export interface ModelLimits extends ModelAbilities {
  contextWindow?: number;
  maxOutputTokens?: number;
  autoCompactWindow?: number;
}

/** What a model can do, as the user set it or as its provider reports it (PROVIDERS.md "What a model can do"). */
export interface ModelAbilities {
  /** The model thinks (reasons) before it answers. */
  thinks?: boolean;
  /** The thinking levels the model takes, in THINKING_LEVELS order; used while `thinks` is true. */
  thinkingLevels?: ThinkingLevel[];
  /** The model reads pictures. */
  seesImages?: boolean;
}

export interface DiagnosticsReport {
  generatedAt: string;
  sinkVersion: string;
  /** Sink runs from a released image, so its version number alone says which one it is. */
  released: boolean;
  /** The commit Sink's image was built from; null in a copy that isn't from an image. */
  build: string | null;
  /** The same of the workspace service (the agents' box) that answered last; null before its first answer. */
  workspaceBuild: string | null;
  nodeVersion: string;
  platform: string;
  /** The LiteLLM key set on the server; LiteLLM's models and status are its provider's (Settings → Providers). */
  harnesses: Array<{
    id: HarnessId;
    displayName: string;
    installed: boolean;
    version: string | null;
    connectionState: HarnessConnectionState;
    disconnectReason?: string;
    runningProcessCount: number;
  }>;
  recentErrors: Array<{
    timestamp: string;
    source: string;
    message: string;
  }>;
}

// ----------------------------------------------------------------------------
// 7. Per-User Persisted Layout State (v2 — re-exported from ./layout.js)
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// 8. Auth, Stop-All-Work & REST Request / Response Types
// ----------------------------------------------------------------------------

export interface AuthUser {
  username: string;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  user?: AuthUser;
}

export interface LoginRequest {
  username: string;
  password: string;
}

export type LoginResponse = { ok: true; user: AuthUser } | { ok: false; error: string };

/** One browser that is signed in to Sink (Settings → General → Signed-in devices). */
export interface SignedInDevice {
  /** A short name such as "Safari on iPhone". */
  device: string;
  createdAt: string;
  lastUsedAt: string;
  /** The browser asking. */
  current: boolean;
}

export interface SignedInDevicesResponse {
  devices: SignedInDevice[];
}

export interface SignOutOthersResponse {
  signedOut: number;
}

/** One thing Sink keeps on disk, shown in Settings → Storage (SETTINGS.md "Storage"). */
export type StorageItemKind =
  | 'session-copies'
  | 'branch-records'
  | 'drafts'
  | 'harness-lists'
  | 'worktree'
  | 'kept-project'
  | 'harness'
  | 'other';

export interface StorageItem {
  id: string;
  kind: StorageItemKind;
  /** What the item belongs to: a project's name, Removed projects, Harnesses or Other. */
  group: string;
  label: string;
  detail?: string;
  sizeBytes: number;
  madeOutsideSink?: boolean;
  /** Set when Delete is grayed out, with the reason (e.g. the working session that uses it). */
  deleteBlockedReason?: string;
  /** What Delete loses, for the dialog. */
  loses: string[];
}

export interface StorageReport {
  items: StorageItem[];
  totalBytes: number;
  measuredAt: string;
}

export interface RunningWorkSummary {
  activeTurns: Array<{
    sessionId: string;
    sessionTitle: string;
    projectId: string;
    projectName: string;
    harnessId: HarnessId;
    startedAt: string;
  }>;
  runningProcesses: RunningHarnessProcess[];
  pendingApprovalCount: number;
  /**
   * Every program Sink started that still runs, as the Workspace keeps it (Run, Test, Terminal, harness programs, and
   * what they left running): the one record Stop all goes by (review M3, finding 1). Null when the Workspace could
   * not be asked; left out where only the harness side is asked.
   */
  programs?: RunningWorkProgram[] | null;
}

/** A program Sink started that still runs (itself, or something it started), for Stop all. */
export interface RunningWorkProgram {
  id: string;
  /** What Sink called it, or its command line. */
  name: string;
  /** How many of its processes run. */
  processCount: number;
}

/** What Stop all did: `problems` says what could not be stopped, or that it could not be checked. */
export interface StopAllWorkResult extends RunningWorkSummary {
  ok: boolean;
  stoppedTurns: number;
  closedProcesses: number;
  problems: string[];
}

export interface BootstrapResponse {
  user: AuthUser;
  projects: Project[];
  sessions: Session[];
  /** The turns that are going now, in every session. */
  activeTurns?: Turn[];
  harnesses: HarnessStatus[];
  capabilities: Record<HarnessId, HarnessCapabilitiesCache>;
  pendingApprovals: ApprovalRequest[];
  settings: SinkSettings;
  layout: LayoutState;
  layoutWasCorrupt?: boolean;
  /** Sink data files that could not be read at startup; a copy of each was kept on disk. */
  dataWarnings?: string[];
  blankDrafts?: Record<string, SessionDraft>;
  /** The themes the user loaded (APP-BASICS.md "Themes"). */
  themes?: SinkTheme[];
  /** How the agents' box is; left out where agents have no box of their own. */
  agentsBox?: AgentsBoxStatus;
  /** Programs asked for outside a chat that wait for an answer. */
  packageQuestions?: PackageQuestion[];
  settingAsks?: SettingAsks;
}

export interface CreateProjectRequest {
  name: string;
  parentPath?: string;
}

export interface OpenFolderRequest {
  path: string;
}

export interface BrowseFolderEntry {
  name: string;
  path: string;
  alreadyLinked: boolean;
}

export interface BrowseFoldersResponse {
  rootPath: string;
  currentPath: string;
  parentPath: string | null;
  entries: BrowseFolderEntry[];
}

export interface ReorderProjectsRequest {
  projectIds: string[];
}

export interface RemoveProjectRequest {
  deleteSinkData: boolean;
}

export interface CreateSessionRequest {
  phoneMessageId?: string;
  projectId: string;
  harnessId: HarnessId;
  text: string;
  attachments?: Attachment[];
  model?: string | null;
  effort?: string | null;
  approvalMode?: ApprovalMode;
  permissionModes?: Record<string, string>;
  extraControlValues?: Record<string, string | boolean>;
}

export interface SessionTranscriptResponse {
  session: Session;
  turns: Turn[];
}

export interface PhoneTranscriptPage extends SessionTranscriptResponse {
  olderBefore: string | null;
  /** Latest plan before the phone's initial transcript window, if it has one. */
  earlierPlan?: TurnPlanState;
}

export interface SendMessageRequest {
  phoneMessageId?: string;
  text: string;
  attachments?: Attachment[];
  model?: string | null;
  effort?: string | null;
  approvalMode?: ApprovalMode;
  permissionModes?: Record<string, string>;
  extraControlValues?: Record<string, string | boolean>;
  mode?: 'send' | 'queue' | 'steer';
}

export type SendTurnRequest = SendMessageRequest;

export interface UpdateSessionRequest {
  customLabel?: string | null;
  pinned?: boolean;
  approvalMode?: ApprovalMode;
  permissionModes?: Record<string, string>;
  model?: string | null;
  effort?: string | null;
  extraControlValues?: Record<string, string | boolean>;
  lastReadTurnId?: string | null;
  scrollTop?: number;
}

export interface SaveDraftRequest {
  text: string;
  attachments: Attachment[];
}

export interface UpdateQueuedMessageRequest {
  text: string;
  attachments?: Attachment[];
}

export interface MentionFileEntry {
  name: string;
  relativePath: string;
  directory: string;
  isDirectory: boolean;
}

export interface SearchFilesResponse {
  query: string;
  entries: MentionFileEntry[];
}

export interface FileTreeEntry {
  name: string;
  /** POSIX relative path from working folder root. */
  path: string;
  isDirectory: boolean;
  isHidden: boolean;
  isIgnored: boolean;
  size?: number;
  /** Last change, in ms (Files Panel lists only). */
  mtimeMs?: number;
  /** A link (Files Panel lists only): where it leads, or 'outside' when it leads out of Projects and Storage. */
  link?: { root: 'projects' | 'storage'; path: string } | 'outside';
}

export interface FileTreeResponse {
  path: string;
  entries: FileTreeEntry[];
}

export interface FileFindResponse {
  query: string;
  paths: string[];
}

/** For each asked name that is a file of the project: its path in the project. */
export interface NamedFilesResponse {
  files: Record<string, string>;
}

export interface FileMarksResponse {
  /** Git single-letter status per visible file path (M, A, D, U, R, C). */
  git: Record<string, string>;
  /** Visible folder paths that contain at least one Git-dirty descendant. */
  dirtyDirs: string[];
}

export type FileEncoding = 'UTF-8' | 'UTF-8 BOM' | 'UTF-16 LE' | 'UTF-16 BE' | 'Latin-1';
export type FileEol = 'LF' | 'CRLF' | 'CR';

export interface FileReadResponse {
  path: string;
  binary: boolean;
  tooLarge: boolean;
  sizeBytes: number;
  maxBytes: number;
  content?: string;
  encoding: FileEncoding;
  eol: FileEol;
  mtimeMs: number;
  diff?: FileDiff | null;
}

export interface FileWriteRequest {
  path: string;
  content: string;
  encoding?: FileEncoding;
  eol?: FileEol;
  expectedMtimeMs?: number;
  force?: boolean;
}

export interface FileWriteResponse {
  ok: boolean;
  path: string;
  mtimeMs: number;
  conflict?: boolean;
}

export interface ProjectSearchMatch {
  path: string;
  line: number;
  column: number;
  text: string;
}

export interface ProjectSearchResponse {
  query: string;
  matches: ProjectSearchMatch[];
  truncated: boolean;
}

export type UpdateSettingsRequest = {
  harnesses?: Partial<Omit<SinkSettings['harnesses'], 'added' | 'asking'>> & {
    asking?: Partial<AskingSettings>;
  };
  litellm?: Partial<LiteLLMSettings>;
  chat?: Partial<SinkSettings['chat']>;
  notifications?: Partial<SinkSettings['notifications']>;
  modules?: UpdateModulesSettingsRequest;
  general?: Partial<SinkSettings['general']>;
  appearance?: Partial<SinkSettings['appearance']>;
  keyboard?: Partial<SinkSettings['keyboard']>;
  serverStats?: { rows?: Record<string, StatsRow[]> };
};

export interface ResolveApprovalRequest {
  optionId: string;
  inputValue?: string;
  formAnswers?: ApprovalFormAnswers;
  updatedInput?: Record<string, unknown>;
}

export interface HarnessUpdateResponse {
  ok: boolean;
  harnessId: HarnessId;
  previousVersion: string | null;
  newVersion: string | null;
  version?: string | null;
  message?: string;
  output?: string;
  error?: string;
  status?: HarnessStatus;
}

// ----------------------------------------------------------------------------
// 9. WebSocket Protocol (Server -> Client & Client -> Server)
// ----------------------------------------------------------------------------

export interface TurnPatch {
  type: 'turn_patch';
  sessionId: string;
  turnId: string;
  revision: number;
  changes: import('./turn-changes.js').TurnChange[];
  completed: boolean;
  status: TurnStatus;
  /** Its background subagents still work: ended, but not finished (`Turn.waitsForAgents`). */
  waits?: boolean;
}
export type ServerEvent =
  | TurnPatch
  | {
      type: 'connected';
      serverTime: string;
    }
  | {
      type: 'projects_updated';
      projects: Project[];
    }
  | {
      type: 'session_created';
      session: Session;
    }
  | {
      type: 'session_updated';
      session: Session;
    }
  | {
      type: 'session_deleted';
      sessionId: string;
      projectId: string;
    }
  | {
      type: 'turn_started';
      sessionId: string;
      turn: Turn;
    }
  | {
      type: 'turn_updated';
      sessionId: string;
      turn: Turn;
    }
  | {
      type: 'turn_delta';
      sessionId: string;
      turnId: string;
      target: 'pre_work' | 'answer' | 'thinking' | 'prose' | 'subagent_prose';
      itemId?: string;
      delta: string;
      parentToolUseId?: string | null;
      subagentName?: string | null;
      subagentId?: string | null;
    }
  | {
      type: 'step_started';
      sessionId: string;
      turnId: string;
      step: StepItem;
    }
  | {
      type: 'step_updated';
      sessionId: string;
      turnId: string;
      step: StepItem;
    }
  | {
      type: 'step_output_delta';
      sessionId: string;
      turnId: string;
      stepId: string;
      delta: string;
      liveLine?: string;
    }
  | {
      type: 'turn_completed';
      sessionId: string;
      turn: Turn;
    }
  | {
      type: 'approval_requested';
      approval: ApprovalRequest;
    }
  | {
      type: 'approval_resolved';
      approvalId: string;
      sessionId: string;
      status: 'resolved' | 'expired' | 'cancelled';
      resolution?: ApprovalResolution;
    }
  | {
      type: 'harness_status_updated';
      harnesses: HarnessStatus[];
    }
  | {
      type: 'capabilities_updated';
      harnessId: HarnessId;
      capabilities: HarnessCapabilitiesCache;
    }
  | {
      type: 'agents_box_updated';
      status: AgentsBoxStatus;
    }
  | PackageQuestionsEvent
  | SettingAsksEvent
  | {
      type: 'themes_updated';
      themes: SinkTheme[];
    }
  | {
      type: 'settings_updated';
      settings: SinkSettings;
    }
  | {
      type: 'layout_updated';
      layout: LayoutState;
    }
  | {
      type: 'context_usage_updated';
      sessionId: string;
      contextUsage: ContextUsage;
    }
  | {
      type: 'notification';
      kind: 'agent_finished' | 'agent_failed';
      sessionId: string;
      projectId: string;
      title: string;
      body: string;
    }
  | {
      type: 'fs_changed';
      projectId: string;
      paths: string[];
    }
  | {
      type: 'open_file_changed';
      projectId: string;
      path: string;
      exists: boolean;
      mtimeMs?: number;
    }
  | {
      type: 'git_changed';
      projectId: string;
    }
  | {
      type: 'terminal_shells_updated';
      shells: TerminalShellInfo[];
    }
  | {
      type: 'terminal_output';
      shellId: string;
      data: string;
    }
  /** The answer to `terminal_attach`: all that was kept, each part with the size the shell had then. */
  | { type: 'terminal_replay'; shellId: string; steps: TerminalReplayStep[] }
  /** The shell has this size from here on: the output after it is drawn for it. */
  | { type: 'terminal_resized'; shellId: string; cols: number; rows: number }
  | {
      type: 'terminal_exited';
      shellId: string;
      state: 'exited' | 'closed_idle';
      exitCode?: number | null;
      idleClosedMinutes?: number;
    }
  | {
      type: 'run_updated';
      executions: RunExecutionInfo[];
    }
  | {
      type: 'run_output';
      runId: string;
      chunk: string;
    }
  | {
      type: 'test_updated';
      execution: TestExecutionInfo;
    }
  | {
      type: 'test_output';
      projectId: string;
      runId: string;
      chunk: string;
    }
  | {
      type: 'error';
      message: string;
      sessionId?: string;
      code?: string;
    };

export type ClientEvent =
  | { type: 'ping' }
  | { type: 'subscribe_session'; sessionId: string | null }
  | { type: 'mark_session_read'; sessionId: string; lastReadTurnId?: string | null }
  | { type: 'mark_phone_session_read'; sessionId: string; lastReadTurnId: string }
  | { type: 'phone_notification_visibility'; visible: boolean }
  | { type: 'watch_fs'; projectId: string | null }
  | { type: 'watch_files'; files: Array<{ projectId: string; paths: string[] }> }
  | { type: 'watch_git'; projectId: string | null }
  | { type: 'terminal_attach'; shellId: string }
  | { type: 'terminal_detach'; shellId: string }
  | { type: 'terminal_input'; shellId: string; data: string }
  | { type: 'terminal_resize'; shellId: string; cols: number; rows: number };

// ============================================================================
// Terminal Module
// ============================================================================

export type TerminalShellState = 'running' | 'exited' | 'closed_idle';

/** A part of a shell's output and the size it was drawn for. */
export interface TerminalReplayStep {
  cols: number;
  rows: number;
  data: string;
}

/** The size a shell gets: the page and the server must come to the same one. */
export function terminalSize(cols: number, rows: number): { cols: number; rows: number } {
  return {
    cols: Math.max(20, Math.min(400, Math.floor(cols))),
    rows: Math.max(1, Math.min(200, Math.floor(rows))),
  };
}

export interface TerminalShellInfo {
  id: string;
  projectId: string | null;
  cwd: string;
  shellName: string;
  runningCommand: string | null;
  state: TerminalShellState;
  exitCode?: number | null;
  idleClosedMinutes?: number;
  pid?: number;
  createdAt: string;
  lastActivityAt: string;
  cols: number;
  rows: number;
}

// ============================================================================
// Run, Test & Running Processes Modules
// ============================================================================

export interface SavedRunCommand {
  id: string;
  label: string;
  command: string;
  isDefault?: boolean;
}

export interface DiscoveredCommand {
  label: string;
  command: string;
  source: string;
}

export interface ProjectCommandsConfig {
  runCommands: SavedRunCommand[];
  testCommand: string | null;
}

export type RunExecutionState =
  'starting' | 'running' | 'stopped' | 'succeeded' | 'failed' | 'failed_to_start';

export interface RunExecutionInfo {
  id: string;
  projectId: string;
  cwd: string;
  commandId?: string;
  label: string;
  command: string;
  state: RunExecutionState;
  exitCode?: number | null;
  errorMessage?: string;
  pid?: number;
  startedAt: string;
  endedAt?: string;
}

export type TestExecutionState =
  'idle' | 'running' | 'passed' | 'failed' | 'stopped' | 'failed_to_start';

export interface TestExecutionInfo {
  id: string;
  projectId: string;
  cwd: string;
  command: string;
  state: TestExecutionState;
  exitCode?: number | null;
  errorMessage?: string;
  pid?: number;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
}

export interface RunningProcessEntry {
  id: string;
  pid?: number;
  name: string;
  projectId: string | null;
  projectName: string;
  /**
   * What started it: Run, Test, a Terminal shell, a harness (also for every process these started), or
   * `background` for what a program that already ended left running (issue 217).
   */
  source: 'run' | 'test' | 'terminal' | 'harness' | 'background';
  sourceLabel: string;
  harnessWorking?: boolean;
  /** For a process another listed one started: that one's `id` (the list shows it right under it). */
  startedBy?: string;
  /** Its full command line, when Sink knows it. */
  command?: string;
  ports: number[];
  ramBytes: number | null;
  /** `process`: one process a Run, Test, Terminal or harness started; its `targetId` is "<program id>:<pid>". */
  stopKind: 'run' | 'test' | 'terminal' | 'harness' | 'process';
  targetId: string;
}

// ============================================================================
// Usage Panel (Step 6)
// ============================================================================

export interface UsageLimitBar {
  label: string;
  percent: number; // 0..100
  /** When the limit starts again (ISO time); the screen words it in the viewer's own time. */
  resetsAt?: string | null;
}

export interface HarnessUsageSummary {
  harnessId: HarnessId;
  displayName: string;
  badge: string;
  reportedAt: string | null;
  hasUsage: boolean;
  limits: UsageLimitBar[];
}

/**
 * Tokens a subscription or provider used, as its harness reported them (CHAT.md "Usage"). `input` is the prompt part not
 * read from the model's cache; `cacheRead` the part that was; `cacheWrite` what was put in the cache.
 */
export interface TokenCounts {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

/** The tokens used in one hour (`hour`: its start, an ISO time in UTC); the screen adds them up in the viewer's time. */
export interface TokenHour {
  hour: string;
  tokens: TokenCounts;
}

/**
 * A provider on the Usage Panel (CHAT.md "Usage"): one whose cloud service says how much of its plan is left
 * (`Provider.service`), with its last answer, or one whose chats used tokens lately (bars empty).
 */
export interface ProviderUsageSummary {
  providerId: string;
  name: string;
  /** When the service last said where the plan stands; null before its first answer. */
  reportedAt: string | null;
  limits: UsageLimitBar[];
}

/**
 * What came of asking a provider's service where its plan stands. `not-asked`: Sink may not send its key there now
 * (the address waits for the owner's OK); `no-key`: no key to ask with;
 * `key-refused`: the service refused the key; `no-plan`: the key has no plan with usage to say.
 */
export type ProviderPlanCheck =
  'answered' | 'no-answer' | 'not-asked' | 'no-key' | 'key-refused' | 'no-plan';

/**
 * One thing the owner pays for or runs, as the Usage Panel shows it (owner, 2026-12-20: by subscription, not by
 * harness): a harness's own sign-in (a Claude or ChatGPT plan), or a provider whose service says how much of its plan
 * is left or whose chats used tokens lately (a local model included).
 */
export type UsageSource =
  | {
      kind: 'sign-in';
      /** The harness that holds the sign-in: its badge and color on the card. */
      harnessId: HarnessId;
      /** The plan's service, as the harness names it ("Claude", "ChatGPT"). */
      service: string;
      /** Who is signed in and on which plan ("you@example.com · max"), when the harness says it. */
      account?: string;
      reportedAt: string | null;
      limits: UsageLimitBar[];
      /** Tokens its chats used in Sink, hour by hour over the last eight days; absent when none. */
      tokens?: TokenHour[];
    }
  | ({
      kind: 'provider';
      /** Its service says how much of its plan is left (bars); false: shown only for its tokens. */
      reportsPlan: boolean;
      tokens?: TokenHour[];
    } & ProviderUsageSummary);

export interface UsageSummaryResponse {
  /** The Usage Panel's cards, one per subscription: the harnesses' own sign-ins first, then providers. */
  sources: UsageSource[];
  /** Each installed harness's name, badge and its plan's limits as last reported. */
  harnesses: HarnessUsageSummary[];
  fetchedAt: string;
  /**
   * Only after the Usage Panel asked (on opening, or Refresh): for each harness that can say where its plan's limits
   * stand, what came of asking its running chat. `no-chat`: none was running, so the bars are the last report.
   */
  checked?: Partial<Record<HarnessId, PlanLimitsCheck>>;
  /** Only after the Usage Panel asked: what came of asking each provider's service, by provider id. */
  checkedProviders?: Record<string, ProviderPlanCheck>;
}

/** What came of asking a harness's running chat where its plan's limits stand. */
export type PlanLimitsCheck = 'answered' | 'no-chat' | 'no-answer';

// ============================================================================
// Git Module
// ============================================================================

export type GitFileMark = 'M' | 'A' | 'U' | 'D';

export interface GitChangedFile {
  /** Path relative to the project folder (for opening in Code Editor) when inside project, else repo-relative. */
  path: string;
  /** Path relative to the Git repository root (for Git commands). */
  repoPath: string;
  /** True when the file lies inside the project folder and can be opened in Code Editor. */
  inProject: boolean;
  mark: GitFileMark;
  oldPath?: string;
}

export interface GitConflictFile {
  path: string;
  repoPath: string;
  inProject: boolean;
  resolvableInEditor: boolean;
  reason?: string;
}

export interface GitBranchInfo {
  name: string;
  current: boolean;
  upstream?: string | null;
  worktreePath?: string;
  worktreeName?: string;
}

export interface GitRemoteInfo {
  name: string;
  url: string;
  fetchUrl: string;
  pushUrl: string;
  /** For a repository on GitHub: whether agents may use the remote with the GitHub login (GIT.md, "GitHub"). */
  agents?: boolean;
}

export interface GitStashEntry {
  ref: string;
  index: number;
  message: string;
  relativeTime: string;
}

export interface GitCommitSummary {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  relativeTime: string;
  timestamp: number;
}

export interface GitCommitFile {
  path: string;
  repoPath: string;
  inProject: boolean;
  mark: 'M' | 'A' | 'D';
}

export interface GitMergeBanner {
  kind: 'merge' | 'rebase' | 'cherry-pick' | 'stash';
  label: string;
}

export interface GitStatusResponse {
  isRepo: boolean;
  repoRoot?: string;
  branch: string | null;
  detachedHead?: string | null;
  upstream?: string | null;
  ahead: number;
  behind: number;
  merging: GitMergeBanner | null;
  conflicts: GitConflictFile[];
  staged: GitChangedFile[];
  unstaged: GitChangedFile[];
  changedCount: number;
  stashes: GitStashEntry[];
  remotes: GitRemoteInfo[];
  branches: GitBranchInfo[];
  remoteBranches: string[];
  worktrees?: GitWorktreeInfo[];
  agentWorkingInFolder: boolean;
}

export interface GitCommitFileViewResponse {
  hash: string;
  path: string;
  binary: boolean;
  deleted: boolean;
  content?: string;
  diff?: FileDiff | null;
}
