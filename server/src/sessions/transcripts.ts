// Finding a project's sessions in each harness and reading a conversation back from the harness's own files.
import crypto from 'node:crypto';
import {
  type HarnessId,
  harnessTraits,
  type Session,
  type SessionTranscriptResponse,
} from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import { turnForBrowser } from '../embedded-files.js';
import { StoreError } from '../store.js';
import { mergeImportedTurns } from '../transcript-merge.js';
import { agentsBoxAway, failedForAwayBox } from '../workspace/host.js';
import { emptyDraft, TRANSCRIPT_FAILED } from './helpers.js';
import { harnessLock, lockSession, openReadChats, unlockSession } from './locks.js';

const OUTSIDE = 'Active outside Sink — waiting for external turn to finish';

export async function refreshProjectSessions(
  sm: SessionManager,
  projectId: string,
): Promise<Session[]> {
  // Nothing can be looked at now; the screen asks again when the agents' box is back.
  if (agentsBoxAway()) return sm.store.listSessions(projectId);
  await sm.store.refreshProjectFolders([projectId]);
  const project = sm.store.getProject(projectId);
  if (!project || project.missing) {
    return sm.store.listSessions(projectId);
  }

  await Promise.allSettled(
    sm.harnessIds().map(async (harnessId) => {
      const connector = sm.connector(harnessId);
      try {
        const discovered = await connector.listSessions(project.path, {
          dataDir: sm.config.dataDir,
        });
        // SINK-61: Re-check that the project still exists after the async discovery call.
        if (!sm.store.getProject(project.id)) {
          return;
        }
        const seenExternalIds = new Set<string>();

        for (const ext of discovered) {
          if (!ext.externalSessionId) continue;
          if (!sm.store.getProject(project.id)) {
            return;
          }
          seenExternalIds.add(ext.externalSessionId);

          const existing = sm.store.findSessionByExternalId(
            project.id,
            harnessId,
            ext.externalSessionId,
          );
          if (ext.isSubagent) {
            if (existing && !existing.hiddenSubagent && !sm.activeTurns.has(existing.id)) {
              const session = sm.store.upsertSession({ ...existing, hiddenSubagent: true });
              sm.broadcast({ type: 'session_updated', session });
            }
            continue;
          }
          if (existing?.hiddenSubagent) continue;
          if (!existing && sm.chatsToDelete.has(harnessId, ext.externalSessionId)) continue;
          const now = new Date().toISOString();

          if (existing) {
            let dirty = false;
            if (
              ext.externalSessionPath &&
              existing.externalSessionPath !== ext.externalSessionPath
            ) {
              existing.externalSessionPath = ext.externalSessionPath;
              dirty = true;
            }
            if (
              ext.worktreeBranch !== undefined &&
              existing.worktreeBranch !== ext.worktreeBranch
            ) {
              existing.worktreeBranch = ext.worktreeBranch;
              dirty = true;
            }
            if (ext.title && !existing.customLabel && existing.title !== ext.title) {
              existing.title = ext.title;
              dirty = true;
            }
            // While Sink's own turn runs, the time is when that turn began (send.ts, turns.ts).
            if (
              ext.lastActivityAt &&
              !sm.activeTurns.has(existing.id) &&
              Date.parse(ext.lastActivityAt) > Date.parse(existing.lastActivityAt)
            ) {
              existing.lastActivityAt = ext.lastActivityAt;
              dirty = true;
            }
            const completedLocally =
              ext.activeExternalTurnId &&
              sm.store
                .getSessionTurns(existing.id)
                .some(
                  (turn) => turn.externalTurnId === ext.activeExternalTurnId && turn.completedAt,
                );
            const workingOutside = Boolean(
              ext.workingOutsideSink &&
              !existing.activeTurnId &&
              !sm.activeTurns.has(existing.id) &&
              !completedLocally,
            );
            if (existing.signs.workingOutside !== workingOutside) {
              existing.signs.workingOutside = workingOutside;
              dirty = true;
            }
            const lock = harnessLock(sm, harnessId);
            const lockChanged = workingOutside
              ? lockSession(existing, OUTSIDE)
              : lock
                ? lockSession(existing, lock, 'harness')
                : unlockSession(existing);
            if (lockChanged) dirty = true;

            if (dirty) {
              const saved = sm.store.upsertSession(existing);
              sm.broadcast({ type: 'session_updated', session: saved });
            }
          } else {
            const workingOutside = Boolean(ext.workingOutsideSink);
            const lock = harnessLock(sm, harnessId);

            const created: Session = {
              id: crypto.randomUUID(),
              projectId: project.id,
              harnessId,
              externalSessionId: ext.externalSessionId,
              externalSessionPath: ext.externalSessionPath ?? null,
              title: ext.title || `External ${connector.displayName} session`,
              customLabel: null,
              pinned: false,
              worktreeBranch: ext.worktreeBranch ?? null,
              createdAt: ext.createdAt || ext.lastActivityAt || now,
              lastActivityAt: ext.lastActivityAt || ext.createdAt || now,
              approvalMode: 'ask',
              model: ext.model ?? null,
              effort: null,
              extraControlValues: {},
              contextUsage: null,
              signs: {
                approval: false,
                approvalCount: 0,
                working: false,
                workingOutside,
                failed: false,
                newMessages: false,
                readOnly: false,
              },
              readOnly: false,
              readOnlyReason: null,
              createdOutsideSink: true,
              supportsDelete: Boolean(connector.deleteSession),
              lastReadTurnId: null,
              activeTurnId: null,
              queuedMessages: [],
              draft: emptyDraft(),
            };

            if (workingOutside) lockSession(created, OUTSIDE);
            else if (lock) lockSession(created, lock, 'harness');
            const saved = sm.store.upsertSession(created);
            sm.broadcast({ type: 'session_created', session: saved });
          }
        }

        // Never delete Sink copies if an external session disappeared or harness is disconnected;
        // if harness is disconnected, mark read-only.
        const lock = harnessLock(sm, harnessId);
        if (lock) sm.markProjectHarnessSessionsReadOnly(project.id, harnessId, lock, 'harness');
        else openReadChats(sm, project.id, harnessId);
      } catch (err) {
        // Nothing is known of the chats then, and the screen looks again once the box is back.
        if (failedForAwayBox(err)) return;
        const rawMsg = err instanceof Error ? err.message : String(err);
        const safeMsg = sm.store.redact(rawMsg);
        sm.store.recordError(`discover:${harnessId}`, safeMsg);
        // Failed refresh NEVER deletes Sink session copies — marks read-only instead
        sm.markProjectHarnessSessionsReadOnly(
          project.id,
          harnessId,
          `Could not refresh ${connector.displayName} sessions: ${safeMsg}`,
          'look',
        );
      }
    }),
  );

  return sm.store.listSessions(projectId);
}

