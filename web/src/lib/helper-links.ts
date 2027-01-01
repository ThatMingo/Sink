import {
  finalReply,
  type HelperMark,
  HELPER_TASK_CHARS,
  helpersCalled,
  type Session,
  type StepItem,
  type Turn,
} from '@sink/shared';
import { createContext, useContext } from 'react';
import { works } from './session-works';

type Helper = Pick<Session, 'id' | 'projectId' | 'harnessId'> & {
  /** What the chat list calls it. */
  customLabel?: string | null;
  title?: string;
  helperOf: HelperMark;
  /** The agent as people call it ("Claude Code"): an asking agent may write either name. */
  harnessName?: string;
  /** It asked the owner something, such as whether it may run a command, and waits for the answer. */
  waitsForOwner?: boolean;
};

/** The chat whose agent opened this helper chat, or null when this is none or that chat is deleted. */
export function askerOf(
  session: Pick<Session, 'helperOf'> | null | undefined,
  sessions: readonly Session[],
): Session | null {
  const id = session?.helperOf?.sessionId;
  return (id && sessions.find((s) => s.id === id)) || null;
}

/** How a harness hands Sink's answer on: as text, or as JSON with the line ends written as \n. */
const ANSWER = /(?:^|[^\w])helper: ([\w-]+)(?:\\n|\n)agent: /;

/** What a step told Sink's own tools, when it is a call of one of them: a task, or a helper to go on with or look at. */
export interface AskStep {
  id: string;
  turnId: string;
  running: boolean;
  agent?: string;
  task?: string;
  /** The helper it names itself (by id or by name), or its answer does (by id). */
  helper?: string;
}

/** Steps that show what is in a file, a page or a command's output, which can be an old answer of Sink's tools. */
const LOOKS_ELSEWHERE: ReadonlySet<StepItem['kind']> = new Set([
  'read',
  'search',
  'edit',
  'write',
  'command',
  'web',
]);

/** Sink's two tools by their whole name, as Claude Code and Pi (`mcp__sink_agents__…`) and Codex (`sink_agents/…`) say it. */
const ASK_TOOL =
  /^(?:mcp__sink[_-]agents__|sink_agents(?:__?|\/))(?:ask_agent|check_helper|answer_helper)$/;
/** The same in the middle of an added agent's title, such as "ask_agent (sink_agents MCP Server)". */
const ASK_IN_TITLE =
  /(?<![\w./:-])(?:(?:mcp__)?sink[_-]agents(?:__?|\/))?(?:ask_agent|check_helper|answer_helper)(?![\w./:-])/;
/** A title that is a tool's name after all: one word, put together as people don't write. */
const LOOKS_LIKE_A_NAME = /^\S*[_./:]\S*$/;
/** What Sink's tools take. */
const ASK_INPUT: ReadonlySet<string> = new Set([
  'task',
  'agent',
  'name',
  'helper',
  'model',
  'effort',
]);

/**
 * A harness that says which tool it called is taken at its word: it is one of Sink's, or it isn't. An added agent only
 * gives a title in its own words (`toolTitle`), so there what the call takes decides. Null for any other step.
 */
export function askStep(step: StepItem): AskStep | null {
  if (LOOKS_ELSEWHERE.has(step.kind)) return null;
  const input = (step.input ?? {}) as Record<string, unknown>;
  const text = (name: string) => {
    const value = input[name];
    return (typeof value === 'string' && value.trim()) || undefined;
  };
  const task = text('task');
  const given = text('helper');
  const answer = step.output ?? step.error ?? '';
  const answered = ANSWER.exec(answer)?.[1];
  // A title may end like a label ("Delegate:").
  const name = step.toolName?.trim().replace(/(?<=\w):$/, '') ?? '';
  if (name && !step.toolTitle) {
    if (!ASK_TOOL.test(name)) return null;
  } else if (!ASK_IN_TITLE.test(name)) {
    if (LOOKS_LIKE_A_NAME.test(name)) return null;
    if (!Object.keys(input).every((key) => ASK_INPUT.has(key))) return null;
    if (!given && !(task && text('agent'))) return null;
    // Another tool can take the same. What it answered says which one it was.
    if (answer && !answered) return null;
  }
  return {
    id: step.id,
    turnId: step.turnId,
    running: step.status === 'running',
    agent: text('agent')?.toLowerCase(),
    task: task?.slice(0, HELPER_TASK_CHARS),
    helper: answered ?? given,
  };
}

/**
 * The helper chat a step asked (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 4); only a helper chat of this very chat counts.
 * Until the answer names the helper, the reply, the agent and the task it was asked in do. `others`: the calls of the
 * same replies. When more than one could be meant, there is no answer: a wrong chat is worse than none for a moment.
 */
