// What exporting chats has in common for the harnesses: a chat's own files, read as they are. Nothing is changed.
import path from 'node:path';
import { Readable } from 'node:stream';
import { WORKSPACE_HISTORY_MAX_BYTES } from '../workspace/client.js';
import { WorkspaceCallError } from '../workspace/errors.js';
import { workspaceHost } from '../workspace/host.js';
import type { ChatExportFile } from './types.js';

const READ_TIMEOUT_MS = 5 * 60_000;

/** One file for the export, as long as it is now: what is written meanwhile isn't part of it. */
export async function exportFile(
  file: string,
  relativePath: string,
  within: string,
): Promise<ChatExportFile> {
  const { client } = await workspaceHost();
  const { type, size } = await client.stat(file, { within });
  // What a link leads to is not the chat's own file, and may be anything (`filesBelow` leaves links out too).
  if (type !== 'file')
    throw new Error(`${path.basename(file)} is ${type === 'symlink' ? 'a link' : 'no file'}`);
  if (size > WORKSPACE_HISTORY_MAX_BYTES)
    throw new Error(
      `it is bigger than another Sink takes in (${WORKSPACE_HISTORY_MAX_BYTES / 1024 / 1024} MB)`,
    );
  return {
    relativePath,
    size,
    open: async () => {
      if (size === 0) return Readable.from([]);
      const { body } = await client.read(file, {
        within,
        range: { start: 0, end: size - 1 },
        timeoutMs: READ_TIMEOUT_MS,
      });
      return body;
    },
  };
}

/** Every file below a folder, by its path from there. None when the folder isn't there. Links are left out. */
export async function filesBelow(folder: string, within: string): Promise<string[]> {
  const { client } = await workspaceHost();
  const found: string[] = [];
  const look = async (below: string, depth: number): Promise<void> => {
    let entries;
    try {
      entries = (await client.list(path.join(folder, below), { within })).entries;
    } catch (err) {
      if (err instanceof WorkspaceCallError && err.kind === 'not_found') return;
      throw err;
    }
    for (const entry of entries) {
      if (entry.symlink) continue;
      const name = path.posix.join(below, entry.name);
      if (entry.type === 'file') found.push(name);
      else if (entry.type === 'directory' && depth < 6) await look(name, depth + 1);
    }
  };
  await look('', 0);
  return found.sort();
}
