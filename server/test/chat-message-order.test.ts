// The order of a reply (CHAT.md, issue #155): what the agent writes to the user, and what the user steers in, keeps its
// place between the thinking and the steps, live with every harness and in a chat read again from a harness's own file.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Turn } from '@sink/shared';
import { mapCodexThreadToTranscript } from '../src/connectors/codex-mapper.js';
import type { CodexThread } from '../src/connectors/codex-rpc.js';
import { createCodexNotifications } from '../src/connectors/codex/notifications.js';
import { parsePiTranscriptFromFile } from '../src/connectors/pi/session-files.js';
import type { ConnectorTurnEvent, SendTurnContext } from '../src/connectors/types.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

async function withWorkspace(fn: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await fn(ws);
  } finally {
    ws.cleanup();
  }
}

/** The whole reply as one list, top to bottom, the way the screen shows it. */
function order(turn: Turn): string[] {
  const steered = turn.workItems.filter((w) => w.type === 'steer' && w.duringMessage);
  return [
    turn.preWorkText,
    ...turn.workItems
      .filter((w) => !steered.includes(w))
      .map((w) =>
        w.type === 'step' ? `[${w.step.id}]` : w.type === 'steer' ? `you: ${w.text}` : w.text,
      ),
    turn.answerText,
    ...steered.map((w) => (w.type === 'steer' ? `you: ${w.text}` : '')),
  ].filter(Boolean);
}

/** A running turn whose harness says what the test tells it to. */
async function liveTurn(ws: TestWorkspace) {
  let ctx: SendTurnContext | undefined;
  let end = () => {};
  const connector = createMockConnector('codex', {
    async sendTurn(context) {
      ctx = context;
      await new Promise<void>((resolve) => (end = resolve));
    },
    async steerTurn() {
      return true;
    },
  });
  const mgr = createTestSessionManager(ws, { codex: connector });
  const project = await ws.store.createNewProject('order');
  const now = new Date().toISOString();
  const session = ws.store.upsertSession({
    id: crypto.randomUUID(),
    projectId: project.id,
    harnessId: 'codex',
    title: 'Order',
    model: null,
    effort: null,
    approvalMode: 'auto',
    createdAt: now,
    updatedAt: now,
    lastActivityAt: now,
    signs: { working: false, needsAttention: false, failed: false, newMessages: false },
  } as never);
  await mgr.sendTurn(session.id, { text: 'go', attachments: [] });
  while (!ctx) await new Promise((resolve) => setTimeout(resolve, 5));
  const emit = (event: object) => ctx!.onEvent(event as ConnectorTurnEvent);
  return {
    say: (itemId: string, delta: string) => emit({ type: 'text_delta', itemId, delta }),
    emit,
    step: (id: string, more: object = {}) =>
      emit({
        type: 'step_start',
        step: { id, kind: 'read', verb: 'Read', status: 'completed', ...more },
      }),
    steer: (text: string) => mgr.steerSession(session.id, text),
    turn: () => mgr.activeTurns.get(session.id)?.turn ?? ws.store.getSessionTurns(session.id)[0],
    async finish() {
      emit({ type: 'completed', status: 'completed' });
      end();
      const until = Date.now() + 5000;
      while (mgr.activeTurns.has(session.id) && Date.now() < until)
        await new Promise((resolve) => setTimeout(resolve, 5));
    },
  };
}

