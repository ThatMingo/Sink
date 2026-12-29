import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Attachment, Session, SessionDraft, Turn } from '@sink/shared';
import {
  addAttachmentsToDraft,
  DraftController,
  mergeIncomingSession,
  mergeIncomingSessionList,
  type DraftTarget,
} from '../src/state/draft-helpers';
import { mergeSingleTurn, mergeTranscriptTurns } from '../src/state/turn-merge';

const A: DraftTarget = { kind: 'session', id: 'a' };
const B: DraftTarget = { kind: 'session', id: 'b' };
const BLANK: DraftTarget = { kind: 'project', id: 'p' };

const draft = (text: string, attachments: Attachment[] = []): SessionDraft => ({
  text,
  attachments,
  updatedAt: new Date().toISOString(),
});
const att = (id: string): Attachment => ({
  id,
  kind: 'file',
  name: id,
  mimeType: 'text/plain',
  sizeBytes: 1,
  createdAt: '',
});
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function harness(options: { fail?: () => boolean } = {}) {
  const saves: Array<{ id: string; text: string }> = [];
  const drafts = new DraftController({
    debounceMs: 10,
    retryMs: 15,
    onChange: () => {},
    persist: async (target, d) => {
      if (options.fail?.()) throw new Error('offline');
      saves.push({ id: target.id, text: d.text });
    },
  });
  return { drafts, saves };
}

const turn = (patch: Partial<Turn>): Turn =>
  ({
    id: 't',
    sessionId: 's',
    harnessId: 'codex',
    userMessage: { id: 'm', text: 'hi', attachments: [], createdAt: '' },
    status: 'completed',
    startedAt: '',
    preWorkText: '',
    workItems: [],
    answerText: '',
    harnessEvents: [],
    ...patch,
  }) as Turn;

const session = (patch: Partial<Session>): Session =>
  ({ id: 'a', projectId: 'p', draft: draft(''), queuedMessages: [], ...patch }) as Session;

