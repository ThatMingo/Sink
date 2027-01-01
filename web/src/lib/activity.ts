import type { ApprovalRequest, FilesChangedEntry, Project, Session, Turn } from '@sink/shared';
import { agentActionText, resolveStepVerb } from '../components/WorkBlock';
import { stepWords } from './step-rows';

export interface ActivityEntry {
  session: Session;
  agentId?: string;
  /** The step that started this subagent: its page opens by it. */
  stepId?: string;
  /**
   * The model behind the card, by its picker name: the one the reply runs on, or the subagent's own once the harness has
   * said it. Missing while Sink doesn't know it.
   */
  model?: string;
  projectName: string;
  title: string;
  state: 'waiting' | 'working' | 'outside';
  /** When the turn started; null while Sink doesn't know. */
  startedAt: string | null;
  verb: string;
  object: string;
  files: FilesChangedEntry[];
}

/** "0:38", "12:05", "1:02:03" */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** What the agent is doing now, from what the harness reported. */
export function currentAction(turn: Turn | undefined): { verb: string; object: string } {
  const items = turn?.workItems ?? [];
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.type === 'step' && item.step.status === 'running' && !item.step.subagentId) {
      const { verb, target } = stepWords(item.step, resolveStepVerb);
      return { verb, object: target ?? '' };
    }
  }
  const last = items[items.length - 1];
  if (last?.type === 'thinking' && last.streaming) return { verb: 'Thinking', object: '' };
  if ((last?.type === 'prose' && last.streaming) || turn?.answerText)
    return { verb: 'Writing', object: '' };
  if (turn?.agents?.length) return { verb: 'Waiting for subagents', object: '' };
  return { verb: 'Working', object: '' };
}

/** A subagent's progress line as verb and object: "Reading" + "/app/x". */
function splitAgentAction(action: string | undefined): { verb: string; object: string } {
  const text = agentActionText(action);
  if (!text) return { verb: 'Working', object: '' };
  const space = text.indexOf(' ');
  return space < 0
    ? { verb: text, object: '' }
    : { verb: text.slice(0, space), object: text.slice(space + 1) };
}

/**
 * The files of a running turn, the last changed first. Sink keeps them in the order the turn first touched them, so what
 * came last is read from the turn's steps. A step may name the whole path, a file its path inside the project.
 */
export function newestFilesFirst(turn: Turn | undefined): FilesChangedEntry[] {
  const files = turn?.filesChanged ?? [];
  const lastChange = new Map<FilesChangedEntry, number>(files.map((f, i) => [f, i - files.length]));
  turn?.workItems.forEach((item, at) => {
    if (item.type !== 'step' || item.step.status !== 'completed') return;
    const { diff, kind } = item.step;
    const paths = (Array.isArray(diff) ? diff : diff ? [diff] : []).map((d) => d.path);
    if (paths.length === 0 && (kind === 'edit' || kind === 'write')) {
      const input = (item.step.input ?? {}) as Record<string, unknown>;
      const named = input.file_path ?? input.notebook_path ?? input.path ?? item.step.target;
      if (typeof named === 'string') paths.push(named);
    }
    for (const path of paths) {
      const named = files
        .filter((f) => path === f.path || path.endsWith(`/${f.path}`))
        .sort((a, b) => b.path.length - a.path.length)[0];
      if (named) lastChange.set(named, at);
    }
  });
  return [...files].sort((a, b) => (lastChange.get(b) ?? 0) - (lastChange.get(a) ?? 0));
}

