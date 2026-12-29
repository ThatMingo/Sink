// What opening a chat sends (owner's report, 2026-12-25: old chats load slowly, most of all those with many pictures).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import type { StepItem, Turn } from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import {
  buildTurnsFromClaudeMessages,
  extractToolResultText,
} from '../src/connectors/claude-utils.js';
import { mapCodexItemCompletionPatch, mapCodexItemToStep } from '../src/connectors/codex-mapper.js';
import type { CodexThreadItem } from '../src/connectors/codex-rpc.js';
import { mergeImportedTurns } from '../src/transcript-merge.js';
import { createMockConnector, createTestWorkspace } from './test-helpers.js';

const PICTURE = Buffer.alloc(30_000, 7).toString('base64');
const at = '2026-12-25T10:00:00.000Z';

const claudeBlock = (type = 'image', media_type = 'image/png') => ({
  type,
  source: { type: 'base64', data: PICTURE, media_type },
});

function step(patch: Partial<StepItem>): StepItem {
  return {
    id: 's1',
    turnId: 't1',
    sessionId: 'x',
    kind: 'read',
    toolName: 'Read',
    verb: 'Read',
    status: 'completed',
    startedAt: at,
    ...patch,
  };
}

function turn(steps: StepItem[], patch: Partial<Turn> = {}): Turn {
  return {
    id: 't1',
    sessionId: 'x',
    harnessId: 'claude',
    userMessage: { id: 'u1', text: 'look', attachments: [], createdAt: at },
    status: 'completed',
    startedAt: at,
    completedAt: at,
    preWorkText: '',
    workItems: steps.map((s) => ({ id: `w-${s.id}`, type: 'step', step: s })),
    answerText: 'done',
    ...patch,
  };
}

describe('Pictures in a tool result are named, not written out', () => {
  it('Claude Code: a picture, a PDF, and the text around them', () => {
    const text = extractToolResultText([
      { type: 'text', text: 'before' },
      claudeBlock(),
      claudeBlock('document', 'application/pdf'),
      { type: 'text', text: 'after' },
    ]);
    assert.equal(text, 'before\n[Picture: PNG, 29 KB]\n[File: PDF, 29 KB]\nafter');
  });

  it('Claude Code: a chat read back from its file', async () => {
    const { turns } = await buildTurnsFromClaudeMessages({
      sessionId: 'x',
      projectPath: '/p',
      messages: [
        { type: 'user', uuid: 'u', message: { role: 'user', content: 'look' }, timestamp: at },
        {
          type: 'assistant',
          uuid: 'a',
          timestamp: at,
          message: {
            role: 'assistant',
            content: [
              { type: 'tool_use', id: 'r', name: 'Read', input: { file_path: '/p/a.png' } },
            ],
          },
        },
        {
          type: 'user',
          uuid: 'b',
          timestamp: at,
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 'r', content: [claudeBlock()] }],
          },
        },
      ] as never,
    });
    const item = turns[0].workItems[0];
    assert.ok(item.type === 'step');
    assert.equal(item.step.output, '[Picture: PNG, 29 KB]');
  });

  it('Codex: a picture from an MCP tool and from its own tools, and no second copy of the step', () => {
    const mcp = {
      type: 'mcpToolCall',
      id: 'm',
      server: 'browser',
      tool: 'screenshot',
      status: 'completed',
      arguments: {},
      result: {
        content: [
          { type: 'text', text: 'Took it' },
          { type: 'image', data: PICTURE, mimeType: 'image/jpeg' },
        ],
        structuredContent: null,
        _meta: null,
      },
      error: null,
      durationMs: 5,
    } as CodexThreadItem;
    assert.equal(mapCodexItemToStep(mcp, at, new Map())?.output, 'Took it\n[Picture: JPEG, 29 KB]');
    for (const made of [
      mapCodexItemToStep(mcp, at, new Map()),
      mapCodexItemCompletionPatch(mcp, at, undefined, new Map()),
    ])
      assert.ok(JSON.stringify(made).length < 1000);

    const own = {
      type: 'dynamicToolCall',
      id: 'd',
      namespace: null,
      tool: 'look',
      arguments: {},
      status: 'completed',
      contentItems: [
        { type: 'inputImage', imageUrl: `data:image/png;base64,${PICTURE}` },
        { type: 'inputImage', imageUrl: 'https://example.com/a.png' },
      ],
      success: true,
      durationMs: 5,
    } as CodexThreadItem;
    assert.equal(
      mapCodexItemToStep(own, at, new Map())?.output,
      '[Picture: PNG, 29 KB]\n[image: https://example.com/a.png]',
    );
  });
});

