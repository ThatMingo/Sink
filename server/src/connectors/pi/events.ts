// Turning Pi's tools and messages into Sink's steps, text and prompts.
import { embeddedFileOf } from '../../embedded-files.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  type Attachment,
  type FileDiff,
  type HarnessStateEvent,
  parseUnifiedDiff,
  type StepKind,
} from '@sink/shared';
import type { PiImageContent, SteeredMessage } from './types.js';
import type { PiSessionEntry } from './session-files.js';

// ----------------------------------------------------------------------------
// Tool Normalization & Diff Helpers
// ----------------------------------------------------------------------------

function isSubagentToolName(toolName: string): boolean {
  const lower = toolName.toLowerCase();
  return (
    lower === 'agent' ||
    lower === 'subagentworkflow' ||
    lower === 'subagent_workflow' ||
    lower === 'get_subagent_result' ||
    lower === 'steer_subagent' ||
    lower === 'taskexecute' ||
    lower === 'task_execute' ||
    lower === 'subagent' ||
    lower === 'subagents' ||
    lower === 'spawn_subagent' ||
    lower === 'run_subagent' ||
    lower === 'delegate' ||
    lower.startsWith('subagent_') ||
    lower.startsWith('subagents_')
  );
}

export function classifyPiTool(
  toolName: string,
  args: Record<string, unknown> | undefined,
  projectPath: string,
): {
  kind: StepKind;
  verb: string;
  target?: string;
  cwd?: string | null;
  subagentName?: string | null;
  subagentId?: string | null;
} {
  const lower = toolName.toLowerCase();
  const getStr = (...keys: string[]): string | undefined => {
    if (!args) return undefined;
    for (const k of keys) {
      const val = args[k];
      if (typeof val === 'string' && val.trim()) return val.trim();
    }
    return undefined;
  };

  if (isSubagentToolName(toolName)) {
    const subagentName =
      getStr('subagent_type', 'agentType', 'agent', 'subagent', 'name', 'role', 'worker') ||
      toolName;
    const subagentId = getStr('agent_id', 'agentId', 'taskId', 'id', 'subagentId', 'runId') || null;
    const target =
      getStr('description', 'task', 'prompt', 'workflow', 'instruction', 'message', 'title') ||
      subagentName;
    return {
      kind: 'subagent',
      verb: 'Subagent',
      target: target.length > 160 ? `${target.slice(0, 157)}…` : target,
      subagentName,
      subagentId,
    };
  }

  if (lower === 'read' || lower === 'read_file' || lower === 'view_file') {
    return { kind: 'read', verb: 'Read', target: getStr('path', 'file_path', 'file') };
  }
  if (lower === 'edit' || lower === 'edit_file' || lower === 'patch' || lower === 'apply_patch') {
    return { kind: 'edit', verb: 'Edit', target: getStr('path', 'file_path', 'file') };
  }
  if (lower === 'write' || lower === 'write_file' || lower === 'create_file') {
    return { kind: 'write', verb: 'Write', target: getStr('path', 'file_path', 'file') };
  }
  if (lower === 'bash' || lower === 'shell' || lower === 'exec' || lower === 'run_command') {
    return {
      kind: 'command',
      verb: 'Run',
      target: getStr('command', 'cmd'),
      cwd: getStr('cwd') || projectPath,
    };
  }
  if (
    lower === 'grep' ||
    lower === 'rg' ||
    lower === 'search' ||
    lower === 'find' ||
    lower === 'glob'
  ) {
    return {
      kind: 'search',
      verb: lower === 'find' || lower === 'glob' ? 'Find' : 'Search',
      target: getStr('pattern', 'query', 'path', 'glob'),
    };
  }
  if (lower === 'ls' || lower === 'list' || lower === 'list_dir') {
    return { kind: 'read', verb: 'List', target: getStr('path', 'dir') || '.' };
  }
  if (lower.includes('web') || lower === 'fetch' || lower === 'http') {
    return { kind: 'web', verb: 'Web', target: getStr('url', 'query') };
  }
  if (lower.startsWith('mcp__') || lower.includes(':')) {
    return { kind: 'mcp', verb: toolName, target: getStr('path', 'query', 'url', 'name') };
  }

  return {
    kind: 'tool',
    verb: toolName,
    target: getStr('path', 'command', 'query', 'task', 'name'),
  };
}

/** `patch` is Pi's standard unified patch; older Pi versions only have `diff`. */
export function piFileDiff(filePath: string, details: Record<string, unknown>): FileDiff {
  const unifiedDiff =
    typeof details.patch === 'string' ? details.patch : String(details.diff ?? '');
  return { path: filePath, status: 'modified', unifiedDiff, ...parseUnifiedDiff(unifiedDiff) };
}

