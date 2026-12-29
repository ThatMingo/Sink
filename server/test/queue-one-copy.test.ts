// A queued message has one copy, the one in the queue (GPT's fourth M3 re-check, critical finding 1). Sending it
// (the queue going on by itself, Steer, after a restart) only names it; it leaves the queue, with its words of that
// moment, in the same save that starts its turn. Each case holds the project folder check open, the wait GPT used.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import type { Session, Turn } from '@sink/shared';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import { SinkStore, StoreError } from '../src/store.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

const tick = (ms = 5) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (check()) return;
    await tick(5);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

/** A connector whose turns run until the test ends them; Steer is held until the test answers it. */
function heldConnector(): {
  connector: HarnessConnector;
  sent: SendTurnContext[];
  steered: string[];
  answerSteer: (ok: boolean) => void;
  finish: () => void;
} {
  const sent: SendTurnContext[] = [];
  const steered: string[] = [];
  const releases: Array<() => void> = [];
  let steerAnswer: ((ok: boolean) => void) | null = null;
  const connector = createMockConnector('codex', {
    async sendTurn(ctx: SendTurnContext) {
      sent.push(ctx);
      await new Promise<void>((resolve) => releases.push(resolve));
    },
    steerTurn(_sessionId: string, text: string) {
      steered.push(text);
      return new Promise<boolean>((resolve) => {
        steerAnswer = resolve;
      });
    },
  });
  return {
    connector,
    sent,
    steered,
    answerSteer: (ok) => {
      const answer = steerAnswer;
      steerAnswer = null;
      answer?.(ok);
    },
    finish: () => {
      const ctx = sent[sent.length - 1];
      ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'done' });
      releases.shift()?.();
    },
  };
}

/**
 * Holds the Workspace's project folder check open until `open` is called (it then answers as it would have). `openOne`
 * lets only the longest waiting one (or the one at `at`) go: which of two real checks ends first is up to the disk.
 */
function holdFolderCheck(ws: TestWorkspace): {
  open: () => void;
  openOne: (at?: number) => void;
  waiting: () => number;
} {
  const real = ws.store.assertValidProjectPath.bind(ws.store);
  const held: Array<() => void> = [];
  let pass = false;
  ws.store.assertValidProjectPath = async (p: string) => {
    if (!pass) await new Promise<void>((resolve) => held.push(resolve));
    return real(p);
  };
  return {
    open: () => {
      pass = true;
      for (const go of held.splice(0)) go();
    },
    openOne: (at = 0) => held.splice(at, 1)[0]?.(),
    waiting: () => held.length,
  };
}

async function makeSession(ws: TestWorkspace): Promise<Session> {
  const projectId = (await ws.store.createNewProject(`p-${crypto.randomUUID()}`)).id;
  const at = new Date(0).toISOString();
  return ws.store.upsertSession({
    id: crypto.randomUUID(),
    projectId,
    harnessId: 'codex',
    externalSessionId: null,
    externalSessionPath: null,
    title: 'Test session',
    customLabel: null,
    pinned: false,
    worktreeBranch: null,
    createdAt: at,
    lastActivityAt: at,
    approvalMode: 'ask',
    model: null,
    effort: null,
    extraControlValues: {},
    contextUsage: null,
    signs: {
      approval: false,
      approvalCount: 0,
      working: false,
      workingOutside: false,
      failed: false,
      newMessages: false,
      readOnly: false,
    },
    readOnly: false,
    readOnlyReason: null,
    createdOutsideSink: false,
    supportsDelete: true,
    lastReadTurnId: null,
    activeTurnId: null,
    queuedMessages: [],
    draft: { text: '', attachments: [], updatedAt: at },
  });
}

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    await tick(20);
    ws.cleanup();
  }
}

const queueTexts = (ws: TestWorkspace, id: string) =>
  ws.store.getSession(id)!.queuedMessages.map((q) => q.text);

