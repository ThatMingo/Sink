// Changing, deleting and exporting a session, and the summaries of running work.
import {
  type DiagnosticsReport,
  type Project,
  type RunningHarnessProcess,
  type RunningWorkSummary,
  type Session,
  type UpdateSessionRequest,
  type WorkBlockStepItem,
  messageFrom,
} from '@sink/shared';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { isReleasedImage } from '../released.js';
import { workspaceBuild } from '../workspace/host.js';
import { stopAllBackground } from './background.js';
import { closeProgramsOfChats } from './harnesses.js';
import { TRANSCRIPT_FAILED } from './helpers.js';
import { refreshLimitHolds } from './limits.js';

export async function updateSession(
  sm: SessionManager,
  sessionId: string,
  req: UpdateSessionRequest,
): Promise<Session> {
  const initial = sm.store.getSession(sessionId);
  if (!initial) {
    throw new StoreError('Session not found', 404);
  }

  const connector = sm.connectors[initial.harnessId];

  // SINK-59: Run all async connector updates FIRST without holding a stale full-session snapshot,
  // then re-read the fresh session from store and merge ONLY the fields in `req` so intervening
  // queue, draft, or active-turn updates are never overwritten!
  let nextPermissionModes: Record<string, string> | undefined;
  let nextExtraControls: Record<string, string | boolean> | undefined;

  if (req.approvalMode === 'ask' || req.approvalMode === 'auto') {
    if (connector?.setApprovalMode) {
      try {
        await connector.setApprovalMode(sessionId, req.approvalMode);
      } catch (err) {
        throw new StoreError(
          err instanceof Error ? err.message : 'Failed to apply approval mode',
          400,
        );
      }
    }
  }
  if (req.permissionModes !== undefined) {
    const model = req.model !== undefined ? req.model : initial.model;
    sm.validateRequestedPermissionModes(initial.harnessId, req.permissionModes, model);
    nextPermissionModes = {
      ...(initial.permissionModes ?? {}),
      ...req.permissionModes,
    };
    if (connector?.setPermissionModes) {
      try {
        await connector.setPermissionModes(sessionId, nextPermissionModes, model);
      } catch (err) {
        throw new StoreError(
          err instanceof Error ? err.message : 'Failed to apply permission mode',
          400,
        );
      }
    }
  }
  if (req.model !== undefined) {
    if (req.model && connector?.setModel) {
      // SINK-18: A refused switch is told to the user, and the shown model stays what it was.
      try {
        await connector.setModel(sessionId, req.model);
      } catch (err) {
        throw new StoreError(
          sm.store.redact(err instanceof Error ? err.message : 'Failed to switch the model'),
          400,
        );
      }
    }
  }
  if (req.effort !== undefined) {
    if (req.effort && connector?.setEffort) {
      try {
        await connector.setEffort(sessionId, req.effort);
      } catch (err) {
        throw new StoreError(
          sm.store.redact(err instanceof Error ? err.message : 'Failed to switch the effort'),
          400,
        );
      }
    }
  }
  if (req.extraControlValues !== undefined) {
    nextExtraControls = {
      ...(initial.extraControlValues ?? {}),
      ...req.extraControlValues,
    };
    if (connector?.setExtraControls) {
      try {
        await connector.setExtraControls(sessionId, nextExtraControls);
      } catch (err) {
        throw new StoreError(
          err instanceof Error ? err.message : 'Failed to apply harness control setting',
          400,
        );
      }
    }
  }

  // Re-read the latest persisted session after all awaits so concurrent draft/queue writes survive!
  const session = sm.store.getSession(sessionId);
  if (!session) {
    throw new StoreError('Session not found', 404);
  }

  if (req.customLabel !== undefined) {
    const trimmed = typeof req.customLabel === 'string' ? req.customLabel.trim() : '';
    session.customLabel = trimmed || null;
  }
  if (typeof req.pinned === 'boolean') {
    session.pinned = req.pinned;
  }
  if (req.approvalMode === 'ask' || req.approvalMode === 'auto') {
    session.approvalMode = req.approvalMode;
  }
  if (req.permissionModes !== undefined) {
    session.permissionModes = {
      ...(session.permissionModes ?? {}),
      ...req.permissionModes,
    };
    sm.syncLegacyApprovalModeFromPermissionModes(session);
  }
  const before = session.model;
  if (req.model !== undefined) {
    session.model = req.model;
  }
  if (req.effort !== undefined) {
    session.effort = req.effort;
  }
  if (req.extraControlValues !== undefined) {
    session.extraControlValues = {
      ...(session.extraControlValues ?? {}),
      ...req.extraControlValues,
    };
  }
  if (req.lastReadTurnId !== undefined) {
    session.lastReadTurnId = req.lastReadTurnId;
    session.signs.newMessages = false;
    if (!session.activeTurnId) {
      session.signs.failed = false;
    }
  }
  if (typeof req.scrollTop === 'number' && Number.isFinite(req.scrollTop)) {
    session.scrollTop = Math.max(0, req.scrollTop);
  }

  const modelChanged = req.model !== undefined && req.model !== before;
  const updated = sm.store.saveSessionEdit(session);
  sm.broadcast({ type: 'session_updated', session: updated });
  // Which limits cover the chat depends on its model: the answer, and a waiting queue, follow a switch at once (GPT's
  // third M3 re-check: a queue stayed behind after a switch to a model no limit holds).
  if (modelChanged) {
    refreshLimitHolds(sm, { sessionId });
    return sm.store.getSession(sessionId) ?? updated;
  }
  return updated;
}