export function helperOfStep<T extends Helper>(
  step: StepItem,
  helpers: readonly T[],
  others: readonly AskStep[] = [],
): T | null {
  const ask = askStep(step);
  if (!ask) return null;
  const mine = helpers.filter((h) => h.helperOf.sessionId === step.sessionId);
  const named = (wanted: string) => {
    const called = helpersCalled(mine, wanted);
    return called.length === 1 ? called[0] : null;
  };
  if (ask.helper) return named(ask.helper);
  if (!ask.running) return null;
  const siblings = others.filter((o) => o.turnId === ask.turnId && o.id !== ask.id);
  const taken = new Set(siblings.map((o) => o.helper && named(o.helper)?.id));
  const fits = (agent: string | undefined, h: T) =>
    !agent || agent === h.harnessId.toLowerCase() || agent === h.harnessName?.toLowerCase();
  const asked = mine.filter(
    (h) =>
      h.helperOf.askedInTurnId === ask.turnId &&
      h.helperOf.task === ask.task &&
      fits(ask.agent, h) &&
      !taken.has(h.id),
  );
  if (asked.length !== 1) return null;
  const rival = siblings.some(
    (o) => o.running && !o.helper && o.task === ask.task && fits(o.agent, asked[0]),
  );
  return rival ? null : asked[0];
}

/**
 * Whether a step is one of Sink's own calls that waits for a helper now: ask_agent, answer_helper, or check_helper with
 * a helper's name (without one it only lists them). By the tool's name alone, never by a guess from what it takes.
 */
export function waitsForHelper(step: StepItem): boolean {
  if (step.status !== 'running') return false;
  const name = step.toolName?.trim() ?? '';
  if (!ASK_TOOL.test(name) && !(step.toolTitle && ASK_IN_TITLE.test(name))) return false;
  const ask = askStep(step);
  return Boolean(ask?.task || ask?.helper);
}

/** The newest sentence of what a reply wrote so far, as plain text on one line; '' before its first word. */
export function latestWords(turn: Turn): string {
  const lines = finalReply(turn)
    .split('\n')
    // Marks of Markdown: headings, quotes, lists, bold, code. A line of nothing else says nothing.
    .map((line) => line.replace(/^[\s>#]*(?:[-*+]\s+|\d+[.)]\s+)?/, '').replace(/\*\*|`/g, ''))
    .filter((line) => /[\p{L}\p{N}]/u.test(line));
  return (
    lines
      .at(-1)
      ?.trim()
      .split(/(?<=[.!?])\s+/)
      .at(-1) ?? ''
  );
}

/** What each helper that works now for the chat that asked wrote last, by the helper chat's id. */
export function helperWords(
  helpers: readonly (Pick<Helper, 'id' | 'helperOf'> & Pick<Session, 'signs'>)[],
  turns: Readonly<Record<string, Turn[]>>,
): Record<string, string> {
  const words: Record<string, string> = {};
  for (const h of helpers) {
    if (!works(h)) continue;
    const turn = turns[h.id]?.find((t) => t.id === h.helperOf.turnId);
    const latest = turn && latestWords(turn);
    if (latest) words[h.id] = latest;
  }
  return words;
}

/** The calls of Sink's tools in the replies that run now in these chats. */
export function runningAsks(turns: readonly Turn[]): AskStep[] {
  return turns
    .filter((t) => t.status === 'running')
    .flatMap((t) => t.workItems)
    .flatMap((item) => (item.type === 'step' ? (askStep(item.step) ?? []) : []));
}

export interface HelperLinks {
  helpers: readonly Helper[];
  /** What the chats that asked are asking now. */
  asks: readonly AskStep[];
  /** The chats that asked them. */
  askers: readonly Session[];
  open: (projectId: string, sessionId: string) => void;
}

/** The helper chats and how this screen opens one; the desktop and the phone each give their own. */
export const HelperLinksContext = createContext<HelperLinks | null>(null);

/** What the helpers write now (`helperWords`). Apart from the links, because it changes with every word. */
export const HelperWordsContext = createContext<Readonly<Record<string, string>>>({});

/** Opens the helper chat this step asked, or null when it asked none (or that chat is deleted). */
export function useOpenHelperOf(step: StepItem): (() => void) | null {
  const links = useContext(HelperLinksContext);
  const helper = links && helperOfStep(step, links.helpers, links.asks);
  return helper ? () => links.open(helper.projectId, helper.id) : null;
}

/** Whether this step waits for a helper that itself waits for the owner's answer. */
export function useHelperWaitsForOwner(step: StepItem | undefined): boolean {
  const links = useContext(HelperLinksContext);
  if (!links || !step || !waitsForHelper(step)) return false;
  return Boolean(helperOfStep(step, links.helpers, links.asks)?.waitsForOwner);
}

/** Who asked, on top of a helper chat. In quotation marks, because a chat is often named after its first message. */
export const askedBy = (asker: Pick<Session, 'customLabel' | 'title'>): string =>
  `Asked by “${asker.customLabel || asker.title}”`;
