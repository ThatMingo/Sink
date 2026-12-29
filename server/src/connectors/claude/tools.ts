// What kind of step each Claude Code tool is, and the words Sink shows for it.
import type { PlanChecklistItem, StepKind } from '@sink/shared';
import { toDisplayPath } from './diffs.js';

// ============================================================================
// Tool Classification & Step Metadata
// ============================================================================

export interface ClassifiedTool {
  kind: StepKind;
  verb: string;
  target?: string;
  note?: string;
  cwd?: string | null;
  isSubagentSpawn: boolean;
  subagentLabel?: string;
}

export function classifyClaudeTool(
  toolName: string,
  input: Record<string, unknown> | undefined,
  projectPath: string,
): ClassifiedTool {
  const filePath =
    (typeof input?.file_path === 'string' && input.file_path) ||
    (typeof input?.path === 'string' && input.path) ||
    (typeof input?.notebook_path === 'string' && input.notebook_path) ||
    '';
  const relPath = filePath ? toDisplayPath(filePath, projectPath) : undefined;

  switch (toolName) {
    case 'Read':
      return {
        kind: 'read',
        verb: 'Read',
        target: relPath,
        note:
          typeof input?.offset === 'number' || typeof input?.limit === 'number'
            ? `lines ${input.offset ?? 1}${typeof input.limit === 'number' ? `+${input.limit}` : ''}`
            : undefined,
        isSubagentSpawn: false,
      };

    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return {
        kind: 'edit',
        verb: 'Edit',
        target: relPath,
        isSubagentSpawn: false,
      };

    case 'Write':
      return {
        kind: 'write',
        verb: 'Write',
        target: relPath,
        isSubagentSpawn: false,
      };

    case 'Bash': {
      const cmd = typeof input?.command === 'string' ? input.command.trim() : undefined;
      const desc = typeof input?.description === 'string' ? input.description.trim() : undefined;
      const singleLineCmd = cmd ? cmd.split('\n')[0].slice(0, 140) : undefined;
      return {
        kind: 'command',
        verb: 'Run',
        target: singleLineCmd,
        note: desc || undefined,
        cwd: projectPath,
        isSubagentSpawn: false,
      };
    }

    case 'Glob':
      return {
        kind: 'search',
        verb: 'Find files',
        target: typeof input?.pattern === 'string' ? input.pattern : relPath,
        note: relPath && typeof input?.pattern === 'string' ? relPath : undefined,
        isSubagentSpawn: false,
      };

    case 'Grep':
      return {
        kind: 'search',
        verb: 'Search',
        target: typeof input?.pattern === 'string' ? input.pattern : undefined,
        note: relPath,
        isSubagentSpawn: false,
      };

    case 'LS':
      return {
        kind: 'search',
        verb: 'List',
        target: relPath || '.',
        isSubagentSpawn: false,
      };

    case 'WebFetch':
      return {
        kind: 'web',
        verb: 'Fetch',
        target: typeof input?.url === 'string' ? input.url : undefined,
        isSubagentSpawn: false,
      };

    case 'WebSearch':
      return {
        kind: 'web',
        verb: 'Web search',
        target: typeof input?.query === 'string' ? input.query : undefined,
        isSubagentSpawn: false,
      };

    case 'Agent':
    case 'Task': {
      const subagentType =
        typeof input?.subagent_type === 'string' ? input.subagent_type.trim() : '';
      const name = typeof input?.name === 'string' ? input.name.trim() : '';
      const desc = typeof input?.description === 'string' ? input.description.trim() : '';
      // Without either Claude Code picks the type and says which when the subagent starts (`task_started`).
      const label = name || subagentType;
      return {
        kind: 'subagent',
        verb: 'Subagent',
        target: desc || label || 'Subagent',
        note: subagentType && desc && subagentType !== desc ? subagentType : undefined,
        isSubagentSpawn: true,
        subagentLabel: label || undefined,
      };
    }

    case 'TodoWrite':
      return {
        kind: 'tool',
        verb: 'Update checklist',
        target: Array.isArray(input?.todos) ? `${input.todos.length} items` : undefined,
        isSubagentSpawn: false,
      };

    case 'Skill':
      return {
        kind: 'tool',
        verb: 'Skill',
        target: typeof input?.skill === 'string' ? input.skill : undefined,
        isSubagentSpawn: false,
      };

    case 'AskUserQuestion':
      return {
        kind: 'tool',
        verb: 'Ask user',
        target:
          Array.isArray(input?.questions) &&
          input.questions[0] &&
          typeof (input.questions[0] as Record<string, unknown>).question === 'string'
            ? String((input.questions[0] as Record<string, unknown>).question).slice(0, 120)
            : undefined,
        isSubagentSpawn: false,
      };

    default: {
      if (toolName.startsWith('mcp__')) {
        const parts = toolName.slice(5).split('__');
        const server = parts[0] || 'mcp';
        const action = parts.slice(1).join('.') || toolName;
        return {
          kind: 'mcp',
          verb: server,
          target: action,
          isSubagentSpawn: false,
        };
      }
      return {
        kind: 'tool',
        verb: toolName,
        target:
          relPath || (typeof input?.command === 'string' ? input.command.slice(0, 120) : undefined),
        isSubagentSpawn: false,
      };
    }
  }
}

export function extractTodoPlanItems(
  input: Record<string, unknown> | undefined,
): PlanChecklistItem[] | null {
  if (!input || !Array.isArray(input.todos)) return null;
  const items: PlanChecklistItem[] = [];
  for (const raw of input.todos) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const text =
      (typeof rec.content === 'string' && rec.content) ||
      (typeof rec.text === 'string' && rec.text) ||
      '';
    if (!text) continue;
    const rawStatus = typeof rec.status === 'string' ? rec.status : 'pending';
    const status: PlanChecklistItem['status'] =
      rawStatus === 'completed' || rawStatus === 'in_progress' || rawStatus === 'cancelled'
        ? rawStatus
        : 'pending';
    items.push({
      id: typeof rec.id === 'string' ? rec.id : undefined,
      text,
      status,
    });
  }
  return items.length > 0 ? items : null;
}
