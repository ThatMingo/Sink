// The session manager's side of the refusals that hold chats back (server/src/limit-holds.ts; GPT's fourth M3
// re-check, owner's decision of 2026-12-20: per chat, try and see). A chat's own refused reply goes in when the reply
// ends, and the chat gets its one answer again (`Session.limitHold`), which the queue, the Composer and the phone
// follow. The answer is worked out again whenever anything in it changes: a reply ending, a model switch, another
// login, a timer, a restart. News from a harness about its plan's limits is for the Usage Panel only.
import type { HarnessId, RateLimitInfo, Session } from '@sink/shared';
import { goesToSignIn, type ChatNow } from '../limit-holds.js';
import type { SessionManager } from '../session-manager.js';

function chatNow(sm: SessionManager, session: Session): ChatNow {
  return { session, generation: sm.reportedLimits.generation(session.harnessId) };
}

// Never worked out (undefined) counts as a change, so each chat is saved once with its answer.
const same = (a: Session['limitHold'], b: Session['limitHold']) =>
  a === b ||
  (!!a && !!b && a.until === b.until && a.limitName === b.limitName && a.guessed === b.guessed);

/** Works the chat's answer out again; saves and tells the screens when it changed. */
export function updateLimitHold(sm: SessionManager, sessionId: string): Session | null {
  const session = sm.store.getSession(sessionId);
  if (!session) return null;
  const answer = sm.limitHolds.answer(chatNow(sm, session));
  if (same(session.limitHold, answer)) return session;
  session.limitHold = answer;
  const saved = sm.store.upsertSession(session);
  sm.broadcast({ type: 'session_updated', session: saved });
  return saved;
}

/** Every chat the change may touch gets its answer again, and a waiting queue follows it. */
export function refreshLimitHolds(
  sm: SessionManager,
  which: { sessionId: string } | { harnessId: HarnessId } | 'all',
): void {
  const sessions =
    which === 'all'
      ? sm.store.listSessions()
      : 'sessionId' in which
        ? [sm.store.getSession(which.sessionId)].filter((s): s is Session => !!s)
        : sm.store.listSessions().filter((s) => s.harnessId === which.harnessId);
  // Chats that wait for a helper's answer follow it like a queue.
  const asked = new Set(
    sm.store.listSessions().map((s) => (s.helperOf?.owed ? s.helperOf.sessionId : null)),
  );
  for (const session of sessions) {
    updateLimitHold(sm, session.id);
    if (session.queuedMessages.length || asked.has(session.id)) sm.armQueueWait(session.id);
  }
}

/**
 * How a chat's reply ended, as far as limits go: `info` null or a warning means requests on `model` went through (that
 * chat's refusal of that model ends); anything else is a refusal of that chat, on that model, on that route and, for
 * the harness's sign-in, on the account (`generation`) the reply began on. Nothing else is held (owner, 2026-12-20).
 */
export function takeLimitNews(
  sm: SessionManager,
  news: {
    sessionId: string;
    harnessId: HarnessId;
    model: string | null;
    generation: number;
    info: Omit<RateLimitInfo, 'raw'> | null;
  },
): void {
  const { sessionId, generation, info } = news;
  const model = news.model ?? '';
  const session = sm.store.getSession(sessionId);
  if (!session) return;
  // A reply that began on an account signed out since says nothing about the one signed in now (GPT's fourth M3
  // re-check, high 4): neither its refusal nor its success is kept.
  if (goesToSignIn(model) && generation !== sm.reportedLimits.generation(news.harnessId)) return;
  if (!info || info.warning) {
    sm.limitHolds.wentThrough(sessionId, model, generation);
  } else {
    const resetsAt =
      info.resetsAt ??
      (info.retryAfterSeconds && info.retryAfterSeconds > 0
        ? new Date(Date.now() + info.retryAfterSeconds * 1000).toISOString()
        : null);
    const signIn = goesToSignIn(model);
    sm.limitHolds.refuse({
      sessionId,
      model,
      signIn,
      ...(signIn ? { generation } : {}),
      limitName: info.limitName ?? null,
      resetsAt,
      receivedAt: new Date().toISOString(),
    });
  }
  refreshLimitHolds(sm, { sessionId });
}
