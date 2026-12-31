// Chats of Codex from someone's own computer (owner, 2026-12-30: only when they press Import, only as new files). Codex
// opens a file only when it lies among its own chats, so it is added there, unchanged, under the day in its name. The
// chat still names the folder it was made in; Codex itself then makes a copy of it for the project (`thread/fork` with
// the file's path, which Codex marks as unstable; tried with 0.180.0). That copy holds only what comes after it and
// points to the file, so the file stays.
import path from 'node:path';
import {
  CODEX_BASIS_FOLDER,
  CODEX_CHAT_FILE,
  codexUserText,
  readCodexChatMeta,
  type CodexChatMeta,
} from '@sink/shared';
import { compareSemver } from '../../semver.js';
import { workspaceHost } from '../../workspace/host.js';
import type { CodexRpcClient } from '../codex-rpc.js';
import { addNewFile, holdsSame, readChatLines } from '../import-files.js';
import type { ChatImportFile, ChatImportResult } from '../types.js';
import { readCodexSessionMetas } from './session-files.js';

const FORK_TIMEOUT_MS = 2 * 60_000;
const OTHER_MESSAGES =
  'Codex already has this chat here with other messages in it, and Sink changes none.';

interface CheckedChat {
  file: ChatImportFile;
  /** The file's own name, without the folder it was uploaded in. */
  name: string;
  meta: CodexChatMeta;
  lastUsedAt: number;
}

async function checkChat(file: ChatImportFile): Promise<CheckedChat> {
  const name = path.posix.basename(file.relativePath);
  const id = CODEX_CHAT_FILE.exec(name)?.[4];
  if (!id) throw new Error('This is not the name of a Codex chat.');
  const found: { meta: CodexChatMeta | null } = { meta: null };
  let messages = 0;
  let lastUsedAt = 0;
  await readChatLines(file, (line) => {
    found.meta ??= readCodexChatMeta(line);
    if (codexUserText(line)) messages += 1;
    if (typeof line.timestamp === 'string')
      lastUsedAt = Math.max(lastUsedAt, Date.parse(line.timestamp) || 0);
  });
  const { meta } = found;
  if (!meta || (messages === 0 && !meta.needsBasis))
    throw new Error('This is not a Codex chat, or it has no messages.');
  if (meta.id !== id)
    throw new Error("The file's name doesn't belong to the chat in it. Was it renamed?");
  if (meta.helper) throw new Error('This is the chat of a subagent, not one of yours.');
  return { file, name, meta, lastUsedAt };
}

export async function importCodexChats(opts: {
  codexHome: string;
  installedVersion: string | null;
  projectPath: string;
  files: ChatImportFile[];
  /** What the chat goes on with until the user chooses: its old provider may not exist here. */
  route: { model: string | null; provider: string };
  withCodex<T>(use: (client: CodexRpcClient) => Promise<T>): Promise<T>;
}): Promise<ChatImportResult[]> {
  const { codexHome, installedVersion, projectPath, files, route } = opts;
  const results: ChatImportResult[] = [];
  const refuse = (file: ChatImportFile, err: unknown) =>
    results.push({
      file: file.relativePath,
      status: 'refused',
      message: err instanceof Error ? err.message : String(err),
    });

  const chats: CheckedChat[] = [];
  const bases = new Map<string, CheckedChat>();
  for (const file of files) {
    const isBasis = file.relativePath.startsWith(`${CODEX_BASIS_FOLDER}/`);
    if (file.relativePath.includes('/') && !isBasis) continue;
    try {
      const chat = await checkChat(file);
      bases.set(chat.meta.id, chat);
      if (!isBasis) chats.push(chat);
    } catch (err) {
      // A basis that is no good shows at the chat that needs it.
      if (!isBasis) refuse(file, err);
    }
  }
  if (chats.length === 0) return results;

  const { client } = await workspaceHost();
  await client.mkdir({ path: codexHome, recursive: true });
  const existing = await readCodexSessionMetas(codexHome);
  const byId = new Map(existing.map((e) => [e.meta.id, e]));
  /** The chats this project has, and all chats those were split off from (also when Sink moved one to a new copy). */
  const inProject = new Set<string>();
  const home = path.resolve(projectPath);
  for (const { meta, archived } of existing) {
    if (archived || !meta.cwd || path.resolve(meta.cwd) !== home) continue;
    let id: string | null = meta.id;
    while (id && !inProject.has(id)) {
      inProject.add(id);
      id = byId.get(id)?.meta.forkedFrom ?? null;
    }
  }

  const place = async ({ name, file }: CheckedChat): Promise<string> => {
    const [, year, month, day] = CODEX_CHAT_FILE.exec(name)!;
    const target = path.join(codexHome, 'sessions', year!, month!, day!, name);
    if (!(await addNewFile(target, file, codexHome)) && !(await holdsSame(target, file, codexHome)))
      throw new Error(OTHER_MESSAGES);
    return target;
  };

  // Codex orders chats by when they changed: the one used last goes in last.
  chats.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
  const fresh = chats.filter((chat) => {
    if (!inProject.has(chat.meta.id)) return true;
    results.push({
      file: chat.file.relativePath,
      externalSessionId: chat.meta.id,
      status: 'there',
    });
    return false;
  });
  if (fresh.length === 0) return results;

  await opts.withCodex(async (codex) => {
    for (const chat of fresh) {
      try {
        // First the chats it goes on from, back to the first: without them Codex can't open it.
        const before: string[] = [];
        const seen = new Set<string>();
        for (let { meta } = chat; meta.needsBasis && !seen.has(meta.id);) {
          seen.add(meta.id);
          const uploaded = bases.get(meta.forkedFrom!);
          const there = byId.get(meta.forkedFrom!);
          if (!uploaded && !there)
            throw new Error(
              'This chat goes on from another one, and the file of that one was not in the folder.',
            );
          // One that is here may have gone on after the split: Codex reads it only up to there.
          if (
            there &&
            uploaded &&
            !(await holdsSame(there.path, uploaded.file, codexHome, { orMore: true }))
          )
            throw new Error(OTHER_MESSAGES);
          // An archived one was opened here before, and Codex opens it no more.
          if (!there?.archived) before.unshift(there?.path ?? (await place(uploaded!)));
          meta = (there ?? uploaded)!.meta;
        }
        const target = await place(chat);
        const fork = (file: string, more: object = {}) =>
          codex.request<{ thread: { id: string } }>(
            'thread/fork',
            {
              threadId: '',
              path: file,
              cwd: projectPath,
              modelProvider: route.provider,
              ...(route.model ? { model: route.model } : {}),
              ...more,
            },
            FORK_TIMEOUT_MS,
          );
        // Codex shows the messages of an earlier chat only once it has opened that one. A copy it doesn't keep opens it
        // without changing its file.
        for (const file of before) await fork(file, { ephemeral: true, excludeTurns: true });
        const { thread } = await fork(target);
        const { version } = chat.meta;
        const newer = version && installedVersion && compareSemver(version, installedVersion) > 0;
        results.push({
          file: chat.file.relativePath,
          externalSessionId: thread.id,
          status: 'added',
          ...(newer
            ? {
                message: `This chat was made with Codex ${version}, and Sink has ${installedVersion}. If it doesn't go on, update Codex in Settings → Harnesses.`,
              }
            : {}),
        });
      } catch (err) {
        refuse(chat.file, err);
      }
    }
  });
  return results;
}
