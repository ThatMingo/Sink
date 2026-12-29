// Messages that wait for the agent and messages steered into a running reply, through the web addresses the screen
// uses. Until 2026-12-27 no unit test noticed when the address for an edit cut the text, when the same message was
// queued twice, or when Steer did nothing: the tests called the parts behind those addresses only.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Session } from '@sink/shared';
import { createCodexConnector } from '../src/connectors/codex.js';
import type { SendTurnContext } from '../src/connectors/types.js';
import { turnContext, withEnv, writeFakeCodex } from './fake-harnesses.js';
import { withSinkServer } from './sink-server.js';
import {
  createMockConnector,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  waitFor,
} from './test-helpers.js';

/** An agent whose replies run until `finish`; `takes` says whether it takes a steered message. */
function busyAgent() {
  const sent: SendTurnContext[] = [];
  const steered: Array<[string, string]> = [];
  let release = () => {};
  const agent = {
    sent,
    steered,
    takes: true,
    texts: () => sent.map((s) => s.text),
    finish: () => {
      sent.at(-1)!.onEvent({ type: 'completed', status: 'completed', answerText: 'done' });
      release();
    },
    connector: createMockConnector('codex', {
      async sendTurn(ctx) {
        sent.push(ctx);
        await new Promise<void>((resolve) => {
          release = resolve;
          ctx.signal.addEventListener('abort', () => resolve());
        });
      },
      async steerTurn(sessionId, text) {
        if (!agent.takes) return false;
        steered.push([sessionId, text]);
        return true;
      },
    }),
  };
  return agent;
}

const waiting = (session: Session) => session.queuedMessages.map((q) => q.text);

describe('Queued messages, through their web addresses', () => {
  it('are kept, edited and deleted as asked, and go to the agent once, in their order and with their last words', async () => {
    const agent = busyAgent();
    await withSinkServer({ codex: agent.connector }, async ({ ws, call, startChat }) => {
      const { id } = await startChat('codex', 'first');
      await waitFor(() => agent.sent.length === 1, 'the first reply');
      const queue = `/sessions/${id}/queue`;
      const now = () => waiting(ws.store.getSession(id)!);
      const one = (await call('POST', queue, { text: 'one' })).item;
      const two = (await call('POST', queue, { text: 'two' })).item;
      await call('POST', queue, { text: 'three' });
      assert.deepEqual(now(), ['one', 'two', 'three']);

      const words = `one, but\nlonger:\n${'every word of it stays. '.repeat(400)}end`;
      const edited = await call('PATCH', `${queue}/${one.id}`, { text: words });
      assert.equal(edited.item.text, words, 'the screen is told what was saved');
      assert.deepEqual(now(), [words, 'two', 'three']);
      await call('PATCH', `${queue}/${one.id}`, { text: '  ' }, 400);
      await call('PATCH', `${queue}/not-there`, { text: 'x' }, 404);
      const left = await call('DELETE', `${queue}/${two.id}`);
      assert.deepEqual(waiting(left.session), [words, 'three']);
      assert.deepEqual(now(), [words, 'three']);

      agent.finish();
      await waitFor(() => agent.sent.length === 2, 'the first queued message');
      assert.deepEqual(now(), ['three']);
      agent.finish();
      await waitFor(() => agent.sent.length === 3, 'the second queued message');
      assert.deepEqual(agent.texts(), ['first', words, 'three']);
      assert.deepEqual(now(), []);
      agent.finish();
    });
  });

  it('one that the screen sends again, because it got no answer, is there once', async () => {
    const agent = busyAgent();
    await withSinkServer({ codex: agent.connector }, async ({ ws, call, startChat }) => {
      const { id } = await startChat('codex', 'first');
      await waitFor(() => agent.sent.length === 1, 'the first reply');
      const time = Date.now().toString(16).padStart(12, '0');
      for (const kind of ['phone2', 'desk2']) {
        const body = { text: kind, phoneMessageId: `${kind}-${time}${'a'.repeat(20)}` };
        await call('POST', `/sessions/${id}/queue`, body);
        const again = await call('POST', `/sessions/${id}/queue`, body);
        assert.equal(waiting(again.session).filter((t) => t === kind).length, 1);
      }
      assert.deepEqual(waiting(ws.store.getSession(id)!), ['phone2', 'desk2']);
    });
  });
});

