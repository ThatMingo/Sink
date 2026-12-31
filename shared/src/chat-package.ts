// The file that takes a chat to another Sink ("Export for another Sink", PROJECTS-SESSIONS.md): the harness's own chat
// files one after the other, unchanged, behind a short note about them. Not a ZIP: the browser can read the note and
// hand on each file from where it lies, without loading a big chat, and no package is needed to open it.
import type { HarnessId } from './types.js';

export const CHAT_PACKAGE_EXTENSION = '.sinkchat';
const FIRST_LINE = /^sink-chat (\d+) (\d+)\n/;
const VERSION = 1;
/** The first line is never longer than this. */
export const CHAT_PACKAGE_START_BYTES = 64;
const MAX_NOTE_BYTES = 16 * 1024 * 1024;

export interface ChatPackageNote {
  harnessId: HarnessId;
  /** The chat's name in the Sink it comes from. */
  name: string;
  /** The user gave it that name. */
  renamed: boolean;
  /** The chat's own file first, then those that belong to it, under the names Import chats uploads them as. */
  files: Array<{ relativePath: string; size: number }>;
}

/** What stands before the files. */
export function chatPackageStart(note: ChatPackageNote): Uint8Array {
  const text = new TextEncoder().encode(`${JSON.stringify(note)}\n`);
  const first = new TextEncoder().encode(`sink-chat ${VERSION} ${text.length}\n`);
  const all = new Uint8Array(first.length + text.length);
  all.set(first);
  all.set(text, first.length);
  return all;
}

/** Where the note lies, from the file's first bytes. Throws, in plain words, when it isn't such a file. */
export function chatPackageNoteRange(start: string): { from: number; to: number } {
  const [line, version, length] = FIRST_LINE.exec(start) ?? [];
  if (!line) throw new Error('This is not a chat that Sink exported for another Sink.');
  if (Number(version) !== VERSION)
    throw new Error('This chat was exported by a newer Sink. Update this one first.');
  if (Number(length) > MAX_NOTE_BYTES) throw new Error('This file is damaged.');
  return { from: line.length, to: line.length + Number(length) };
}

export function readChatPackageNote(text: string): ChatPackageNote {
  let note: Partial<ChatPackageNote> | null = null;
  try {
    note = JSON.parse(text) as Partial<ChatPackageNote> | null;
  } catch {
    // Said below.
  }
  const files = note?.files;
  if (
    typeof note?.harnessId !== 'string' ||
    typeof note.name !== 'string' ||
    !Array.isArray(files) ||
    files.length === 0 ||
    !files.every(
      (f) => typeof f?.relativePath === 'string' && Number.isSafeInteger(f.size) && f.size >= 0,
    )
  )
    throw new Error('This file is damaged.');
  return { harnessId: note.harnessId, name: note.name, renamed: note.renamed === true, files };
}
