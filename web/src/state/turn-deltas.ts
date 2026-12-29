import type { ServerEvent, Turn, WorkBlockItem, StepItem } from '@sink/shared';
function closeStreamingWorkItems(
  items: WorkBlockItem[],
  opts: {
    closeTopThinking?: boolean;
    closeTopProse?: boolean;
    closeSubagentThinkingParentId?: string | null;
  },
): WorkBlockItem[] {
  let changed = false;
  const nowIso = new Date().toISOString();
  const next = items.map((w) => {
    if (opts.closeTopThinking && w.type === 'thinking' && w.streaming && !w.parentToolUseId) {
      changed = true;
      const completedAt = w.completedAt ?? nowIso;
      const startMs = Date.parse(w.startedAt);
      const endMs = Date.parse(completedAt);
      const durationMs =
        w.durationMs !== undefined && w.durationMs !== null && w.durationMs > 0
          ? w.durationMs
          : Number.isFinite(startMs) && Number.isFinite(endMs)
            ? Math.max(0, endMs - startMs)
            : undefined;
      return {
        ...w,
        streaming: false,
        completedAt,
        ...(durationMs !== undefined ? { durationMs } : {}),
      };
    }
    if (opts.closeTopProse && w.type === 'prose' && w.streaming) {
      changed = true;
      return {
        ...w,
        streaming: false,
      };
    }
    if (
      opts.closeSubagentThinkingParentId &&
      w.type === 'thinking' &&
      w.streaming &&
      w.parentToolUseId === opts.closeSubagentThinkingParentId
    ) {
      changed = true;
      const completedAt = w.completedAt ?? nowIso;
      const startMs = Date.parse(w.startedAt);
      const endMs = Date.parse(completedAt);
      const durationMs =
        w.durationMs !== undefined && w.durationMs !== null && w.durationMs > 0
          ? w.durationMs
          : Number.isFinite(startMs) && Number.isFinite(endMs)
            ? Math.max(0, endMs - startMs)
            : undefined;
      return {
        ...w,
        streaming: false,
        completedAt,
        ...(durationMs !== undefined ? { durationMs } : {}),
      };
    }
    return w;
  });
  return changed ? next : items;
}

export function applyTurnDelta(
  turns: Turn[],
  ev: Extract<ServerEvent, { type: 'turn_delta' }>,
): Turn[] {
  const idx = turns.findIndex((t) => t.id === ev.turnId);
  if (idx === -1) return turns;
  const turn = turns[idx];
  const next = turns.slice();
  const runningStatus: Turn['status'] = turn.status === 'starting' ? 'running' : turn.status;

  if (ev.target === 'pre_work') {
    const closedItems = closeStreamingWorkItems(turn.workItems, { closeTopThinking: true });
    next[idx] = {
      ...turn,
      status: runningStatus,
      coldStartNotice: null,
      preWorkText: turn.preWorkText + ev.delta,
      workItems: closedItems,
    };
    return next;
  }

  if (ev.target === 'answer') {
    const closedItems = closeStreamingWorkItems(turn.workItems, {
      closeTopThinking: true,
      closeTopProse: true,
    });
    next[idx] = {
      ...turn,
      status: runningStatus,
      coldStartNotice: null,
      workItems: closedItems,
      answerText: turn.answerText + ev.delta,
    };
    return next;
  }

  const items = turn.workItems.slice();

  if (ev.target === 'thinking') {
    const matchIdx = ev.itemId
      ? items.findIndex((w) => w.id === ev.itemId)
      : (() => {
          for (let i = items.length - 1; i >= 0; i -= 1) {
            const w = items[i];
            if (
              w.type === 'thinking' &&
              w.streaming &&
              (w.parentToolUseId ?? null) === (ev.parentToolUseId ?? null)
            ) {
              return i;
            }
          }
          return -1;
        })();

    if (matchIdx >= 0 && items[matchIdx].type === 'thinking') {
      const existing = items[matchIdx];
      items[matchIdx] = { ...existing, text: existing.text + ev.delta, streaming: true };
    } else {
      items.push({
        id: ev.itemId ?? `thinking-${Date.now()}-${items.length}`,
        type: 'thinking',
        text: ev.delta,
        streaming: true,
        startedAt: new Date().toISOString(),
        parentToolUseId: ev.parentToolUseId ?? null,
        subagentName: ev.subagentName ?? null,
        subagentId: ev.subagentId ?? null,
      });
    }
    next[idx] = {
      ...turn,
      status: runningStatus,
      coldStartNotice: null,
      workItems: items,
    };
    return next;
  }

  if (ev.target === 'prose') {
    const closedItems = closeStreamingWorkItems(items, { closeTopThinking: true });
    const nextItems = closedItems === items ? items : closedItems.slice();
    const matchIdx = ev.itemId
      ? nextItems.findIndex((w) => w.id === ev.itemId)
      : nextItems.length > 0 && nextItems[nextItems.length - 1].type === 'prose'
        ? nextItems.length - 1
        : -1;

    if (matchIdx >= 0 && nextItems[matchIdx].type === 'prose') {
      const existing = nextItems[matchIdx];
      nextItems[matchIdx] = { ...existing, text: existing.text + ev.delta, streaming: true };
    } else {
      nextItems.push({
        id: ev.itemId ?? `prose-${Date.now()}-${nextItems.length}`,
        type: 'prose',
        text: ev.delta,
        streaming: true,
        createdAt: new Date().toISOString(),
      });
    }
    next[idx] = {
      ...turn,
      status: runningStatus,
      coldStartNotice: null,
      workItems: nextItems,
    };
    return next;
  }

  if (ev.target === 'subagent_prose') {
    const closedItems = ev.parentToolUseId
      ? closeStreamingWorkItems(items, { closeSubagentThinkingParentId: ev.parentToolUseId })
      : items;
    const nextItems = closedItems === items ? items : closedItems.slice();
    const matchIdx = ev.itemId
      ? nextItems.findIndex((w) => w.id === ev.itemId)
      : (() => {
          for (let i = nextItems.length - 1; i >= 0; i -= 1) {
            const w = nextItems[i];
            if (
              w.type === 'subagent_prose' &&
              w.streaming &&
              (w.parentToolUseId ?? null) === (ev.parentToolUseId ?? null) &&
              w.subagentName === (ev.subagentName ?? 'Subagent')
            ) {
              return i;
            }
          }
          return -1;
        })();

    if (matchIdx >= 0 && nextItems[matchIdx].type === 'subagent_prose') {
      const existing = nextItems[matchIdx];
      nextItems[matchIdx] = { ...existing, text: existing.text + ev.delta, streaming: true };
    } else {
      nextItems.push({
        id: ev.itemId ?? `subprose-${Date.now()}-${nextItems.length}`,
        type: 'subagent_prose',
        text: ev.delta,
        streaming: true,
        parentToolUseId: ev.parentToolUseId ?? null,
        subagentName: ev.subagentName ?? 'Subagent',
        subagentId: ev.subagentId ?? null,
        createdAt: new Date().toISOString(),
      });
    }
    next[idx] = {
      ...turn,
      status: runningStatus,
      coldStartNotice: null,
      workItems: nextItems,
    };
    return next;
  }

  return turns;
}

