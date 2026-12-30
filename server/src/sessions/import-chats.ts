// Taking chats from someone's own computer into a project (PROJECTS-SESSIONS.md, "Sessions").
import type { HarnessId, ImportedChat } from '@sink/shared';
import type { ChatImportFile } from '../connectors/types.js';
import type { SessionManager } from '../session-manager.js';
import { StoreError } from '../store.js';
import { agentsBoxAway } from '../workspace/host.js';

export async function importChats(
  sm: SessionManager,
  projectId: string,
  harnessId: HarnessId,
  files: ChatImportFile[],
): Promise<ImportedChat[]> {
  const project = sm.store.getProject(projectId);
  if (!project) throw new StoreError('Project not found', 404);
  if (project.missing) throw new StoreError("The project's folder is missing", 409);
  const connector = sm.connector(harnessId);
  if (!connector.importChats)
    throw new StoreError(`${connector.displayName} has no way to import chats`, 400);
  if (agentsBoxAway()) throw new StoreError('The agents’ box is starting. Try again soon.', 503);

  const results = await connector.importChats(project.path, files).catch((err: unknown) => {
    if (err instanceof StoreError) throw err;
    const why = sm.store.redact(err instanceof Error ? err.message : String(err));
    throw new StoreError(`The chats could not be imported: ${why}`, 502);
  });
  if (results.some((r) => r.status !== 'refused')) await sm.refreshProjectSessions(projectId);

  const chats: ImportedChat[] = [];
  for (const result of results) {
    const session = result.externalSessionId
      ? sm.store.findSessionByExternalId(projectId, harnessId, result.externalSessionId)
      : null;
    const chat: ImportedChat = {
      file: result.file,
      status: result.status,
      sessionId: session?.id ?? null,
      ...(result.message ? { message: result.message } : {}),
    };
    // Sink's own copy is made now, not when the chat is first opened: the harness may delete old chats by then.
    if (result.status === 'added') {
      const problem = session
        ? await sm.getSessionTranscript(session.id).then(
            (t) => (t.turns.length > 0 ? null : (t.session.readOnlyReason ?? 'it has no messages')),
            (err: unknown) => (err instanceof Error ? err.message : String(err)),
          )
        : `${connector.displayName} doesn't list it`;
      if (problem)
        chat.message = [`The chat was added, but Sink can't show it: ${problem}`, chat.message]
          .filter(Boolean)
          .join(' ');
    }
    chats.push(chat);
  }
  return chats;
}
