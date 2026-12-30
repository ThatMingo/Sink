// Import chats: sends the ticked chats to Sink and has the harness take them in (PROJECTS-SESSIONS.md, "Sessions").
import type { HarnessId, ImportChatsRequest, ImportChatsResponse } from '@sink/shared';
import { DetailedError, Upload as TusUpload } from 'tus-js-client';
import { eachOf, type LocalChat } from '../lib/chat-folder';
import { api, requestJson } from './api';
import { newTransferId } from './transfers';

/** As in transfers.ts: pieces of 8 MB, tried again after a lost connection. */
const CHUNK = 8 * 1024 * 1024;
const RETRY_DELAYS = [0, 1000, 3000, 5000, 10000, 20000];
const CHATS_AT_ONCE = 2;
const SIDE_FILES_AT_ONCE = 3;

export interface ChatOutcome {
  chat: LocalChat;
  status: 'added' | 'there' | 'refused';
  message?: string;
}

function sendFile(
  importId: string,
  relativePath: string,
  file: File,
  onBytes: (sent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      void upload.abort(true).catch(() => {});
      reject(new Error('Stopped'));
    };
    const upload = new TusUpload(file, {
      endpoint: '/api/uploads',
      chunkSize: CHUNK,
      retryDelays: RETRY_DELAYS,
      storeFingerprintForResuming: false,
      metadata: { filename: file.name, relativePath, importId },
      onProgress: onBytes,
      onSuccess: () => {
        signal.removeEventListener('abort', stop);
        onBytes(file.size);
        resolve();
      },
      onError: (err) => {
        signal.removeEventListener('abort', stop);
        const said =
          err instanceof DetailedError ? err.originalResponse?.getBody().trim() : undefined;
        reject(new Error(said || 'The chat could not be sent. Is Sink still connected?'));
      },
    });
    if (signal.aborted) return reject(new Error('Stopped'));
    signal.addEventListener('abort', stop, { once: true });
    upload.start();
  });
}

/** A browser refuses a file that changed after it was chosen, so that is said in plain words before sending. */
async function checkReadable(file: File): Promise<void> {
  await file
    .slice(0, 1)
    .arrayBuffer()
    .catch(() => {
      throw new Error(
        'The file changed since you chose the folder. Close the chat on your computer, then choose the folder again.',
      );
    });
}

export async function importChats(opts: {
  projectId: string;
  harnessId: HarnessId;
  chats: readonly LocalChat[];
  /** The share of bytes sent, 0 to 1. At 1 the harness takes the chats in. */
  onProgress: (share: number) => void;
  signal: AbortSignal;
}): Promise<ChatOutcome[]> {
  const { projectId, harnessId, chats, onProgress, signal } = opts;
  const importId = newTransferId();
  const total = chats.reduce(
    (n, c) => n + c.file.size + c.sideFiles.reduce((m, s) => m + s.file.size, 0),
    0,
  );
  const sent = new Map<File, number>();
  const send = async (relativePath: string, file: File) => {
    await checkReadable(file);
    await sendFile(
      importId,
      relativePath,
      file,
      (bytes) => {
        sent.set(file, bytes);
        onProgress([...sent.values()].reduce((a, b) => a + b, 0) / Math.max(1, total));
      },
      signal,
    );
  };

  const failed = new Map<LocalChat, string>();
  await eachOf(chats, CHATS_AT_ONCE, async (chat) => {
    if (signal.aborted) return;
    try {
      await eachOf(chat.sideFiles, SIDE_FILES_AT_ONCE, (s) => send(s.relativePath, s.file));
      // The chat itself goes last: without it Sink takes none of its files.
      await send(chat.name, chat.file);
    } catch (err) {
      failed.set(chat, err instanceof Error ? err.message : String(err));
    }
  });
  signal.throwIfAborted();

  let answer: ImportChatsResponse = { chats: [] };
  if (failed.size < chats.length) {
    onProgress(1);
    const body: ImportChatsRequest = { harnessId, importId };
    answer = await requestJson<ImportChatsResponse>(
      `/api/projects/${encodeURIComponent(projectId)}/import-chats`,
      { method: 'POST', body: JSON.stringify(body), signal },
    );
  }
  for (const chat of chats) {
    const added = answer.chats.find((c) => c.file === chat.name && c.status === 'added');
    // Without it the chat still has the name its harness gives it.
    if (chat.rename && added?.sessionId)
      await api.updateSession(added.sessionId, { customLabel: chat.rename }).catch(() => undefined);
  }
  return chats.map((chat): ChatOutcome => {
    const why = failed.get(chat);
    if (why) return { chat, status: 'refused', message: why };
    const result = answer.chats.find((c) => c.file === chat.name);
    if (!result) return { chat, status: 'refused', message: 'Sink said nothing about this chat.' };
    return { chat, status: result.status, message: result.message };
  });
}