export function extractTextFromPiContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === 'string') {
      parts.push(item);
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      if (rec.type === 'text' && typeof rec.text === 'string') {
        parts.push(rec.text);
      } else if (typeof rec.text === 'string') {
        parts.push(rec.text);
      }
    }
  }
  return parts.join('\n');
}

/** The text a tool gave back; a picture in it is named, as with the other harnesses. */
export function piToolAnswerText(content: unknown): string {
  if (!Array.isArray(content)) return extractTextFromPiContent(content);
  return content
    .flatMap((block: unknown) => {
      const file =
        block && typeof block === 'object'
          ? embeddedFileOf(block as Record<string, unknown>)
          : null;
      return file ?? (extractTextFromPiContent([block]) || []);
    })
    .join('\n');
}

export function extractToolResultText(result: unknown): string {
  if (typeof result === 'string') return result;
  if (!result || typeof result !== 'object') return '';
  const rec = result as Record<string, unknown>;
  if (Array.isArray(rec.content)) {
    return piToolAnswerText(rec.content);
  }
  if (typeof rec.content === 'string') {
    return rec.content;
  }
  if (typeof rec.output === 'string') {
    return rec.output;
  }
  if (typeof rec.text === 'string') {
    return rec.text;
  }
  return '';
}

export function extractLastNonEmptyLine(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const trimmed = lines[i].trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

export function piReportEvent(
  entry: PiSessionEntry,
  timestamp: string,
): HarnessStateEvent | undefined {
  if (entry.type === 'custom' && entry.customType === 'subagents:record') {
    const record = entry.data;
    const label = [record?.alias ?? record?.handle ?? record?.type, record?.status]
      .filter((value): value is string => typeof value === 'string')
      .join(' ');
    const result = record?.result ?? record?.error;
    return {
      id: entry.id || crypto.randomUUID(),
      type: entry.customType,
      label: label || 'Subagent',
      detail: typeof result === 'string' ? result : undefined,
      timestamp,
    };
  }
  if (entry.type === 'custom_message' && entry.display !== false) {
    const text = extractTextFromPiContent(entry.content);
    if (text) {
      return {
        id: entry.id || crypto.randomUUID(),
        type: entry.customType || 'custom_message',
        label:
          entry.customType === 'subagent-notification' ? 'Subagent notification' : 'Pi message',
        detail: text,
        timestamp,
      };
    }
  }
  return undefined;
}

export function buildUserPromptPayload(
  text: string,
  attachments: Attachment[],
): { message: string; images: PiImageContent[] } {
  const images: PiImageContent[] = [];
  const extraSegments: string[] = [];

  for (const att of attachments || []) {
    if (att.kind === 'image') {
      try {
        const buf = fs.readFileSync(att.storagePath ?? '');
        images.push({
          type: 'image',
          data: buf.toString('base64'),
          mimeType: att.mimeType || 'image/png',
        });
      } catch {
        // Sending without it would lose what the user attached.
        throw new Error(`The attached image "${att.name}" could not be read.`);
      }
    } else if (att.kind === 'pasted_text') {
      const pasted =
        att.textContent ?? (att.storagePath ? fs.readFileSync(att.storagePath, 'utf8') : '');
      if (pasted.length > 0) extraSegments.push(pasted);
    } else if (att.kind === 'file') {
      const content = att.textContent;
      if (content === undefined) {
        throw new Error(`The attached file "${att.name}" can't be sent to Pi.`);
      }
      if (content.length > 0) extraSegments.push(content);
    }
  }

  // Pure pass-through: only the user's text + explicit user attachments.
  const message =
    extraSegments.length > 0
      ? text.length > 0
        ? `${text}\n\n${extraSegments.join('\n\n')}`
        : extraSegments.join('\n\n')
      : text;

  return { message, images };
}

/**
 * Which steered messages Pi hasn't given to the agent, from the texts it hands back when its queue is emptied. Pi
 * takes them in the order they came, so of two with the same text the later one is the one still there. A skill or a
 * prompt template (`/name …`) comes back written out, so it isn't found by its text: what Pi hands back beyond the
 * others is then the newest of those.
 */
export function undeliveredSteers(
  sent: readonly SteeredMessage[],
  returned: readonly string[],
): string[] {
  const left = [...sent];
  const found = new Set<string>();
  const take = (at: number) => {
    if (at !== -1) found.add(left.splice(at, 1)[0].steerId);
    return at !== -1;
  };
  const writtenOut = [...returned]
    .reverse()
    .filter((text) => !take(left.findLastIndex((s) => s.message === text)));
  for (let i = 0; i < writtenOut.length; i += 1)
    take(left.findLastIndex((s) => s.message.startsWith('/')));
  return sent.filter((s) => found.has(s.steerId)).map((s) => s.steerId);
}

export function isRateLimitMessage(msg: string): boolean {
  return /rate.?limit|429|too many requests|quota exceeded|limit reached/i.test(msg);
}