/** Remove from Sink. The harness programs of the project's chats end with it; the harness keeps the chats. */
export async function removeProject(
  sm: SessionManager,
  projectId: string,
  deleteSinkData: boolean,
): Promise<Project[]> {
  if (sm.hasActiveWorkInProject(projectId))
    throw new StoreError('Cannot remove a project while an agent is actively working in it', 409);
  const chats = new Set(sm.store.listSessions(projectId).map((s) => s.id));
  // First the project: from now on no message can start another program in it.
  const projects = sm.store.removeProject(projectId, deleteSinkData);
  sm.broadcast({ type: 'projects_updated', projects });
  await closeProgramsOfChats(sm, chats);
  return projects;
}

export async function deleteSession(sm: SessionManager, sessionId: string): Promise<void> {
  const session = sm.store.getSession(sessionId);
  if (!session) {
    throw new StoreError('Session not found', 404);
  }
  sm.helperChats.deleting.add(sessionId);
  try {
    await stopAndDelete(sm, session);
  } finally {
    sm.helperChats.deleting.delete(sessionId);
    sm.helperChats.changed(sessionId);
  }
}

async function stopAndDelete(sm: SessionManager, session: Session): Promise<void> {
  const sessionId = session.id;
  await sm.interruptSession(sessionId);
  // An owner's own chat can have background agents left after Stop: they end with the chat.
  await stopAllBackground(
    sm,
    sm.background.all().filter((state) => state.sessionId === sessionId),
  );
  // Helpers can still work after this chat's own reply ended: nobody would read their answers now.
  await sm.helperChats.stopHelpersOf(sessionId);
  sm.cancelApprovalsForTurn(sessionId);

  const rlTimer = sm.rateLimitTimers.get(sessionId);
  if (rlTimer) {
    clearTimeout(rlTimer);
    sm.rateLimitTimers.delete(sessionId);
  }

  // Before its files go: a program still on could write them again, and nobody would use it any more.
  await closeProgramsOfChats(sm, new Set([sessionId]));

  const project = sm.store.getProject(session.projectId);
  const connector = sm.connectors[session.harnessId];
  if (project && session.externalSessionId && connector?.deleteSession) {
    try {
      await connector.deleteSession(project.path, session.externalSessionId, {
        dataDir: sm.config.dataDir,
        externalSessionPath: session.externalSessionPath,
      });
    } catch (err) {
      const safeMsg = sm.store.redact(err instanceof Error ? err.message : String(err));
      sm.store.recordError(`delete:${session.harnessId}`, safeMsg);
      // SINK-20: The harness still has the session, so Sink keeps it too and says why.
      throw new StoreError(
        `${connector.displayName} could not delete the session: ${safeMsg}`,
        502,
      );
    }
  }

  const older = sm.store.listSessions().filter((s) => s.olderVersionOf === sessionId);
  const freed = sm.store.deleteSession(sessionId);
  for (const { id } of older)
    sm.broadcast({ type: 'session_updated', session: sm.store.getSession(id)! });
  sm.limitHolds.forget(sessionId);
  // Its helper chats that stay are chats like any other now, and may ask others themselves. A program gets those tools
  // only when it starts, so the running ones serve no further message (as after a change in Settings).
  for (const helper of freed) sm.broadcast({ type: 'session_updated', session: helper });
  for (const id of new Set(freed.map((h) => h.harnessId))) sm.connectors[id]?.retireProcesses?.();
  sm.broadcast({
    type: 'session_deleted',
    sessionId,
    projectId: session.projectId,
  });
}

