// Where Codex keeps its chats on someone's own computer (its Terminal version and its desktop app alike), and what one
// looks like: see claude-chat-files.ts. Looked at with 0.180.0 (2026-12-30).
import type { ChatFacts, ChatFiles, FoundChat } from './chat-import.js';

/** `rollout-2026-12-30T09-36-14-<id>.jsonl`: Codex sorts its chats into folders by that day. */
export const CODEX_CHAT_FILE =
  /^rollout-(\d{4})-(\d{2})-(\d{2})T\d{2}-\d{2}-\d{2}-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/;

/** The chats another one goes on from are uploaded into this folder. */
export const CODEX_BASIS_FOLDER = 'basis';

/** What the first line of a chat says about it. */
export interface CodexChatMeta {
  id: string;
  cwd: string | null;
  version: string | null;
  /** A subagent's own chat. */
  helper: boolean;
  /** The chat it was split off from. */
  forkedFrom: string | null;
  /** It holds only what came after the split: without the other chat's file Codex can't open it. */
  needsBasis: boolean;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

const isHelper = (source: unknown): boolean =>
  typeof source === 'string'
    ? /^sub_?agent/i.test(source)
    : source !== null &&
      typeof source === 'object' &&
      Object.keys(source).some((kind) => /^sub_?agent/i.test(kind));

/** Null when the line isn't the first of a Codex chat. */
export function readCodexChatMeta(line: unknown): CodexChatMeta | null {
  const { type, payload } = (line ?? {}) as { type?: unknown; payload?: Record<string, unknown> };
  if (type !== 'session_meta' || !payload || typeof payload !== 'object') return null;
  const id = text(payload.id);
  if (!id) return null;
  const forkedFrom = text(payload.forked_from_id);
  return {
    id,
    cwd: text(payload.cwd),
    version: text(payload.cli_version),
    helper:
      isHelper(payload.source) ||
      isHelper(payload.thread_source) ||
      Boolean(payload.parent_thread_id ?? payload.parentThreadId),
    forkedFrom,
    needsBasis: forkedFrom !== null && typeof payload.forked_from_ordinal_exclusive === 'number',
  };
}

/** What the user wrote, when this line is a message of theirs. Without what the desktop app or an editor put before it. */
export function codexUserText(line: unknown): string | null {
  const { type, payload } = (line ?? {}) as { type?: unknown; payload?: Record<string, unknown> };
  if (type !== 'event_msg' || !payload) return null;
  let said: string | null = null;
  if (payload.type === 'user_message') said = text(payload.message);
  const item = payload.item as { type?: unknown; content?: unknown } | undefined;
  if (payload.type === 'item_completed' && item?.type === 'UserMessage')
    said = Array.isArray(item.content)
      ? text(
          item.content
            .map((c: { text?: unknown } | null) => (typeof c?.text === 'string' ? c.text : ''))
            .join('\n'),
        )
      : null;
  if (!said) return null;
  return (
    said
      .split(/^#+ My request for Codex:?\s*$/im)
      .at(-1)!
      .trim() || said
  );
}

function find(paths: readonly string[]): FoundChat[] {
  return paths.flatMap((path) => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    const id = CODEX_CHAT_FILE.exec(name)?.[4];
    return id ? [{ id, path, name, sideFiles: [] }] : [];
  });
}

function describe(head: string, tail: string): ChatFacts | null | 'more' {
  let meta: CodexChatMeta | null = null;
  let prompt: string | null = null;
  let lastUsedAt: number | null = null;
  for (const line of `${head}\n${tail}`.split('\n')) {
    let entry: { timestamp?: unknown } | null;
    try {
      entry = JSON.parse(line) as { timestamp?: unknown } | null;
    } catch {
      continue; // Empty, or cut where the read part begins or ends.
    }
    meta ??= readCodexChatMeta(entry);
    prompt ??= codexUserText(entry)?.replace(/\s+/g, ' ').slice(0, 200) ?? null;
    const at = typeof entry?.timestamp === 'string' ? Date.parse(entry.timestamp) : NaN;
    if (at) lastUsedAt = Math.max(lastUsedAt ?? 0, at);
  }
  if (!meta) return tail ? 'more' : null;
  if (meta.helper) return null;
  // Opened and never used. In a big chat the first message may lie outside the parts read. One split off from another
  // chat holds that one's messages, also before the first of its own.
  if (!prompt && !tail && !meta.needsBasis) return null;
  return {
    title: prompt,
    folder: meta.cwd,
    lastUsedAt,
    ...(meta.needsBasis ? { basis: meta.forkedFrom! } : {}),
  };
}

export const CODEX_CHAT_FILES: ChatFiles = {
  folder: '~/.codex/sessions',
  windowsFolder: '%USERPROFILE%\\.codex\\sessions',
  basisFolder: CODEX_BASIS_FOLDER,
  find,
  describe,
};