export function buildActivity(
  sessions: Session[],
  projects: Project[],
  approvals: ApprovalRequest[],
  turnsBySession: Record<string, Turn[]>,
): { waiting: ActivityEntry[]; working: ActivityEntry[] } {
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const pending = new Map<string, ApprovalRequest>();
  for (const a of approvals) {
    const known = pending.get(a.sessionId);
    if (a.status === 'pending' && (!known || a.createdAt < known.createdAt))
      pending.set(a.sessionId, a);
  }
  const waiting: ActivityEntry[] = [];
  const working: ActivityEntry[] = [];
  for (const session of sessions) {
    const approval = pending.get(session.id);
    const inSink = Boolean(session.activeTurnId || session.signs.working);
    const sessionTurns = turnsBySession[session.id] ?? [];
    const reported = sessionTurns.flatMap((turn) => turn.agents ?? []);
    if (!approval && !inSink && !session.signs.workingOutside && !reported.length) continue;
    const base = {
      session,
      projectName: names.get(session.projectId) ?? 'Project',
      title: session.customLabel || session.title,
    };
    if (session.signs.workingOutside && !approval && !inSink) {
      working.push({ ...base, state: 'outside', startedAt: null, verb: '', object: '', files: [] });
    }
    const turn = sessionTurns.find((t) => t.id === session.activeTurnId);
    const startedAt = turn?.startedAt ?? null;
    const files = newestFilesFirst(turn);
    const model = turn?.modelUsed ?? session.model ?? undefined;
    if (approval) {
      const object = approval.command ?? approval.title;
      waiting.push({
        ...base,
        model,
        state: 'waiting',
        startedAt,
        verb: 'Waiting for approval',
        object,
        files,
      });
    } else if (inSink) {
      working.push({
        ...base,
        model,
        state: 'working',
        startedAt,
        ...currentAction(turn),
        files,
      });
    }
    const activeSubagents = new Map<
      string,
      { startedAt: string; name: string; verb: string; object: string; stepId?: string }
    >();
    for (const agent of reported) {
      activeSubagents.set(agent.id, {
        name: agent.name,
        startedAt: agent.startedAt,
        stepId: agent.toolUseId ?? undefined,
        ...splitAgentAction(agent.action),
      });
    }
    // A reported agent and its steps are one card, whichever id a step carries.
    const byToolUse = new Map<string, string>();
    for (const agent of reported) if (agent.toolUseId) byToolUse.set(agent.toolUseId, agent.id);
    for (const item of turn?.workItems ?? []) {
      if (item.type !== 'step' || !item.step.subagentId || item.step.status !== 'running') continue;
      const agent = item.step;
      const id =
        byToolUse.get(item.step.subagentId) ??
        (item.step.parentToolUseId ? byToolUse.get(item.step.parentToolUseId) : undefined) ??
        item.step.subagentId;
      const reportedAgent = activeSubagents.get(id);
      activeSubagents.set(id, {
        startedAt: reportedAgent?.startedAt ?? agent.startedAt,
        stepId: reportedAgent?.stepId ?? agent.parentToolUseId ?? undefined,
        name: reportedAgent?.name || agent.subagentName || id,
        verb: resolveStepVerb(agent),
        object: agent.target ?? '',
      });
    }
    const modelOf = (stepId: string | undefined): string | undefined => {
      if (!stepId) return undefined;
      for (const t of sessionTurns)
        for (const item of t.workItems)
          if (item.type === 'step' && (item.step.id === stepId || item.step.toolCallId === stepId))
            return item.step.subagentModel ?? undefined;
      return undefined;
    };
    for (const [agentId, agent] of activeSubagents) {
      working.push({
        ...base,
        agentId,
        stepId: agent.stepId,
        model: modelOf(agent.stepId),
        title: agent.name,
        state: 'working',
        startedAt: agent.startedAt,
        verb: agent.verb,
        object: agent.object,
        files: [],
      });
    }
  }
  const time = (e: ActivityEntry): number => (e.startedAt ? Date.parse(e.startedAt) : Infinity);
  const oldestFirst = (a: ActivityEntry, b: ActivityEntry): number =>
    time(a) === time(b) ? 0 : time(a) - time(b);
  return { waiting: waiting.sort(oldestFirst), working: working.sort(oldestFirst) };
}