export function upsertStepInTurns(turns: Turn[], turnId: string, step: StepItem): Turn[] {
  const idx = turns.findIndex((t) => t.id === turnId);
  if (idx === -1) return turns;
  const turn = turns[idx];
  const baseItems: WorkBlockItem[] = step.parentToolUseId
    ? closeStreamingWorkItems(turn.workItems, {
        closeSubagentThinkingParentId: step.parentToolUseId,
      })
    : closeStreamingWorkItems(turn.workItems, { closeTopThinking: true, closeTopProse: true });
  const items: WorkBlockItem[] = baseItems.slice();
  const stepIdx = items.findIndex(
    (w) =>
      w.type === 'step' &&
      (w.step.id === step.id || (step.toolCallId && w.step.toolCallId === step.toolCallId)),
  );
  if (stepIdx >= 0) {
    items[stepIdx] = { id: items[stepIdx].id, type: 'step', step };
  } else {
    items.push({ id: `step-${step.id}`, type: 'step', step });
  }
  const next = turns.slice();
  next[idx] = {
    ...turn,
    status: turn.status === 'starting' ? 'running' : turn.status,
    coldStartNotice: null,
    workItems: items,
  };
  return next;
}

export function appendStepOutputDelta(
  turns: Turn[],
  turnId: string,
  stepId: string,
  delta: string,
  liveLine?: string,
): Turn[] {
  const idx = turns.findIndex((t) => t.id === turnId);
  if (idx === -1) return turns;
  const turn = turns[idx];
  const items = turn.workItems.slice();
  const stepIdx = items.findIndex((w) => w.type === 'step' && w.step.id === stepId);
  if (stepIdx === -1) return turns;
  const item = items[stepIdx];
  if (item.type !== 'step') return turns;
  const updatedStep: StepItem = {
    ...item.step,
    output: (item.step.output ?? '') + delta,
    liveOutput: liveLine ?? item.step.liveOutput,
  };
  items[stepIdx] = { ...item, step: updatedStep };
  const next = turns.slice();
  next[idx] = {
    ...turn,
    status: turn.status === 'starting' ? 'running' : turn.status,
    coldStartNotice: null,
    workItems: items,
  };
  return next;
}
