// Helper chats in the session list: under the chat whose agent asked, behind one row that says how they are.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Session } from '@sink/shared';
import { deletableHelpers, helpersRowLabel, splitHelpers } from '../src/lib/helper-rows.ts';

const chat = (id: string, boss?: string, more: Partial<Session> = {}): Session =>
  ({
    id,
    signs: {},
    helperOf: boss ? { sessionId: boss, askedInTurnId: 't', turnId: 'u' } : null,
    ...more,
  }) as Session;
const ids = (list: Session[] | undefined) => list?.map((s) => s.id);

describe('helper chats in the session list', () => {
  it('puts each helper under the chat that asked and keeps the order', () => {
    const { chats, helpers } = splitHelpers([
      chat('h2', 'a'),
      chat('b'),
      chat('a'),
      chat('h1', 'a'),
      chat('h3', 'b'),
    ]);
    assert.deepEqual(ids(chats), ['b', 'a']);
    assert.deepEqual(ids(helpers.get('a')), ['h2', 'h1']);
    assert.deepEqual(ids(helpers.get('b')), ['h3']);
  });

  it('never loses a chat: without its asking chat, a helper stands in the list itself', () => {
    const list = [chat('h1', 'gone'), chat('h2', 'h1'), chat('h3', 'h3'), chat('a')];
    const { chats, helpers } = splitHelpers(list);
    assert.deepEqual(ids(chats), ['h1', 'h2', 'h3', 'a']);
    assert.equal(helpers.size, 0);
  });

  it('says how many there are and how many work', () => {
    const working = { signs: { working: true } } as Partial<Session>;
    assert.equal(helpersRowLabel([chat('h1', 'a')]), '1 helper chat');
    assert.equal(
      helpersRowLabel([chat('h1', 'a', working), chat('h2', 'a')]),
      '2 helper chats · 1 working',
    );
    // Its reply ended, its subagents still work (GPT, 2026-12-24).
    const waits = { signs: { agentsWorking: true } } as Partial<Session>;
    assert.equal(helpersRowLabel([chat('h1', 'a', waits)]), '1 helper chat · 1 working');
  });

  it('offers to delete only the helpers of that chat whose harness can delete one', () => {
    const list = [
      chat('a'),
      chat('h1', 'a', { supportsDelete: true }),
      chat('h2', 'a', { supportsDelete: false }),
      chat('h3', 'b', { supportsDelete: true }),
    ];
    assert.deepEqual(ids(deletableHelpers(list, 'a')), ['h1']);
  });
});
