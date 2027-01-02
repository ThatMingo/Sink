// A chat of Codex for another Sink: its own file and, when it goes on from another chat, that one's file too, back to
// the first. Codex can't open it without them.
import path from 'node:path';
import { CODEX_BASIS_FOLDER } from '@sink/shared';
import { exportFile } from '../export-files.js';
import type { ChatExportFile } from '../types.js';
import { readCodexSessionMetas } from './session-files.js';

export async function exportCodexChat(
  codexHome: string,
  threadId: string,
): Promise<ChatExportFile[]> {
  const byId = new Map((await readCodexSessionMetas(codexHome)).map((c) => [c.meta.id, c]));
  const files: ChatExportFile[] = [];
  const seen = new Set<string>();
  for (let id: string | null = threadId; id && !seen.has(id);) {
    seen.add(id);
    const chat = byId.get(id);
    if (!chat) {
      if (files.length === 0) return [];
      throw new Error('it goes on from another chat, and Codex no longer has the file of that one');
    }
    const name = path.basename(chat.path);
    files.push(
      await exportFile(
        chat.path,
        files.length === 0 ? name : `${CODEX_BASIS_FOLDER}/${name}`,
        // Not all of Codex's folder: its sign-in lies there too.
        path.join(codexHome, chat.archived ? 'archived_sessions' : 'sessions'),
      ),
    );
    id = chat.meta.needsBasis ? chat.meta.forkedFrom : null;
  }
  return files;
}
