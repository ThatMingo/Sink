// Claude Code's session files, reached through the workspace service (M2d).
//
// The Claude Agent SDK reads a conversation back from Claude Code's files itself (which messages are on the current
// branch, where a compaction joins them). Its readers take a `sessionStore`: an object that hands over the stored lines
// of a session. Sink gives it one that reads them through the workspace service, so the SDK keeps doing the reading
// and Sink no longer opens Claude Code's files on its own disk.
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { Readable } from 'node:stream';
import { runGit } from '../../git.js';
import { WORKSPACE_HISTORY_MAX_BYTES } from '../../workspace/client.js';
import { WorkspaceCallError } from '../../workspace/errors.js';
import { workspaceHost } from '../../workspace/host.js';
import type {
  ClaudeSdkModule,
  ClaudeSessionKey,
  ClaudeSessionStore,
  ClaudeSessionSummary,
} from './sdk-types.js';

/** Claude Code's settings folder for the agents (its sessions are in `projects/` there). */
export function getClaudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

export function claudeProjectsDir(): string {
  return path.join(getClaudeConfigDir(), 'projects');
}

/** One folder or file name, never a way out of the folder it is joined to. */
function plainName(name: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(name) && name !== '.' && name !== '..';
}

/** How much of a session file is read at once for the list: one of any size is read part by part. */
const LIST_PART_BYTES = 32 * 1024 * 1024;

/** Kinds of failure that are about one file. The others (no Workspace, wrong secret) are about all of them. */
const ONE_FILE: ReadonlySet<string> = new Set(['too_big', 'not_allowed', 'failed']);

function isMissing(err: unknown): boolean {
  return err instanceof WorkspaceCallError && err.kind === 'not_found';
}

/** The JSON lines of a stream; blank and broken lines are skipped, as Claude Code itself does. */
async function jsonLines(body: Readable): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  const lines = readline.createInterface({ input: body, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        out.push(value as Record<string, unknown>);
      }
    } catch {
      // A line cut short (Claude Code still writing it) or not JSON.
    }
  }
  return out;
}

/** The complete lines of a part of a file: the bytes after the last line end are left for the next read. */
function completeLines(buf: Buffer): { entries: Record<string, unknown>[]; used: number } {
  const end = buf.lastIndexOf(0x0a);
  if (end < 0) return { entries: [], used: 0 };
  const entries: Record<string, unknown>[] = [];
  for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line) as unknown;
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        entries.push(value as Record<string, unknown>);
      }
    } catch {
      // Not JSON: skipped, as when the whole file is read.
    }
  }
  return { entries, used: end + 1 };
}

/** A change time in whole milliseconds, rounded as Node's own `stat().mtime` is (what the SDK uses on its own disk). */
function wholeMs(mtimeMs: number): number {
  return Math.round(mtimeMs);
}

