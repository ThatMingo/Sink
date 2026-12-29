import type { Turn, WorkBlockItem } from '@sink/shared';

export function isActiveTurnStatus(status: Turn['status']): boolean {
  return status === 'starting' || status === 'running';
}

// A restart can end a turn at the last save, behind the words already on screen.
export function finishesActiveTurn(existing: Turn, incoming: Turn): boolean {
  return isActiveTurnStatus(existing.status) && !isActiveTurnStatus(incoming.status);
}

export function turnContentLength(turn: Turn): number {
  let len = (turn.preWorkText?.length ?? 0) + (turn.answerText?.length ?? 0);
  for (const w of turn.workItems ?? []) {
    if (w.type === 'thinking' || w.type === 'prose' || w.type === 'subagent_prose') {
      len += w.text?.length ?? 0;
    } else if (w.type === 'step') {
      len += 50 + (w.step.output?.length ?? 0) + (w.step.liveOutput?.length ?? 0);
    }
  }
  return len;
}

export function preserveThinkingTimestamps(existing: Turn, incoming: Turn): Turn {
  if (!existing.workItems?.length || !incoming.workItems?.length) {
    return incoming;
  }

  const existingThinkingById = new Map<string, Extract<WorkBlockItem, { type: 'thinking' }>>();
  const existingThinkingList: Array<Extract<WorkBlockItem, { type: 'thinking' }>> = [];
  for (const w of existing.workItems) {
    if (w.type === 'thinking') {
      existingThinkingById.set(w.id, w);
      existingThinkingList.push(w);
    }
  }
  if (existingThinkingList.length === 0) {
    return incoming;
  }

  let changed = false;
  let thinkingIdx = 0;
  const nextWorkItems = incoming.workItems.map((w) => {
    if (w.type !== 'thinking') return w;
    const prev =
      existingThinkingById.get(w.id) ??
      (existingThinkingList[thinkingIdx] &&
      (existingThinkingList[thinkingIdx].parentToolUseId ?? null) === (w.parentToolUseId ?? null)
        ? existingThinkingList[thinkingIdx]
        : undefined);
    thinkingIdx += 1;
    if (!prev) return w;

    const prevStartMs = Date.parse(prev.startedAt);
    const incStartMs = Date.parse(w.startedAt);
    let startedAt = w.startedAt;
    if (
      Number.isFinite(prevStartMs) &&
      (!Number.isFinite(incStartMs) || prevStartMs < incStartMs)
    ) {
      startedAt = prev.startedAt;
    }

    let durationMs = w.durationMs;
    if (!w.streaming && (durationMs === undefined || durationMs === null || durationMs <= 0)) {
      const startMs = Date.parse(startedAt);
      const endMs = w.completedAt ? Date.parse(w.completedAt) : NaN;
      if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
        durationMs = endMs - startMs;
      } else if (prev.durationMs !== undefined && prev.durationMs !== null && prev.durationMs > 0) {
        durationMs = prev.durationMs;
      }
    }

    if (startedAt !== w.startedAt || durationMs !== w.durationMs) {
      changed = true;
      return {
        ...w,
        startedAt,
        ...(durationMs !== undefined ? { durationMs } : {}),
      };
    }
    return w;
  });

  return changed ? { ...incoming, workItems: nextWorkItems } : incoming;
}

export function mergeSingleTurn(
  existing: Turn,
  incoming: Turn,
  preserveRicherActive: boolean,
): Turn {
  if (
    (existing.liveRevision ?? 0) > (incoming.liveRevision ?? 0) &&
    !finishesActiveTurn(existing, incoming)
  )
    return existing;
  const normalizedIncoming = preserveThinkingTimestamps(existing, incoming);

  if (!preserveRicherActive || (incoming.liveRevision ?? 0) > (existing.liveRevision ?? 0)) {
    return normalizedIncoming;
  }

  // SINK-63: Never let a stale running/starting snapshot overwrite an already-terminal turn!
  if (!isActiveTurnStatus(existing.status) && isActiveTurnStatus(normalizedIncoming.status)) {
    return existing;
  }

  if (!isActiveTurnStatus(normalizedIncoming.status)) {
    return normalizedIncoming;
  }
  const existingLen = turnContentLength(existing);
  const incomingLen = turnContentLength(normalizedIncoming);
  const existingWorkCount = existing.workItems?.length ?? 0;
  const incomingWorkCount = normalizedIncoming.workItems?.length ?? 0;
  const existingAhead =
    existingLen > incomingLen ||
    existingWorkCount > incomingWorkCount ||
    (existing.status === 'running' && normalizedIncoming.status === 'starting') ||
    (existing.coldStartNotice === null &&
      Boolean(normalizedIncoming.coldStartNotice) &&
      existingLen > 0);

  if (!existingAhead) {
    return normalizedIncoming;
  }

  return {
    ...normalizedIncoming,
    status: existing.status === 'running' ? 'running' : normalizedIncoming.status,
    coldStartNotice:
      existingLen > 0 || existingWorkCount > 0 || existing.status === 'running'
        ? null
        : (existing.coldStartNotice ?? normalizedIncoming.coldStartNotice ?? null),
    preWorkText: existing.preWorkText,
    workItems: existing.workItems,
    answerText: existing.answerText,
    plan: normalizedIncoming.plan ?? existing.plan,
    rateLimit: normalizedIncoming.rateLimit ?? existing.rateLimit,
    harnessEvents:
      (normalizedIncoming.harnessEvents?.length ?? 0) >= (existing.harnessEvents?.length ?? 0)
        ? normalizedIncoming.harnessEvents
        : existing.harnessEvents,
    modelUsed: normalizedIncoming.modelUsed ?? existing.modelUsed,
    effortUsed: normalizedIncoming.effortUsed ?? existing.effortUsed,
    externalTurnId: normalizedIncoming.externalTurnId ?? existing.externalTurnId,
  };
}

export function mergeTurnInList(
  turns: Turn[],
  incoming: Turn,
  preserveRicherActive = false,
): Turn[] {
  const idx = turns.findIndex((t) => t.id === incoming.id);
  if (idx === -1) {
    return [...turns, incoming];
  }
  const next = turns.slice();
  next[idx] = mergeSingleTurn(turns[idx], incoming, preserveRicherActive);
  return next;
}

/**
 * @param knownTurnIds the turns already shown when the snapshot was requested. A turn that appeared
 *   since can't be in the snapshot yet, so it stays.
 */
export function mergeTranscriptTurns(
  existingTurns: Turn[],
  snapshotTurns: Turn[],
  knownTurnIds?: ReadonlySet<string>,
): Turn[] {
  if (existingTurns.length === 0) {
    return snapshotTurns;
  }
  const existingById = new Map(existingTurns.map((t) => [t.id, t]));
  const seenIds = new Set<string>();
  const merged = snapshotTurns.map((snap) => {
    seenIds.add(snap.id);
    const existing = existingById.get(snap.id);
    return existing ? mergeSingleTurn(existing, snap, true) : snap;
  });
  for (const existing of existingTurns) {
    if (seenIds.has(existing.id)) continue;
    if (isActiveTurnStatus(existing.status) || (knownTurnIds && !knownTurnIds.has(existing.id))) {
      merged.push(existing);
    }
  }
  return merged;
}
