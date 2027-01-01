// Starting a turn: checking attachments and permission modes, making a session, sending the message, saving the turn as it runs.
import { attachmentProblem } from '../attachment-use.js';
import crypto from 'node:crypto';
import {
  type Attachment,
  attachmentRefusal,
  type CreateSessionRequest,
  type HarnessId,
  type HarnessModelOption,
  type HarnessPermissionModeGroup,
  harnessTraits,
  isAcpHarnessId,
  permissionModeGroupsFor,
  type QueuedMessage,
  savedPermissionModesFor,
  type SendMessageRequest,
  type Session,
  type Turn,
  type WorkBlockProseItem,
  HELPER_TASK_CHARS,
} from '@sink/shared';
import { isPhoneMessageId, phoneMessageTimestamp } from '../phone-message-ids.js';
import { whyNotSaved } from '../save-later.js';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { assertOthersRest, othersWork, putInList } from './versions.js';
import { providerModelImages } from '../connectors/harness-providers.js';
import {
  type ActiveTurnState,
  deriveSessionTitle,
  effortForTurn,
  emptyDraft,
  QueueItemNotTaken,
} from './helpers.js';

export function assertAttachmentsAccepted(
  sm: SessionManager,
  harnessId: HarnessId,
  attachments: Attachment[],
  modelId?: string | null,
): void {
  const caps = sm.store.getCapabilities(harnessId);
  // The chat's model, as Settings → Models describes it (local-model recovery, plan PR 6).
  const model = attachments.length
    ? providerModelImages(sm.litellm.getRuntimeConfig().providers, modelId)
    : null;
  for (const attachment of attachments) {
    const refusal = attachmentRefusal({
      harnessId,
      harnessName: sm.harnessName(harnessId),
      attachment,
      acceptsImages:
        isAcpHarnessId(harnessId) && caps.updatedAt !== null
          ? caps.supportedAttachmentTypes.includes('image')
          : undefined,
      ...(model ? { model } : {}),
    });
    if (refusal) throw new StoreError(refusal, 400);
  }
}

export function hydrateAttachments(
  sm: SessionManager,
  attachments: Attachment[] | undefined,
): Attachment[] {
  if (attachments === undefined) return [];
  if (!Array.isArray(attachments)) {
    throw new StoreError('attachments must be an array', 400);
  }
  const resolved: Attachment[] = [];
  for (const att of attachments) {
    if (!att || typeof att !== 'object' || typeof att.id !== 'string' || !att.id.trim()) {
      throw new StoreError(
        'Invalid attachment entry: each attachment must include a valid id',
        400,
      );
    }
    const stored = sm.store.getAttachment(att.id);
    if (!stored) {
      throw new StoreError(`Attachment not found: ${att.id}`, 400);
    }
    const problem = attachmentProblem(stored);
    if (problem) throw new StoreError(problem, 409);
    // SINK-09: Construct strictly from server-registered attachment metadata; never trust client storagePath/url.
    resolved.push({
      ...stored.meta,
      storagePath: stored.filePath,
      url: stored.meta.url,
    });
  }
  return resolved;
}

/** A harness's permission groups and the chat's model (none chosen: the harness's default), as last reported. */
function modesAndModel(
  sm: SessionManager,
  harnessId: HarnessId,
  model: string | null | undefined,
): [HarnessPermissionModeGroup[], HarnessModelOption | undefined] {
  const caps = sm.store.getCapabilities(harnessId);
  const id = model || caps.defaultModel;
  return [caps.permissionModeGroups ?? [], caps.models.find((m) => m.id === id)];
}

export function validateRequestedPermissionModes(
  sm: SessionManager,
  harnessId: HarnessId,
  permissionModes: Record<string, string> | undefined,
  model: string | null | undefined,
): void {
  if (!permissionModes) return;
  const groups = permissionModeGroupsFor(...modesAndModel(sm, harnessId, model));
  for (const [groupId, modeId] of Object.entries(permissionModes)) {
    const group = groups.find((g) => g.id === groupId);
    if (!group) continue;
    const opt = group.options.find((o) => o.id === modeId);
    if (opt?.unavailable) {
      throw new StoreError(
        opt.unavailableReason || `Permission mode "${opt.label}" is unavailable`,
        400,
      );
    }
  }
}