describe('The queue keeps one copy of each message', () => {
  it('an edit saved while the queue starts sending is what gets sent (GPT re-check 4, critical 1)', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      const { item } = await mgr.addQueuedMessage(session.id, 'original');

      const folder = holdFolderCheck(ws);
      held.finish(); // the queue starts sending "original"…
      await waitFor(() => folder.waiting() === 1, 'the queue send to wait for the folder check');
      // …and the owner edits it meanwhile: Sink says it is saved.
      const edited = mgr.updateQueuedMessage(session.id, item.id, { text: 'revised' });
      assert.equal(edited.item.text, 'revised');
      folder.open();

      await waitFor(() => held.sent.length === 2, 'the queued turn');
      assert.equal(held.sent[1].text, 'revised');
      const turns = ws.store.getSessionTurns(session.id);
      assert.equal(turns.at(-1)!.userMessage.text, 'revised');
      assert.deepEqual(queueTexts(ws, session.id), []);
      held.finish();
    }));

  it('an edit after the message was taken is refused, never reported as saved', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      const { item } = await mgr.addQueuedMessage(session.id, 'original');
      held.finish();
      await waitFor(() => held.sent.length === 2, 'the queued turn');
      assert.throws(
        () => mgr.updateQueuedMessage(session.id, item.id, { text: 'too late' }),
        /already sent or deleted/,
      );
      assert.equal(held.sent[1].text, 'original');
      held.finish();
    }));

  it('a message deleted while the queue starts sending is not sent; the next one goes', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      const { item } = await mgr.addQueuedMessage(session.id, 'deleted');
      await mgr.addQueuedMessage(session.id, 'kept');

      const folder = holdFolderCheck(ws);
      held.finish();
      await waitFor(() => folder.waiting() === 1, 'the queue send to wait');
      mgr.removeQueuedMessage(session.id, item.id);
      folder.open();

      await waitFor(() => held.sent.length === 2, 'the next queued turn');
      assert.equal(held.sent[1].text, 'kept');
      assert.deepEqual(queueTexts(ws, session.id), []);
      assert.equal(
        ws.store.getSessionTurns(session.id).some((t) => t.userMessage.text === 'deleted'),
        false,
      );
      held.finish();
    }));

  it('Steer while the queue starts sending the same message sends it once and leaves no copy (GPT re-check 4)', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      const { item } = await mgr.addQueuedMessage(session.id, 'original');

      const folder = holdFolderCheck(ws);
      held.finish(); // the queue starts sending it…
      await waitFor(() => folder.waiting() === 1, 'the queue send to wait');
      const steer = mgr.steerSession(session.id, '', [], item.id); // …and the owner presses Steer on it.
      await waitFor(() => folder.waiting() === 2, 'Steer to wait too');
      folder.open();
      // The queue is sending that very message: Steer's ask is met (it goes once).
      assert.equal(await steer, true);
      await waitFor(() => held.sent.length === 2, 'the queued turn');
      await tick(30);

      assert.equal(held.sent.length, 2);
      assert.equal(held.sent[1].text, 'original');
      assert.deepEqual(queueTexts(ws, session.id), []);
      assert.equal(
        ws.store.getSessionTurns(session.id).filter((t) => t.userMessage.text === 'original')
          .length,
        1,
      );
      held.finish();
    }));

  it('Steer on one message while the queue starts another steers it into that reply, no copy left', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      await mgr.addQueuedMessage(session.id, 'head');
      const { item: second } = await mgr.addQueuedMessage(session.id, 'second');

      const folder = holdFolderCheck(ws);
      held.finish(); // the queue starts sending "head"…
      await waitFor(() => folder.waiting() === 1, 'the queue send to wait');
      const steer = mgr.steerSession(session.id, '', [], second.id); // …Steer on "second".
      await waitFor(() => folder.waiting() === 2, 'Steer to wait too');
      folder.openOne(); // The queue's check ends first: its reply runs when Steer's ends.
      await waitFor(() => held.sent.length === 2, 'the queued turn');
      folder.open();
      await waitFor(() => held.steered.length === 1, 'the steer into the new reply');
      held.answerSteer(true);
      assert.equal(await steer, true);

      await tick(30);
      assert.equal(held.sent.length, 2);
      assert.equal(held.sent[1].text, 'head');
      assert.deepEqual(held.steered, ['second']);
      assert.deepEqual(queueTexts(ws, session.id), []);
      held.finish();
    }));

  it('Steer on one message while the queue starts another, and Steer is ready first: it goes first, the other stays queued and follows', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      await mgr.addQueuedMessage(session.id, 'head');
      const { item: second } = await mgr.addQueuedMessage(session.id, 'second');

      const folder = holdFolderCheck(ws);
      held.finish();
      await waitFor(() => folder.waiting() === 1, 'the queue send to wait');
      const steer = mgr.steerSession(session.id, '', [], second.id);
      await waitFor(() => folder.waiting() === 2, 'Steer to wait too');
      folder.openOne(1); // Steer's check ends first: no reply runs, so its message starts one.
      assert.equal(await steer, true);
      await waitFor(() => held.sent.length === 2, 'the turn Steer started');
      folder.open();
      await tick(30);
      assert.equal(held.sent.length, 2);
      assert.equal(held.sent[1].text, 'second');
      assert.deepEqual(held.steered, []);
      assert.deepEqual(queueTexts(ws, session.id), ['head']);

      held.finish();
      await waitFor(() => held.sent.length === 3, 'the other message to follow');
      assert.equal(held.sent[2].text, 'head');
      assert.deepEqual(queueTexts(ws, session.id), []);
      held.finish();
    }));

  it('a message being steered into a running reply stays queued, unedited, until the harness takes it; a crash meanwhile keeps it', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      await mgr.addQueuedMessage(session.id, 'a');
      const { item: b } = await mgr.addQueuedMessage(session.id, 'b');
      await mgr.addQueuedMessage(session.id, 'c');

      const steer = mgr.steerSession(session.id, '', [], b.id);
      await waitFor(() => held.steered.length === 1, 'the steer');
      // On its way: still in its place (saved, so a crash now loses nothing), but it can't be edited or sent again.
      assert.deepEqual(queueTexts(ws, session.id), ['a', 'b', 'c']);
      assert.throws(
        () => mgr.updateQueuedMessage(session.id, b.id, { text: 'edit' }),
        /being steered into the reply/,
      );
      // Nor removed: the agent may have it already.
      assert.throws(
        () => mgr.removeQueuedMessage(session.id, b.id),
        (err: unknown) => err instanceof StoreError && err.statusCode === 409,
      );
      assert.deepEqual(queueTexts(ws, session.id), ['a', 'b', 'c']);
      await assert.rejects(mgr.steerSession(session.id, '', [], b.id), /not found/);
      const afterCrash = createTestSessionManager(ws, { codex: heldConnector().connector });
      assert.deepEqual(
        afterCrash.store.getSession(session.id)!.queuedMessages.map((q) => q.id)[1],
        b.id,
      );
      // The harness didn't take it: nothing changed.
      held.answerSteer(false);
      assert.equal(await steer, false);
      assert.deepEqual(queueTexts(ws, session.id), ['a', 'b', 'c']);
      mgr.updateQueuedMessage(session.id, b.id, { text: 'b2' });
      // Taken: it leaves the queue, once.
      const again = mgr.steerSession(session.id, '', [], b.id);
      await waitFor(() => held.steered.length === 2, 'the second steer');
      assert.equal(held.steered[1], 'b2');
      held.answerSteer(true);
      assert.equal(await again, true);
      assert.deepEqual(queueTexts(ws, session.id), ['a', 'c']);
      held.finish();
    }));

  it('a steer that fails gives the message back: it can be removed then', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      const { item } = await mgr.addQueuedMessage(session.id, 'a');
      const steer = mgr.steerSession(session.id, '', [], item.id);
      await waitFor(() => held.steered.length === 1, 'the steer');
      held.answerSteer(false);
      assert.equal(await steer, false);
      mgr.removeQueuedMessage(session.id, item.id);
      assert.deepEqual(queueTexts(ws, session.id), []);
      held.finish();
    }));

  it('a reply that ends while a queued message is steered in keeps the queue in order', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      const { item: a } = await mgr.addQueuedMessage(session.id, 'a');
      await mgr.addQueuedMessage(session.id, 'b');

      const steer = mgr.steerSession(session.id, '', [], a.id);
      await waitFor(() => held.steered.length === 1, 'the steer');
      held.finish(); // the reply ends while "a" is on its way in
      await tick(30);
      assert.equal(held.sent.length, 1, 'the queue waits for the steer to settle');
      held.answerSteer(false); // the harness didn't take it: "a" goes first
      await steer;
      await waitFor(() => held.sent.length === 2, 'the queue to go on');
      assert.equal(held.sent[1].text, 'a');
      assert.deepEqual(queueTexts(ws, session.id), ['b']);
      held.finish();
      await waitFor(() => held.sent.length === 3, 'the last queued turn');
      assert.equal(held.sent[2].text, 'b');
      held.finish();
    }));

  it('a refusal that comes while the queue starts sending holds the message back (GPT re-check 4)', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      await mgr.addQueuedMessage(session.id, 'waits');

      const folder = holdFolderCheck(ws);
      held.finish();
      await waitFor(() => folder.waiting() === 1, 'the queue send to wait');
      // A limit refuses this chat meanwhile, with no reset time: the queue waits.
      mgr.limitHolds.refuse({
        sessionId: session.id,
        model: '',
        signIn: true,
        generation: mgr.reportedLimits.generation(session.harnessId),
        limitName: null,
        resetsAt: null,
        receivedAt: new Date().toISOString(),
      });
      folder.open();
      await tick(50);

      assert.equal(held.sent.length, 1);
      assert.deepEqual(queueTexts(ws, session.id), ['waits']);
    }));

  it('after a stop between saving the turn and the chat, a restart never sends the message twice', () =>
    withWorkspace(async (ws) => {
      const session = await makeSession(ws);
      const at = new Date(1000).toISOString();
      const item = {
        id: crypto.randomUUID(),
        sessionId: session.id,
        text: 'queued',
        attachments: [],
        createdAt: at,
        updatedAt: at,
      };
      const kept = {
        id: crypto.randomUUID(),
        sessionId: session.id,
        text: 'next',
        attachments: [],
        createdAt: at,
        updatedAt: at,
      };
      ws.store.upsertSession({ ...session, queuedMessages: [item, kept] });
      // The turn was saved with the queued message's id, the chat not yet.
      const turn: Turn = {
        id: crypto.randomUUID(),
        sessionId: session.id,
        harnessId: 'codex',
        externalTurnId: null,
        userMessage: { id: item.id, text: 'queued', attachments: [], createdAt: at },
        status: 'interrupted',
        coldStartNotice: null,
        startedAt: at,
        completedAt: at,
        durationMs: 0,
        preWorkText: '',
        workItems: [],
        answerText: '',
        harnessEvents: [],
        modelUsed: null,
        effortUsed: null,
      };
      ws.store.saveLiveTurn(turn);

      const store = new SinkStore(ws.config);
      const mgr = createTestSessionManager(
        { ...ws, store },
        { codex: createMockConnector('codex') },
      );
      mgr.resumeQueueWaits();
      assert.deepEqual(
        store.getSession(session.id)!.queuedMessages.map((q) => q.text),
        ['next'],
      );
    }));
});
