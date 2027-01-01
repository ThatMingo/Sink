// Helper chats in the session list: under the chat whose agent asked, behind one row that says how they are.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Session } from '@sink/shared';
import {
  anotherVersionWorks,
  chatInList,
  deletableHelpers,
  forkedFromWords,
  forksOf,
  helpersRowLabel,
  splitHelpers,
  withoutOlderVersions,
} from '../src/lib/helper-rows.ts';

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

  it('finds what can go with a chat: helpers of all its versions, its forks and their forks', () => {
    const from = (sessionId: string) => ({ forkedFrom: { sessionId, turnId: 't' } });
    const list = [
      chat('new'),
      chat('old', undefined, { olderVersionOf: 'new' }),
      chat('h1', 'old'),
      chat('h2', 'other'),
      chat('f1', undefined, from('old')),
      chat('f1-old', undefined, { ...from('old'), olderVersionOf: 'f1' }),
      chat('f2', undefined, from('f1-old')),
      chat('other'),
    ];
    assert.deepEqual(ids(deletableHelpers(list, 'new')), ['h1']);
    assert.deepEqual(forksOf(list, 'new'), ['f1', 'f2']);
    assert.deepEqual(forksOf(list, 'other'), []);
  });

  it('older versions stand in no list, and one that works counts for all', () => {
    const list = [
      chat('new', undefined, { signs: { working: true } as Session['signs'] }),
      chat('old', undefined, { olderVersionOf: 'new' }),
      chat('alone', undefined, { olderVersionOf: 'gone' }),
    ];
    assert.deepEqual(ids(withoutOlderVersions(list)), ['new', 'alone']);
    assert.deepEqual(
      list.map((s) => anotherVersionWorks(list, s)),
      [false, true, false],
    );
  });

  it('leaves out the older versions of an edited chat; their helpers stand under the one in the list', () => {
    const { chats, helpers } = splitHelpers([
      chat('new'),
      chat('old', undefined, { olderVersionOf: 'new' }),
      chat('h1', 'old'),
      chat('h2', 'new'),
      chat('alone', undefined, { olderVersionOf: 'gone' }),
    ]);
    assert.deepEqual(ids(chats), ['new', 'alone']);
    assert.deepEqual(ids(helpers.get('new')), ['h1', 'h2']);
    const list = [chat('new'), chat('old', undefined, { olderVersionOf: 'new' })];
    assert.deepEqual(
      ['new', 'old', 'gone', null].map((id) => chatInList(list, id)),
      ['new', 'new', 'gone', null],
    );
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

  it('says of a fork where it comes from, in every version of it', () => {
    const forkedFrom = { sessionId: 'a', turnId: 't' };
    const list = [
      chat('a', undefined, { title: 'First words', customLabel: 'My chat' }),
      chat('fork', undefined, { forkedFrom }),
      chat('edited'),
      chat('before', undefined, { olderVersionOf: 'edited', forkedFrom }),
      chat('lost', undefined, { forkedFrom: { ...forkedFrom, sessionId: 'gone' } }),
    ];
    assert.deepEqual(
      list.map((s) => forkedFromWords(list, s)),
      [
        null,
        'Forked from My chat',
        'Forked from My chat',
        'Forked from My chat',
        'Forked from a chat that is deleted',
      ],
    );
  });
});