describe('Opening a chat', () => {
  async function openChat(turns: Turn[], query = '') {
    const ws = createTestWorkspace();
    const sink = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors: {
        claude: createMockConnector('claude'),
        codex: createMockConnector('codex'),
        pi: createMockConnector('pi'),
      },
    });
    await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
    const { port } = sink.server.address() as AddressInfo;
    try {
      fs.mkdirSync(path.join(ws.config.projectsDir, 'p'), { recursive: true });
      const { project } = await ws.store.openExistingProject('p');
      const session = ws.store.upsertSession({
        id: 'x',
        projectId: project.id,
        harnessId: 'claude',
        externalSessionId: null,
        title: 'x',
        createdAt: at,
        lastActivityAt: at,
        approvalMode: 'ask',
        signs: {},
        queuedMessages: [],
        draft: { text: '', attachments: [], updatedAt: at },
      } as never);
      ws.store.saveSessionTurns(session.id, turns);
      const saved = fs.readFileSync(ws.store.sessionCopyPath(session.id));
      const login = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
      });
      const cookie = login.headers.get('set-cookie')!.split(';')[0];
      const get = (headers: Record<string, string>) =>
        new Promise<{ headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
          http
            .get(
              {
                port,
                host: '127.0.0.1',
                path: `/api/sessions/x${query}`,
                headers: { cookie, ...headers },
              },
              (res) => {
                const parts: Buffer[] = [];
                res.on('data', (part: Buffer) => parts.push(part));
                res.on('end', () => resolve({ headers: res.headers, body: Buffer.concat(parts) }));
              },
            )
            .on('error', reject);
        });
      const plain = await get({});
      const zipped = await get({ 'accept-encoding': 'gzip, deflate, br' });
      // Opening never changes what is saved.
      assert.ok(saved.equals(fs.readFileSync(ws.store.sessionCopyPath(session.id))));
      return { plain, zipped };
    } finally {
      await sink.close();
      ws.cleanup();
    }
  }

  // As Sink saved them before 2026-12-25.
  const oldTurn = turn([
    step({ id: 's1', output: `before\n${JSON.stringify(claudeBlock())}\nafter` }),
    step({
      id: 's2',
      output: JSON.stringify({ type: 'image', data: PICTURE, mimeType: 'image/webp' }, null, 2),
      raw: { copy: PICTURE },
    } as Partial<StepItem>),
    step({ id: 's3', output: `[image: data:image/png;base64,${PICTURE}]` }),
    step({ id: 's4', output: JSON.stringify(claudeBlock()), error: JSON.stringify(claudeBlock()) }),
    step({ id: 's5', output: 'cat notes.json\n{"type":"image","data":"short"}' }),
  ]);

  for (const query of ['', '?phone=1', '?turnId=t1'])
    it(`leaves out the pictures of a chat saved before (${query || 'desktop'})`, async () => {
      const { plain } = await openChat([oldTurn], query);
      const got = JSON.parse(plain.body.toString()) as { turns: Turn[] };
      const steps = got.turns[0].workItems.flatMap((w) => (w.type === 'step' ? [w.step] : []));
      assert.deepEqual(
        steps.map((s) => s.output),
        [
          'before\n[Picture: PNG, 29 KB]\nafter',
          '[Picture: WEBP, 29 KB]',
          '[Picture: PNG, 29 KB]',
          '[Picture: PNG, 29 KB]',
          'cat notes.json\n{"type":"image","data":"short"}',
        ],
      );
      assert.equal(steps[3].error, '[Picture: PNG, 29 KB]');
      assert.ok(!plain.body.includes('"raw"'));
      assert.equal(got.turns[0].answerText, 'done');
    });

  it('is sent compressed to a browser that takes it, and says the same', async () => {
    const { plain, zipped } = await openChat([
      turn([step({ output: 'const a = 1;\n'.repeat(5000) })]),
    ]);
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(zipped.headers['content-encoding'], 'gzip');
    assert.match(String(zipped.headers['content-type']), /application\/json/);
    assert.match(String(zipped.headers.vary), /accept-encoding/i);
    assert.ok(zipped.body.length < plain.body.length / 10);
    assert.deepEqual(
      JSON.parse(zlib.gunzipSync(zipped.body).toString()),
      JSON.parse(plain.body.toString()),
    );
  });
});

it('A turn that grew at the harness still replaces a saved one that only a picture made bigger', () => {
  const saved = turn([step({ output: JSON.stringify(claudeBlock()) })], { answerText: 'half' });
  const read = turn([step({ output: '[Picture: PNG, 29 KB]' })], {
    answerText: 'half and the rest',
  });
  assert.equal(mergeImportedTurns([saved], [read])[0].answerText, 'half and the rest');
});
