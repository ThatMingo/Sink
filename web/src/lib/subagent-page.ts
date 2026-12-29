import {
  type Provider,
  type StepItem,
  type Turn,
  type WorkBlockItem,
  type WorkBlockProseItem,
} from '@sink/shared';
import { modelWords } from './model-names';
import { useSyncExternalStore } from 'react';

/**
 * A subagent's own page in the Chat (CHAT.md "Agent reply"; docs/WORK/ASK-ANY-AGENT-PLAN.md, part 5): its conversation
 * drawn as any other, from what the harness already reported to Sink. A subagent is no chat of its own.
 */
export interface SubagentView {
  name: string;
  title: string;
  /** The model it runs on, by its picker name; null until the harness says it. */
  model: string | null;
  /** What the main agent gave it. */
  task: string;
  working: boolean;
  /** Its work as a reply: thinking, steps and messages in the order it did them, then its last message. */
  turn: Turn;
}

const ofStep = (step: StepItem, id: string | null | undefined): boolean =>
  Boolean(id) && (id === step.id || id === step.toolCallId);

function parentOf(item: WorkBlockItem): string | null | undefined {
  if (item.type === 'step') return item.step.parentToolUseId;
  if (item.type === 'thinking' || item.type === 'subagent_prose') return item.parentToolUseId;
  return null;
}

/** A subagent's model and its provider, as under a reply: "qwen · LiteLLM". */
export function subagentModelLabel(
  model: string | null | undefined,
  providers: readonly Pick<Provider, 'id' | 'name'>[],
): string | null {
  if (!model) return null;
  return modelWords(model, providers);
}

/** The step's task. Harnesses name that field each in their own way. */
export function subagentTask(input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const fields = input as Record<string, unknown>;
  for (const key of ['prompt', 'message', 'task', 'instructions']) {
    const value = fields[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

/** The step that started this subagent, or null when these turns don't hold it, or hold nothing it did. */
export function subagentView(turns: readonly Turn[], stepId: string): SubagentView | null {
  for (const turn of turns) {
    const found = turn.workItems.find((i) => i.type === 'step' && ofStep(i.step, stepId));
    if (found?.type !== 'step') continue;
    const { step } = found;
    const items = turn.workItems.filter((item) => ofStep(step, parentOf(item)));
    if (!items.length) return null;
    return view(turn, step, items);
  }
  return null;
}

function view(turn: Turn, step: StepItem, items: WorkBlockItem[]): SubagentView {
  let name = '';
  const own = items.flatMap((item): WorkBlockItem[] => {
    if (item.type === 'step') {
      name ||= item.step.subagentName ?? '';
      return [{ ...item, step: { ...item.step, parentToolUseId: null, subagentName: null } }];
    }
    if (item.type === 'thinking') {
      name ||= item.subagentName ?? '';
      // A finished thought with no text has nothing to show (owner, 2026-12-07).
      if (!item.streaming && !item.text.trim()) return [];
      return [{ ...item, parentToolUseId: null, subagentName: null }];
    }
    if (item.type !== 'subagent_prose') return [];
    name ||= item.subagentName;
    const { id, text, streaming, createdAt } = item;
    return text.trim() ? [{ id, type: 'prose', text, streaming, createdAt }] : [];
  });
  const lives = own.some((item) =>
    item.type === 'step'
      ? item.step.status === 'running'
      : item.type === 'thinking' && item.streaming,
  );
  const working =
    step.status === 'running' ||
    lives ||
    (turn.agents ?? []).some((agent) => ofStep(step, agent.toolUseId));

  const last = own.at(-1);
  let answer: string;
  if (last?.type === 'prose') {
    own.pop();
    answer = last.text;
  } else {
    answer = working ? '' : reportOf(step, own);
  }
  const ended = working ? null : endOf(step, last, items);
  return {
    name: name || step.note || 'Subagent',
    title: step.target || name || 'Subagent',
    model: step.subagentModel ?? null,
    task: subagentTask(step.input) ?? '',
    working,
    turn: {
      ...turn,
      id: `${turn.id}:${step.id}`,
      status: working ? 'running' : 'completed',
      startedAt: step.startedAt,
      completedAt: ended,
      durationMs: ended ? Math.max(0, Date.parse(ended) - Date.parse(step.startedAt)) : null,
      preWorkText: '',
      workItems: own,
      answerText: answer,
      error: null,
      agents: [],
      plan: null,
      harnessEvents: [],
      coldStartNotice: null,
      filesChanged: [],
    },
  };
}

const startOf = (item: WorkBlockItem): string =>
  item.type === 'step'
    ? item.step.startedAt
    : item.type === 'thinking'
      ? item.startedAt
      : item.createdAt;

/**
 * What the step gave the main agent, when no message of the subagent's ends its work. A background subagent's step ends
 * at once ("launched"): that is no report, and is older than the work.
 */
function reportOf(step: StepItem, own: WorkBlockItem[]): string {
  const last = own.at(-1);
  const early =
    last && step.completedAt && Date.parse(step.completedAt) < Date.parse(startOf(last));
  return early ? '' : (step.output ?? '');
}

function endOf(
  step: StepItem,
  last: WorkBlockItem | undefined,
  items: WorkBlockItem[],
): string | null {
  const ends = [
    step.completedAt,
    (last as WorkBlockProseItem | undefined)?.createdAt,
    ...items.map((item) =>
      item.type === 'step'
        ? item.step.completedAt
        : item.type === 'thinking'
          ? item.completedAt
          : undefined,
    ),
  ].filter((at): at is string => Boolean(at) && Number.isFinite(Date.parse(at!)));
  return ends.length ? ends.reduce((a, b) => (Date.parse(a) > Date.parse(b) ? a : b)) : null;
}

// ---- Which page is open ----------------------------------------------------------------------------------------------

export interface OpenSubagent {
  sessionId: string;
  stepId: string;
}

let open: OpenSubagent | null = null;
const listeners = new Set<() => void>();

/** Shows this subagent in the Chat of its session, or the chat itself again (null). */
export function showSubagent(next: OpenSubagent | null): void {
  if (next?.sessionId === open?.sessionId && next?.stepId === open?.stepId) return;
  open = next;
  for (const tell of [...listeners]) tell();
}

export function useOpenSubagent(): OpenSubagent | null {
  return useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      return () => void listeners.delete(tell);
    },
    () => open,
    () => null,
  );
}
