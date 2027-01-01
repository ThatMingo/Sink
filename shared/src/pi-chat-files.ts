// Where Pi keeps its chats on someone's own computer, and what one looks like: see claude-chat-files.ts. Looked at with
// 1.12.0 (2026-12-30).
import type { ChatFacts, ChatFiles, FoundChat } from './chat-import.js';

/** `2026-12-30T09-36-13-257Z_<id>.jsonl`. */
export const PI_CHAT_FILE = /^\d{4}-\d{2}-\d{2}T[\dZ-]+_([A-Za-z0-9][A-Za-z0-9._-]*)\.jsonl$/;

interface PiLine {
  type?: unknown;
  id?: unknown;
  cwd?: unknown;
  name?: unknown;
  parentSession?: unknown;
  timestamp?: unknown;
  message?: { role?: unknown; content?: unknown };
}

/** What the user wrote, when this line is a message of theirs. */
export function piUserText(line: PiLine | null): string | null {
  if (line?.type !== 'message' || line.message?.role !== 'user') return null;
  const { content } = line.message;
  const parts = Array.isArray(content) ? content : [{ type: 'text', text: content }];
  for (const part of parts as Array<{ type?: unknown; text?: unknown } | null>)
    if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim())
      return part.text.trim();
  return null;
}

function find(paths: readonly string[]): FoundChat[] {
  return paths.flatMap((path) => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const id = PI_CHAT_FILE.exec(name)?.[1];
    return id ? [{ id, path, name, sideFiles: [] }] : [];
  });
}

function describe(head: string, tail: string): ChatFacts | null | 'more' {
  let first: PiLine | null = null;
  let name: string | null = null;
  let prompt: string | null = null;
  let lastUsedAt: number | null = null;
  for (const text of `${head}\n${tail}`.split('\n')) {
    let line: PiLine | null;
    try {
      line = JSON.parse(text) as PiLine | null;
    } catch {
      continue; // Empty, or cut where the read part begins or ends.
    }
    if (!first && line?.type === 'session') first = line;
    if (line?.type === 'session_info' && typeof line.name === 'string') name = line.name.trim();
    prompt ??= piUserText(line)?.replace(/\s+/g, ' ').slice(0, 200) ?? null;
    const at = typeof line?.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
    if (at) lastUsedAt = Math.max(lastUsedAt ?? 0, at);
  }
  if (!first && tail) return 'more';
  if (!first || (!prompt && !tail)) return null;
  // A subagent's chat, as the subagents add-on names it.
  if (first.parentSession && /#[a-f0-9]{8}$/i.test(name ?? '')) return null;
  return {
    title: name || prompt,
    folder: typeof first.cwd === 'string' ? first.cwd : null,
    lastUsedAt,
  };
}

export const PI_CHAT_FILES: ChatFiles = {
  folder: '~/.pi/agent/sessions',
  windowsFolder: '%USERPROFILE%\\.pi\\agent\\sessions',
  find,
  describe,
};