describe('Steer, through its web address', () => {
  it('gives the running reply the words, and a queued message leaves the queue', async () => {
    const agent = busyAgent();
    await withSinkServer({ codex: agent.connector }, async ({ ws, call, startChat }) => {
      const { id } = await startChat('codex', 'first');
      await waitFor(() => agent.sent.length === 1, 'the reply');
      const steer = (body: object, status?: number) =>
        call('POST', `/sessions/${id}/steer`, body, status);
      assert.deepEqual(await steer({ text: 'typed now' }), { ok: true });
      const one = (await call('POST', `/sessions/${id}/queue`, { text: 'one' })).item;
      const two = (await call('POST', `/sessions/${id}/queue`, { text: 'two' })).item;
      assert.deepEqual(await steer({ text: '', queueItemId: two.id }), { ok: true });
      assert.deepEqual(agent.steered, [
        [id, 'typed now'],
        [id, 'two'],
      ]);
      const now = () => waiting(ws.store.getSession(id)!);
      assert.deepEqual(now(), ['one']);
      const shown = ws.store
        .getSessionTurns(id)
        .at(-1)!
        .workItems.filter((i) => i.type === 'steer');
      assert.equal(shown.length, 2, 'the chat shows both in the reply');

      agent.takes = false;
      assert.deepEqual(await steer({ text: '', queueItemId: one.id }), { ok: false });
      assert.deepEqual(now(), ['one'], 'one the agent did not take keeps waiting');
      await steer({ text: ' ' }, 400);
      assert.equal(agent.steered.length, 2);
      agent.finish();
      await waitFor(() => agent.sent.length === 2, 'and goes as the next message');
      assert.deepEqual(agent.texts(), ['first', 'one']);
      agent.finish();
    });
  });
});

describe('Steer: Codex', () => {
  const steer = async (fail: string[]) => {
    const ws = createTestWorkspace();
    const fake = writeFakeCodex(ws, {
      fail,
      results: {
        'thread/start': { thread: { id: 't1' } },
        'turn/start': { turn: { id: 'turn-1' } },
      },
      notify: {
        'turn/interrupt': [
          {
            method: 'turn/completed',
            params: { threadId: 't1', turn: { id: 'turn-1', status: 'interrupted', items: [] } },
          },
        ],
      },
    });
    const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });
    const codex = createCodexConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => litellm,
    });
    try {
      return await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const project = await ws.store.createNewProject('steer');
        assert.equal(await codex.steerTurn!('sess', 'too early'), false, 'no reply runs');
        let begun = false;
        const turn = codex.sendTurn(
          turnContext(ws, project, {
            model: 'sink-box-1/qwen',
            litellm,
            onEvent: (e) => {
              if (e.type === 'external_turn_id') begun = true;
            },
          }),
        );
        await waitFor(() => begun, 'Codex to begin');
        const taken = await codex.steerTurn!('sess', 'use the other folder');
        assert.equal(await codex.steerTurn!('another-chat', 'x'), false);
        await codex.interruptTurn('sess');
        await turn;
        assert.equal(await codex.steerTurn!('sess', 'too late'), false, 'the reply ended');
        const asked = fake.sent().filter((m) => m.method === 'turn/steer');
        return { taken, asked: asked.map((m) => m.params as Record<string, unknown>) };
      });
    } finally {
      await codex.closeAllProcesses();
      ws.cleanup();
    }
  };

  it('gets the words for the reply that runs, and only for that one', async () => {
    const { taken, asked } = await steer([]);
    assert.equal(taken, true);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].threadId, 't1');
    assert.equal(asked[0].expectedTurnId, 'turn-1');
    assert.match(JSON.stringify(asked[0].input), /use the other folder/);
  });

  it('that refuses them says so, so the message is not lost', async () => {
    assert.equal((await steer(['turn/steer'])).taken, false);
  });
});
