// Fork (CHAT.md, "Agent reply"): a new chat with everything up to a reply. The harness makes its own copy, and Sink
// copies its record of those turns, which knows more than the harness's file (steps, times, changed files).
import crypto from 'node:crypto';
import type { Session, Turn, WorkBlockItem } from '@sink/shared';
import type { ChatForkPoint, ForkedChat } from '../connectors/types.js';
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

function copyTurn(turn: Turn, sessionId: string, ids: ForkedChat['turnIds']): Turn {
  const id = crypto.randomUUID();
  const copy = structuredClone(turn);
  // What is only true of the first chat: its live state, and Undo turn, whose records are that chat's.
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
    canUndo: false,
    workItems: copy.workItems.map((item): WorkBlockItem =>
      item.type === 'step' ? { ...item, step: { ...item.step, sessionId, turnId: id } } : item,
    ),
  };
}

export async function forkChat(
  sm: SessionManager,
  sessionId: string,
  turnId: string,
): Promise<Session> {
  if (agentsBoxAway()) throw new StoreError('The agents’ box is starting. Try again soon.', 503);
  // Brings Sink's copy up to date first, with the harness's ids of the messages.
  const { session } = await sm.getSessionTranscript(sessionId);
  const project = sm.store.getProject(session.projectId);
  if (!project || project.missing) throw new StoreError("The project's folder is missing", 409);
  const connector = sm.connector(session.harnessId);
  if (!connector.forkChat)
    throw new StoreError(`${connector.displayName} has no way to fork a chat`, 400);
  if (session.readOnly) throw new StoreError(session.readOnlyReason || 'Session is read-only', 409);

  const turns = sm.store.getSessionTurns(sessionId);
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

  const failed = (err: unknown): never => {
    if (err instanceof StoreError) throw err;
    const why = sm.store.redact(err instanceof Error ? err.message : String(err));
    throw new StoreError(`${connector.displayName} could not fork this chat: ${why}`, 502);
  };
  const externalSessionPath = session.externalSessionPath;
  const native = session.externalSessionId
    ? await connector
        .loadSessionTranscript(project.path, session.externalSessionId, {
          dataDir: sm.config.dataDir,
          externalSessionPath,
        })
        .catch(failed)
    : null;
  const point = native && forkPoint(turn, native.turns);
  if (!point)
    throw new StoreError(
      `The chat can't be forked here: ${connector.displayName} doesn't have this message in its own copy of the chat.`,
      409,
    );

  const name = forkName(session, sm.store.listSessions(project.id));
  const forked = await connector
    .forkChat(project.path, session.externalSessionId!, point, {
      externalSessionPath,
      model: session.model,
      title: name,
    })
    .catch(failed);

  // From here on nothing waits. The project's chats may have been looked at meanwhile, and the new one found.
  if (!sm.store.getProject(project.id)) throw new StoreError('Project not found', 404);
  const found = sm.store.findSessionByExternalId(
    project.id,
    session.harnessId,
    forked.externalSessionId,
  );
  const id = found?.id ?? crypto.randomUUID();
  const copies = turns.slice(0, at + 1).map((t) => copyTurn(t, id, forked.turnIds));
  const now = new Date().toISOString();
  sm.store.saveSessionTurns(id, copies);
  sm.tokenUsage.forked(id, forked.runningTotals);
  const saved = sm.store.upsertSession({
    id,
    projectId: project.id,
    harnessId: session.harnessId,
    externalSessionId: forked.externalSessionId,
    externalSessionPath: forked.externalSessionPath ?? null,
    title: session.title,
    customLabel: name,
    pinned: false,
    worktreeBranch: session.worktreeBranch ?? null,
    createdAt: now,
    lastActivityAt: now,
    approvalMode: session.approvalMode,
    permissionModes: session.permissionModes && { ...session.permissionModes },
    model: session.model ?? null,
    effort: session.effort ?? null,
    extraControlValues: { ...session.extraControlValues },
    contextUsage: at === turns.length - 1 ? (session.contextUsage ?? null) : null,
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
    lastReadTurnId: copies.at(-1)!.id,
    activeTurnId: null,
    queuedMessages: [],
    draft: emptyDraft(),
    forkedFrom: { sessionId, turnId: copies.at(-1)!.id },
  });
  sm.broadcast({ type: found ? 'session_updated' : 'session_created', session: saved });
  return saved;
}
