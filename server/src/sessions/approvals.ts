// Approval requests: asking the screens, answering, and cancelling them when a turn ends.
import crypto from 'node:crypto';
import {
  type ApprovalRequest,
  type ApprovalResolution,
  findFormProblem,
  type ResolveApprovalRequest,
} from '@sink/shared';
import type { ConnectorApprovalRequest } from '../connectors/types.js';
import type { SessionManager } from '../session-manager.js';
import type { ActiveTurnState, PendingApprovalEntry } from './helpers.js';

export function handleApprovalRequest(
  sm: SessionManager,
  state: ActiveTurnState,
  req: ConnectorApprovalRequest,
): Promise<ApprovalResolution> {
  // A subagent that is being stopped gets no more answers from the owner.
  if (state.stopped)
    return Promise.resolve({
      approvalId: req.id ?? crypto.randomUUID(),
      optionId: req.options.find((o) => o.role === 'deny')?.id ?? '__cancelled__',
      cancelled: true,
      resolvedAt: new Date().toISOString(),
    });
  const session = sm.store.getSession(state.sessionId);
  const project = session ? sm.store.getProject(session.projectId) : null;

  const approvalId = req.id && !sm.pendingApprovals.has(req.id) ? req.id : crypto.randomUUID();

  // NEVER synthesize agentReason — strictly preserve what the harness supplied
  const approval: ApprovalRequest = {
    id: approvalId,
    harnessId: state.harnessId,
    projectId: state.projectId,
    projectName: project?.name ?? 'Project',
    sessionId: state.sessionId,
    sessionTitle: session?.customLabel || session?.title || 'Session',
    turnId: state.turnId,
    toolCallId: req.toolCallId,
    kind: req.kind,
    title: req.title,
    agentReason: req.agentReason ?? null,
    command: req.command ?? null,
    cwd: req.cwd ?? null,
    toolName: req.toolName ?? null,
    toolInput: req.toolInput,
    diffs: req.diffs ?? null,
    detail: req.detail ?? null,
    blockedWarning: req.blockedWarning ?? null,
    scopePreview: req.scopePreview ?? null,
    options: req.options,
    inputSpec: req.inputSpec ?? null,
    form: req.form ?? null,
    ...(req.agentQuestions?.length ? { agentQuestions: req.agentQuestions } : {}),
    isFreeformQuestion: req.isFreeformQuestion,
    createdAt: new Date().toISOString(),
    expiresAt: null,
    status: 'pending',
    raw: req.raw,
  };

  if (state.turn.coldStartNotice) {
    state.turn.coldStartNotice = null;
    sm.broadcast({ type: 'turn_updated', sessionId: state.sessionId, turn: state.turn });
    sm.scheduleTurnPersist(state, false);
  }

  return openApproval(sm, approval);
}

/** Shows an approval on every screen and waits for its answer. */
export function openApproval(
  sm: SessionManager,
  approval: ApprovalRequest,
): Promise<ApprovalResolution> {
  return new Promise<ApprovalResolution>((resolve) => {
    sm.pendingApprovals.set(approval.id, {
      request: approval,
      resolve,
      resolved: false,
    });

    sm.syncSessionApprovalSigns(approval.sessionId);
    // The page makes its one notice from this too, by the owner's notification settings.
    sm.broadcast({ type: 'approval_requested', approval });
    // The agent that asked for this work may know the answer.
    if (approval.agentQuestions) sm.helperChats.changed(approval.sessionId);
  });
}

export function syncSessionApprovalSigns(sm: SessionManager, sessionId: string): void {
  const session = sm.store.getSession(sessionId);
  if (!session) return;

  let count = 0;
  for (const entry of sm.pendingApprovals.values()) {
    if (!entry.resolved && entry.request.sessionId === sessionId) {
      count++;
    }
  }

  if (session.signs.approvalCount !== count || session.signs.approval !== count > 0) {
    session.signs.approvalCount = count;
    session.signs.approval = count > 0;
    const updated = sm.store.upsertSession(session);
    sm.broadcast({ type: 'session_updated', session: updated });
  }
}

