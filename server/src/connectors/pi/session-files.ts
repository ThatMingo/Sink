// Pi's own session files: finding them and reading a conversation back, without starting Pi. The files are in the
// Workspace and are reached through the workspace service (M2d).
import os from 'node:os';
import path from 'node:path';
import type { ContextUsage, StepItem, Turn, WorkBlockItem, WorkBlockProseItem } from '@sink/shared';
import { WORKSPACE_HISTORY_MAX_BYTES } from '../../workspace/client.js';
import { workspaceHost } from '../../workspace/host.js';
import { lookAt } from '../../workspace/look.js';
import type { HarnessProvider, LoadedSessionTranscript } from '../types.js';
import { piErrorWords } from './error-words.js';
import {
  classifyPiTool,
  extractTextFromPiContent,
  piToolAnswerText,
  piFileDiff,
  piReportEvent,
} from './events.js';
import { piModelName } from './models.js';

// ----------------------------------------------------------------------------
// Pi Native Session JSONL Discovery & Transcript Loading (Zero Process Spawn)
// ----------------------------------------------------------------------------

interface PiSessionHeader {
  type: 'session';
  version?: number;
  id?: string;
  timestamp?: string;
  cwd?: string;
  parentSession?: string;
}

export interface PiSessionEntry {
  type: string;
  id?: string;
  parentId?: string | null;
  timestamp?: string;
  name?: string;
  provider?: string;
  modelId?: string;
  thinkingLevel?: string;
  message?: {
    role?: string;
    content?: unknown;
    timestamp?: number | string;
    toolCallId?: string;
    toolName?: string;
    isError?: boolean;
    details?: Record<string, unknown>;
    usage?: Record<string, unknown>;
    model?: string;
    provider?: string;
    errorMessage?: string;
    stopReason?: string;
  };
  summary?: string;
  customType?: string;
  content?: unknown;
  display?: boolean;
  data?: Record<string, unknown> & { sessionFile?: string };
}

function encodePiCwdDirName(projectPath: string): string {
  const normalized = path.resolve(projectPath);
  const replaced = normalized.replace(/^[/\\]+/, '').replace(/[/\\:]/g, '-');
  return `--${replaced}--`;
}

export async function getPiSessionSearchRoots(piAgentDir: string): Promise<string[]> {
  const roots = [path.join(piAgentDir, 'sessions')];
  const homeSessions = path.join(os.homedir(), '.pi', 'agent', 'sessions');
  if (
    path.resolve(homeSessions) !== path.resolve(roots[0]) &&
    (await lookAt(homeSessions))?.type === 'directory'
  ) {
    roots.push(homeSessions);
  }
  return roots;
}

/** The sessions folder a file is in, or null when it is in none of them. */
export async function piSessionsRootOf(piAgentDir: string, file: string): Promise<string | null> {
  const resolved = path.resolve(file);
  for (const root of await getPiSessionSearchRoots(piAgentDir)) {
    if (resolved.startsWith(`${path.resolve(root)}${path.sep}`)) return root;
  }
  return null;
}