/**
 * The project folder, checked in the Workspace (SINK-66). `need` gives its path or the reason it can't be used, at
 * the point where the old check stood, so the order of refusals stays as it was.
 */
async function checkProjectFolder(
  sm: SessionManager,
  project: { path: string } | null | undefined,
): Promise<{ need: (projectPath?: string) => string }> {
  if (!project) {
    return {
      need: () => {
        throw new StoreError('Project folder is missing on disk', 400);
      },
    };
  }
  const checked = project.path;
  const result = await sm.store.assertValidProjectPath(checked).then(
    (resolved) => ({ resolved }),
    (err: unknown) => ({ err }),
  );
  return {
    need: (projectPath = checked) => {
      if (projectPath !== checked) throw new StoreError('The project folder changed', 409);
      if ('err' in result) throw result.err;
      return result.resolved;
    },
  };
}

/** The boss chat and its reply that ask a helper (sessions/helper-chats.ts). */
export interface AskedBy {
  sessionId: string;
  turnId: string;
  /** When it asked, among all asks and Stops (`HelperChats.mayReturn`). */
  order: number;
  /** The permission modes it gets from the chat that asks (`HelperMark.likeMainChat`). */
  likeMainChat?: Record<string, string>;
  /** What the boss calls it from now on (`HelperMark.name`); without it a name it has stays. */
  name?: string;
  /** Throws when the ask may not start any more: starting waits for the Workspace, and much can change meanwhile. */
  mayStart(): void;
  /** The same, right before the reply is saved and counts itself. */
  starts(): void;
}

/** Where a message comes from, when not straight from the owner. */
export interface SendOrigin {
  /** A chat that begins with this message, saved together with it, and its project's folder, looked at just now. */
  newSession?: { session: Session; folder: Awaited<ReturnType<typeof checkProjectFolder>> };
  queueItemId?: string;
  automatic?: boolean;
  askedBy?: AskedBy;
  /** Sink itself writes, to tell the chat's agent what its helpers answered (`HelperChats.news`). */
  helperNews?: boolean;
}

/**
 * A phone sends the first message of a new chat again, and there is no such chat. Only the list of chats says that a
 * message was sent: it is saved after the message, and the agent starts after both. So a message alone is a start that
 * Sink's end cut off, and true lets this one take its place, once all is checked. Anything else with this id was sent
 * already, in a chat that is deleted or lost: it is never sent twice, and what is left of it stays as it is.
 */
function wasCutOff(sm: SessionManager, id: string, req: CreateSessionRequest): boolean {
  const turns = sm.store.wasDeletedPhoneChat(id) ? null : sm.store.getSessionTurns(id);
  if (turns && !turns.length) return false;
  const first = turns?.length === 1 ? turns[0] : undefined;
  const files = (list: Attachment[] | undefined) => JSON.stringify((list ?? []).map((a) => a.id));
  if (
    first?.id === id &&
    first.status === 'running' &&
    first.userMessage.text === req.text &&
    files(first.userMessage.attachments) === files(req.attachments) &&
    !first.answerText &&
    !first.workItems.length
  )
    return true;
  throw new StoreError(
    'Sink can no longer confirm this message: its chat is not in the list any more.',
    412,
  );
}