export function resolveApproval(
  sm: SessionManager,
  approvalId: string,
  req: ResolveApprovalRequest,
  resolvedBy: string,
): { ok: true; resolution: ApprovalResolution } | { ok: false; statusCode: number; error: string } {
  const entry = sm.pendingApprovals.get(approvalId);
  if (!entry) {
    return {
      ok: false,
      statusCode: 404,
      error: 'Approval request not found or already resolved',
    };
  }

  // First-answer-wins across tabs
  if (entry.resolved) {
    return {
      ok: false,
      statusCode: 409,
      error: 'Approval was already answered in another tab',
    };
  }

  // SINK-08: Validate optionId, inputValue, and reject arbitrary updatedInput BEFORE removing pending approval.
  if (typeof req.optionId !== 'string' || !req.optionId) {
    return {
      ok: false,
      statusCode: 400,
      error: 'optionId is required',
    };
  }
  const matchedOption = entry.request.options.find((o) => o.id === req.optionId);
  if (!matchedOption) {
    return {
      ok: false,
      statusCode: 400,
      error: `Invalid approval optionId: ${req.optionId}`,
    };
  }
  if (req.inputValue !== undefined && typeof req.inputValue !== 'string') {
    return {
      ok: false,
      statusCode: 400,
      error: 'inputValue must be a string',
    };
  }
  // SINK-25/29: Only real answers are sent on; none is ever made up here.
  if (matchedOption.submitsInput && !req.inputValue?.trim()) {
    return { ok: false, statusCode: 400, error: 'Type an answer first' };
  }
  if (matchedOption.submitsForm) {
    const problem = findFormProblem(entry.request.form ?? [], req.formAnswers);
    if (problem) return { ok: false, statusCode: 400, error: problem };
  } else if (req.formAnswers !== undefined) {
    return { ok: false, statusCode: 400, error: 'formAnswers are not part of this answer' };
  }
  if (req.updatedInput !== undefined) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Modifying tool input via updatedInput is not permitted',
    };
  }

  entry.resolved = true;
  sm.pendingApprovals.delete(approvalId);

  const resolution: ApprovalResolution = {
    approvalId,
    optionId: req.optionId,
    inputValue: req.inputValue,
    ...(req.formAnswers ? { formAnswers: req.formAnswers } : {}),
    resolvedAt: new Date().toISOString(),
    resolvedBy,
  };
  // SINK-29: What the user typed goes only to the harness, never to other tabs or back.
  const publicResolution: ApprovalResolution = {
    approvalId,
    optionId: req.optionId,
    resolvedAt: resolution.resolvedAt,
    resolvedBy,
  };

  sm.syncSessionApprovalSigns(entry.request.sessionId);
  sm.broadcast({
    type: 'approval_resolved',
    approvalId,
    sessionId: entry.request.sessionId,
    status: 'resolved',
    resolution: publicResolution,
  });

  entry.resolve(resolution);
  return { ok: true, resolution: publicResolution };
}

export function cancelApprovalsForTurn(
  sm: SessionManager,
  sessionId: string,
  turnId?: string,
): void {
  const toCancel: PendingApprovalEntry[] = [];
  for (const entry of sm.pendingApprovals.values()) {
    if (entry.request.sessionId === sessionId && (!turnId || entry.request.turnId === turnId)) {
      toCancel.push(entry);
    }
  }

  for (const entry of toCancel) cancelEntry(sm, entry);

  if (toCancel.length > 0) {
    sm.syncSessionApprovalSigns(sessionId);
  }
}

/** Takes one approval off the screens: its question is settled another way. */
export function cancelApproval(sm: SessionManager, approvalId: string): void {
  const entry = sm.pendingApprovals.get(approvalId);
  if (!entry) return;
  cancelEntry(sm, entry);
  sm.syncSessionApprovalSigns(entry.request.sessionId);
}

function cancelEntry(sm: SessionManager, entry: PendingApprovalEntry): void {
  if (entry.resolved) return;
  entry.resolved = true;
  sm.pendingApprovals.delete(entry.request.id);

  // SINK-05: Never guess by picking the last option — only use an explicit deny option
  // if present, and ALWAYS mark `cancelled: true` so every connector declines/cancels cleanly.
  const denyOption = entry.request.options.find((o) => o.role === 'deny');

  const resolution: ApprovalResolution = {
    approvalId: entry.request.id,
    optionId: denyOption?.id ?? '__cancelled__',
    cancelled: true,
    resolvedAt: new Date().toISOString(),
  };

  sm.broadcast({
    type: 'approval_resolved',
    approvalId: entry.request.id,
    sessionId: entry.request.sessionId,
    status: 'cancelled',
    resolution,
  });

  entry.resolve(resolution);
}