async function readAll(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** What Sink remembers of one session file for the list: how far it was read, and the SDK's summary of it. */
interface Kept {
  size: number;
  mtimeMs: number;
  /** Bytes read so far (up to the last complete line). */
  read: number;
  summary: ClaudeSessionSummary;
  /** When the newest message was written, in milliseconds; 0 when there is none. */
  lastMessageAt: number;
}

/** Sink's store, which also knows when a listed session's newest message was written. */
export interface WorkspaceSessionStore extends ClaudeSessionStore {
  /** In milliseconds. Undefined for a session that wasn't listed yet, couldn't be read, or has no message. */
  lastMessageAt(key: ClaudeSessionKey): number | undefined;
}

/**
 * The newest message among these lines. The file's own time says something else: Claude Code also adds lines nobody
 * wrote, such as what the chat cost (`cost-state`) when its program closes (seen with 2.1.358).
 */
function newestMessage(entries: Record<string, unknown>[], before: number): number {
  let newest = before;
  for (const { type, timestamp } of entries) {
    if ((type !== 'user' && type !== 'assistant') || typeof timestamp !== 'string') continue;
    newest = Math.max(newest, Date.parse(timestamp) || 0);
  }
  return newest;
}

/**
 * The store for the SDK's readers. Listing a project's sessions uses the SDK's summaries (`foldSessionSummary`),
 * which Sink keeps per file and brings up to date with only the lines added since the last look: Claude Code only
 * adds lines to a session file, so a long chat isn't read again in full each time the list is refreshed. A file that
 * got smaller, or is new, is read from the start.
 */
export function createWorkspaceSessionStore(
  sdk: () => Promise<ClaudeSdkModule>,
  opts: { onSkipped?: (message: string) => void; partBytes?: number } = {},
): WorkspaceSessionStore {
  const partBytes = opts.partBytes ?? LIST_PART_BYTES;
  /** Files without a summary, with why, so each is said once. The SDK still lists them, without a name. */
  const skipped = new Map<string, string>();
  const kept = new Map<string, Kept>();
  const busy = new Map<string, Promise<ClaudeSessionSummary | null>>();

  const folder = (projectKey: string): string | null =>
    plainName(projectKey) ? path.join(claudeProjectsDir(), projectKey) : null;

  async function sessionFiles(projectKey: string) {
    const dir = folder(projectKey);
    if (!dir) return { dir: null, files: [] };
    const { client } = await workspaceHost();
    try {
      const { entries } = await client.list(dir, { within: claudeProjectsDir() });
      const files = entries.filter(
        (e) =>
          e.type === 'file' &&
          e.name.endsWith('.jsonl') &&
          // Subagents' own files (older Claude Code kept them next to the sessions).
          !e.name.startsWith('agent-') &&
          plainName(e.name),
      );
      return { dir, files };
    } catch (err) {
      if (isMissing(err)) return { dir, files: [] };
      throw err;
    }
  }

  async function summaryOf(
    projectKey: string,
    file: string,
    sessionId: string,
    size: number,
    mtimeMs: number,
  ): Promise<ClaudeSessionSummary | null> {
    const { foldSessionSummary } = await sdk();
    if (typeof foldSessionSummary !== 'function') return null;
    const before = kept.get(file);
    if (before && before.size === size && before.mtimeMs === mtimeMs) return before.summary;
    const mtime = wholeMs(mtimeMs);
    const key = { projectKey, sessionId };
    let read = before && size >= before.size ? before.read : 0;
    let summary = read > 0 ? before?.summary : undefined;
    let lastMessageAt = (read > 0 && before?.lastMessageAt) || 0;
    const { client } = await workspaceHost();
    let length = partBytes;
    for (;;) {
      const part = await client.read(file, {
        within: claudeProjectsDir(),
        range: { start: read, end: read + length - 1 },
        timeoutMs: 60_000,
        maxBytes: WORKSPACE_HISTORY_MAX_BYTES,
      });
      const bytes = await readAll(part.body);
      const { entries, used } = completeLines(bytes);
      // One line longer than the part: read again with more of it.
      if (used === 0 && bytes.length === length) {
        length *= 2;
        continue;
      }
      summary = foldSessionSummary(summary, key, entries, { mtime });
      lastMessageAt = newestMessage(entries, lastMessageAt);
      read += used;
      if (bytes.length < length) break;
      length = partBytes;
    }
    kept.set(file, { size, mtimeMs, read, summary, lastMessageAt });
    return summary;
  }

  return {
    async load(key: ClaudeSessionKey) {
      // Only the conversation itself; subagents' own files aren't needed to show a chat.
      if (key.subpath !== undefined) return null;
      const dir = folder(key.projectKey);
      if (!dir || !plainName(key.sessionId)) return null;
      const { client } = await workspaceHost();
      try {
        const file = await client.read(path.join(dir, `${key.sessionId}.jsonl`), {
          within: claudeProjectsDir(),
          timeoutMs: 60_000,
          maxBytes: WORKSPACE_HISTORY_MAX_BYTES,
        });
        return await jsonLines(file.body);
      } catch (err) {
        if (isMissing(err)) return null;
        if (err instanceof WorkspaceCallError && err.kind === 'too_big')
          throw new Error(
            `this chat is bigger than Sink can show (${WORKSPACE_HISTORY_MAX_BYTES / 1024 / 1024} MB). Claude Code still has all of it`,
            { cause: err },
          );
        throw err;
      }
    },

    async listSessions(projectKey: string) {
      const { files } = await sessionFiles(projectKey);
      return files.map((f) => ({
        sessionId: f.name.slice(0, -'.jsonl'.length),
        mtime: wholeMs(f.mtimeMs),
      }));
    },

    async listSessionSummaries(projectKey: string) {
      const { dir, files } = await sessionFiles(projectKey);
      if (!dir) return [];
      const seen = new Set<string>();
      const out = await Promise.all(
        files.map(async (f) => {
          const file = path.join(dir, f.name);
          seen.add(file);
          let pending = busy.get(file);
          if (!pending) {
            pending = summaryOf(
              projectKey,
              file,
              f.name.slice(0, -'.jsonl'.length),
              f.size,
              f.mtimeMs,
            )
              .catch((err: unknown) => {
                // Gone between the list and the read: not in the list.
                if (isMissing(err)) return null;
                // One file Sink can't read must not take the project's other chats with it.
                if (!(err instanceof WorkspaceCallError) || !ONE_FILE.has(err.kind)) throw err;
                if (skipped.get(file) !== err.message) {
                  skipped.set(file, err.message);
                  opts.onSkipped?.(`A chat is listed without its name: ${err.message}`);
                }
                return null;
              })
              .finally(() => busy.delete(file));
            busy.set(file, pending);
          }
          return pending;
        }),
      );
      for (const file of kept.keys()) {
        if (path.dirname(file) === dir && !seen.has(file)) kept.delete(file);
      }
      return out.filter((s): s is ClaudeSessionSummary => s !== null);
    },

    lastMessageAt({ projectKey, sessionId }: ClaudeSessionKey) {
      const dir = folder(projectKey);
      return (dir && kept.get(path.join(dir, `${sessionId}.jsonl`))?.lastMessageAt) || undefined;
    },

    async delete(key: ClaudeSessionKey) {
      const dir = folder(key.projectKey);
      if (!dir || !plainName(key.sessionId) || key.subpath !== undefined) return;
      const { client } = await workspaceHost();
      // The session's file, and its folder (subagents' files, large tool outputs), as Claude Code keeps them.
      for (const target of [`${key.sessionId}.jsonl`, key.sessionId]) {
        try {
          await client.delete(
            { path: path.join(dir, target), recursive: true, within: claudeProjectsDir() },
            { timeoutMs: 60_000 },
          );
        } catch (err) {
          if (!isMissing(err)) throw err;
        }
      }
      kept.delete(path.join(dir, `${key.sessionId}.jsonl`));
    },
  };
}

/**
 * The folders whose sessions belong to a project: the project folder and, when it is a Git repository, its other
 * worktrees (the SDK lists those too when it reads Claude Code's files itself). Git runs in the Workspace.
 */
export async function claudeSessionFolders(projectPath: string): Promise<string[]> {
  const res = await runGit(projectPath, ['worktree', 'list', '--porcelain']);
  const out = [projectPath];
  if (!res.ok) return out;
  for (const line of res.stdout.toString('utf8').split('\n')) {
    if (!line.startsWith('worktree ')) continue;
    const folder = line.slice('worktree '.length);
    if (folder && !out.includes(folder) && path.resolve(folder) !== path.resolve(projectPath)) {
      out.push(folder);
    }
  }
  return out;
}
