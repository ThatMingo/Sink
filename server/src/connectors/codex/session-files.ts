// Codex's own session files ("rollouts") in the Workspace, scanned without starting Codex.
import path from 'node:path';
import { type CodexChatMeta, readCodexChatMeta } from '@sink/shared';
import { workspaceHost } from '../../workspace/host.js';
import { codexTitleFromUserText, isCodexSubagent } from '../codex-mapper.js';
import type { DiscoveredExternalSession } from '../types.js';

interface CodexSessionFile {
  path: string;
  mtimeMs: number;
}

/** Codex's session files, found through the workspace service (they are in the Workspace). */
async function collectJsonlFiles(dir: string, acc: CodexSessionFile[], depth = 0): Promise<void> {
  if (depth > 5) return;
  let entries;
  try {
    const { client } = await workspaceHost();
    entries = (await client.list(dir)).entries;
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    // Links are not followed into folders (as before: a link was neither a folder nor a file here).
    if (entry.symlink) continue;
    if (entry.type === 'directory') {
      await collectJsonlFiles(full, acc, depth + 1);
    } else if (entry.type === 'file' && entry.name.endsWith('.jsonl')) {
      acc.push({ path: full, mtimeMs: entry.mtimeMs });
    }
  }
}

export async function scanCodexSessionsOnDisk(
  codexHome: string,
  projectPath: string,
): Promise<DiscoveredExternalSession[]> {
  const sessionsDir = path.join(codexHome, 'sessions');
  const files: CodexSessionFile[] = [];
  await collectJsonlFiles(sessionsDir, files);
  if (files.length === 0) return [];

  const normalizedProject = path.resolve(projectPath);
  const discovered: DiscoveredExternalSession[] = [];
  const { client } = await workspaceHost();

  for (const { path: filePath, mtimeMs } of files) {
    try {
      const head = await client.read(filePath, {
        range: { start: 0, end: 32 * 1024 - 1 },
        maxBytes: 32 * 1024,
      });
      const chunks: Buffer[] = [];
      for await (const chunk of head.body) chunks.push(chunk as Buffer);
      const headText = Buffer.concat(chunks).toString('utf8');
      const changedAt = new Date(head.mtimeMs || mtimeMs).toISOString();

      const lines = headText.split(/\r?\n/).filter((l) => l.trim().length > 0);
      let threadId: string | null = null;
      let cwd: string | null = null;
      let firstUserText: string | undefined;
      let fallbackText: string | undefined;
      let subagent = false;
      let createdAt: string | undefined;
      let model: string | null = null;
      let branch: string | null = null;

      for (const line of lines.slice(0, 40)) {
        let obj: Record<string, unknown>;
        try {
          obj = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue;
        }
        const payload = (
          obj.payload && typeof obj.payload === 'object'
            ? (obj.payload as Record<string, unknown>)
            : obj
        ) as Record<string, unknown>;

        if (obj.type === 'session_meta') {
          subagent = isCodexSubagent(payload);
          if (!threadId && typeof payload.id === 'string') threadId = payload.id;
          if (!cwd && typeof payload.cwd === 'string') cwd = payload.cwd;
          if (!createdAt && typeof payload.timestamp === 'string') createdAt = payload.timestamp;
          if (!branch && payload.git && typeof payload.git === 'object') {
            const gitObj = payload.git as Record<string, unknown>;
            if (typeof gitObj.branch === 'string') branch = gitObj.branch;
          }
        }
        if (obj.type === 'turn_context') {
          if (!cwd && typeof payload.cwd === 'string') cwd = payload.cwd;
          if (!model && typeof payload.model === 'string') model = payload.model;
        }
        if (!firstUserText && obj.type === 'event_msg' && payload.type === 'user_message') {
          if (typeof payload.message === 'string')
            firstUserText = codexTitleFromUserText(payload.message);
        }
        if (
          !fallbackText &&
          obj.type === 'response_item' &&
          payload.type === 'message' &&
          payload.role === 'user'
        ) {
          const content = payload.content;
          if (Array.isArray(content)) {
            for (const part of content) {
              if (typeof part?.text === 'string') fallbackText = codexTitleFromUserText(part.text);
              if (fallbackText) break;
            }
          }
        }
      }

      if (!threadId || !cwd) continue;
      if (path.resolve(cwd) !== normalizedProject) continue;

      discovered.push({
        externalSessionId: threadId,
        externalSessionPath: filePath,
        title: firstUserText ?? fallbackText,
        isSubagent: subagent,
        createdAt: createdAt ?? changedAt,
        lastActivityAt: changedAt,
        worktreeBranch: branch,
        model,
      });
    } catch {
      // Skip unreadable or partial files
    }
  }

  discovered.sort((a, b) => Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt));
  return discovered;
}

export interface CodexChatOnDisk {
  meta: CodexChatMeta;
  archived: boolean;
  path: string;
}

/** What the first line of every chat file of Codex says, also of the archived ones. Unreadable files are left out. */
export async function readCodexSessionMetas(codexHome: string): Promise<CodexChatOnDisk[]> {
  const { client } = await workspaceHost();
  const found: CodexChatOnDisk[] = [];
  for (const [folder, archived] of [
    ['sessions', false],
    ['archived_sessions', true],
  ] as const) {
    const files: CodexSessionFile[] = [];
    await collectJsonlFiles(path.join(codexHome, folder), files);
    for (const file of files) {
      try {
        // The line holds Codex's own instructions too.
        const head = await client.read(file.path, { range: { start: 0, end: 256 * 1024 - 1 } });
        const chunks: Buffer[] = [];
        for await (const chunk of head.body) chunks.push(chunk as Buffer);
        const line = Buffer.concat(chunks).toString('utf8').split('\n', 1)[0]!;
        const meta = readCodexChatMeta(JSON.parse(line));
        if (meta) found.push({ meta, archived, path: file.path });
      } catch {
        // Unreadable, or not a chat.
      }
    }
  }
  return found;
}
