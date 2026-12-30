// Chats of Claude Code from someone's own computer, put where Claude Code keeps this project's chats (owner,
// 2026-12-30: only when they press Import, only as new files, never over an existing one). Claude Code has no import of
// its own, but it continues a chat from its file, also one made in another folder: what it adds then carries the new
// folder (tried with 2.1.358). Its docs call the format internal, so a file goes in unchanged, byte for byte.
import crypto from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import type { Readable } from 'node:stream';
import { compareSemver } from '../../semver.js';
import { WorkspaceCallError } from '../../workspace/errors.js';
import { workspaceHost } from '../../workspace/host.js';
import type { ChatImportFile, ChatImportResult } from '../types.js';
import type { ClaudeSdkModule, ClaudeSessionStore } from './sdk-types.js';
import { claudeProjectsDir, claudeSessionFolders } from './session-store.js';

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** A chat's own file. */
const CHAT_FILE = new RegExp(`^(${UUID})\\.jsonl$`);
/** What Claude Code keeps in the folder beside it: its subagents' chats, and large tool outputs the chat points to. */
const SIDE_FILE = new RegExp(
  `^(${UUID})/(?:subagents|tool-results)(?:/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$`,
);

const WRITE_TIMEOUT_MS = 5 * 60_000;

interface CheckedChat {
  /** When its last message was written (ms), 0 when unknown. */
  lastMessageAt: number;
  /** The newest Claude Code that wrote in it. */
  version: string | null;
}

/** Reads a chat file and throws, in plain words, when it isn't a whole chat of Claude Code. */
async function checkChat(file: ChatImportFile, sessionId: string): Promise<CheckedChat> {
  const body = file.open();
  let lastByte: number | undefined;
  body.on('data', (chunk: Buffer | string) => {
    if (chunk.length > 0) lastByte = Buffer.from(chunk.slice(-1)).at(-1);
  });
  let messages = 0;
  let ownMessages = 0;
  let lastMessageAt = 0;
  let version: string | null = null;
  for await (const text of readline.createInterface({ input: body, crlfDelay: Infinity })) {
    if (!text.trim()) continue;
    let line: Record<string, unknown>;
    try {
      line = JSON.parse(text) as Record<string, unknown>;
    } catch {
      continue; // Claude Code skips a broken line too.
    }
    if (!line || (line.type !== 'user' && line.type !== 'assistant')) continue;
    if (!line.message || typeof line.message !== 'object' || line.isSidechain === true) continue;
    messages += 1;
    if (line.sessionId === sessionId) ownMessages += 1;
    if (typeof line.timestamp === 'string')
      lastMessageAt = Math.max(lastMessageAt, Date.parse(line.timestamp) || 0);
    if (typeof line.version === 'string' && /^\d+\.\d+\.\d+/.test(line.version))
      if (!version || compareSemver(line.version, version) > 0) version = line.version;
  }
  if (messages === 0) throw new Error('This is not a Claude Code chat, or it has no messages.');
  if (ownMessages === 0)
    throw new Error("The file's name doesn't belong to the chat in it. Was it renamed?");
  // Claude Code ends each line. Without the end, its next message would be joined to the cut one and be lost.
  if (lastByte !== 0x0a)
    throw new Error(
      'The file ends in the middle of a line. Close the chat on your computer, then import it again.',
    );
  return { lastMessageAt, version };
}

async function digest(body: Readable): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of body) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

function isKind(err: unknown, kind: WorkspaceCallError['kind']): boolean {
  return err instanceof WorkspaceCallError && err.kind === kind;
}

async function exists(file: string): Promise<boolean> {
  const { client } = await workspaceHost();
  try {
    await client.stat(file, { within: claudeProjectsDir() });
    return true;
  } catch (err) {
    if (isKind(err, 'not_found')) return false;
    throw err;
  }
}

/** Adds a file under a free name. False when something is there already; that is never changed. */
async function addFile(target: string, file: ChatImportFile): Promise<boolean> {
  const { client } = await workspaceHost();
  try {
    await client.write(target, file.open(), {
      within: claudeProjectsDir(),
      exclusive: true,
      mkdirs: true,
      // As Claude Code keeps its own.
      mode: 0o600,
      timeoutMs: WRITE_TIMEOUT_MS,
    });
    return true;
  } catch (err) {
    if (isKind(err, 'already_exists')) return false;
    throw err;
  }
}

