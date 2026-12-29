import fs from 'node:fs';
import path from 'node:path';
import type { Attachment } from '@sink/shared';

/**
 * Which attachments are still in use (reliability audit, finding 2). Sink deletes one only when it could look through
 * everything that can name it. So this looks for the attachment's id in the text of the files themselves, not in what
 * Sink could make of them: a chat with a damaged part still protects its attachments, and so does the kept copy of a
 * damaged list, which may be put back by hand.
 */

/** A file that can name attachments and can't be read now: nothing may be deleted until it can. */
export class AttachmentUseUnknown extends Error {
  constructor(file: string, code: string) {
    super(`Sink can't read ${path.basename(file)} right now (${code})`);
  }
}

export const errorCode = (err: unknown): string =>
  `error ${(err as NodeJS.ErrnoException | undefined)?.code ?? 'unknown'}`;
const isMissing = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';

function names(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch (err) {
    if (isMissing(err)) return [];
    throw new AttachmentUseUnknown(dir, errorCode(err));
  }
}

/** Sink's own files that can name an attachment: the chats, and the lists of chats and drafts with their kept copies. */
function filesThatNameAttachments(dataDir: string): string[] {
  const chats = path.join(dataDir, 'sessions');
  const drafts = path.join(dataDir, 'drafts');
  const isList = (n: string) =>
    /^(sessions|archived-sessions|blank-projects|archived-projects)\.json(\.damaged-\d+)?$/.test(n);
  return [
    ...names(chats)
      .filter((n) => n.endsWith('.json'))
      .map((n) => path.join(chats, n)),
    ...[dataDir, drafts].flatMap((dir) =>
      names(dir)
        .filter(isList)
        .map((n) => path.join(dir, n)),
    ),
  ];
}

/** Those of `ids` that nothing names: no chat, draft or queued message, on disk or in `inMemory`. */
export function attachmentsNobodyUses(
  dataDir: string,
  ids: Iterable<string>,
  inMemory: unknown,
): string[] {
  const left = new Set(ids);
  const strike = (text: string) => {
    // One pass for the ids Sink gives out, however many there are; any other id is looked for by itself.
    for (const [id] of text.matchAll(UUID)) left.delete(id);
    for (const id of left) if (!isUuid(id) && text.includes(`"${id}"`)) left.delete(id);
  };
  strike(JSON.stringify(inMemory));
  for (const file of filesThatNameAttachments(dataDir)) {
    if (left.size === 0) break;
    let text: string;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (isMissing(err)) continue;
      throw new AttachmentUseUnknown(file, errorCode(err));
    }
    strike(text);
  }
  return [...left];
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const isUuid = (id: string): boolean => id.length === 36 && id.replace(UUID, '') === '';

/** The stored attachments whose file has been there for longer than this. */
export function attachmentsOlderThan(dir: string, ms: number): string[] {
  const ids = new Set(fs.readdirSync(dir).map((n) => n.replace(/\.(meta\.json|bin)$/, '')));
  return [...ids].filter((id) => {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) return false;
    const file = [`${id}.bin`, `${id}.meta.json`]
      .map((n) => path.join(dir, n))
      .find((f) => fs.existsSync(f));
    return file !== undefined && Date.now() - fs.statSync(file).mtimeMs > ms;
  });
}

/** Why a stored attachment can't be used: its file can't be read, or isn't as long as when it was saved. */
export function attachmentProblem({
  meta,
  filePath,
}: {
  meta: Attachment;
  filePath: string;
}): string | null {
  let size: number;
  try {
    fs.accessSync(filePath, fs.constants.R_OK);
    size = fs.statSync(filePath).size;
  } catch (err) {
    return `"${meta.name}" can't be read from Sink's disk (${errorCode(err)}).`;
  }
  if (typeof meta.sizeBytes !== 'number' || size === meta.sizeBytes) return null;
  return `"${meta.name}" is damaged on Sink's disk: ${size} of ${meta.sizeBytes} bytes are left. Attach it again.`;
}
