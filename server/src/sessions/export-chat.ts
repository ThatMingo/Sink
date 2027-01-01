// A chat as a file for another Sink (PROJECTS-SESSIONS.md, "Sessions"). What it looks like: shared/src/chat-package.ts.
import { Readable } from 'node:stream';
import { chatPackageStart } from '@sink/shared';
import type { ChatExportFile } from '../connectors/types.js';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { agentsBoxAway } from '../workspace/host.js';

export async function exportChat(
  sm: SessionManager,
  sessionId: string,
): Promise<{ size: number; body: Readable }> {
  const session = sm.store.getSession(sessionId);
  const project = session && sm.store.getProject(session.projectId);
  if (!session || !project) throw new StoreError('Session not found', 404);
  const connector = sm.connector(session.harnessId);
  if (!connector.exportChat)
    throw new StoreError(`${connector.displayName} has no way to move a chat`, 400);
  if (agentsBoxAway()) throw new StoreError('The agents’ box is starting. Try again soon.', 503);
  // Half a turn would be half a chat over there.
  if (sm.activeTurns.has(sessionId) || session.signs?.workingOutside)
    throw new StoreError(
      'The agent is still working in this chat. Export it when it is done.',
      409,
    );
  if (!session.externalSessionId)
    throw new StoreError(`${connector.displayName} doesn't have this chat`, 409);

  let files: ChatExportFile[];
  try {
    files = await connector.exportChat(project.path, session.externalSessionId, {
      externalSessionPath: session.externalSessionPath,
    });
  } catch (err) {
    const why = sm.store.redact(err instanceof Error ? err.message : String(err));
    throw new StoreError(`This chat can't be exported: ${why}`, 502);
  }
  if (files.length === 0)
    throw new StoreError(`${connector.displayName} no longer has the file of this chat`, 404);

  const start = chatPackageStart({
    harnessId: session.harnessId,
    name: session.customLabel || session.title || 'Chat',
    renamed: Boolean(session.customLabel),
    files: files.map(({ relativePath, size }) => ({ relativePath, size })),
  });
  async function* bytes() {
    yield start;
    // The note in front says how long each file is. With one byte less or more, every file after it would be damaged.
    for (const { relativePath, size, open } of files) {
      let sent = 0;
      for await (const chunk of await open()) {
        sent += (chunk as Buffer).length;
        if (sent > size) break;
        yield chunk as Buffer;
      }
      if (sent !== size) throw new Error(`${relativePath} changed while it was exported`);
    }
  }
  return {
    size: files.reduce((n, f) => n + f.size, start.length),
    body: Readable.from(bytes(), { objectMode: false }),
  };
}