export async function createSessionAndSend(
  sm: SessionManager,
  req: CreateSessionRequest,
  origin: { askedBy?: AskedBy } = {},
): Promise<{ session: Session; turn: Turn }> {
  // The project folder is looked at in the Workspace first, so everything after it happens in one go.
  const folder = await checkProjectFolder(sm, sm.store.getProject(req.projectId));
  const project = sm.store.getProject(req.projectId);
  if (!project) {
    throw new StoreError('Project not found', 404);
  }
  const phoneMessageId = req.phoneMessageId;
  let cutOff = false;
  if (phoneMessageId) {
    const existing = sm.store.getSession(phoneMessageId);
    if (existing) {
      if (existing.projectId !== req.projectId || existing.harnessId !== req.harnessId) {
        throw new StoreError('This phone message belongs to another session', 409);
      }
      const firstTurn = sm.store.getSessionTurns(existing.id)[0];
      if (firstTurn) return { session: existing, turn: firstTurn };
    } else {
      cutOff = wasCutOff(sm, phoneMessageId, req);
    }
  }
  folder.need();
  origin.askedBy?.mayStart();
  if (!sm.hasHarness(req.harnessId)) {
    throw new StoreError(`Unsupported harness: ${req.harnessId}`, 400);
  }
  if (harnessTraits(req.harnessId).ownPage) {
    throw new StoreError(`${sm.connector(req.harnessId).displayName} is used in its own page`, 400);
  }
  sm.validateRequestedPermissionModes(req.harnessId, req.permissionModes, req.model);

  const attachments = sm.hydrateAttachments(req.attachments);
  if (!req.text.trim() && attachments.length === 0) {
    throw new StoreError('Message text or attachment is required', 400);
  }
  sm.assertAttachmentsAccepted(req.harnessId, attachments, req.model);

  const connector = sm.connector(req.harnessId);
  const now = new Date().toISOString();

  const session: Session = {
    id: phoneMessageId ?? crypto.randomUUID(),
    projectId: project.id,
    harnessId: req.harnessId,
    externalSessionId: null,
    externalSessionPath: null,
    title: deriveSessionTitle(req.text, attachments),
    customLabel: null,
    pinned: false,
    worktreeBranch: null,
    createdAt: now,
    lastActivityAt: now,
    approvalMode: req.approvalMode === 'auto' ? 'auto' : 'ask',
    permissionModes: req.permissionModes ? { ...req.permissionModes } : undefined,
    model: req.model ?? null,
    effort: req.effort ?? null,
    extraControlValues: req.extraControlValues ? { ...req.extraControlValues } : {},
    contextUsage: null,
    signs: {
      approval: false,
      approvalCount: 0,
      working: false,
      workingOutside: false,
      failed: false,
      newMessages: false,
      readOnly: false,
    },
    readOnly: false,
    readOnlyReason: null,
    createdOutsideSink: false,
    supportsDelete: Boolean(connector.deleteSession),
    lastReadTurnId: null,
    activeTurnId: null,
    queuedMessages: [],
    draft: emptyDraft(),
  };

  let result: Awaited<ReturnType<SessionManager['sendTurn']>>;
  try {
    result = await sm.sendTurn(
      session.id,
      {
        phoneMessageId,
        text: req.text,
        attachments,
        model: req.model,
        effort: req.effort,
        approvalMode: req.approvalMode,
        permissionModes: req.permissionModes,
        extraControlValues: req.extraControlValues,
        mode: 'send',
      },
      { newSession: { session, folder }, askedBy: origin.askedBy },
    );
    if (!result.turn) {
      throw new StoreError('Failed to start initial turn', 500);
    }
  } catch (err) {
    // Nothing was sent: no session is left behind, and the Blank Chat's draft stays. (Nor is the message of an earlier
    // start thrown away.)
    sm.store.discardUnsentSession(session.id, cutOff);
    throw err;
  }
  // What the owner is typing for a new chat stays when an agent opened this one.
  if (!isPhoneMessageId(phoneMessageId) && !origin.askedBy) sm.store.clearBlankDraft(project.id);

  return { session: result.session, turn: result.turn };
}

/**
 * A permission choice an older Sink saved that now means something looser (Pi's older Ask or Deny, now following Pi's
 * rules file): the owner is told once and the message isn't sent; the chat then keeps the harness's new choice, so the
 * next send is the owner's own choice (owner, 2026-12-20: never silently more permissive).
 */
async function askAgainIfLooser(
  sm: SessionManager,
  session: Session,
  asked: Record<string, string> | undefined,
): Promise<void> {
  const connector = sm.connector(session.harnessId);
  if (!connector.permissionChangeRefusal) return;
  const saved = session.permissionModes ?? {};
  const refusal = await connector.permissionChangeRefusal(saved, { ...saved, ...(asked ?? {}) });
  if (!refusal) return;
  const latest = sm.store.getSession(session.id);
  if (latest) {
    latest.permissionModes = { ...(latest.permissionModes ?? {}), ...refusal.adopt };
    sm.syncLegacyApprovalModeFromPermissionModes(latest);
    sm.broadcast({ type: 'session_updated', session: sm.store.upsertSession(latest) });
  }
  throw new StoreError(refusal.message, 409);
}