describe('Issue #155: the order of a reply, live', () => {
  it('a message steered in while the agent writes stands after that whole message, never in the middle of it', () =>
    withWorkspace(async (ws) => {
      const live = await liveTurn(ws);
      live.step('s1');
      live.say('m1', 'I am going to ');
      assert.equal(await live.steer('use blue'), true);
      live.say('m1', 'change the colour.');
      const now = ['[s1]', 'I am going to change the colour.', 'you: use blue'];
      assert.deepEqual(order(live.turn()), now);
      live.step('s2');
      live.say('m2', 'Done, in blue.');
      await live.finish();
      assert.deepEqual(order(live.turn()), [...now, '[s2]', 'Done, in blue.']);
      assert.ok(!JSON.stringify(live.turn()).includes('duringMessage'), 'the mark is gone again');
    }));

  it('the same while the agent writes the very first message of the turn', () =>
    withWorkspace(async (ws) => {
      const live = await liveTurn(ws);
      live.say('m1', 'First I ');
      await live.steer('hurry');
      live.say('m1', 'look around.');
      live.step('s1');
      assert.deepEqual(order(live.turn()), ['First I look around.', 'you: hurry', '[s1]']);
      assert.equal(live.turn().preWorkText, 'First I look around.');
      await live.finish();
    }));

  it('an answer to a steered message, with no step before it, stands after that message', () =>
    withWorkspace(async (ws) => {
      const live = await liveTurn(ws);
      live.step('s1');
      live.say('m1', 'All done, and it works well.');
      await live.steer('thanks, blue?');
      live.emit({ type: 'text_boundary' });
      live.say('m2', 'Blue.');
      live.emit({ type: 'text_complete', itemId: 'm2', text: 'Blue.' });
      await live.finish();
      assert.deepEqual(order(live.turn()), [
        '[s1]',
        'All done, and it works well.',
        'you: thanks, blue?',
        'Blue.',
      ]);
    }));

  it('messages written before any work stay apart, and one being written gets no break inside it', () =>
    withWorkspace(async (ws) => {
      const live = await liveTurn(ws);
      // Claude Code repeats the goal of `/goal` as a message of its own; the model's first message follows it.
      live.say('m1', 'Goal set: Build the game.');
      live.emit({ type: 'text_complete', itemId: 'm1', text: 'Goal set: Build the game.' });
      live.emit({ type: 'text_boundary' });
      live.say('m2', "I'll build ");
      live.say('m2', 'this end-');
      assert.deepEqual(order(live.turn()), ['Goal set: Build the game.', "I'll build this end-"]);
      live.say('m2', 'to-end.');
      live.emit({ type: 'text_boundary' });
      live.say('m3', 'Starting now.');
      live.step('s1');
      const before = "Goal set: Build the game.\n\nI'll build this end-to-end.\n\nStarting now.";
      assert.deepEqual(order(live.turn()), [before, '[s1]']);
      live.say('m4', 'Done.');
      await live.finish();
      assert.deepEqual(order(live.turn()), [before, '[s1]', 'Done.']);
    }));

  it('a new message that stays empty leaves the one before it as the answer, once', () =>
    withWorkspace(async (ws) => {
      const live = await liveTurn(ws);
      live.step('s1');
      live.say('m1', 'All done.');
      live.emit({ type: 'text_boundary' });
      live.emit({ type: 'completed', status: 'completed', answerText: 'All done.' });
      await live.finish();
      assert.deepEqual(order(live.turn()), ['[s1]', 'All done.']);
    }));

  it('a subagent working beside it moves neither the message nor the steered one', () =>
    withWorkspace(async (ws) => {
      const live = await liveTurn(ws);
      live.step('agent', { toolCallId: 'agent' });
      live.say('m1', 'While it ');
      await live.steer('ok');
      live.step('sub', { parentToolUseId: 'agent', subagentName: 'Explore' });
      live.say('m1', 'looks, I wait.');
      live.step('s2');
      await live.finish();
      const main = order(live.turn()).filter((x) => x !== '[sub]');
      assert.deepEqual(main, ['[agent]', 'While it looks, I wait.', 'you: ok', '[s2]']);
    }));

  it('Codex: two messages with nothing between them stay two whole messages', () => {
    const events: ConnectorTurnEvent[] = [];
    const turnState = {
      settled: false,
      threadId: 'th',
      ctx: { onEvent: (event: ConnectorTurnEvent) => events.push(event) },
      agentMessagesByItem: new Map(),
      openThinkingItems: new Map(),
      closedThinkingIds: new Set(),
      lastAgentMessageText: '',
    };
    const entry = { activeTurnsByThread: new Map([['th', turnState]]) };
    const { handleNotification } = createCodexNotifications({} as never);
    const say = (id: string, text: string) => {
      const send = (method: string, params: object) =>
        handleNotification(entry as never, method, { threadId: 'th', ...params });
      send('item/started', { item: { type: 'agentMessage', id, text: '' } });
      for (const delta of text.split(/(?<= )/))
        send('item/agentMessage/delta', { itemId: id, delta });
      send('item/completed', { item: { type: 'agentMessage', id, text } });
    };
    say('a', 'It is built.');
    say('b', 'Now I run all of the tests.');
    assert.deepEqual(
      events.flatMap((e) =>
        e.type === 'text_boundary' ? ['—'] : e.type === 'text_complete' ? [e.text] : [],
      ),
      ['It is built.', '—', 'Now I run all of the tests.'],
    );
  });
});

