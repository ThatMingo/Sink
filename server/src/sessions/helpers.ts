// Small helpers and shapes the session manager's files share.
import {
  modelEffortLevels,
  sentEffort,
  shownEffort,
  type ApprovalRequest,
  type ApprovalResolution,
  type Attachment,
  type HarnessId,
  type HarnessCapabilitiesCache,
  type HarnessStatus,
  type ServerEvent,
  type Session,
  type Turn,
} from '@sink/shared';
import type { HarnessConnector } from '../connectors/types.js';
import { StoreError } from '../store.js';

/**
 * Why a queued message was not taken from its queue (GPT's fourth M3 re-check, critical finding 1). A queued message
 * has one copy, the one in the queue: sending only names it, and it is taken out with its words of that moment in the
 * same save that starts its turn. `gone`: deleted or already taken. `busy`: a reply started meanwhile (it stays
 * queued). `held`: an automatic send found the chat held back by a limit (it stays queued).
 */
export class QueueItemNotTaken extends StoreError {
  constructor(readonly reason: 'gone' | 'busy' | 'held') {
    super(
      reason === 'gone'
        ? 'Queued message not found: it was already sent or deleted'
        : reason === 'busy'
          ? 'A reply is running: the message stays in the queue'
          : 'A limit holds this chat back: the message stays in the queue',
      409,
    );
    this.name = 'QueueItemNotTaken';
  }
}

export interface ActiveTurnState {
  sessionId: string;
  turnId: string;
  harnessId: HarnessId;
  projectId: string;
  startedAt: string;
  controller: AbortController;
  userInterrupted: boolean;
  turn: Turn;
  persistTimer: NodeJS.Timeout | null;
  persistFailed?: boolean;
  completed: boolean;
  /** The harness said that the agent's next text is a new message: the one before it then gets its own place. */
  newMessage?: boolean;
  /**
   * The run of its harness's model list when the turn took what Sink knows (providers, sign-ins). A model list the
   * turn sends after a newer run started is older than what Sink knows (review B third re-check, finding 39).
   */
  listsRun?: number;
  /** The sign-in generation of the harness's plan limits when the turn began: its limit news is that sign-in's. */
  limitsGeneration: number;
  /** The chat's model when the turn began: its limit news is about that model. */
  model: string | null;
  /** The harness's conversation begins with this turn (the chat had none yet): its token totals are all new. */
  harnessChatIsNew?: boolean;
  /** The boss chat and its reply this turn answers (sessions/helper-chats.ts). */
  askedBy?: { sessionId: string; turnId: string; order: number };
  /** Steered messages the harness handed back before Sink had read that it took them. */
  handedBack?: Set<string>;
  /** Stopped for good: once it ended, the harness can't go on with it by itself. */
  stopped?: boolean;
}

export interface PendingApprovalEntry {
  request: ApprovalRequest;
  resolve: (resolution: ApprovalResolution) => void;
  resolved: boolean;
}

export type BroadcastFn = (event: ServerEvent, targetUsername?: string) => void;

export function deriveSessionTitle(text: string, attachments: Attachment[]): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (firstLine) {
    return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
  }
  if (attachments.length > 0) {
    return attachments[0].name || 'Attachment';
  }
  return 'New session';
}

export function emptyDraft() {
  return {
    text: '',
    attachments: [],
    updatedAt: new Date(0).toISOString(),
  };
}

export function defaultHarnessStatus(connector: HarnessConnector): HarnessStatus {
  return {
    id: connector.id,
    displayName: connector.displayName,
    badge: connector.badge,
    installed: false,
    connectionState: 'checking',
    statusLabel: 'Checking…',
    version: null,
    installSource: null,
    updateInfo: {
      currentVersion: null,
      latestVersion: null,
      updateAvailable: false,
      checkedAt: null,
      canUpdate: false,
    },
    warnings: [],
    capabilities: {
      streaming: 'unknown',
      thinking: 'unknown',
      toolCalls: 'unknown',
      approvals: 'unknown',
      approvalModes: 'unknown',
      modelSelection: 'unknown',
      effortControl: 'unknown',
      contextUsage: 'unknown',
      slashCommands: 'unknown',
      fileAttachments: 'unknown',
      imageAttachments: 'unknown',
      steerMidTurn: 'unknown',
      nativeQueue: 'unknown',
      interrupt: 'unknown',
      resumeExternalSessions: 'unknown',
      deleteSession: 'unknown',
      subagents: 'unknown',
      subagentTextForwarding: 'unknown',
      editMessage: 'unknown',
      retryTurn: 'unknown',
      planEvents: 'unknown',
      undoTurn: 'unknown',
    },
    runningProcesses: [],
    lastCheckedAt: null,
  };
}

