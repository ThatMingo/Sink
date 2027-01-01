// Where Claude Code keeps its chats on someone's own computer, and what one looks like: read by the browser to list
// them (Import chats) and by the server to check them. Looked at with 2.1.358 (2026-12-30). Its docs call the format
// internal, so everything here may be missing: then the list says less, and the server still decides what is a chat.
import type { ChatFacts, ChatFiles, FoundChat } from './chat-import.js';

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** A chat's own file. */
export const CLAUDE_CHAT_FILE = new RegExp(`^(${UUID})\\.jsonl$`);
/** What Claude Code keeps in the folder beside it: its subagents' chats, and large tool outputs the chat points to. */
export const CLAUDE_SIDE_FILE = new RegExp(
  `^(${UUID})/(?:subagents|tool-results)(?:/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$`,
);
const SIDE_IN_PATH = new RegExp(`(?:^|/)(${UUID}/(?:subagents|tool-results)/.+)$`);

function find(paths: readonly string[]): FoundChat[] {
  const chats = new Map<string, FoundChat>();
  const sides: Array<{ chat: string; path: string; relativePath: string }> = [];
  for (const path of paths) {
    const side = SIDE_IN_PATH.exec(path)?.[1];
    if (side) {
      const id = CLAUDE_SIDE_FILE.exec(side)?.[1];
      const folder = path.slice(0, path.length - side.length);
      if (id) sides.push({ chat: `${folder}${id}.jsonl`, path, relativePath: side });
      continue;
    }
    const name = path.slice(path.lastIndexOf('/') + 1);
    const id = CLAUDE_CHAT_FILE.exec(name)?.[1];
    if (id) chats.set(path, { id, path, name, sideFiles: [] });
  }
  for (const { chat, path, relativePath } of sides)
    chats.get(chat)?.sideFiles.push({ path, relativePath });
  return [...chats.values()];
}

/** What the user wrote, without what Claude Code or an editor adds around it (`<ide_opened_file>…`). */
function writtenText(content: unknown): string | null {
  const parts = Array.isArray(content)
    ? content.map((p: { type?: unknown; text?: unknown } | null) =>
        p?.type === 'text' ? p.text : null,
      )
    : [content];
  for (const part of parts) {
    if (typeof part !== 'string') continue;
    const text = part.replace(/\s+/g, ' ').trim();
    if (text && !/^(?:<[a-z]|\[Request interrupted)/.test(text)) return text.slice(0, 200);
  }
  return null;
}

/** A worktree's chats stand with their project: the desktop app makes them in `<project>/.claude/worktrees/…`. */
function projectFolder(cwd: string): string {
  return cwd.replace(/[\\/]\.claude[\\/]worktrees[\\/].*$/, '');
}

function describe(head: string, tail: string): ChatFacts | null | 'more' {
  let folder: string | null = null;
  let prompt: string | null = null;
  let lastUsedAt: number | null = null;
  let isChat = false;
  const titles: { custom?: string; ai?: string; summary?: string } = {};
  for (const text of `${head}\n${tail}`.split('\n')) {
    let line: Record<string, unknown>;
    try {
      line = JSON.parse(text) as Record<string, unknown>;
    } catch {
      continue; // Empty, or cut where the read part begins or ends.
    }
    if (!line || typeof line !== 'object' || line.isSidechain === true) continue;
    if (typeof line.customTitle === 'string') titles.custom = line.customTitle.trim();
    if (typeof line.aiTitle === 'string') titles.ai = line.aiTitle.trim();
    if (line.type === 'summary' && typeof line.summary === 'string')
      titles.summary = line.summary.trim();
    if (typeof line.cwd === 'string' && line.cwd) folder ??= projectFolder(line.cwd);
    if (line.type !== 'user' && line.type !== 'assistant') continue;
    isChat = true;
    const at = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
    if (at) lastUsedAt = Math.max(lastUsedAt ?? 0, at);
    if (line.type === 'user' && line.isMeta !== true)
      prompt ??= writtenText((line.message as { content?: unknown } | undefined)?.content);
  }
  if (!isChat) return tail ? 'more' : null;
  return {
    title: titles.custom || titles.ai || titles.summary || prompt,
    folder,
    lastUsedAt,
  };
}

export const CLAUDE_CHAT_FILES: ChatFiles = {
  folder: '~/.claude/projects',
  windowsFolder: '%USERPROFILE%\\.claude\\projects',
  find,
  describe,
};
