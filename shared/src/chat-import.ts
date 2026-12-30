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