/**
 * A message with this id was taken before (its answer got lost on the way), with its turn if it started one. Throws when
 * that can't be told any more.
 */
export function takenBefore(
  sm: SessionManager,
  session: Session,
  messageId: string | undefined,
  hasTurns = true,
): { turn?: Turn } | null {
  if (!messageId) return null;
  const turn = hasTurns
    ? sm.store.getSessionTurns(session.id).find((t) => t.id === messageId)
    : undefined;
  if (turn || session.phoneMessageIds?.includes(messageId)) return { turn };
  const timestamp = phoneMessageTimestamp(messageId);
  const mayHaveBeenSent =
    timestamp === undefined
      ? session.phoneLegacyIdsTrimmed
      : timestamp <= (session.phoneMessageIdFloor ?? 0);
  if (!mayHaveBeenSent) return null;
  throw new StoreError(
    'Sink can no longer confirm this message. Check the transcript or queue before sending it again.',
    412,
  );
}

/** What a message starts its turn with: the session's saved choices, with the ones sent now in their place. */
function checkMessage(
  sm: SessionManager,
  session: Session,
  req: SendMessageRequest,
): { savedModes: Session['permissionModes']; attachments: Attachment[] } {
  // A saved mode that this turn's model can't have (Claude Code's Auto, after a switch to a local model) is the
  // harness's default from this message on, as the Composer shows it.
  const model = req.model !== undefined ? req.model : session.model;
  const savedModes = savedPermissionModesFor(
    ...modesAndModel(sm, session.harnessId, model),
    session.permissionModes,
  );
  sm.validateRequestedPermissionModes(
    session.harnessId,
    { ...(savedModes ?? {}), ...(req.permissionModes ?? {}) },
    model,
  );
  const attachments = sm.hydrateAttachments(req.attachments);
  if (!req.text.trim() && attachments.length === 0) {
    throw new StoreError('Message text or attachment is required', 400);
  }
  sm.assertAttachmentsAccepted(session.harnessId, attachments, req.model ?? session.model);
  return { savedModes, attachments };
}

/**
 * Throws what `sendTurn` would refuse this message for. Edit and Fork ask first: once the harness has made a new chat
 * for the message, or files were taken back for it, a refusal comes too late.
 */
export async function assertSendable(
  sm: SessionManager,
  session: Session,
  req: SendMessageRequest,
): Promise<void> {
  await askAgainIfLooser(sm, session, req.permissionModes);
  (await checkProjectFolder(sm, sm.store.getProject(session.projectId))).need();
  checkMessage(sm, session, req);
}

