import type { HarnessStateEvent, Turn } from '@sink/shared';

function taskIdOf(event: HarnessStateEvent): string | null {
  const raw = event.raw as { task_id?: unknown } | undefined;
  return raw && typeof raw.task_id === 'string' && raw.task_id ? raw.task_id : null;
}

function taskDescription(event: HarnessStateEvent): string {
  const raw = event.raw as { description?: unknown } | undefined;
  if (raw && typeof raw.description === 'string' && raw.description.trim())
    return raw.description.trim();
  return event.label.replace(/^Subagent started:?\s*/, '').trim();
}

/**
 * The harness notices shown under a reply: not the ones already in its Work block, and never a
 * harness's passing state ("requesting"), which would pile up under the reply as a line each.
 * A subagent gets one line: "Subagent started: X" becomes "Subagent completed: X" in place.
 */
export function noticesAfterReply(turn: Turn): HarnessStateEvent[] {
  const events = (turn.harnessEvents ?? []).filter(
    (event) =>
      event.type !== 'status' &&
      !turn.workItems.some((item) => item.type === 'prose' && item.harnessEvent?.id === event.id),
  );

  const ended = new Map<string, HarnessStateEvent>();
  for (const event of events) {
    const id = event.type === 'task_notification' ? taskIdOf(event) : null;
    if (id) ended.set(id, event);
  }
  const started = new Set<string>();
  for (const event of events) {
    const id = event.type === 'task_started' ? taskIdOf(event) : null;
    if (id && ended.has(id)) started.add(id);
  }

  const out: HarnessStateEvent[] = [];
  for (const event of events) {
    const id = taskIdOf(event);
    if (event.type === 'task_started' && id && ended.has(id)) {
      const end = ended.get(id)!;
      const description = taskDescription(event);
      const detail = end.detail?.trim();
      out.push({
        ...end,
        id: event.id,
        label: description ? `${end.label}: ${description}` : end.label,
        detail: detail && detail !== description ? detail : undefined,
      });
    } else if (event.type === 'task_notification' && id && started.has(id)) {
      continue;
    } else {
      out.push(event);
    }
  }
  return out;
}