async function readAll(body: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** A session file's first line never changes (Pi writes the header once), so it is read once per file. */
const headers = new Map<string, PiSessionHeader | null>();

async function readFirstLine(filePath: string): Promise<{ line: string; whole: boolean } | null> {
  try {
    const { client } = await workspaceHost();
    const part = await client.read(filePath, { range: { start: 0, end: 4095 }, maxBytes: 4096 });
    const chunk = (await readAll(part.body)).toString('utf8');
    if (!chunk) return null;
    const newlineIdx = chunk.indexOf('\n');
    return newlineIdx >= 0
      ? { line: chunk.slice(0, newlineIdx), whole: true }
      : { line: chunk, whole: false };
  } catch {
    return null;
  }
}

export async function parseSessionHeader(filePath: string): Promise<PiSessionHeader | null> {
  if (headers.has(filePath)) return headers.get(filePath) ?? null;
  const first = await readFirstLine(filePath);
  if (!first) return null;
  let header: PiSessionHeader | null = null;
  try {
    const parsed = JSON.parse(first.line) as PiSessionHeader;
    if (parsed && parsed.type === 'session') header = parsed;
  } catch {
    header = null;
  }
  // Only a complete first line is kept: a file Pi is still starting is read again next time.
  if (first.whole) headers.set(filePath, header);
  return header;
}

async function listFolder(dir: string) {
  const { client } = await workspaceHost();
  try {
    return (await client.list(dir)).entries;
  } catch {
    // Not there, or unreadable.
    return null;
  }
}

export async function collectProjectSessionFiles(
  piAgentDir: string,
  projectPath: string,
): Promise<string[]> {
  const resolvedProject = path.resolve(projectPath);
  const encodedDir = encodePiCwdDirName(resolvedProject);
  const matchedFiles: string[] = [];
  const seenPaths = new Set<string>();

  for (const root of await getPiSessionSearchRoots(piAgentDir)) {
    const top = await listFolder(root);
    if (!top) continue;

    // 1. Direct encoded folder match
    const directDir = path.join(root, encodedDir);
    const candidateDirs = new Set<string>();
    if (top.some((e) => e.name === encodedDir && e.type === 'directory')) {
      candidateDirs.add(directDir);
    }

    // 2. Also scan sibling folders in case Pi encoded cwd slightly differently
    for (const entry of top) {
      if (entry.type === 'directory') {
        candidateDirs.add(path.join(root, entry.name));
      } else if (entry.type === 'file' && entry.name.endsWith('.jsonl')) {
        const full = path.join(root, entry.name);
        const header = await parseSessionHeader(full);
        if (header?.cwd && path.resolve(header.cwd) === resolvedProject) {
          if (!seenPaths.has(full)) {
            seenPaths.add(full);
            matchedFiles.push(full);
          }
        }
      }
    }

    for (const dir of candidateDirs) {
      const entries = await listFolder(dir);
      if (!entries) continue;
      const isDirect = dir === directDir;
      for (const e of entries) {
        if (!e.name.endsWith('.jsonl')) continue;
        const full = path.join(dir, e.name);
        if (seenPaths.has(full)) continue;
        const header = await parseSessionHeader(full);
        if (header?.cwd) {
          if (path.resolve(header.cwd) === resolvedProject) {
            seenPaths.add(full);
            matchedFiles.push(full);
          }
        } else if (isDirect) {
          seenPaths.add(full);
          matchedFiles.push(full);
        }
      }
    }
  }

  return matchedFiles;
}

/** The text a turn starts with stands before its work, and the text it ends with is its answer, as in a live turn. */
function settleMessages(turn: Turn): void {
  const isMessage = (item: WorkBlockItem | undefined): item is WorkBlockProseItem =>
    item?.type === 'prose' && !item.harnessEvent;
  if (isMessage(turn.workItems.at(-1))) {
    turn.answerText = (turn.workItems.pop() as WorkBlockProseItem).text;
  }
  const before: string[] = [];
  while (isMessage(turn.workItems[0])) {
    before.push((turn.workItems.shift() as WorkBlockProseItem).text);
  }
  turn.preWorkText = before.join('\n\n');
}

/** A session file read through the Workspace: its text and when it last changed. */
export async function readSessionFile(
  filePath: string,
): Promise<{ text: string; size: number; mtimeMs: number }> {
  const { client } = await workspaceHost();
  const file = await client.read(filePath, {
    timeoutMs: 60_000,
    maxBytes: WORKSPACE_HISTORY_MAX_BYTES,
  });
  const data = await readAll(file.body);
  return { text: data.toString('utf8'), size: file.size, mtimeMs: file.mtimeMs };
}

export function parseSessionEntries(content: string): {
  header: PiSessionHeader | null;
  entries: PiSessionEntry[];
} {
  const lines = content.split(/\r?\n/);
  let header: PiSessionHeader | null = null;
  const entries: PiSessionEntry[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as PiSessionEntry;
      if (!header && parsed.type === 'session') {
        header = parsed as unknown as PiSessionHeader;
      } else {
        entries.push(parsed);
      }
    } catch {
      // Skip partial/corrupt JSONL lines gracefully.
    }
  }

  return { header, entries };
}

