// A chat of Claude Code for another Sink: its own file, and what Claude Code keeps in the folder beside it.
import path from 'node:path';
import { CLAUDE_CHAT_FILE, CLAUDE_SIDE_FILE } from '@sink/shared';
import { exportFile, filesBelow } from '../export-files.js';
import { fileExists } from '../import-files.js';
import type { ChatExportFile } from '../types.js';
import { chatFolder } from './import-chats.js';
import type { ClaudeSdkModule, ClaudeSessionStore } from './sdk-types.js';
import { claudeSessionFolders } from './session-store.js';

export async function exportClaudeChat(opts: {
  mod: ClaudeSdkModule;
  sessionStore: ClaudeSessionStore;
  projectPath: string;
  sessionId: string;
}): Promise<ChatExportFile[]> {
  const name = `${opts.sessionId}.jsonl`;
  // The id is part of a path, and comes from what Claude Code printed.
  if (!CLAUDE_CHAT_FILE.test(name)) throw new Error('its id is not one of Claude Code');
  for (const dir of await claudeSessionFolders(opts.projectPath)) {
    const folder = await chatFolder(opts.mod, opts.sessionStore, dir);
    // Nothing from the chats of another project, also not through a link.
    const within = folder;
    if (!(await fileExists(path.join(folder, name), within))) continue;
    const files = [await exportFile(path.join(folder, name), name, within)];
    for (const below of await filesBelow(path.join(folder, opts.sessionId), within)) {
      const relativePath = `${opts.sessionId}/${below}`;
      if (CLAUDE_SIDE_FILE.test(relativePath))
        files.push(await exportFile(path.join(folder, relativePath), relativePath, within));
    }
    return files;
  }
  return [];
}
