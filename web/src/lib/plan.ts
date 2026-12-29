import type { PlanChecklistItem, Turn, TurnPlanState } from '@sink/shared';

/** The session's plan now: the newest one a turn has. Null while there's none. */
export function currentPlan(turns: Turn[]): PlanChecklistItem[] | null {
  const plan = currentPlanState(turns);
  return plan && plan.items.length > 0 ? plan.items : null;
}

/**
 * The session's plan now, as the newest turn that has one gives it, always as a checklist
 * (CHAT.md: "The Plan Panel shows the active session's plan or to-do list as a live checklist").
 * A to-do list is used as it is; a written plan only (Markdown, e.g. from plan mode) becomes a
 * checklist of its steps. Null while there's neither.
 */
export function currentPlanState(
  turns: Turn[],
  earlierPlan?: TurnPlanState,
): { items: PlanChecklistItem[] } | null {
  const plan = turns.findLast((turn) => turn.plan)?.plan ?? earlierPlan;
  const items = planChecklist(plan);
  return items.length > 0 ? { items } : null;
}

/** A turn's plan as checklist items: its to-do list, or else the steps of its written plan. */
export function planChecklist(
  plan: Pick<TurnPlanState, 'items' | 'text'> | null | undefined,
): PlanChecklistItem[] {
  if (!plan) return [];
  if (plan.items.length > 0) return plan.items;
  return plan.text?.trim() ? checklistFromMarkdown(plan.text) : [];
}

const TASK_RE = /^\s{0,3}[-*+]\s+\[([ xX~-])\]\s+(.+)$/;
const ORDERED_RE = /^\s{0,3}\d+[.)]\s+(.+)$/;
const BULLET_RE = /^\s{0,1}[-*+]\s+(.+)$/;
const HEADING_RE = /^\s{0,3}#{2,6}\s+(.+?)\s*#*\s*$/;
const MAX_ITEMS = 50;

/** Inline Markdown that means nothing in a one-line checklist row. */
function plainText(line: string): string {
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The steps of a written plan, in order: its task list ("- [x] …") if it has one, else its
 * numbered steps, else its bullets, else its section headings. Fenced code is never a step.
 * Ticked task-list boxes count as done; every other step is still to do.
 */
export function checklistFromMarkdown(markdown: string): PlanChecklistItem[] {
  const lines: string[] = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s{0,3}(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) lines.push(line);
  }
  const pick = (
    re: RegExp,
    toItem: (m: RegExpMatchArray) => PlanChecklistItem | null,
  ): PlanChecklistItem[] => {
    const out: PlanChecklistItem[] = [];
    for (const line of lines) {
      const m = line.match(re);
      if (!m) continue;
      const item = toItem(m);
      if (item && item.text) out.push(item);
      if (out.length >= MAX_ITEMS) break;
    }
    return out;
  };
  const tasks = pick(TASK_RE, (m) => ({
    text: plainText(m[2]),
    status:
      m[1] === 'x' || m[1] === 'X'
        ? 'completed'
        : m[1] === '~' || m[1] === '-'
          ? 'in_progress'
          : 'pending',
  }));
  if (tasks.length > 0) return tasks;
  for (const re of [ORDERED_RE, BULLET_RE, HEADING_RE]) {
    const steps = pick(re, (m) => ({ text: plainText(m[1]), status: 'pending' }));
    if (steps.length > 0) return steps;
  }
  // Prose only: each paragraph is a step.
  return markdown
    .split(/\n\s*\n/)
    .filter((p) => !/^\s{0,3}#\s+[^\n]*$/.test(p.trim()))
    .map((p) => plainText(p))
    .filter(Boolean)
    .slice(0, MAX_ITEMS)
    .map((text) => ({ text, status: 'pending' as const }));
}

/** An item the agent dropped counts neither as done nor as something to do. */
export function planProgress(items: PlanChecklistItem[]): { done: number; total: number } {
  const counted = items.filter((i) => i.status !== 'cancelled');
  return { done: counted.filter((i) => i.status === 'completed').length, total: counted.length };
}