describe("Group 3 — Never losing the owner's work (browser)", () => {
  it("SINK-68: typing in another chat does not cancel this chat's save", async () => {
    const { drafts, saves } = harness();
    drafts.update(A, draft('in A'));
    drafts.update(B, draft('in B'));
    await wait(40);
    assert.deepEqual(saves.map((s) => `${s.id}:${s.text}`).sort(), ['a:in A', 'b:in B']);
  });

  it('SINK-68: a failed save is tried again until it works', async () => {
    let offline = true;
    const { drafts, saves } = harness({ fail: () => offline });
    drafts.update(A, draft('keep'));
    await wait(40);
    assert.equal(saves.length, 0);
    offline = false;
    await wait(50);
    assert.deepEqual(saves, [{ id: 'a', text: 'keep' }]);
  });

  it('SINK-68: closing the page saves what is not saved yet', () => {
    const { drafts } = harness();
    const left: string[] = [];
    drafts.update(A, draft('unsaved'));
    drafts.flush(async (target, d) => left.push(`${target.id}:${d.text}`));
    assert.deepEqual(left, ['a:unsaved']);
    drafts.reset();
  });

  it('SINK-69: a late upload lands in the chat it was added in, next to newer text', () => {
    const { drafts } = harness();
    drafts.update(A, draft('before', [att('one')]));
    // The upload is running; the user keeps typing, adds another file and opens chat B.
    drafts.update(A, (prev) => ({ ...prev, text: 'before and after' }));
    drafts.update(A, (prev) => addAttachmentsToDraft(prev, [att('two')]));
    drafts.update(B, draft('other chat'));
    drafts.update(A, (prev) => addAttachmentsToDraft(prev, [att('late')]));
    assert.equal(drafts.get(A).text, 'before and after');
    assert.deepEqual(
      drafts.get(A).attachments.map((a) => a.id),
      ['one', 'two', 'late'],
    );
    assert.deepEqual(drafts.get(B), { ...drafts.get(B), text: 'other chat', attachments: [] });
    drafts.reset();
  });

  it('SINK-69: a failed send comes back in its own chat, in front of what was typed since', () => {
    const { drafts } = harness();
    const content = draft('the message', [att('one')]);
    drafts.update(A, content);
    drafts.beginSend(A);
    assert.equal(drafts.get(A).text, '');
    drafts.update(A, draft('typed since'));
    drafts.update(B, draft('chat B'));
    drafts.sendFailed(A, content);
    assert.equal(drafts.get(A).text, 'the message\ntyped since');
    assert.deepEqual(
      drafts.get(A).attachments.map((a) => a.id),
      ['one'],
    );
    assert.equal(drafts.get(B).text, 'chat B');
    drafts.reset();
  });

  it('SINK-69: a draft is not saved while its message is on the way', async () => {
    const { drafts, saves } = harness();
    drafts.update(A, draft('the message'));
    drafts.beginSend(A);
    await wait(30);
    assert.equal(saves.length, 0);
    drafts.sendSucceeded(A);
    await wait(30);
    assert.deepEqual(saves, [{ id: 'a', text: '' }]);
  });

  it('SINK-69: what is typed while a first message is sent moves to the new session', async () => {
    const { drafts } = harness();
    drafts.update(BLANK, draft('first message'));
    drafts.beginSend(BLANK);
    drafts.update(BLANK, draft('next thought'));
    drafts.sendSucceeded(BLANK, A);
    assert.equal(drafts.get(BLANK).text, '');
    assert.equal(drafts.get(A).text, 'next thought');
    drafts.reset();
  });

  it('SINK-72: a server copy never replaces text that is not saved yet', async () => {
    const { drafts } = harness();
    drafts.update(A, draft('newer local text'));
    const merged = mergeIncomingSession(
      session({ rev: 1 }),
      session({ rev: 2, title: 'New title', draft: draft('older server text') }),
      drafts,
    );
    assert.equal(merged.draft.text, 'newer local text');
    assert.equal(merged.title, 'New title');
    await wait(30);
    // Once saved, another device's newer draft is shown.
    const later = mergeIncomingSession(
      merged,
      session({ rev: 4, draft: draft('from my phone') }),
      drafts,
    );
    assert.equal(later.draft.text, 'from my phone');
  });

  it('SINK-72: an older copy of a session changes nothing', () => {
    const { drafts } = harness();
    const newer = session({ rev: 5, title: 'now' });
    assert.equal(mergeIncomingSession(newer, session({ rev: 4, title: 'before' }), drafts), newer);
    assert.equal(
      mergeIncomingSessionList([newer], [session({ rev: 3, title: 'before' })], drafts)[0].title,
      'now',
    );
  });

  it('SINK-63: a late running snapshot never replaces a finished turn', () => {
    const done = turn({ status: 'completed', answerText: 'the whole answer' });
    const late = turn({ status: 'running', answerText: 'the wh' });
    assert.equal(mergeSingleTurn(done, late, true), done);
    assert.equal(mergeTranscriptTurns([done], [late])[0].answerText, 'the whole answer');
  });

  it('SINK-63: a turn that started while the snapshot was loading stays', () => {
    const old = turn({ id: 'old' });
    const fresh = turn({ id: 'fresh', status: 'completed', answerText: 'quick' });
    const merged = mergeTranscriptTurns([old, fresh], [old], new Set(['old']));
    assert.deepEqual(
      merged.map((t) => t.id),
      ['old', 'fresh'],
    );
  });
});

describe('A send that was not confirmed, and a draft that can’t be saved (reliability audit, 6 and 13)', () => {
  it('gives the same message the same id until the server answered', () => {
    const { drafts } = harness();
    let n = 0;
    const id = (target: typeof A, content: string) =>
      drafts.messageId(target, content, () => `id${++n}`);
    assert.equal(id(A, 'x'), 'id1');
    assert.equal(id(A, 'x'), 'id1');
    assert.equal(id(B, 'x'), 'id2', 'another chat is another message');
    assert.equal(id(A, 'x, changed'), 'id3');
    drafts.answered(A);
    assert.equal(id(A, 'x, changed'), 'id4', 'the same words again on purpose are a new message');
  });

  it('says once that a draft is not saved, and when it is', async () => {
    let fail = true;
    const said: string[] = [];
    const drafts = new DraftController({
      debounceMs: 5,
      retryMs: 10,
      onChange: () => {},
      onSaveTrouble: (target, err) => said.push(`${target.id}:${err ? 'failed' : 'saved'}`),
      persist: async () => {
        if (fail) throw new Error('full');
      },
    });
    drafts.update(A, draft('typed'));
    await wait(60);
    assert.deepEqual(said, ['a:failed']);
    assert.equal(drafts.hasFailedSaves(), true);
    fail = false;
    await wait(40);
    assert.deepEqual(said, ['a:failed', 'a:saved']);
    assert.equal(drafts.hasFailedSaves(), false);
    drafts.reset();
  });
});
