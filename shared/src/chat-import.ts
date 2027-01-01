import type { HarnessId } from './types.js';

/** Chats from someone's own computer, uploaded for one import, are taken into a project (PROJECTS-SESSIONS.md). */
export interface ImportChatsRequest {
  harnessId: HarnessId;
  /** Names this import's uploads (their `importId`), a transfer id. */
  importId: string;
}

/** What became of one chat file that was chosen for import. */
export interface ImportedChat {
  /** The chat's file as it was uploaded, such as `<id>.jsonl`. */
  file: string;
  /** `there`: the project has this chat already, and nothing was changed. */
  status: 'added' | 'there' | 'refused';
  /** Sink's session of it. */
  sessionId: string | null;
  /** Why it was refused, or what to know about one that was added. */
  message?: string;
}

export interface ImportChatsResponse {
  chats: ImportedChat[];
}

/** One chat found in a folder of someone's own computer, before anything is sent. */
export interface FoundChat {
  /** The harness's own name for it. */
  id: string;
  /** Its path, as the browser gave it. */
  path: string;
  /** What it is uploaded as (`relativePath`). */
  name: string;
  /** Files the harness keeps beside it, which go along. */
  sideFiles: Array<{ path: string; relativePath: string }>;
}

/** What the list says about a chat. */
export interface ChatFacts {
  title: string | null;
  /** The project folder it was made in, on that computer. */
  folder: string | null;
  /** When its last message was written (ms). */
  lastUsedAt: number | null;
  /** The `id` of the chat it goes on from, when it can't be opened without that one's file. */
  basis?: string;
}

/** How a harness keeps its chats on someone's own computer, for the browser to list them. */
export interface ChatFiles {
  /** The folder to choose, as one can paste it in a file window on a Mac or Linux. */
  folder: string;
  windowsFolder: string;
  /** Where the files of a chat's `basis` are uploaded to. */
  basisFolder?: string;
  /** The chats among all files of the chosen folder, which may also be one above or below `folder`. */
  find(paths: readonly string[]): FoundChat[];
  /**
   * From the file's first and last part (`tail` is empty when `head` is all of it). Null when it isn't a chat of the
   * user; `more` when these parts are too small to tell, because one message can be bigger than they are.
   */
  describe(head: string, tail: string): ChatFacts | null | 'more';
}
