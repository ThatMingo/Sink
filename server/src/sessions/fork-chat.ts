// Fork (CHAT.md, "Agent reply"): a new chat with everything up to a reply. The harness makes its own copy, and Sink
// copies its record of those turns, which knows more than the harness's file (steps, times, changed files).
import crypto from 'node:crypto';
import type { Project, Session, Turn, WorkBlockItem } from '@sink/shared';
import type { ChatForkPoint, ForkedChat, HarnessConnector } from '../connectors/types.js';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { isSameMessage } from '../transcript-merge.js';
import { agentsBoxAway } from '../workspace/host.js';
import { emptyDraft } from './helpers.js';

/** Where the harness cuts, from its own list of the chat's turns. */
function forkPoint(turn: Turn, native: Turn[]): ChatForkPoint | null {
  const at = native.findIndex((t) => t.externalTurnId && t.externalTurnId === turn.externalTurnId);
  if (at < 0) return null;
  // Some harnesses keep a steered message as a turn of its own: it belongs to this reply.
  const steers = turn.workItems.filter((item) => item.type === 'steer');
  let next = at + 1;
  for (; next < native.length; next += 1) {
    const { text } = native[next]!.userMessage;
    const steer = steers.findIndex((item) => isSameMessage(item, text));
    if (steer < 0) break;
    steers.splice(steer, 1);
  }
  if (next === native.length) return { last: turn.externalTurnId!, next: null };
  const after = native[next]!.externalTurnId;
  return after ? { last: turn.externalTurnId!, next: after } : null;
}

/** "Plan", then "Plan (fork)", "Plan (fork 2)", also when a fork is forked. */
function forkName(session: Session, others: Session[]): string {
  const base = (session.customLabel || session.title).replace(/ \(fork(?: \d+)?\)$/, '');
  const taken = new Set(others.map((s) => s.customLabel || s.title));
  for (let n = 1; ; n += 1) {
    const name = `${base} (fork${n > 1 ? ` ${n}` : ''})`;
    if (!taken.has(name)) return name;
  }
}

function copyTurn(
  turn: Turn,
  sessionId: string,
  ids: ForkedChat['turnIds'],
  keepsUndo: boolean,
): Turn {
  const id = crypto.randomUUID();
  const copy = structuredClone(turn);
  // What is only true of the first chat: its live state, and Undo turn when its records don't come along.
  for (const key of ['liveRevision', 'agents', 'waitsForAgents', 'notSaved', 'canRetry'] as const)
    delete copy[key];
  const externalTurnId = turn.externalTurnId
    ? ids
      ? (ids.get(turn.externalTurnId) ?? null)
      : turn.externalTurnId
    : null;
  return {
    ...copy,
    id,
    sessionId,
    externalTurnId,
    canUndo: keepsUndo && turn.canUndo,
    workItems: copy.workItems.map((item): WorkBlockItem =>
      item.type === 'step' ? { ...item, step: { ...item.step, sessionId, turnId: id } } : item,
    ),
  };
}

export interface ForkableChat {
  session: Session;
  project: Project;
  connector: HarnessConnector;
  /** Sink's own record of the chat, up to date with the harness's. */
  turns: Turn[];
}

/** The chat, when its harness can fork it. */
export async function forkableChat(sm: SessionManager, sessionId: string): Promise<ForkableChat> {
  if (agentsBoxAway()) throw new StoreError('The agents’ box is starting. Try again soon.', 503);
  // Brings Sink's copy up to date first, with the harness's ids of the messages.
  const { session } = await sm.getSessionTranscript(sessionId);
  const project = sm.store.getProject(session.projectId);
  if (!project || project.missing) throw new StoreError("The project's folder is missing", 409);
  const connector = sm.connector(session.harnessId);
  if (!connector.forkChat)
    throw new StoreError(`${connector.displayName} has no way to fork a chat`, 400);
  if (session.readOnly) throw new StoreError(session.readOnlyReason || 'Session is read-only', 409);
  return { session, project, connector, turns: sm.store.getSessionTurns(sessionId) };
}

