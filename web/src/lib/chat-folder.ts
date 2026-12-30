// Import chats: what the browser finds in the folder someone chose. Nothing here is sent anywhere; only the chats they
// tick are uploaded afterwards (state/chat-import.ts).
import {
  type AddedHarness,
  type ChatFiles,
  type HarnessId,
  type HarnessStatus,
  harnessTraits,
} from '@sink/shared';
import { shownHarnessIds } from './shown-harnesses';

/** The harnesses chats can be imported for: the installed ones that have a way. */
export function importHarnesses(
  added: readonly AddedHarness[] | undefined,
  harnesses: readonly HarnessStatus[],
): HarnessId[] {
  return shownHarnessIds(added, harnesses).filter((id) => harnessTraits(id).chatFiles);
}

export interface PickedFile {
  path: string;
  file: File;
}

export interface LocalChat {
  /** What it is uploaded as; one of a kind in the list. */
  name: string;
  title: string;
  folder: string;
  lastUsedAt: number;
  file: File;
  sideFiles: Array<{ relativePath: string; file: File }>;
  /** The name the user gave it in the Sink it comes from. */
  rename?: string;
}

export interface ChatGroup {
  folder: string;
  /** The folder's own name, without the way to it. */
  name: string;
  chats: LocalChat[];
}

/** Enough for the first message and, at the end, the newest title: chats can be over 100 MB. */
const HEAD_BYTES = 128 * 1024;
const TAIL_BYTES = 64 * 1024;
const READ_AT_ONCE = 8;

export const folderName = (folder: string): string =>
  folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

/** Runs `work` on every item, a few at a time. */
export async function eachOf<T>(
  items: readonly T[],
  atOnce: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const rest = items[Symbol.iterator]();
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (let next = rest.next(); !next.done; next = rest.next()) await work(next.value);
    }),
  );
}

export async function readChatFolder(
  picked: readonly PickedFile[],
  format: ChatFiles,
  onProgress: (done: number, total: number) => void = () => {},
  signal?: AbortSignal,
): Promise<LocalChat[]> {
  const files = new Map(picked.map((p) => [p.path, p.file]));
  const found = format.find([...files.keys()]);
  const byId = new Map(found.map((c) => [c.id, c]));
  const basisOf = new Map<string, string>();
  const chats = new Map<string, LocalChat>();
  let done = 0;
  await eachOf(found, READ_AT_ONCE, async ({ id, path, name, sideFiles }) => {
    if (signal?.aborted) return;
    const file = files.get(path)!;
    const whole = file.size <= HEAD_BYTES + TAIL_BYTES;
    const facts = await Promise.all([
      (whole ? file : file.slice(0, HEAD_BYTES)).text(),
      whole ? '' : file.slice(-TAIL_BYTES).text(),
    ]).then(
      ([head, tail]) => format.describe(head, tail),
      () => null, // Gone or changed since the folder was chosen.
    );
    if (facts?.basis) basisOf.set(id, facts.basis);
    done += 1;
    onProgress(done, found.length);
    // A chat copied to a second folder keeps its name: the newest copy counts.
    const other = chats.get(name);
    if (!facts || (other && other.file.lastModified >= file.lastModified)) return;
    chats.set(name, {
      name,
      title: facts.title ?? 'Chat without a name',
      folder: facts.folder ?? path.split('/').at(-2) ?? '',
      lastUsedAt: facts.lastUsedAt ?? file.lastModified,
      file,
      sideFiles: sideFiles.map((s) => ({
        relativePath: s.relativePath,
        file: files.get(s.path)!,
      })),
    });
  });
  // Every chat it goes on from goes along, back to the first one.
  for (const { id, name } of found) {
    const chat = chats.get(name);
    const seen = new Set([id]);
    for (let at = basisOf.get(id); chat && at && !seen.has(at); at = basisOf.get(at)) {
      seen.add(at);
      const basis = byId.get(at);
      if (!basis) break; // The server says what is missing.
      chat.sideFiles.push({
        relativePath: `${format.basisFolder}/${basis.name}`,
        file: files.get(basis.path)!,
      });
    }
  }
  return [...chats.values()];
}

/** By the folder they were made in: the one named like the project first, then the one used last. */
export function groupChats(chats: readonly LocalChat[], projectFolder: string): ChatGroup[] {
  const groups = new Map<string, ChatGroup>();
  for (const chat of [...chats].sort((a, b) => b.lastUsedAt - a.lastUsedAt)) {
    const group = groups.get(chat.folder);
    if (group) group.chats.push(chat);
    else
      groups.set(chat.folder, {
        folder: chat.folder,
        name: folderName(chat.folder),
        chats: [chat],
      });
  }
  const wanted = folderName(projectFolder).toLowerCase();
  const isWanted = (g: ChatGroup) => Number(g.name.toLowerCase() === wanted);
  return [...groups.values()].sort((a, b) => isWanted(b) - isWanted(a));
}
