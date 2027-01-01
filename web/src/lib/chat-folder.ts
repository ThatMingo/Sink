// Import chats: what the browser finds in the folder someone chose. Nothing here is sent anywhere; only the chats they
// tick are uploaded afterwards (state/chat-import.ts).
import {
  type AddedHarness,
  type ChatFacts,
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
/** A first message with a picture is bigger than that. For a chat's name Sink reads on up to here. */
const NAME_BYTES = 8 * 1024 * 1024;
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

/** What the list says about a file. Null when it isn't a chat, or can't be read. */
async function factsOf(file: File, format: ChatFiles): Promise<ChatFacts | null> {
  const { size } = file;
  if (size <= HEAD_BYTES + TAIL_BYTES) {
    const facts = format.describe(await file.text(), '');
    return facts === 'more' ? null : facts;
  }
  let tailBytes = TAIL_BYTES;
  let tail = await file.slice(size - tailBytes).text();
  // The last line says when the chat was last used: back to where it begins, whatever its size.
  while (tailBytes < size && !tail.slice(0, -1).includes('\n')) {
    tailBytes = Math.min(tailBytes * 4, size);
    tail = await file.slice(size - tailBytes).text();
  }
  let facts: ChatFacts | null = null;
  for (let headBytes = HEAD_BYTES; ; headBytes *= 4) {
    const whole = headBytes + tailBytes >= size;
    const found = format.describe(
      await (whole ? file : file.slice(0, headBytes)).text(),
      whole ? '' : tail,
    );
    if (found !== 'more') facts = found ?? facts;
    if (whole || found === null) return facts;
    if (facts && (facts.title || headBytes * 4 > NAME_BYTES)) return facts;
  }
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
    // Null also when it is gone or changed since the folder was chosen.
    const facts = await factsOf(file, format).catch(() => null);
    if (facts?.basis) basisOf.set(id, facts.basis);
    done += 1;
    onProgress(done, found.length);
    // A chat copied to a second folder keeps its name: the newest copy counts.
    const other = chats.get(name);
    if (!facts || (other && other.file.lastModified >= file.lastModified)) return;
    chats.set(name, {
      name,
      title: facts.title ?? '',
      folder: facts.folder ?? path.split('/').at(-2) ?? '',
      lastUsedAt: facts.lastUsedAt ?? file.lastModified,
      file,
      sideFiles: sideFiles.map((s) => ({
        relativePath: s.relativePath,
        file: files.get(s.path)!,
      })),
    });
  });
  const titles = new Map([...chats.values()].map((c) => [c.name, c.title]));
  // Every chat it goes on from goes along, back to the first one. Without words of its own it has that one's name.
  for (const { id, name } of found) {
    const chat = chats.get(name);
    const seen = new Set([id]);
    for (let at = basisOf.get(id); chat && at && !seen.has(at); at = basisOf.get(at)) {
      seen.add(at);
      const basis = byId.get(at);
      if (!basis) break; // The server says what is missing.
      chat.title ||= titles.get(basis.name) ?? '';
      chat.sideFiles.push({
        relativePath: `${format.basisFolder}/${basis.name}`,
        file: files.get(basis.path)!,
      });
    }
  }
  for (const chat of chats.values()) chat.title ||= 'Chat without a name';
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