export function markProjectHarnessSessionsReadOnly(
  sm: SessionManager,
  projectId: string,
  harnessId: HarnessId,
  reason: string,
  cause: Session['readOnlyCause'],
): void {
  const sessions = sm.store.listSessions(projectId);
  for (const session of sessions) {
    if (session.harnessId !== harnessId) continue;
    if (session.activeTurnId) continue;
    if (lockSession(session, reason, cause)) {
      const saved = sm.store.upsertSession(session);
      sm.broadcast({ type: 'session_updated', session: saved });
    }
  }
}

export async function getSessionTranscript(
  sm: SessionManager,
  sessionId: string,
): Promise<SessionTranscriptResponse> {
  let session = sm.store.getSession(sessionId);
  if (!session) {
    throw new StoreError('Session not found', 404);
  }

  let turns = sm.store.getSessionTurns(sessionId);
  const activeTurn = sm.activeTurns.get(sessionId);
  if (activeTurn) {
    const idx = turns.findIndex((t) => t.id === activeTurn.turnId);
    if (idx >= 0) {
      turns[idx] = activeTurn.turn;
    } else {
      turns = [...turns, activeTurn.turn];
    }
  }

  // If this session exists externally and we either have no cached Sink copy yet
  // or external activity is newer than our latest local turn (and no Sink turn is active),
  // load transcript from disk/SDK without spawning a live agent process.
  const latestLocalTs =
    turns.length > 0
      ? Math.max(...turns.map((t) => Date.parse(t.completedAt || t.startedAt) || 0))
      : 0;
  const externalNewer =
    Boolean(session.externalSessionId) &&
    !activeTurn &&
    (turns.length === 0 ||
      Date.parse(session.lastActivityAt) > latestLocalTs + 2000 ||
      (harnessTraits(session.harnessId).readsOwnTranscriptOnStart &&
        !sm.checkedNativeTranscripts.has(session.id)));

  // While the agents' box is away, Sink's own copy shows at once; the screen asks again when the box is back.
  const onlyCopy = turns.length > 0 && agentsBoxAway();
  if (externalNewer && session.externalSessionId && !onlyCopy) {
    const project = sm.store.getProject(session.projectId);
    if (project && !project.missing) {
      const connector = sm.connector(session.harnessId);
      try {
        const preImportTurnCount = turns.length;
        const preImportLatestTs = latestLocalTs;
        const loaded = await connector.loadSessionTranscript(
          project.path,
          session.externalSessionId,
          {
            dataDir: sm.config.dataDir,
            externalSessionPath: session.externalSessionPath,
          },
        );

        // SINK-60: Re-fetch fresh session & turns after awaiting native import;
        // NEVER overwrite turns or activeTurnId if a turn started or local turns changed in flight.
        const freshSession = sm.store.getSession(sessionId);
        if (!freshSession) {
          throw new StoreError('Session not found', 404);
        }
        const freshActiveTurn = sm.activeTurns.get(sessionId);
        let freshTurns = sm.store.getSessionTurns(sessionId);
        const freshLatestTs =
          freshTurns.length > 0
            ? Math.max(...freshTurns.map((t) => Date.parse(t.completedAt || t.startedAt) || 0))
            : 0;
        const localMovedAhead =
          Boolean(freshActiveTurn) ||
          Boolean(freshSession.activeTurnId) ||
          freshTurns.length > preImportTurnCount ||
          freshLatestTs > preImportLatestTs;

        if (localMovedAhead) {
          if (freshActiveTurn) {
            const idx = freshTurns.findIndex((t) => t.id === freshActiveTurn.turnId);
            if (idx >= 0) {
              freshTurns[idx] = freshActiveTurn.turn;
            } else {
              freshTurns = [...freshTurns, freshActiveTurn.turn];
            }
          }
          return { session: freshSession, turns: freshTurns.map(turnForBrowser) };
        }

        session = freshSession;
        if (loaded.turns.length > 0) {
          sm.checkedNativeTranscripts.add(session.id);
          const normalizedTurns = loaded.turns.map((t) => ({
            ...t,
            sessionId: session!.id,
            harnessId: session!.harnessId,
          }));
          const internalTurnIds = new Set(loaded.internalTurnIds ?? []);
          // By the turn's own id: one that ran in Sink has another, and stays (a command such as /compact).
          const visibleTurns = freshTurns.filter((turn) => !internalTurnIds.has(turn.id));
          turns = mergeImportedTurns(visibleTurns, normalizedTurns);
          sm.store.saveSessionTurns(session.id, turns);
        }
        let dirty = false;
        if (session.readOnlyReason?.startsWith(TRANSCRIPT_FAILED)) {
          dirty = unlockSession(session);
        }
        if (loaded.title && !session.customLabel && session.title !== loaded.title) {
          session.title = loaded.title;
          dirty = true;
        }
        if (loaded.model && !session.model) {
          session.model = loaded.model;
          dirty = true;
        }
        if (loaded.effort && !session.effort) {
          session.effort = loaded.effort;
          dirty = true;
        }
        if (loaded.contextUsage) {
          session.contextUsage = loaded.contextUsage;
          dirty = true;
        }
        if (loaded.workingOutsideSink !== undefined) {
          const currentlyWorkingOutside =
            loaded.workingOutsideSink && !sm.activeTurns.has(session.id);
          session.signs.workingOutside = currentlyWorkingOutside;
          if (currentlyWorkingOutside) {
            lockSession(session, OUTSIDE);
          } else if (session.readOnlyReason === OUTSIDE) {
            unlockSession(session);
          }
          dirty = true;
        }
        if (dirty) {
          session = sm.store.upsertSession(session);
          sm.broadcast({ type: 'session_updated', session });
        }
      } catch (err) {
        if (err instanceof StoreError && err.statusCode === 404) {
          throw err;
        }
        if (failedForAwayBox(err)) {
          // Its copy, if there is one. Without one there is nothing to show, and that is said, not remembered.
          if (sm.store.getSessionTurns(sessionId).length === 0)
            throw new StoreError(err instanceof Error ? err.message : String(err), 503);
          return { session, turns: turns.map(turnForBrowser) };
        }
        const safeMsg = sm.store.redact(err instanceof Error ? err.message : String(err));
        sm.store.recordError(`transcript:${session.harnessId}`, safeMsg);
        // Never delete existing Sink copy; mark read-only if we failed to load
        const freshSession = sm.store.getSession(sessionId);
        if (freshSession && !sm.activeTurns.has(sessionId) && turns.length === 0) {
          lockSession(freshSession, `${TRANSCRIPT_FAILED}: ${safeMsg}`);
          session = sm.store.upsertSession(freshSession);
          sm.broadcast({ type: 'session_updated', session });
        }
      }
    }
  }

  return {
    session,
    turns: turns.map((turn) => {
      const background = sm.background.get(turn.id)?.turn;
      return turnForBrowser(
        background
          ? { ...turn, agents: background.agents, liveRevision: background.liveRevision }
          : turn,
      );
    }),
  };
}
