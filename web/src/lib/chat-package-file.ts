// Import chats: a file that another Sink made with "Export for another Sink". The files in it are read as parts of it,
// so a big chat isn't loaded, and go the same way as those of a chosen folder.
import {
  CHAT_PACKAGE_START_BYTES,
  chatPackageNoteRange,
  harnessTraits,
  readChatPackageNote,
  type HarnessId,
} from '@sink/shared';
import { readChatFolder, type LocalChat } from './chat-folder';

/** Throws, in plain words, when it isn't a whole chat file. */
export async function readChatPackage(
  file: File,
): Promise<{ harnessId: HarnessId; chat: LocalChat }> {
  const range = chatPackageNoteRange(await file.slice(0, CHAT_PACKAGE_START_BYTES).text());
  const note = readChatPackageNote(await file.slice(range.from, range.to).text());
  let at = range.to;
  const parts = note.files.map(({ relativePath, size }) => {
    const part = new File([file.slice(at, at + size)], relativePath.split('/').at(-1)!, {
      lastModified: file.lastModified,
    });
    at += size;
    return { path: relativePath, file: part };
  });
  if (at !== file.size) throw new Error('This file is not whole. Export the chat again.');
  const format = harnessTraits(note.harnessId).chatFiles;
  const found = format ? await readChatFolder(parts, format) : [];
  const chat = found.find((c) => c.name === parts[0]!.path);
  if (!chat) throw new Error('No chat that this Sink knows was found in this file.');
  return {
    harnessId: note.harnessId,
    chat: { ...chat, title: note.name, ...(note.renamed ? { rename: note.name } : {}) },
  };
}
