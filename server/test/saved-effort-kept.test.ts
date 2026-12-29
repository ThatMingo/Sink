import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import type { HarnessModelOption } from '@sink/shared';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
} from './test-helpers.js';

// GPT's re-check of the recovery, A: the effort level a user picked is theirs. It stays saved on the chat whatever Sink
// knows of the model at that moment, and is left out of a turn only for a model known to have no levels.

const level = (id: string) => ({ id, label: id });
const LISTED: HarnessModelOption[] = [
  {
    id: 'thinks',
    label: 'thinks',
    supportsEffort: true,
    effortLevels: [level('low'), level('high')],
  },
  {
    id: 'medium-only',
    label: 'medium-only',
    supportsEffort: true,
    effortLevels: [level('medium')],
    defaultEffort: 'medium',
  },
  { id: 'plain', label: 'plain', supportsEffort: false, effortLevels: [] },
  {
    id: 'pending',
    label: 'pending',
    supportsEffort: false,
    effortLevels: [],
    effortPendingReason: 'reported with the first message',
  },
];

/** Sends in a chat that has High saved, and gives what the harness got and what the chat has afterwards. */
async function send(model: string, effort?: string | null, queued = false) {
  const ws = createTestWorkspace();
  try {
    const got: Array<string | null | undefined> = [];
    let ended: (() => void) | null = null;
    const mgr = createTestSessionManager(ws, {
      claude: createMockConnector('claude', {
        async sendTurn(ctx) {
          got.push(ctx.effort);
          if (queued && got.length === 1) await new Promise<void>((r) => (ended = r));
          ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
        },
      }),
    });
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
      assert.ok(done(), 'in time');
    };
    ws.store.mergeCapabilities('claude', { models: LISTED });
    const projectId = (await ws.store.createNewProject(`p-${crypto.randomUUID()}`)).id;
    const { session } = await mgr.createSessionAndSend({
      projectId,
      harnessId: 'claude',
      text: 'first',
      model: 'thinks',
      effort: 'high',
    });
    if (queued) {
      await until(() => ended !== null);
      await mgr.updateSession(session.id, { model });
      await mgr.sendTurn(session.id, { text: 'next', mode: 'queue' });
      ended!();
    } else {
      await until(() => !mgr.activeTurns.has(session.id));
      await mgr.sendTurn(session.id, {
        text: 'next',
        model,
        ...(effort === undefined ? {} : { effort }),
      });
    }
    await until(() => got.length === 2 && !mgr.activeTurns.has(session.id));
    return {
      got: got[1],
      saved: ws.store.getSession(session.id)!.effort,
      shown: ws.store.getSessionTurns(session.id).at(-1)!.effortUsed,
    };
  } finally {
    ws.cleanup();
  }
}

describe("a chat's saved effort level", () => {
  for (const model of ['pending', 'not-listed-now', 'thinks'])
    it(`is kept and sent on: ${model}`, async () => {
      const r = await send(model);
      assert.deepEqual([r.got, r.saved], ['high', 'high']);
    });

  for (const queued of [false, true])
    it(`stays saved, and out of the turn, on a model known to have no levels${queued ? ' (queued)' : ''}`, async () => {
      assert.deepEqual(await send('plain', undefined, queued), {
        got: null,
        saved: 'high',
        shown: null,
      });
    });

  // GPT's second re-check: a queued message has the level the picker shows for its model, as one sent directly has.
  for (const queued of [false, true])
    it(`gives way to the model's own default where the model doesn't offer it${queued ? ' (queued)' : ''}`, async () => {
      const r = await send('medium-only', undefined, queued);
      assert.deepEqual([r.got, r.shown], ['medium', 'medium']);
      assert.equal(r.saved, 'high', 'the saved level is not the model’s to change');
    });

  it('is still the queue’s level on a model that is not listed now', async () => {
    const r = await send('not-listed-now', undefined, true);
    assert.deepEqual([r.got, r.saved], ['high', 'high']);
  });

  it('changes only when a level is sent', async () => {
    assert.equal((await send('thinks', 'low')).saved, 'low');
  });
});