export async function sendTurn(
  sm: SessionManager,
  sessionId: string,
  req: SendMessageRequest,
  origin: SendOrigin = {},
): Promise<{
  session: Session;
  turn?: Turn;
  queued?: QueuedMessage;
  steered?: boolean;
}> {
  // The project folder is looked at in the Workspace first, so everything after it happens in one go: from here to the
  // save that starts the turn nothing waits, so nothing can change in between.
  const fresh = origin.newSession;
  const asked = fresh?.session ?? sm.store.getSession(sessionId);
  if (asked) await askAgainIfLooser(sm, asked, req.permissionModes);
  const folder =
    fresh?.folder ?? (await checkProjectFolder(sm, asked && sm.store.getProject(asked.projectId)));
  // An automatic send asks again now, after the wait, whether a limit holds the chat back (news may have come).
  if (origin.automatic && sm.queueHeldBack(sessionId)) {
    throw new QueueItemNotTaken('held');
  }
  const session = fresh?.session ?? sm.store.getSession(sessionId);
  if (!session) {
    throw new StoreError('Session not found', 404);
  }
  if (origin.queueItemId) {
    // A queued message is sent from its one copy, as it is now: an edit made while the folder was checked is what goes,
    // a deleted one goes nowhere, and one already taken (by Steer or the queue) is never sent twice.
    const item = session.queuedMessages.find((q) => q.id === origin.queueItemId);
    if (!item) throw new QueueItemNotTaken('gone');
    // Being steered into the running reply: it is on its way there.
    if (sm.steeringItems.has(item.id)) throw new QueueItemNotTaken('busy');
    // A reply started meanwhile: the message stays where it is, never a second copy in the queue.
    if (sm.activeTurns.has(sessionId)) throw new QueueItemNotTaken('busy');
    req = { ...req, text: item.text, attachments: item.attachments, mode: 'send' };
  }
  // Put together only now: the agent may have asked meanwhile itself, been stopped, or got a message of the owner.
  const news = origin.helperNews ? sm.helperChats.news(sessionId) : null;
  if (origin.helperNews) {
    if (sm.activeTurns.has(sessionId)) throw new QueueItemNotTaken('busy');
    if (!news) throw new QueueItemNotTaken('gone');
    req = { ...req, text: news.text };
  }
  const phoneMessageId = req.phoneMessageId;
  // The same new chat was started a moment ago by another try. A saved message alone is no chat (`wasCutOff`).
  const started = fresh && sm.store.getSession(sessionId);
  const taken = takenBefore(sm, session, phoneMessageId, !fresh || Boolean(started));
  if (taken) return { session: started ?? session, turn: taken.turn };
  if (session.readOnly) {
    throw new StoreError(session.readOnlyReason || 'Session is read-only', 409);
  }

  const project = sm.store.getProject(session.projectId);
  if (!project) {
    throw new StoreError('Project folder is missing on disk', 400);
  }
  const validatedProjectPath = folder.need(project.path);

  const { savedModes, attachments } = checkMessage(sm, session, req);

  const held = sm.heldChats.get(sessionId);
  // What waits in the queue goes on when that is done, in the version that stands in the list then.
  if (origin.automatic && (held || othersWork(sm, session))) throw new QueueItemNotTaken('busy');
  if (held)
    throw new StoreError(
      `${held === 'undo' ? 'Undo turn is running' : 'A message of this chat is being edited'}. Send the message once it is done.`,
      409,
    );
  assertOthersRest(sm, session);

  // An agent's message never waits in the owner's queue nor goes into the owner's reply: the agent is told instead.
  if (origin.askedBy) {
    if (sm.activeTurns.has(sessionId) || sm.helperChats.unfinished(session))
      throw new StoreError('This helper is already working', 409);
    origin.askedBy.starts();
  }

  // A turn is already active: steer or queue. A message sent as "queue" always waits in the queue: behind a turn, or
  // outside one while a limit holds (the queue goes when it resets: CHAT.md "Agent reply"; GPT's M3 re-check).
  if (sm.activeTurns.has(sessionId) || req.mode === 'queue') {
    if (req.mode === 'steer') {
      const steered = await sm.steerSession(sessionId, req.text, attachments);
      return { session: sm.store.getSession(sessionId)!, steered };
    }
    const { item, session: updated } = await sm.addQueuedMessage(
      sessionId,
      req.text,
      attachments,
      phoneMessageId,
    );
    return { session: updated, queued: item };
  }

  // A queue waiting for a limit's reset keeps waiting: when its time comes it is sent only if the chat's last turn still
  // is that refused one (`armQueueWait`), so a send that fails here doesn't lose the wait.

  // Apply per-turn session preference overrides if provided
  if (req.model !== undefined) session.model = req.model;
  if (req.effort !== undefined) session.effort = req.effort;
  if (req.approvalMode === 'ask' || req.approvalMode === 'auto') {
    session.approvalMode = req.approvalMode;
  }
  if (req.permissionModes || savedModes !== session.permissionModes) {
    session.permissionModes = { ...savedModes, ...req.permissionModes };
    sm.syncLegacyApprovalModeFromPermissionModes(session);
  }
  if (req.extraControlValues) {
    session.extraControlValues = {
      ...(session.extraControlValues ?? {}),
      ...req.extraControlValues,
    };
  }

  const now = new Date().toISOString();
  const turnId = phoneMessageId ?? crypto.randomUUID();

  // PURE PASS-THROUGH: req.text is preserved verbatim with zero system prompt injection
  const turn: Turn = {
    id: turnId,
    sessionId: session.id,
    harnessId: session.harnessId,
    externalTurnId: null,
    userMessage: {
      // A queued message keeps its id in the turn: after a crash between saving the turn and the chat, the start of
      // the next Sink finds it there and takes it out of the queue (never sent twice).
      id: origin.queueItemId ?? crypto.randomUUID(),
      text: req.text,
      attachments,
      createdAt: now,
      ...(origin.askedBy ? { fromSessionId: origin.askedBy.sessionId } : {}),
      ...(news ? { helperAnswers: news.answers } : {}),
    },
    status: 'running',
    coldStartNotice: null,
    startedAt: now,
    completedAt: null,
    durationMs: null,
    preWorkText: '',
    workItems: [],
    answerText: '',
    harnessEvents: [],
    modelUsed: session.model ?? null,
    effortUsed: effortForTurn(session, sm.store.getCapabilities(session.harnessId)),
    permissionModesUsed: { ...session.permissionModes },
  };

  sm.store.saveLiveTurn(turn);

  session.activeTurnId = turnId;
  session.lastActivityAt = now;
  session.signs.working = true;
  session.signs.failed = false;
  session.signs.newMessages = false;
  if (origin.queueItemId) {
    // SINK-39: The queued message leaves the queue in the same write that starts its turn, and
    // sending it never touches what the user is typing meanwhile.
    session.queuedMessages = session.queuedMessages.filter((q) => q.id !== origin.queueItemId);
  } else if (origin.askedBy) {
    // What the owner is typing in the helper chat stays, and so does the name they gave it.
    const name = origin.askedBy.name ?? session.helperOf?.name;
    if (origin.askedBy.name) session.customLabel ||= origin.askedBy.name;
    session.helperOf = {
      sessionId: origin.askedBy.sessionId,
      askedInTurnId: origin.askedBy.turnId,
      turnId,
      ...(name ? { name } : {}),
      owed: true,
      task: turn.userMessage.text.trim().slice(0, HELPER_TASK_CHARS),
      ...(origin.askedBy.likeMainChat ? { likeMainChat: origin.askedBy.likeMainChat } : {}),
    };
  } else if (!news && !isPhoneMessageId(phoneMessageId)) {
    session.draft = emptyDraft();
  }
  if (phoneMessageId)
    session.phoneMessageIds = [...(session.phoneMessageIds ?? []), phoneMessageId];
  let savedSession: Session;
  try {
    savedSession = sm.store.saveSessionEdit(session);
  } catch (err) {
    // The message was saved, its chat wasn't, and the agent never started: nothing was sent, so nothing of it stays.
    sm.store.takeBackTurn(turn);
    throw err;
  }
  if (news) sm.helperChats.sent(news);
  if (origin.newSession) {
    sm.broadcast({ type: 'session_created', session: savedSession });
  }

  const controller = new AbortController();
  const activeState: ActiveTurnState = {
    sessionId: session.id,
    turnId,
    harnessId: session.harnessId,
    projectId: project.id,
    startedAt: now,
    controller,
    userInterrupted: false,
    turn,
    persistTimer: null,
    completed: false,
    limitsGeneration: sm.reportedLimits.generation(session.harnessId),
    model: session.model ?? null,
    harnessChatIsNew: !session.externalSessionId,
    ...(origin.askedBy
      ? {
          askedBy: {
            sessionId: origin.askedBy.sessionId,
            turnId: origin.askedBy.turnId,
            order: origin.askedBy.order,
          },
        }
      : {}),
  };
  sm.activeTurns.set(session.id, activeState);

  // Written in an older version: the chat goes on there.
  if (savedSession.olderVersionOf) {
    putInList(sm, sessionId);
    savedSession = sm.store.getSession(sessionId)!;
  }
  sm.broadcast({ type: 'session_updated', session: savedSession });
  sm.broadcast({ type: 'turn_started', sessionId: session.id, turn });
  sm.broadcast({
    type: 'harness_status_updated',
    harnesses: sm.getHarnessStatuses(),
  });

  // Fire-and-forget turn execution; events stream over WebSocket
  void sm.executeTurn(activeState, savedSession, validatedProjectPath);

  return { session: savedSession, turn };
}