function extractLinearBranch(entries: PiSessionEntry[]): PiSessionEntry[] {
  if (entries.length === 0) return [];
  const byId = new Map<string, PiSessionEntry>();
  let hasParentLinks = false;

  for (const entry of entries) {
    if (entry.id) {
      byId.set(entry.id, entry);
    }
    if (entry.parentId) {
      hasParentLinks = true;
    }
  }

  if (!hasParentLinks) {
    return entries;
  }

  // Walk backwards from the most recent entry with an id to reconstruct the active branch.
  let leaf: PiSessionEntry | undefined;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (entries[i].id) {
      leaf = entries[i];
      break;
    }
  }
  if (!leaf) return entries;

  const branch: PiSessionEntry[] = [];
  const visited = new Set<string>();
  let curr: PiSessionEntry | undefined = leaf;
  while (curr) {
    if (curr.id) {
      if (visited.has(curr.id)) break;
      visited.add(curr.id);
    }
    branch.push(curr);
    if (!curr.parentId) break;
    curr = byId.get(curr.parentId);
  }

  branch.reverse();
  return branch;
}

export function deriveSessionIdFromFile(filePath: string, header: PiSessionHeader | null): string {
  if (header?.id && typeof header.id === 'string') return header.id;
  const base = path.basename(filePath, '.jsonl');
  const underscoreIdx = base.lastIndexOf('_');
  if (underscoreIdx >= 0 && underscoreIdx + 1 < base.length) {
    return base.slice(underscoreIdx + 1);
  }
  return base;
}

export function toIsoTimestamp(ts: string | number | undefined, fallback: string): string {
  if (typeof ts === 'string' && ts.trim()) {
    const parsed = Date.parse(ts);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    return new Date(ts).toISOString();
  }
  return fallback;
}

// Pi persists the user message timestamp from the RPC event in its session entry.
export function piUserMessageId(timestamp: string | number | undefined): string | undefined {
  const ms = typeof timestamp === 'string' ? Date.parse(timestamp) : timestamp;
  return typeof ms === 'number' && Number.isFinite(ms) ? `pi-user:${ms}` : undefined;
}

