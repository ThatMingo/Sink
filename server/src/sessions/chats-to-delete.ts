// Chats the user deleted that their harness still keeps, because a chat forked from them reads its first part there
// (Codex). They are gone from Sink at once, and from the harness as soon as it lets them go.
import path from 'node:path';
import type { HarnessId } from '@sink/shared';
import { ChatStillNeededError } from '../connectors/types.js';
import { SavedFile } from '../data-files.js';
import type { SessionManager } from '../session-manager.js';

interface WaitingChat {
  harnessId: HarnessId;
  externalSessionId: string;
  externalSessionPath: string | null;
  projectPath: string;
}

export class ChatsToDelete {
  private readonly file: SavedFile<WaitingChat[]>;

  constructor(private readonly sm: SessionManager) {
    const file = path.join(sm.config.dataDir, 'chats-to-delete.json');
    this.file = new SavedFile<WaitingChat[]>(file, () => [], Array.isArray, undefined, 0o600);
  }

  add(chat: WaitingChat): void {
    this.file.save([...this.file.read(), chat]);
  }

  /** The user deleted this one: it must not come back into the list from the harness. */
  has(harnessId: HarnessId, externalSessionId: string): boolean {
    return this.file
      .readOrEmpty()
      .some((c) => c.harnessId === harnessId && c.externalSessionId === externalSessionId);
  }

  /** After another chat of this harness is gone: nothing may need these any more. */
  async tryAgain(harnessId: HarnessId): Promise<void> {
    const { sm } = this;
    const remove = sm.connectors[harnessId]?.deleteSession;
    // A fork of a fork: each one that goes can free the one before it.
    for (let freed = Boolean(remove); freed;) {
      freed = false;
      for (const chat of this.file.readOrEmpty().filter((c) => c.harnessId === harnessId)) {
        try {
          await remove!(chat.projectPath, chat.externalSessionId, {
            dataDir: sm.config.dataDir,
            externalSessionPath: chat.externalSessionPath,
          });
        } catch (err) {
          if (!(err instanceof ChatStillNeededError))
            sm.store.recordError(`delete:${harnessId}`, sm.store.redact(String(err)));
          continue;
        }
        const { externalSessionId: gone } = chat;
        this.file.save(this.file.read().filter((c) => c.externalSessionId !== gone));
        freed = true;
      }
    }
  }
}
