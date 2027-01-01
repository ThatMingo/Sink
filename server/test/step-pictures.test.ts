// The pictures of a step, read from each harness's own file of the chat when someone opens the step.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { StepItem } from '@sink/shared';
import { createSinkServer } from '../src/app.js';
import { getCodexHomeDir, getPiAgentDir } from '../src/agents/paths.js';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import { mapCodexItemToStep } from '../src/connectors/codex-mapper.js';
import { createPiConnector } from '../src/connectors/pi.js';
import { extractToolResultText } from '../src/connectors/pi/events.js';
import { pictureType } from '../src/connectors/step-pictures.js';
import { withoutCutPictures } from '../src/embedded-files.js';
import { fakePng } from './fake-picture-turn.js';
import {
  createMockConnector,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  type TestWorkspace,
} from './test-helpers.js';

const at = '2027-01-01T10:00:00.000Z';
const PNG = fakePng(20, 10);
const OTHER = fakePng(10, 20);
const b64 = (data: Buffer) => data.toString('base64');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');

const step = (id: string, more: Partial<StepItem> = {}): StepItem =>
  ({
    id,
    toolCallId: id,
    turnId: 't',
    sessionId: 'x',
    kind: 'read',
    verb: 'Read',
    ...more,
  }) as StepItem;
const write = (file: string, lines: object[]) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n{"half a li');
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-step-pictures-'));
const oldConfigDir = process.env.CLAUDE_CONFIG_DIR;
const oldCodexHome = process.env.CODEX_HOME;
let ws: TestWorkspace;
let project: { id: string; path: string };
before(async () => {
  process.env.CLAUDE_CONFIG_DIR = path.join(root, 'claude');
  ws = createTestWorkspace();
  project = await ws.store.createNewProject('pictures');
});
after(() => {
  ws.cleanup();
  fs.rmSync(root, { recursive: true, force: true });
  if (oldConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = oldConfigDir;
  if (oldCodexHome !== undefined) process.env.CODEX_HOME = oldCodexHome;
});
const options = () => ({
  dataDir: ws.dataDir,
  harnessesDir: ws.harnessesDir,
  litellm: () => defaultLiteLLMRuntime(),
});

describe('Pictures of a step, from the harness’s own file', () => {
  it('Claude Code: the chat, and a subagent’s work beside it', async () => {
    const claude = createClaudeConnector(options() as Parameters<typeof createClaudeConnector>[0]);
    const id = '11111111-2222-4333-8444-555555555555';
    const folder = path.join(
      root,
      'claude/projects',
      fs.realpathSync(project.path).replace(/[^a-zA-Z0-9]/g, '-'),
    );
    const answer = (tool: string, ...pictures: Buffer[]) => ({
      type: 'user',
      uuid: `u-${tool}`,
      sessionId: id,
      cwd: project.path,
      timestamp: at,
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: tool,
            content: [
              { type: 'text', text: 'here' },
              ...pictures.map((p) => ({
                type: 'image',
                source: { type: 'base64', media_type: 'image/png', data: b64(p) },
              })),
            ],
          },
        ],
      },
    });
    write(path.join(folder, `${id}.jsonl`), [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_1' }] } },
      answer('toolu_1', PNG, SVG, OTHER),
    ]);
    write(path.join(folder, id, 'subagents/agent-a1.jsonl'), [answer('toolu_2', OTHER)]);
    try {
      const of = (tool: string) => claude.stepPictures!(project.path, id, step(tool));
      // An SVG can hold scripts: its place stays, so the next picture keeps its number.
      assert.deepEqual(await of('toolu_1'), [
        { mimeType: 'image/png', data: PNG },
        null,
        { mimeType: 'image/png', data: OTHER },
      ]);
      assert.deepEqual(await of('toolu_2'), [{ mimeType: 'image/png', data: OTHER }]);
      assert.deepEqual(await of('toolu_3'), []);
    } finally {
      await claude.closeAllProcesses();
    }
  });

  it('Pi: and its step names the picture, which it left out before', async () => {
    const pi = createPiConnector(options());
    const content = [
      { type: 'text', text: 'Read image file [image/png]' },
      { type: 'image', data: b64(PNG), mimeType: 'image/png' },
    ];
    const encoded = `--${path.resolve(project.path).replace(/^\/+/, '').replace(/[/:]/g, '-')}--`;
    write(path.join(getPiAgentDir(ws.dataDir), 'sessions', encoded, 'one.jsonl'), [
      { type: 'session', version: 3, id: 'one', timestamp: at, cwd: project.path },
      {
        type: 'message',
        id: 'r',
        parentId: null,
        timestamp: at,
        message: { role: 'toolResult', toolCallId: 'call_1', content },
      },
    ]);
    try {
      assert.deepEqual(await pi.stepPictures!(project.path, 'one', step('call_1')), [
        { mimeType: 'image/png', data: PNG },
      ]);
    } finally {
      await pi.closeAllProcesses();
    }
    assert.equal(
      extractToolResultText({ content }),
      'Read image file [image/png]\n[Picture: PNG, 1 KB]',
    );
  });

  it('Codex 0.180.0: what the model was given, in the chat or a subagent’s, else the viewed file', async () => {
    const codex = createCodexConnector(options() as Parameters<typeof createCodexConnector>[0]);
    const [main, sub] = [
      '01a2d2a1-0e98-71e0-9475-41183d2c7fe0',
      '01a2d2a1-0e98-71e0-9475-41183d2c7fe1',
    ];
    const sessions = path.join(getCodexHomeDir(ws.dataDir), 'sessions/2027/01/01');
    const chat = (id: string, tool: string, picture: Buffer) =>
      write(path.join(sessions, `rollout-2027-01-01T10-00-00-${id}.jsonl`), [
        { timestamp: at, type: 'session_meta', payload: { id, cwd: project.path, timestamp: at } },
        {
          type: 'response_item',
          payload: {
            type: 'function_call_output',
            call_id: tool,
            output: [
              { type: 'input_text', text: 'took' },
              { type: 'input_image', image_url: `data:image/png;base64,${b64(picture)}` },
            ],
          },
        },
      ]);
    chat(main, 'call_1', PNG);
    chat(sub, 'call_2', OTHER);
    const file = path.join(root, 'shot.png');
    fs.writeFileSync(file, PNG);
    const viewed = mapCodexItemToStep(
      { type: 'imageView', id: 'call_3', path: file } as never,
      at,
      new Map(),
    )!;
    assert.equal(viewed.output, '[Picture: PNG]');
    try {
      const of = (s: StepItem) => codex.stepPictures!(project.path, main, s);
      assert.deepEqual(await of(step('call_1')), [{ mimeType: 'image/png', data: PNG }]);
      assert.deepEqual(await of(step('call_2', { subagentId: sub })), [
        { mimeType: 'image/png', data: OTHER },
      ]);
      assert.deepEqual(await of(step('call_3', viewed)), [{ mimeType: 'image/png', data: PNG }]);
    } finally {
      await codex.closeAllProcesses();
    }
  });

  it('Codex: a big answer it kept with its middle cut out names the picture', () => {
    const cut = (mime: string) =>
      `{"content":[{"type":"text","text":"took"},{"type":"image","data":"${'A'.repeat(900)}…175070 chars truncated…${'B'.repeat(900)}"${mime}}]}`;
    assert.equal(withoutCutPictures(cut(',"mimeType":"image/jpeg"')), 'took\n[Picture: JPEG]');
    assert.equal(withoutCutPictures(cut('')), 'took\n[Picture: PNG]');
    const text = `{"content":[${'x'.repeat(2000)}`;
    assert.equal(withoutCutPictures(text), text);
  });

  it('goes by what the bytes are', () => {
    assert.equal(pictureType(PNG), 'image/png');
    assert.equal(pictureType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
    assert.equal(pictureType(Buffer.from('GIF89a')), 'image/gif');
    assert.equal(pictureType(Buffer.from('RIFF0000WEBPVP8 ')), 'image/webp');
    assert.equal(pictureType(SVG), null);
    assert.equal(pictureType(Buffer.from('<html>')), null);
  });
});