export async function parsePiTranscriptFromFile(
  filePath: string,
  projectPath: string,
  sessionIdFallback: string,
  providers?: readonly HarnessProvider[],
): Promise<LoadedSessionTranscript> {
  const file = await readSessionFile(filePath);
  const mtimeIso = new Date(file.mtimeMs).toISOString();
  const { header, entries } = parseSessionEntries(file.text);
  const branch = extractLinearBranch(entries);

  let title: string | undefined;
  let currentModel: string | null = null;
  let currentProvider: unknown = null;
  let currentEffort: string | null = null;
  let latestUsage: ContextUsage | null = null;

  const turns: Turn[] = [];
  const internalTurnIds: string[] = [];
  let currentTurn: Turn | null = null;
  const stepByToolCallId = new Map<string, StepItem>();
  let turnCounter = 0;

  for (const entry of branch) {
    const entryTs = toIsoTimestamp(entry.timestamp, mtimeIso);

    if (entry.type === 'session_info' && typeof entry.name === 'string' && entry.name.trim()) {
      title = entry.name.trim();
      continue;
    }

    if (entry.type === 'model_change' && typeof entry.modelId === 'string') {
      currentModel = entry.modelId;
      currentProvider = entry.provider;
      continue;
    }

    if (entry.type === 'thinking_level_change' && typeof entry.thinkingLevel === 'string') {
      currentEffort = entry.thinkingLevel;
      continue;
    }

    // The counts before a compaction no longer say how full the window is.
    if (entry.type === 'compaction') latestUsage = null;

    const report = piReportEvent(entry, entryTs);
    if (report && currentTurn) {
      (currentTurn.harnessEvents ??= []).push(report);
      currentTurn.workItems.push({
        type: 'prose',
        id: report.id,
        text: report.label,
        createdAt: entryTs,
        harnessEvent: report,
      });
      continue;
    }
    if (entry.type !== 'message' || !entry.message) {
      continue;
    }

    const msg = entry.message;
    const msgTs = toIsoTimestamp(msg.timestamp, entryTs);

    if (msg.role === 'user') {
      const userText = extractTextFromPiContent(msg.content).trim();
      if (!title && userText) {
        title = userText.split(/\r?\n/)[0].slice(0, 80);
      }

      // Close previous turn
      if (currentTurn && !currentTurn.completedAt) {
        currentTurn.completedAt = msgTs;
        const dur = Date.parse(msgTs) - Date.parse(currentTurn.startedAt);
        if (Number.isFinite(dur) && dur >= 0) currentTurn.durationMs = dur;
      }

      turnCounter += 1;
      currentTurn = {
        id: entry.id || `pi-turn-${turnCounter}`,
        externalTurnId: piUserMessageId(msg.timestamp) ?? entry.id,
        sessionId: sessionIdFallback,
        harnessId: 'pi',
        userMessage: {
          id: entry.id || `pi-user-${turnCounter}`,
          text: userText,
          attachments: [],
          createdAt: msgTs,
        },
        status: 'completed',
        startedAt: msgTs,
        completedAt: msgTs,
        durationMs: 0,
        preWorkText: '',
        workItems: [],
        answerText: '',
        modelUsed: currentModel,
        effortUsed: currentEffort,
      };
      turns.push(currentTurn);
      continue;
    }

    if (msg.role === 'system' && !currentTurn && entry.id) internalTurnIds.push(entry.id);
    if (msg.role !== 'assistant' && msg.role !== 'toolResult') continue;

    if (!currentTurn) {
      // Orphan assistant/tool message before any user message
      turnCounter += 1;
      currentTurn = {
        id: entry.id || `pi-turn-${turnCounter}`,
        sessionId: sessionIdFallback,
        harnessId: 'pi',
        userMessage: {
          id: `pi-user-${turnCounter}`,
          text: '',
          attachments: [],
          createdAt: msgTs,
        },
        status: 'completed',
        startedAt: msgTs,
        completedAt: msgTs,
        preWorkText: '',
        workItems: [],
        answerText: '',
        modelUsed: currentModel,
        effortUsed: currentEffort,
      };
      turns.push(currentTurn);
    }

    if (msg.role === 'assistant') {
      if (typeof msg.model === 'string' && msg.model) {
        currentModel = msg.model;
        currentProvider = msg.provider;
        currentTurn.modelUsed = msg.model;
      }

      if (msg.usage && typeof msg.usage === 'object') {
        const u = msg.usage;
        const input = typeof u.input === 'number' ? u.input : 0;
        const output = typeof u.output === 'number' ? u.output : 0;
        const cacheRead = typeof u.cacheRead === 'number' ? u.cacheRead : 0;
        const cacheWrite = typeof u.cacheWrite === 'number' ? u.cacheWrite : 0;
        const total =
          typeof u.totalTokens === 'number'
            ? u.totalTokens
            : input + output + cacheRead + cacheWrite;
        if (total > 0) {
          const maxTokens = 128_000;
          latestUsage = {
            usedTokens: total,
            maxTokens,
            percentage: Math.min(100, Math.round((total / maxTokens) * 1000) / 10),
            inputTokens: input || undefined,
            outputTokens: output || undefined,
            cachedTokens: cacheRead || undefined,
            updatedAt: msgTs,
          };
        }
      }

      const blocks = Array.isArray(msg.content)
        ? (msg.content as Array<Record<string, unknown>>)
        : typeof msg.content === 'string'
          ? [{ type: 'text', text: msg.content }]
          : [];

      // Text keeps its place between the thinking and the tool calls around it, as it did live.
      const textParts: string[] = [];
      let blockIdx = 0;
      const placeText = () => {
        const text = textParts.splice(0).join('\n').trim();
        if (text)
          currentTurn!.workItems.push({
            id: `${entry.id || turnCounter}-prose-${blockIdx}`,
            type: 'prose',
            text,
            streaming: false,
            createdAt: msgTs,
          });
      };

      for (const block of blocks) {
        blockIdx += 1;
        if (
          block.type === 'thinking' &&
          typeof block.thinking === 'string' &&
          block.thinking.trim()
        ) {
          placeText();
          const item: WorkBlockItem = {
            id: `${entry.id || turnCounter}-think-${blockIdx}`,
            type: 'thinking',
            text: block.thinking,
            streaming: false,
            startedAt: msgTs,
            completedAt: msgTs,
          };
          currentTurn.workItems.push(item);
        } else if (block.type === 'toolCall' || block.type === 'tool_use') {
          placeText();
          const toolCallId =
            (typeof block.id === 'string' && block.id) ||
            `${entry.id || turnCounter}-tool-${blockIdx}`;
          const toolName = (typeof block.name === 'string' && block.name) || 'tool';
          const args =
            block.arguments && typeof block.arguments === 'object'
              ? (block.arguments as Record<string, unknown>)
              : block.input && typeof block.input === 'object'
                ? (block.input as Record<string, unknown>)
                : undefined;
          const classified = classifyPiTool(toolName, args, projectPath);
          const step: StepItem = {
            id: toolCallId,
            turnId: currentTurn.id,
            sessionId: sessionIdFallback,
            toolCallId,
            kind: classified.kind,
            toolName,
            verb: classified.verb,
            target: classified.target,
            cwd: classified.cwd,
            subagentName: classified.subagentName,
            subagentId: classified.subagentId,
            status: 'completed',
            startedAt: msgTs,
            completedAt: msgTs,
            input: args,
          };
          stepByToolCallId.set(toolCallId, step);
          currentTurn.workItems.push({
            id: `step-${toolCallId}`,
            type: 'step',
            step,
          });
        } else if (block.type === 'text' && typeof block.text === 'string') {
          textParts.push(block.text);
        }
      }

      placeText();

      if (msg.stopReason === 'error' || msg.errorMessage) {
        currentTurn.status = 'failed';
        currentTurn.error = msg.errorMessage
          ? piErrorWords(msg.errorMessage.trim(), msg.provider, providers)
          : 'Turn failed';
      }

      currentTurn.completedAt = msgTs;
      const dur = Date.parse(msgTs) - Date.parse(currentTurn.startedAt);
      if (Number.isFinite(dur) && dur >= 0) currentTurn.durationMs = dur;
      continue;
    }

    if (msg.role === 'toolResult') {
      const toolCallId = typeof msg.toolCallId === 'string' ? msg.toolCallId : '';
      const step = toolCallId ? stepByToolCallId.get(toolCallId) : undefined;
      if (step) {
        const outputText = piToolAnswerText(msg.content);
        step.output = outputText || null;
        step.completedAt = msgTs;
        const dur = Date.parse(msgTs) - Date.parse(step.startedAt);
        if (Number.isFinite(dur) && dur >= 0) step.durationMs = dur;
        if (msg.isError) {
          step.status =
            /denied by user|approval was not granted|blocked by pi-kit permissions/i.test(
              outputText,
            )
              ? 'denied'
              : 'failed';
          step.error = outputText || 'Tool failed';
        } else {
          step.status = 'completed';
        }
        if (msg.details && typeof msg.details.diff === 'string' && step.target) {
          const diff = piFileDiff(step.target, msg.details);
          step.diff = diff;
          step.additions = diff.additions;
          step.deletions = diff.deletions;
        }
        if (msg.details && typeof msg.details.exitCode === 'number') {
          step.exitCode = msg.details.exitCode;
        }
      }
      continue;
    }
  }

  for (const turn of turns) settleMessages(turn);

  return {
    turns,
    internalTurnIds,
    title: title || (header?.id ? `Pi session ${header.id.slice(0, 8)}` : undefined),
    model: piModelName(currentProvider, currentModel),
    effort: currentEffort,
    contextUsage: latestUsage,
  };
}
