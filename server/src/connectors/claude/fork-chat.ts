// A new chat of Claude Code that holds another one up to a message, made by the Agent SDK itself (`forkSession`, tried
// with 0.3.358). The SDK gives Sink the new chat's lines, and Sink adds them as a new file where Claude Code keeps the
// project's chats. The first chat is only read.
import path from 'node:path';
import { Readable } from 'node:stream';
import { addNewFile } from '../import-files.js';
import type { ChatForkPoint, ForkedChat } from '../types.js';
import type { ClaudeSdkModule, ClaudeSessionStore } from './sdk-types.js';
import { claudeProjectsDir, claudeSessionFolders } from './session-store.js';

const jsonLines = (lines: Record<string, unknown>[]) =>
  lines.map((line) => `${JSON.stringify(line)}\n`);

export async function forkClaudeChat(opts: {
  mod: ClaudeSdkModule;
  sessionStore: ClaudeSessionStore;
  projectPath: string;
  sessionId: string;
  point: ChatForkPoint;
  title: string;
}): Promise<ForkedChat> {
  const { mod, sessionStore, sessionId, point, title } = opts;
  if (typeof mod.forkSession !== 'function')
    throw new Error('This Claude Agent SDK cannot fork chats. Update Claude Code.');
  for (const dir of await claudeSessionFolders(opts.projectPath)) {
    let lines: Record<string, unknown>[] | null = null;
    // The SDK names the folder; the lines are read once, so the place to cut and the copy are of the same moment.
    await mod.getSessionMessages?.(sessionId, {
      dir,
      sessionStore: {
        ...sessionStore,
        load: async (key) => (lines = await sessionStore.load(key)),
      },
    });
    const read = lines as Record<string, unknown>[] | null;
    if (!read?.length) continue;

    // Claude Code hangs each line on the one before it: what the next message hangs on is the end of this turn, also
    // when that is no message (a hook's note, a stopped command).
    let upToMessageId: string | undefined;
    if (point.next) {
      const parent = read.find((line) => line.uuid === point.next)?.parentUuid;
      if (typeof parent !== 'string')
        throw new Error('Claude Code has no message to fork this chat after.');
      upToMessageId = parent;
    }

    const turnIds = new Map<string, string>();
    const forked = await mod.forkSession(sessionId, {
      dir,
      upToMessageId,
      title,
      sessionStore: {
        load: async (key) => (key.subpath === undefined ? read : null),
        append: async (key, entries) => {
          for (const { uuid, forkedFrom } of entries) {
            const from = (forkedFrom as { messageUuid?: unknown } | undefined)?.messageUuid;
            if (typeof from === 'string' && typeof uuid === 'string') turnIds.set(from, uuid);
          }
          if (!/^[A-Za-z0-9._-]+$/.test(`${key.projectKey}${key.sessionId}`))
            throw new Error("Claude Code's folder for this project could not be found");
          const name = `${key.sessionId}.jsonl`;
          const added = await addNewFile(
            path.join(claudeProjectsDir(), key.projectKey, name),
            { relativePath: name, open: () => Readable.from(jsonLines(entries)) },
            claudeProjectsDir(),
          );
          if (!added) throw new Error('Claude Code already has a chat of that name.');
        },
      },
    });
    if (!turnIds.has(point.last))
      throw new Error('The message to fork after did not come along in the new chat.');
    return { externalSessionId: forked.sessionId, turnIds };
  }
  throw new Error('Claude Code no longer has this chat.');
}
