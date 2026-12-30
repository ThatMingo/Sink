// What importing chats has in common for the harnesses (owner, 2026-12-30: only when the user presses Import, only as
// new files, never over an existing one): reading an uploaded chat, and adding files.
import crypto from 'node:crypto';
import readline from 'node:readline';
import type { Readable } from 'node:stream';
import { WorkspaceCallError } from '../workspace/errors.js';
import { workspaceHost } from '../workspace/host.js';
import type { ChatImportFile } from './types.js';

const WRITE_TIMEOUT_MS = 5 * 60_000;

/** Gives each line of a chat to `onLine`. Throws, in plain words, when the file was cut in the middle of one. */
export async function readChatLines(
  file: ChatImportFile,
  onLine: (line: Record<string, unknown>) => void,
): Promise<void> {
  const body = file.open();
  let lastByte: number | undefined;
  body.on('data', (chunk: Buffer | string) => {
    if (chunk.length > 0) lastByte = Buffer.from(chunk.slice(-1)).at(-1);
  });
  let lines = 0;
  for await (const text of readline.createInterface({ input: body, crlfDelay: Infinity })) {
    if (!text.trim()) continue;
    try {
      const line = JSON.parse(text) as unknown;
      if (!line || typeof line !== 'object') continue;
      lines += 1;
      onLine(line as Record<string, unknown>);
    } catch {
      // The harnesses skip a broken line too.
    }
  }
  // They end each line. Without the end, the next message would be joined to the cut one and be lost.
  if (lines > 0 && lastByte !== 0x0a)
    throw new Error(
      'The file ends in the middle of a line. Close the chat on your computer, then import it again.',
    );
}

async function digest(body: Readable): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of body) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

const isKind = (err: unknown, kind: WorkspaceCallError['kind']): boolean =>
  err instanceof WorkspaceCallError && err.kind === kind;

export async function fileExists(file: string, within: string): Promise<boolean> {
  const { client } = await workspaceHost();
  try {
    await client.stat(file, { within });
    return true;
  } catch (err) {
    if (isKind(err, 'not_found')) return false;
    throw err;
  }
}

/** Adds a file under a free name. False when something is there already; that is never changed. */
export async function addNewFile(
  target: string,
  file: ChatImportFile,
  within: string,
): Promise<boolean> {
  const { client } = await workspaceHost();
  try {
    await client.write(target, file.open(), {
      within,
      exclusive: true,
      mkdirs: true,
      // As the harnesses keep their own.
      mode: 0o600,
      timeoutMs: WRITE_TIMEOUT_MS,
    });
    return true;
  } catch (err) {
    if (isKind(err, 'already_exists')) return false;
    throw err;
  }
}

/** Whether the file in the Workspace holds the same as this one: left by an earlier import. */
export async function holdsSame(
  target: string,
  file: ChatImportFile,
  within: string,
): Promise<boolean> {
  const { client } = await workspaceHost();
  const there = await client.read(target, { within, timeoutMs: WRITE_TIMEOUT_MS });
  const [a, b] = await Promise.all([digest(there.body), digest(file.open())]);
  return a === b;
}
