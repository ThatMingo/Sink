// The Plan Panel: Claude Code's plan (plan mode) and its to-do list.
import type { PlanChecklistItem, TurnPlanState } from '@sink/shared';
import { extractTodoPlanItems } from './tools.js';

// ============================================================================
// Plan Panel: Claude Code's plan (plan mode) and to-do list (TodoWrite or Task tools)
// ============================================================================

/** What the Plan Panel shows for one Claude Code session; kept across its turns. */
export interface ClaudePlanTracker {
  /** The plan Claude Code wrote in plan mode (Markdown). */
  text: string | null;
  /** The newest TodoWrite list. */
  todos: PlanChecklistItem[] | null;
  /** Task tools (TaskCreate/TaskUpdate), by task id, in creation order. */
  tasks: Map<string, PlanChecklistItem>;
  /** TaskCreate calls waiting for their result (which carries the task id). */
  pendingCreates: Map<string, PlanChecklistItem>;
  /** Which list Claude Code used last. */
  lastList: 'todos' | 'tasks' | null;
}

export function createClaudePlanTracker(): ClaudePlanTracker {
  return { text: null, todos: null, tasks: new Map(), pendingCreates: new Map(), lastList: null };
}

const PLAN_FILE_RE = /[\\/]\.claude[\\/]plans[\\/][^\\/]+\.md$/;

/** A tool call of the main agent. Returns true when the plan changed. */
export function trackClaudePlanInput(
  tracker: ClaudePlanTracker,
  toolName: string,
  input: Record<string, unknown> | undefined,
  toolUseId: string,
): boolean {
  if (!input) return false;
  if (toolName === 'TodoWrite') {
    const items = extractTodoPlanItems(input);
    if (!items) return false;
    tracker.todos = items;
    tracker.lastList = 'todos';
    return true;
  }
  if (toolName === 'TaskCreate') {
    const subject = typeof input.subject === 'string' ? input.subject.trim() : '';
    if (!subject) return false;
    tracker.pendingCreates.set(toolUseId, { text: subject, status: 'pending' });
    return false;
  }
  if (toolName === 'TaskUpdate') {
    const taskId = typeof input.taskId === 'string' ? input.taskId : String(input.taskId ?? '');
    const task = tracker.tasks.get(taskId);
    if (!task) return false;
    if (input.status === 'deleted') {
      tracker.tasks.delete(taskId);
    } else {
      if (typeof input.subject === 'string' && input.subject.trim())
        task.text = input.subject.trim();
      if (
        input.status === 'pending' ||
        input.status === 'in_progress' ||
        input.status === 'completed'
      ) {
        task.status = input.status;
      }
    }
    tracker.lastList = 'tasks';
    return true;
  }
  if (toolName === 'ExitPlanMode') {
    if (typeof input.plan === 'string' && input.plan.trim()) {
      tracker.text = input.plan;
      return true;
    }
    return false;
  }
  if (toolName === 'Write') {
    const path = typeof input.file_path === 'string' ? input.file_path : '';
    if (PLAN_FILE_RE.test(path) && typeof input.content === 'string' && input.content.trim()) {
      tracker.text = input.content;
      return true;
    }
  }
  return false;
}

/** A tool result of the main agent. Returns true when the plan changed. */
export function trackClaudePlanResult(
  tracker: ClaudePlanTracker,
  toolUseId: string,
  structured: Record<string, unknown> | undefined,
  outputText: string,
  isError: boolean,
): boolean {
  const pending = tracker.pendingCreates.get(toolUseId);
  if (!pending) return false;
  tracker.pendingCreates.delete(toolUseId);
  if (isError) return false;
  const task =
    structured && typeof structured.task === 'object' && structured.task
      ? (structured.task as Record<string, unknown>)
      : null;
  let id =
    task && (typeof task.id === 'string' || typeof task.id === 'number') ? String(task.id) : '';
  if (!id) id = /#(\w+)/.exec(outputText)?.[1] ?? '';
  if (!id) return false;
  tracker.tasks.set(id, { ...pending, id });
  tracker.lastList = 'tasks';
  return true;
}

export function claudePlanState(tracker: ClaudePlanTracker): TurnPlanState {
  const items =
    tracker.lastList === 'tasks'
      ? [...tracker.tasks.values()].map((t) => ({ ...t }))
      : tracker.lastList === 'todos'
        ? (tracker.todos ?? [])
        : [];
  return {
    ...(tracker.text ? { text: tracker.text } : {}),
    items,
    updatedAt: new Date().toISOString(),
  };
}
