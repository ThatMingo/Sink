import {
  modelDisplayName,
  modelProviderLabel,
  type Provider,
  type Turn,
  type WorkBlockItem,
  type WorkBlockProseItem,
  type WorkBlockSteerItem,
} from '@sink/shared';

/** One stretch of a reply: its Work, then the message that ended it (none for the last stretch). */
export interface ReplyPart {
  workItems: WorkBlockItem[];
  /** What came after this Work: a message of the agent's, or one the user sent with Steer. */
  end: WorkBlockProseItem | WorkBlockSteerItem | null;
  startedAt: string;
  /** When the stretch ended; null for the last one, and where only its own items can say it. */
  endedAt: string | null;
}

function parentOf(item: WorkBlockItem): string | null {
  if (item.type === 'step') return item.step.parentToolUseId ?? null;
  if (item.type === 'thinking' || item.type === 'subagent_prose')
    return item.parentToolUseId ?? null;
  return null;
}

/** What the user steered in while the agent was still writing `turn.answerText`: it stands after that message. */
export function steersAfterMessage(turn: Turn): WorkBlockSteerItem[] {
  if (!turn.answerText) return [];
  return turn.workItems.filter(
    (item): item is WorkBlockSteerItem => item.type === 'steer' && Boolean(item.duringMessage),
  );
}

/**
 * A reply in the order it happened (CHAT.md, issue #155): Work, message, Work, message, …, then the answer.
 * Only thinking, steps and the harness's own notices are Work. Everything the agent writes to the user, and every
 * message the user steers in, stands between two stretches of Work and never folds.
 * A subagent's work stays in the part of the step that started it, even when it arrives after a message,
 * so it still folds under that step.
 */
export function splitAtMessages(turn: Turn): ReplyPart[] {
  const parts: ReplyPart[] = [
    { workItems: [], end: null, startedAt: turn.startedAt, endedAt: null },
  ];
  const partOfStep = new Map<string, ReplyPart>();
  for (const item of turn.workItems) {
    if (item.type === 'steer' && item.duringMessage && turn.answerText) continue;
    const current = parts[parts.length - 1];
    if (item.type === 'steer' || (item.type === 'prose' && !item.harnessEvent)) {
      current.end = item;
      current.endedAt = item.type === 'prose' ? (item.replyEndedAt ?? null) : null;
      parts.push({ workItems: [], end: null, startedAt: item.createdAt, endedAt: null });
      continue;
    }
    const parent = parentOf(item);
    const home = (parent && partOfStep.get(parent)) || current;
    home.workItems.push(item);
    if (item.type === 'step' && !item.step.parentToolUseId) {
      partOfStep.set(item.step.id, home);
      if (item.step.toolCallId) partOfStep.set(item.step.toolCallId, home);
    }
  }
  return parts;
}

/** The main agent is still busy with something in this Work: a step that runs on after a steered message. */
function hasRunningWork(part: ReplyPart): boolean {
  return part.workItems.some(
    (item) =>
      !parentOf(item) &&
      ((item.type === 'step' && item.step.status === 'running') ||
        (item.type === 'thinking' && item.streaming)),
  );
}

/** When the last thing in this Work ended, in ms; null when nothing says so. */
function lastEnd(part: ReplyPart): number | null {
  let end: number | null = null;
  for (const item of part.workItems) {
    const at =
      item.type === 'step'
        ? item.step.completedAt
        : item.type === 'thinking'
          ? item.completedAt
          : item.createdAt;
    const ms = Date.parse(at ?? '');
    if (Number.isFinite(ms) && (end === null || ms > end)) end = ms;
  }
  return end;
}

/** What the time beside "what it does now" counts from: the turn's start, or when the agent last started again by itself. */
export function workingSince(turn: Turn, parts: ReplyPart[]): string {
  return parts.findLast((_, i) => i > 0 && parts[i - 1].endedAt)?.startedAt ?? turn.startedAt;
}

/**
 * The turn as each part's Work block sees it. While the turn works, the newest stretch is the one that works, unless
 * the agent is writing its message after it. A finished stretch has its own time; the whole turn's is under the reply.
 */
export function partTurns(turn: Turn, parts: ReplyPart[]): Turn[] {
  const working = turn.status === 'starting' || turn.status === 'running';
  const lastIndex = parts.length - 1;
  // A saved chat of Codex's own gives every item the turn's start: no stretch's own time is known there.
  const timesKnown = parts.every(
    (part, i) => i === 0 || Date.parse(part.startedAt) > Date.parse(turn.startedAt),
  );
  // Each background agent belongs to the Work of the step that started it.
  const homes = new Map<string, number>();
  parts.forEach((part, i) => {
    for (const item of part.workItems) {
      if (item.type !== 'step') continue;
      homes.set(item.step.id, i);
      if (item.step.toolCallId) homes.set(item.step.toolCallId, i);
    }
  });
  const runStart = workingSince(turn, parts);

  return parts.map((part, i) => {
    const agents = (turn.agents ?? []).filter(
      (agent) => (homes.get(agent.toolUseId ?? '') ?? lastIndex) === i,
    );
    const base = { ...turn, workItems: part.workItems, agents, durationMs: null };
    if (working && ((i === lastIndex && !turn.answerText) || hasRunningWork(part)))
      return { ...base, startedAt: runStart, completedAt: null };
    const end = part.endedAt ? Date.parse(part.endedAt) : lastEnd(part);
    const took = end === null ? null : end - Date.parse(part.startedAt);
    const known = timesKnown && took !== null && took >= 0;
    const status = working ? 'completed' : turn.status;
    if (!known && parts.length === 1 && !working) return { ...turn };
    return {
      ...base,
      status,
      startedAt: part.startedAt,
      completedAt: known ? new Date(end!).toISOString() : null,
      durationMs: known ? took : null,
    };
  });
}

/** The line under a finished reply: when it ended, how long it took, the model by its own name and its provider. */
export function turnEndLine(
  endClock: string | null | undefined,
  duration: string | null | undefined,
  modelUsed: string | null | undefined,
  providers: readonly Pick<Provider, 'id' | 'name'>[] = [],
): string {
  return [
    endClock,
    duration,
    modelUsed ? modelDisplayName(modelUsed) : null,
    modelProviderLabel(modelUsed, providers),
  ]
    .filter(Boolean)
    .join(' · ');
}
