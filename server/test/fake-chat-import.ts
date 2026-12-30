// The fake Claude Code takes in chats (web/test/import-chats-browser.mjs): it keeps them in memory, lists them, and
// shows each user message with the answer that follows. What the real one does with a file: import-claude-chats.test.ts.
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import type { Turn } from '@sink/shared';
import type { ChatImportFile, HarnessConnector } from '../src/connectors/types.js';

interface FakeChat {
  id: string;
  projectPath: string;
  lines: Array<{ type?: string; timestamp?: string; message?: { content?: unknown } }>;
  files: Array<{ relativePath: string; body: Buffer }>;
}

export function fakeChatImport(): Pick<
  HarnessConnector,
  'importChats' | 'exportChat' | 'listSessions' | 'loadSessionTranscript'
> {
  const chats = new Map<string, FakeChat>();
  const read = async (file: ChatImportFile) => ({
    relativePath: file.relativePath,
    body: await buffer(file.open()),
  });
  return {
    async importChats(projectPath, files) {
      // Long enough to be seen.
      await new Promise((resolve) => setTimeout(resolve, 700));
      const results = [];
      for (const file of files) {
        if (file.relativePath.includes('/')) continue;
        const id = file.relativePath.replace(/\.jsonl$/, '');
        const own = await read(file);
        const body = own.body.toString('utf8');
        if (!body.endsWith('\n')) {
          results.push({
            file: file.relativePath,
            status: 'refused' as const,
            message: 'The file ends in the middle of a line.',
          });
          continue;
        }
        const there = chats.get(id)?.projectPath === projectPath;
        if (!there)
          chats.set(id, {
            id,
            projectPath,
            lines: body
              .split('\n')
              .filter(Boolean)
              .map((line) => JSON.parse(line) as FakeChat['lines'][number]),
            files: [
              own,
              ...(await Promise.all(
                files.filter((f) => f.relativePath.startsWith(`${id}/`)).map(read),
              )),
            ],
          });
        results.push({
          file: file.relativePath,
          externalSessionId: id,
          status: there ? ('there' as const) : ('added' as const),
        });
      }
      return results;
    },
    async exportChat(_projectPath, externalSessionId) {
      return (chats.get(externalSessionId)?.files ?? []).map(({ relativePath, body }) => ({
        relativePath,
        size: body.length,
        open: async () => Readable.from([body]),
      }));
    },
    async listSessions(projectPath) {
      return [...chats.values()]
        .filter((c) => c.projectPath === projectPath)
        .map((c) => ({
          externalSessionId: c.id,
          title: `Imported with ${c.files.length - 1} side files`,
          createdAt: c.lines.find((l) => l.timestamp)?.timestamp ?? new Date().toISOString(),
          lastActivityAt:
            c.lines.findLast((l) => l.timestamp)?.timestamp ?? new Date().toISOString(),
        }));
    },
    async loadSessionTranscript(_projectPath, externalSessionId) {
      const turns: Turn[] = [];
      for (const line of chats.get(externalSessionId)?.lines ?? []) {
        const at = line.timestamp ?? new Date().toISOString();
        const said = String(line.message?.content ?? '');
        if (line.type === 'user')
          turns.push({
            id: `imported-${externalSessionId}-${turns.length}`,
            sessionId: '',
            harnessId: 'claude',
            userMessage: {
              id: `imported-${turns.length}`,
              text: said,
              attachments: [],
              createdAt: at,
            },
            status: 'completed',
            startedAt: at,
            completedAt: at,
            preWorkText: '',
            workItems: [],
            answerText: '',
          });
        else if (line.type === 'assistant' && turns.length > 0) turns.at(-1)!.answerText = said;
      }
      return { turns };
    },
  };
}
