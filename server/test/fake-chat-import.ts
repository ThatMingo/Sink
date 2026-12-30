// The fake Claude Code takes in chats (web/test/import-chats-browser.mjs): it keeps them in memory, lists them, and
// shows each user message with the answer that follows. What the real one does with a file: import-claude-chats.test.ts.
import { Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import type { Turn } from '@sink/shared';
import type { ChatImportFile, HarnessConnector } from '../src/connectors/types.js';

interface FakeChat {
  id: string;
  projectPath: string;
  lines: Array<{ type?: string; timestamp?: string; message?: { content?: unknown } }>;
  sideFiles: number;
}

export function fakeChatImport(): Pick<
  HarnessConnector,
  'importChats' | 'listSessions' | 'loadSessionTranscript'
> {
  const chats = new Map<string, FakeChat>();
  const read = (file: ChatImportFile) => text(file.open() as Readable);
  return {
    async importChats(projectPath, files) {
      // Long enough to be seen.
      await new Promise((resolve) => setTimeout(resolve, 700));
      const results = [];
      for (const file of files) {
        if (file.relativePath.includes('/')) continue;
        const id = file.relativePath.replace(/\.jsonl$/, '');
        const body = await read(file);
        if (!body.endsWith('\n')) {
          results.push({
            file: file.relativePath,
            status: 'refused' as const,
            message: 'The file ends in the middle of a line.',
          });
          continue;
        }
        const there = chats.has(id);
        if (!there)
          chats.set(id, {
            id,
            projectPath,
            lines: body
              .split('\n')
              .filter(Boolean)
              .map((line) => JSON.parse(line) as FakeChat['lines'][number]),
            sideFiles: files.filter((f) => f.relativePath.startsWith(`${id}/`)).length,
          });
        results.push({
          file: file.relativePath,
          externalSessionId: id,
          status: there ? ('there' as const) : ('added' as const),
        });
      }
      return results;
    },
    async listSessions(projectPath) {
      return [...chats.values()]
        .filter((c) => c.projectPath === projectPath)
        .map((c) => ({
          externalSessionId: c.id,
          title: `Imported with ${c.sideFiles} side files`,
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