/** Whether the file in the Workspace holds the same as this one: left by an import that broke off. */
async function same(target: string, file: ChatImportFile): Promise<boolean> {
  const { client } = await workspaceHost();
  const there = await client.read(target, {
    within: claudeProjectsDir(),
    timeoutMs: WRITE_TIMEOUT_MS,
  });
  const [a, b] = await Promise.all([digest(there.body), digest(file.open())]);
  return a === b;
}

/** The folder of a project's chats, named by the SDK itself: how Claude Code makes the name is its own business. */
async function chatFolder(
  mod: ClaudeSdkModule,
  store: ClaudeSessionStore,
  projectPath: string,
): Promise<string> {
  let key: string | null = null;
  await mod.listSessions?.({
    dir: projectPath,
    sessionStore: {
      ...store,
      listSessions: async (projectKey) => {
        key ??= projectKey;
        return [];
      },
      listSessionSummaries: async (projectKey) => {
        key ??= projectKey;
        return [];
      },
    },
  });
  if (!key || !/^[A-Za-z0-9._-]+$/.test(key) || /^\.+$/.test(key))
    throw new Error("Claude Code's folder for this project could not be found");
  return path.join(claudeProjectsDir(), key);
}

export async function importClaudeChats(opts: {
  mod: ClaudeSdkModule;
  sessionStore: ClaudeSessionStore;
  /** The Claude Code that will continue the chats. */
  installedVersion: string | null;
  projectPath: string;
  files: ChatImportFile[];
}): Promise<ChatImportResult[]> {
  const { mod, sessionStore, installedVersion, projectPath, files } = opts;
  const results: ChatImportResult[] = [];
  const chats: Array<{ file: ChatImportFile; id: string; checked: CheckedChat }> = [];
  for (const file of files) {
    const id = CHAT_FILE.exec(file.relativePath)?.[1];
    if (!id) {
      // Files beside a chat go with it, below.
      if (!file.relativePath.includes('/'))
        results.push({
          file: file.relativePath,
          status: 'refused',
          message: 'This is not the name of a Claude Code chat.',
        });
      continue;
    }
    try {
      chats.push({ file, id, checked: await checkChat(file, id) });
    } catch (err) {
      results.push({
        file: file.relativePath,
        status: 'refused',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
  if (chats.length === 0) return results;

  // In a Sink that never had a Claude Code chat this folder isn't there yet.
  const { client } = await workspaceHost();
  await client.mkdir({ path: claudeProjectsDir(), recursive: true });
  const target = await chatFolder(mod, sessionStore, projectPath);
  const folders = [target];
  for (const dir of (await claudeSessionFolders(projectPath)).slice(1))
    folders.push(await chatFolder(mod, sessionStore, dir));

  // Claude Code orders chats by when their file changed: the one used last goes in last.
  chats.sort((a, b) => a.checked.lastMessageAt - b.checked.lastMessageAt);
  for (const { file, id, checked } of chats) {
    const result = { file: file.relativePath, externalSessionId: id };
    let there = false;
    for (const folder of folders) there ||= await exists(path.join(folder, `${id}.jsonl`));
    if (there) {
      results.push({ ...result, status: 'there' });
      continue;
    }
    // The chat itself goes in last, so Claude Code never sees one whose other files are still on their way.
    let clash = false;
    for (const side of files) {
      if (SIDE_FILE.exec(side.relativePath)?.[1] !== id) continue;
      const to = path.join(target, side.relativePath);
      if (!(await addFile(to, side)) && !(await same(to, side))) clash = true;
      if (clash) break;
    }
    if (clash) {
      results.push({
        file: file.relativePath,
        status: 'refused',
        message: 'Claude Code already has other files of this chat here, and Sink changes none.',
      });
      continue;
    }
    if (!(await addFile(path.join(target, `${id}.jsonl`), file))) {
      results.push({ ...result, status: 'there' });
      continue;
    }
    const newer =
      checked.version && installedVersion && compareSemver(checked.version, installedVersion) > 0;
    results.push({
      ...result,
      status: 'added',
      ...(newer
        ? {
            message: `This chat was made with Claude Code ${checked.version}, and Sink has ${installedVersion}. If it doesn't go on, update Claude Code in Settings → Harnesses.`,
          }
        : {}),
    });
  }
  return results;
}