describe('Issue #155: the order of a reply read again from the harness’s own chat', () => {
  it('Codex: messages stay before the thinking or step that followed them, and a steered message where it was sent', () => {
    const command = (id: string) => ({
      type: 'commandExecution',
      id,
      command: 'ls',
      cwd: '/p',
      status: 'completed',
      commandActions: [],
      aggregatedOutput: '',
      exitCode: 0,
      durationMs: 1,
    });
    const user = (id: string, text: string) => ({
      type: 'userMessage',
      id,
      content: [{ type: 'text', text }],
    });
    const message = (id: string, text: string) => ({ type: 'agentMessage', id, text });
    const think = (id: string) => ({
      type: 'reasoning',
      id,
      summary: [`thought ${id}`],
      content: [],
    });
    const { turns } = mapCodexThreadToTranscript(
      {
        id: 'th',
        createdAt: 1,
        turns: [
          {
            id: 'turn',
            status: 'completed',
            startedAt: 1,
            completedAt: 60,
            items: [
              user('u1', 'fix it'),
              message('m1', 'I will fix it.'),
              think('r1'),
              command('c1'),
              message('m2', 'Found it.'),
              think('r2'),
              command('c2'),
              user('u2', 'also the tablet'),
              message('m3', 'Will do.'),
              command('c3'),
              message('m4', 'All done.'),
            ],
          },
        ],
      } as unknown as CodexThread,
      's',
    );
    assert.equal(turns.length, 1);
    assert.equal(turns[0].userMessage.text, 'fix it');
    assert.deepEqual(order(turns[0]), [
      'I will fix it.',
      'thought r1',
      '[c1]',
      'Found it.',
      'thought r2',
      '[c2]',
      'you: also the tablet',
      'Will do.',
      '[c3]',
      'All done.',
    ]);
  });

  it('Pi: a message stays before the tool call it announced', () =>
    withWorkspace(async (ws) => {
      const file = path.join(ws.dataDir, 'pi.jsonl');
      const rows: object[] = [{ type: 'session', id: 'pi-1', cwd: '/p', timestamp: at(0) }];
      let parent: string | null = null;
      const add = (second: number, message: object) => {
        const id = `e${second}`;
        rows.push({ type: 'message', id, parentId: parent, timestamp: at(second), message });
        parent = id;
      };
      const call = (id: string) => ({
        type: 'toolCall',
        id,
        name: 'read',
        arguments: { path: id },
      });
      const result = (id: string) => ({
        role: 'toolResult',
        toolCallId: id,
        content: [{ type: 'text', text: 'ok' }],
      });
      const text = (t: string) => ({ type: 'text', text: t });
      add(1, { role: 'user', content: 'fix it' });
      add(2, { role: 'assistant', content: [text('I will fix it.'), call('t1')] });
      add(3, result('t1'));
      add(4, {
        role: 'assistant',
        content: [{ type: 'thinking', thinking: 'hm' }, text('Found it.'), call('t2')],
      });
      add(5, result('t2'));
      add(6, { role: 'assistant', content: [text('All done.')] });
      fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n'));
      const { turns } = await parsePiTranscriptFromFile(file, '/p', 's');
      assert.deepEqual(order(turns[0]), [
        'I will fix it.',
        '[t1]',
        'hm',
        'Found it.',
        '[t2]',
        'All done.',
      ]);
      assert.equal(turns[0].preWorkText, 'I will fix it.');
      assert.equal(turns[0].answerText, 'All done.');
    }));
});

function at(second: number): string {
  return new Date(Date.UTC(2026, 11, 23, 12, 0, second)).toISOString();
}