export function lastNonEmptyLine(text: string): string | null {
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line) return line.slice(0, 240);
  }
  return null;
}

/** Start of the reason a session is read-only while its harness's record can't be read. */
export const TRANSCRIPT_FAILED = 'Could not load transcript';

/**
 * Whether a harness event starts (true) or ends (false) compaction, or says nothing about it (null).
 * Claude Code: status "compacting", then compact_boundary. Pi: auto_compaction_start / _end.
 * Codex: the contextCompaction item starting (compaction_start), then completing, or thread/compacted.
 */
/**
 * Whether a compaction event repeats the one already in the reply: a start while the last compaction
 * is still open, or an end within a few seconds of the last compaction's end.
 */
export function repeatsCompaction(
  workItems: ReadonlyArray<{
    type: string;
    harnessEvent?: { type: string; raw?: unknown; timestamp?: string };
  }>,
  compacting: boolean,
  timestamp?: string,
): boolean {
  for (let i = workItems.length - 1; i >= 0; i--) {
    const previous = workItems[i].type === 'prose' ? workItems[i].harnessEvent : undefined;
    const change = previous ? compactionChange(previous) : null;
    if (change === null) continue;
    if (compacting) return change === true;
    if (change === true) return false;
    const gap = Date.parse(timestamp ?? '') - Date.parse(previous?.timestamp ?? '');
    return Number.isFinite(gap) && Math.abs(gap) < 5000;
  }
  return false;
}

export function compactionChange(event: { type: string; raw?: unknown }): boolean | null {
  const raw =
    event.raw && typeof event.raw === 'object' ? (event.raw as Record<string, unknown>) : {};
  if (event.type === 'status') return raw.status === 'compacting' ? true : null;
  if (event.type === 'auto_compaction_start' || event.type === 'compaction_start') return true;
  if (
    event.type === 'compact_boundary' ||
    event.type === 'auto_compaction_end' ||
    event.type === 'contextCompaction' ||
    event.type === 'thread/compacted'
  )
    return false;
  return null;
}

/**
 * Notes when the turn's run ended, the first time it is marked as ended. A saved turn that says it ended
 * (completed, failed, rate limited) always has its end time with it: the status and the end time are set and
 * saved together, never one before the other. A restart clears the end time again (turns.ts).
 */
export function markTurnEnded(turn: Turn, now = new Date().toISOString()): void {
  if (turn.completedAt) return;
  turn.completedAt = now;
  turn.durationMs = Math.max(0, Date.parse(now) - Date.parse(turn.startedAt));
}

/**
 * The effort level a turn is sent with: the level the picker shows for the chat's model (shared/src/effort-levels.ts), so
 * a queued message gets the same as one sent directly: the chat's saved level, or the model's own default where it
 * doesn't offer that one. None for a model known to have no levels. The saved level itself is the user's and is never
 * changed here, and a model not listed now, or whose levels aren't reported yet, gets it as it is (GPT's re-checks of
 * the recovery).
 */
export function effortForTurn(
  session: Pick<Session, 'model' | 'effort'>,
  caps: Pick<HarnessCapabilitiesCache, 'models' | 'effortLevels' | 'defaultEffort'>,
): string | null {
  const saved = session.effort ?? null;
  const model = caps.models.find((m) => m.id === session.model);
  if (!model || model.effortPendingReason) return saved;
  if (model.supportsEffort === false) return null;
  const levels = modelEffortLevels(model, caps.effortLevels, saved);
  const shown = shownEffort(levels, [saved, model.defaultEffort, caps.defaultEffort]);
  return sentEffort(levels, shown, saved) ?? null;
}