export function scheduleTurnPersist(
  sm: SessionManager,
  state: ActiveTurnState,
  immediate = false,
): void {
  const flush = () => {
    if (state.persistTimer) {
      clearTimeout(state.persistTimer);
      state.persistTimer = null;
    }
    sm.persistTurn(state);
  };

  if (immediate) {
    flush();
    return;
  }

  if (!state.persistTimer) {
    state.persistTimer = setTimeout(flush, 350);
  }
}

export function persistTurn(sm: SessionManager, state: ActiveTurnState): void {
  // A deleted session gets no session copy back.
  if (!sm.store.getSession(state.sessionId)) return;
  try {
    sm.store.saveLiveTurn(state.turn);
    state.persistFailed = false;
    if (state.turn.notSaved === undefined) return;
    state.turn.notSaved = undefined;
    sm.broadcast({ type: 'turn_updated', sessionId: state.sessionId, turn: state.turn });
  } catch (err) {
    const { turn } = state;
    const safeMsg = sm.store.redact(err instanceof Error ? err.message : String(err));
    sm.store.recordError(`persist:${state.harnessId}`, safeMsg);
    turn.notSaved = whyNotSaved(err) ?? safeMsg;
    // Kept here and tried again until it is saved, also after the reply ended (reliability audit, finding 7).
    sm.store.saveTurnLater(turn, () => {
      turn.notSaved = undefined;
      state.persistFailed = false;
      sm.broadcast({ type: 'turn_updated', sessionId: turn.sessionId, turn });
    });
    if (!state.persistFailed) {
      state.persistFailed = true;
      sm.broadcast({
        type: 'error',
        message: `This conversation can't be saved right now: ${turn.notSaved}. Sink keeps the reply and tries again. Don't restart Sink before there is room.`,
      });
      sm.broadcast({ type: 'turn_updated', sessionId: turn.sessionId, turn });
    }
  }
}