/** Has the harness make its new chat, with everything up to the end of this turn. */
export async function forkAfter(
  sm: SessionManager,
  { session, project, connector }: ForkableChat,
  turn: Turn,
  title: string,
  /** The one the new chat goes on with. The first chat's may belong to a login or a provider that is gone. */
  model = session.model,
): Promise<ForkedChat> {
  const failed = (err: unknown): never => {
    if (err instanceof StoreError) throw err;
    const why = sm.store.redact(err instanceof Error ? err.message : String(err));
    throw new StoreError(`${connector.displayName} could not fork this chat: ${why}`, 502);
  };
  const externalSessionPath = session.externalSessionPath;
  const ask = async <T>(question: () => Promise<T>): Promise<T> => {
    try {
      return await question();
    } catch (err) {
      return failed(err);
    }
  };
  const native = session.externalSessionId
    ? await ask(() =>
        connector.loadSessionTranscript(project.path, session.externalSessionId!, {
          dataDir: sm.config.dataDir,
          externalSessionPath,
        }),
      )
    : null;
  const point = native && forkPoint(turn, native.turns);
  if (!point)
    throw new StoreError(
      `The chat can't be forked here: ${connector.displayName} doesn't have this message in its own copy of the chat.`,
      409,
    );
  const forked = await ask(() =>
    connector.forkChat!(project.path, session.externalSessionId!, point, {
      externalSessionPath,
      model,
      title,
    }),
  );
  if (!sm.store.getProject(project.id)) throw new StoreError('Project not found', 404);
  return forked;
}

/**
 * Saves Sink's own record of the new chat: the turns that came along, under new ids, and the first chat's settings.
 * `forked` is null for a chat that starts anew. `keepsUndo`: the records of Undo turn come along too.
 */
export function saveForkedChat(
  sm: SessionManager,
  { session, project, connector }: ForkableChat,
  forked: ForkedChat | null,
  cameAlong: Turn[],
  { keepsUndo, ...own }: Partial<Session> & { keepsUndo: boolean },
): { saved: Session; found: boolean; turnIds: Map<string, string> } {
  // The project's chats may have been looked at meanwhile, and the new one found.
  const found =
    forked &&
    sm.store.findSessionByExternalId(project.id, session.harnessId, forked.externalSessionId);
  const id = found?.id ?? crypto.randomUUID();
  const copies = cameAlong.map((t) => copyTurn(t, id, forked?.turnIds, keepsUndo));
  const turnIds = new Map(cameAlong.map((t, i) => [t.id, copies[i]!.id]));
  if (keepsUndo) sm.changes.copyTurns(session.id, id, turnIds);
  const now = new Date().toISOString();
  sm.store.saveSessionTurns(id, copies);
  if (forked) sm.tokenUsage.forked(id, forked.runningTotals);
  const saved = sm.store.upsertSession({
    id,
    projectId: project.id,
    harnessId: session.harnessId,
    externalSessionId: forked?.externalSessionId ?? null,
    externalSessionPath: forked?.externalSessionPath ?? null,
    title: session.title,
    customLabel: session.customLabel,
    pinned: false,
    worktreeBranch: session.worktreeBranch ?? null,
    createdAt: now,
    lastActivityAt: now,
    approvalMode: session.approvalMode,
    permissionModes: session.permissionModes && { ...session.permissionModes },
    model: session.model ?? null,
    effort: session.effort ?? null,
    extraControlValues: { ...session.extraControlValues },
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
    lastReadTurnId: copies.at(-1)?.id ?? null,
    activeTurnId: null,
    queuedMessages: [],
    draft: emptyDraft(),
    ...own,
  });
  return { saved, found: Boolean(found), turnIds };
}

export async function forkChat(
  sm: SessionManager,
  sessionId: string,
  turnId: string,
  model?: string | null,
): Promise<Session> {
  const chat = await forkableChat(sm, sessionId);
  const { session, project, turns } = chat;
  const at = turns.findIndex((t) => t.id === turnId);
  const turn = turns[at];
  if (!turn) throw new StoreError('Turn not found', 404);
  if (
    !turn.completedAt ||
    sm.activeTurns.get(sessionId)?.turnId === turnId ||
    sm.background.has(turnId)
  )
    throw new StoreError(
      'The agent still works on this reply. Fork the chat once it is done.',
      409,
    );

  const name = forkName(session, sm.store.listSessions(project.id));
  const forked = await forkAfter(sm, chat, turn, name, model);
  const { saved, found, turnIds } = saveForkedChat(sm, chat, forked, turns.slice(0, at + 1), {
    keepsUndo: false,
    customLabel: name,
    contextUsage: at === turns.length - 1 ? (session.contextUsage ?? null) : null,
  });
  const fork = sm.store.upsertSession({
    ...saved,
    forkedFrom: { sessionId, turnId: turnIds.get(turnId)! },
  });
  sm.broadcast({ type: found ? 'session_updated' : 'session_created', session: fork });
  return fork;
}
