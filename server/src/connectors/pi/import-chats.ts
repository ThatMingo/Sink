// Chats of Pi from someone's own computer (owner, 2026-12-30: only when they press Import, only as new files). Pi has a
// way of its own: `--fork <file>` copies a chat into the folder Pi runs in (tried with 1.12.0). So Pi makes the new
// file, and the uploaded one is only there for that moment. Without input Pi ends right after it.
import crypto from 'node:crypto';
import path from 'node:path';
import { PI_CHAT_FILE, piUserText } from '@sink/shared';
import { ensureHarnessSettingsFolder } from '../../agents/config-files.js';
import { runAgentProgram } from '../../agents/launch.js';
import { getHandOffDir, getHarnessHomeRoot, getPiAgentDir } from '../../agents/paths.js';
import { workspaceHost } from '../../workspace/host.js';
import { addNewFile, readChatLines } from '../import-files.js';
import type { ChatImportFile, ChatImportResult } from '../types.js';
import { buildPiChildEnv } from './permissions.js';
import {
  collectProjectSessionFiles,
  deriveSessionIdFromFile,
  parseSessionHeader,
} from './session-files.js';

/** Only copying: nothing of the project or its add-ons is loaded, and nothing is fetched. */
export const COPY_ONLY = [
  ...['--mode', 'rpc', '--offline', '--no-extensions', '--no-mcp', '--no-skills'],
  ...['--no-prompt-templates', '--no-context-files', '--no-themes', '--no-approve'],
];

const IMPORT_FOLDER = 'import-';

async function checkChat(file: ChatImportFile): Promise<{ id: string; lastUsedAt: number }> {
  const id = PI_CHAT_FILE.exec(file.relativePath)?.[1];
  if (!id) throw new Error('This is not the name of a Pi chat.');
  let ownId: unknown = null;
  let messages = 0;
  let lastUsedAt = 0;
  await readChatLines(file, (line) => {
    if (line.type === 'session') ownId ??= line.id;
    if (piUserText(line)) messages += 1;
    if (typeof line.timestamp === 'string')
      lastUsedAt = Math.max(lastUsedAt, Date.parse(line.timestamp) || 0);
  });
  if (!ownId || messages === 0) throw new Error('This is not a Pi chat, or it has no messages.');
  if (ownId !== id)
    throw new Error("The file's name doesn't belong to the chat in it. Was it renamed?");
  return { id, lastUsedAt };
}

export async function importPiChats(opts: {
  dataDir: string;
  binPath: string;
  projectPath: string;
  files: ChatImportFile[];
}): Promise<ChatImportResult[]> {
  const { dataDir, binPath, projectPath, files } = opts;
  const piAgentDir = getPiAgentDir(dataDir);
  const results: ChatImportResult[] = [];
  const refuse = (file: ChatImportFile, err: unknown) =>
    results.push({
      file: file.relativePath,
      status: 'refused',
      message: err instanceof Error ? err.message : String(err),
    });

  const chats: Array<{ file: ChatImportFile; id: string; lastUsedAt: number }> = [];
  for (const file of files) {
    if (file.relativePath.includes('/')) continue;
    try {
      chats.push({ file, ...(await checkChat(file)) });
    } catch (err) {
      refuse(file, err);
    }
  }
  if (chats.length === 0) return results;

  /** The project's chats: by their own name, and by the file Pi copied them from, which Pi writes down. */
  const inProject = async () => {
    const found = new Map<string, string>();
    for (const file of await collectProjectSessionFiles(piAgentDir, projectPath)) {
      const header = await parseSessionHeader(file);
      const id = deriveSessionIdFromFile(file, header);
      found.set(id, id);
      // Only what an import copied: a chat forked in Sink names its own first chat there, and is another chat.
      const parent = header?.parentSession ?? '';
      const from = PI_CHAT_FILE.exec(path.basename(parent))?.[1];
      if (from && path.basename(path.dirname(parent)).startsWith(IMPORT_FOLDER))
        found.set(from, id);
    }
    return found;
  };

  const within = getHarnessHomeRoot(dataDir);
  const folder = path.join(getHandOffDir(dataDir), `${IMPORT_FOLDER}${crypto.randomUUID()}`);
  await ensureHarnessSettingsFolder({ within });
  const { client } = await workspaceHost();
  // Pi orders chats by when they changed: the one used last goes in last.
  chats.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
  try {
    for (const { file, id } of chats) {
      try {
        const there = (await inProject()).get(id);
        if (there) {
          results.push({
            file: file.relativePath,
            externalSessionId: there,
            status: 'there',
          });
          continue;
        }
        const upload = path.join(folder, file.relativePath);
        await addNewFile(upload, file, within);
        await runAgentProgram(binPath, [...COPY_ONLY, '--fork', upload], {
          cwd: projectPath,
          env: buildPiChildEnv({ piAgentDir }),
          timeout: 2 * 60_000,
          input: '',
        }).catch((err: { stderr?: string; message?: string }) => {
          const said = err.stderr?.trim().split('\n').at(-1);
          throw new Error(`Pi could not copy the chat: ${said || err.message}`);
        });
        const added = (await inProject()).get(id);
        if (!added) throw new Error('Pi took the chat, but made no copy of it.');
        results.push({ file: file.relativePath, externalSessionId: added, status: 'added' });
      } catch (err) {
        refuse(file, err);
      }
    }
  } finally {
    await client.delete({ path: folder, recursive: true, within }).catch(() => undefined);
  }
  return results;
}