/** Gives the agent's message its place in the turn: at the end, or before what the user steered in while it was written. */
export function placeMessage(turn: Turn, message: WorkBlockProseItem): void {
  const at = turn.workItems.findIndex((item) => item.type === 'steer' && item.duringMessage);
  turn.workItems.splice(at < 0 ? turn.workItems.length : at, 0, message);
  forgetDuringMessage(turn);
}

function forgetDuringMessage(turn: Turn): void {
  for (const item of turn.workItems) if (item.type === 'steer') delete item.duringMessage;
}

export function promotePendingAnswerBeforeWork(sm: SessionManager, turn: Turn): boolean {
  if (!turn.answerText) return false;
  if (turn.workItems.every((item) => item.type === 'steer' && item.duringMessage)) {
    forgetDuringMessage(turn);
    // Each is a whole message by now, such as the goal Claude Code repeats and the model's first sentence.
    turn.preWorkText = turn.preWorkText
      ? `${turn.preWorkText}\n\n${turn.answerText}`
      : turn.answerText;
  } else {
    const proseItem: WorkBlockProseItem = {
      id: crypto.randomUUID(),
      type: 'prose',
      text: turn.answerText,
      streaming: false,
      createdAt: new Date().toISOString(),
    };
    placeMessage(turn, proseItem);
  }
  turn.answerText = '';
  return true;
}

export function syncLegacyApprovalModeFromPermissionModes(
  sm: SessionManager,
  session: Session,
): void {
  const modes = session.permissionModes;
  if (!modes) return;
  const caps = sm.store.getCapabilities(session.harnessId);
  const primaryGroup = caps.permissionModeGroups?.[0];
  if (!primaryGroup) return;
  const activeVal = modes[primaryGroup.id];
  if (!activeVal) return;
  const opt = primaryGroup.options.find((o) => o.id === activeVal);
  if (opt) {
    session.approvalMode = opt.isAutoLike ? 'auto' : 'ask';
  }
}

export function closeActiveThinkingItems(sm: SessionManager, turn: Turn): void {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  for (const item of turn.workItems) {
    if (item.type === 'thinking' && item.streaming) {
      item.streaming = false;
      item.completedAt = item.completedAt || now;
      const startMs = Date.parse(item.startedAt);
      const endMs = Date.parse(item.completedAt);
      item.durationMs =
        Number.isFinite(startMs) && Number.isFinite(endMs)
          ? Math.max(0, endMs - startMs)
          : Math.max(0, nowMs - startMs);
    }
  }
}