/**
 * Deletes a chat and the helper chats its agent asked for (the owner chose that in the question). One whose harness
 * can't delete chats stays, as everywhere. When one can't be deleted now, the chat itself stays too: the owner sees
 * why, and what is left still stands under it.
 */
export async function deleteSessionWithHelpers(
  sm: SessionManager,
  sessionId: string,
): Promise<void> {
  const session = sm.store.getSession(sessionId);
  if (!session) {
    throw new StoreError('Session not found', 404);
  }
  // First the one who asks: a chat that still works could ask for another helper meanwhile.
  await sm.interruptSession(sessionId);
  // Also asks still on their way, which the list below doesn't have yet.
  await sm.helperChats.stopHelpersOf(sessionId);
  const helpers = sm.store
    .listSessions(session.projectId)
    .filter(
      (s) => s.helperOf?.sessionId === sessionId && sm.connectors[s.harnessId]?.deleteSession,
    );
  for (const helper of helpers) {
    // Gone already when the owner deleted it on another device just now.
    if (sm.store.getSession(helper.id)) await deleteSession(sm, helper.id);
  }
  await deleteSession(sm, sessionId);
}

export async function exportSessionMarkdown(
  sm: SessionManager,
  sessionId: string,
): Promise<{ filename: string; markdown: string }> {
  // SINK-62: A session that was never opened in Sink is read from its harness first.
  const { session, turns } = await sm.getSessionTranscript(sessionId);
  if (turns.length === 0 && session.readOnlyReason?.startsWith(TRANSCRIPT_FAILED)) {
    throw new StoreError(session.readOnlyReason, 502);
  }
  const project = sm.store.getProject(session.projectId);
  const title = session.customLabel || session.title || 'Session';
  const harnessName = sm.harnessName(session.harnessId);

  const lines: string[] = [
    `# ${title}`,
    '',
    `- **Project:** ${project?.name ?? 'Unknown'}`,
    `- **Harness:** ${harnessName}`,
    `- **Created:** ${session.createdAt}`,
    `- **Exported:** ${new Date().toISOString()}`,
    '',
    '---',
    '',
  ];

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    // The owner's words and an agent's task stay apart, also in a chat where both wrote.
    lines.push(`## Turn ${i + 1} — ${messageFrom(turn.userMessage) ?? 'User'}`);
    lines.push('');
    if (turn.userMessage.text) {
      lines.push(turn.userMessage.text);
      lines.push('');
    }
    if (turn.userMessage.attachments.length > 0) {
      lines.push(
        `**Attachments:** ${turn.userMessage.attachments.map((a) => `\`${a.name}\``).join(', ')}`,
      );
      lines.push('');
    }

    lines.push(`## Turn ${i + 1} — ${harnessName}`);
    lines.push('');

    if (turn.preWorkText) {
      lines.push(turn.preWorkText);
      lines.push('');
    }

    const steps = turn.workItems.filter((w): w is WorkBlockStepItem => w.type === 'step');
    const hasTextItems = turn.workItems.some(
      (w) => w.type === 'steer' || (w.type === 'prose' && w.text.trim()),
    );
    if (steps.length > 0 || hasTextItems) {
      if (steps.length > 0) {
        lines.push('<details>');
        lines.push(
          `<summary>Work (${steps.length} step${steps.length === 1 ? '' : 's'})</summary>`,
        );
        lines.push('');
      }
      for (const item of turn.workItems) {
        if (item.type === 'step') {
          const s = item.step;
          const target = s.target ? ` \`${s.target}\`` : '';
          const status = s.status !== 'completed' ? ` (${s.status})` : '';
          lines.push(`- **${s.verb}**${target}${status}`);
          if (s.error) {
            lines.push(`  - Error: ${s.error}`);
          }
        } else if (item.type === 'prose' && item.text.trim()) {
          lines.push('');
          lines.push(item.text.trim());
          lines.push('');
        } else if (item.type === 'steer') {
          lines.push('');
          lines.push('**User (steered):**');
          lines.push('');
          if (item.text) {
            lines.push(item.text);
            lines.push('');
          }
          if (item.attachments.length > 0) {
            lines.push(
              `**Attachments:** ${item.attachments.map((a) => `\`${a.name}\``).join(', ')}`,
            );
            lines.push('');
          }
        }
      }
      if (steps.length > 0) {
        lines.push('');
        lines.push('</details>');
        lines.push('');
      }
    }

    if (turn.answerText) {
      lines.push(turn.answerText);
      lines.push('');
    }

    if (turn.error) {
      lines.push(`> **Error:** ${turn.error}`);
      lines.push('');
    }

    lines.push('---');
    lines.push('');
  }

  const slug =
    title
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .slice(0, 60)
      .replace(/^-+|-+$/g, '') || 'sink-session';

  return {
    filename: `${slug}.md`,
    markdown: lines.join('\n'),
  };
}

export function getRunningWorkSummary(sm: SessionManager): RunningWorkSummary {
  const projects = new Map(sm.store.listProjects().map((p) => [p.id, p]));
  const activeTurns = Array.from(sm.activeTurns.values()).map((active) => {
    const session = sm.store.getSession(active.sessionId);
    const project = projects.get(active.projectId);
    return {
      sessionId: active.sessionId,
      sessionTitle: session?.customLabel || session?.title || 'Session',
      projectId: active.projectId,
      projectName: project?.name ?? 'Project',
      harnessId: active.harnessId,
      startedAt: active.startedAt,
    };
  });

  const runningProcesses: RunningHarnessProcess[] = [];
  for (const id of sm.harnessIds()) {
    runningProcesses.push(...sm.enrichRunningProcesses(sm.connector(id).listRunningProcesses()));
  }

  return {
    activeTurns,
    runningProcesses,
    pendingApprovalCount: sm.listPendingApprovals().length,
  };
}

export async function stopAllRunningWork(sm: SessionManager): Promise<RunningWorkSummary> {
  // 1. Interrupt all active turns, and what replies that ended still do
  const activeSessionIds = new Set([
    ...sm.activeTurns.keys(),
    ...sm.background.all().map((s) => s.sessionId),
  ]);
  await Promise.allSettled([...activeSessionIds].map((id) => sm.interruptSession(id)));

  // 2. Cancel all remaining pending approvals
  for (const entry of Array.from(sm.pendingApprovals.values())) {
    sm.cancelApprovalsForTurn(entry.request.sessionId);
  }

  // 3. Clear rate-limit timers
  for (const timer of sm.rateLimitTimers.values()) {
    clearTimeout(timer);
  }
  sm.rateLimitTimers.clear();

  // 4. Close all running harness processes cleanly across all 3 connectors
  await Promise.allSettled(sm.harnessIds().map((id) => sm.connector(id).closeAllProcesses()));

  sm.broadcast({
    type: 'harness_status_updated',
    harnesses: sm.getHarnessStatuses(),
  });

  return sm.getRunningWorkSummary();
}

export function getCompactingSessions(
  sm: SessionManager,
): Array<{ sessionId: string; name: string; model: string | null }> {
  const out: Array<{ sessionId: string; name: string; model: string | null }> = [];
  for (const sessionId of sm.compactingSessions) {
    const session = sm.store.getSession(sessionId);
    if (!session) continue;
    out.push({
      sessionId,
      name: session.customLabel?.trim() || session.title,
      model: session.model ?? null,
    });
  }
  return out;
}

export function getDiagnosticsReport(sm: SessionManager): DiagnosticsReport {
  const harnesses = sm.getHarnessStatuses();

  return {
    generatedAt: new Date().toISOString(),
    sinkVersion: sm.config.sinkVersion,
    released: isReleasedImage(process.env.SINK_IMAGE_NAME, sm.config.sinkVersion),
    build: process.env.SINK_BUILD || null,
    workspaceBuild: workspaceBuild(),
    nodeVersion: process.version,
    platform: `${process.platform} ${process.arch}`,
    harnesses: harnesses.map((h) => ({
      id: h.id,
      displayName: h.displayName,
      installed: h.installed,
      version: h.version,
      connectionState: h.connectionState,
      disconnectReason: h.disconnectReason,
      runningProcessCount: h.runningProcesses.length,
    })),
    recentErrors: sm.store.getRecentErrors(),
  };
}