describe('The address of a step’s picture', () => {
  it('gives the picture to a signed-in browser only, looks through the chat once, and 404s for the rest', async () => {
    const claude = createMockConnector('claude');
    let looked = 0;
    claude.stepPictures = async (_p, chat, s) => {
      looked += 1;
      assert.deepEqual([chat, s.id], ['native', 's1']);
      return [{ mimeType: 'image/png', data: PNG }, null, { mimeType: 'image/png', data: OTHER }];
    };
    const sink = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors: { claude, codex: createMockConnector('codex'), pi: createMockConnector('pi') },
    });
    await new Promise<void>((resolve) => sink.server.listen(0, '127.0.0.1', resolve));
    const api = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}/api`;
    try {
      ws.store.upsertSession({
        id: 'x',
        projectId: project.id,
        harnessId: 'claude',
        externalSessionId: 'native',
        title: 'x',
        createdAt: at,
        lastActivityAt: at,
        approvalMode: 'ask',
        signs: {},
        queuedMessages: [],
        draft: { text: '', attachments: [], updatedAt: at },
      } as never);
      ws.store.saveSessionTurns('x', [
        {
          id: 't',
          sessionId: 'x',
          harnessId: 'claude',
          userMessage: { id: 'u', text: 'look', attachments: [], createdAt: at },
          status: 'completed',
          startedAt: at,
          preWorkText: '',
          workItems: [{ id: 'w', type: 'step', step: step('s1') }],
          answerText: '',
        } as never,
      ]);
      const url = (rest: string) => `${api}/sessions/x/steps/${rest}`;
      assert.equal((await fetch(url('s1/pictures/0'))).status, 401);
      const login = await fetch(`${api}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
      });
      const headers = { cookie: login.headers.get('set-cookie')!.split(';')[0] };
      const [first, third] = await Promise.all(
        ['s1/pictures/0', 's1/pictures/2'].map((p) => fetch(url(p), { headers })),
      );
      assert.equal(first.headers.get('content-type'), 'image/png');
      assert.equal(first.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(PNG.equals(Buffer.from(await first.arrayBuffer())));
      assert.ok(OTHER.equals(Buffer.from(await third.arrayBuffer())));
      for (const none of ['s1/pictures/1', 's1/pictures/9', 's1/pictures/length', 'no/pictures/0'])
        assert.equal((await fetch(url(none), { headers })).status, 404, none);
      assert.equal(looked, 1);
    } finally {
      await sink.close();
    }
  });
});
