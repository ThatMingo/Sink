import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Session, Turn } from '@sink/shared';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import { buildCodexUserInputs } from '../src/connectors/codex-mapper.js';
import { SinkStore, StoreError } from '../src/store.js';
import { mergeImportedTurns } from '../src/transcript-merge.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

const EMPTY_DRAFT = { text: '', attachments: [], updatedAt: new Date(0).toISOString() };

function tick(ms = 5): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await tick(5);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

/** A promise the test settles itself. */
function gate<T = void>(): { promise: Promise<T>; open: (value: T) => void } {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** A connector whose turns run until the test ends them. */
function heldConnector(overrides: Partial<HarnessConnector> = {}): {
  connector: HarnessConnector;
  sent: SendTurnContext[];
  finish: (status?: 'completed' | 'failed') => void;
} {
  const sent: SendTurnContext[] = [];
  let release: (() => void) | null = null;
  const connector = createMockConnector('codex', {
    async sendTurn(ctx: SendTurnContext) {
      sent.push(ctx);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    ...overrides,
  });
  return {
    connector,
    sent,
    finish: (status = 'completed') => {
      const ctx = sent[sent.length - 1];
      ctx.onEvent({ type: 'completed', status, answerText: 'done' });
      const done = release;
      release = null;
      done?.();
    },
  };
}

async function makeSession(ws: TestWorkspace, patch: Partial<Session> = {}): Promise<Session> {
  const projectId =
    patch.projectId ?? (await ws.store.createNewProject(`p-${crypto.randomUUID()}`)).id;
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
    createdAt: new Date(0).toISOString(),
    lastActivityAt: new Date(0).toISOString(),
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
    draft: { ...EMPTY_DRAFT },
    ...patch,
  });
}

function makeTurn(sessionId: string, text: string, patch: Partial<Turn> = {}): Turn {
  return {
    id: crypto.randomUUID(),
    sessionId,
    harnessId: 'codex',
    externalTurnId: null,
    userMessage: {
      id: crypto.randomUUID(),
      text,
      attachments: [],
      createdAt: new Date(1000).toISOString(),
    },
    status: 'completed',
    coldStartNotice: null,
    startedAt: new Date(1000).toISOString(),
    completedAt: new Date(2000).toISOString(),
    durationMs: 1000,
    preWorkText: '',
    workItems: [],
    answerText: `answer to ${text}`,
    harnessEvents: [],
    modelUsed: null,
    effortUsed: null,
    ...patch,
  };
}

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void> | void): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    await tick(20);
    ws.cleanup();
  }
}

describe("Group 3 — Never losing the owner's work (server)", () => {
  it('phone reading shares the read marker, leaves the failed sign, and ignores a stale acknowledgement', () =>
    withWorkspace(async (ws) => {
      const session = await makeSession(ws);
      session.signs.failed = true;
      session.signs.newMessages = true;
      ws.store.upsertSession(session);
      const older = makeTurn(session.id, 'older');
      const latest = makeTurn(session.id, 'latest');
      ws.store.saveSessionTurns(session.id, [older, latest]);
      const mgr = createTestSessionManager(ws);

      mgr.markPhoneSessionRead(session.id, older.id);
      assert.equal(ws.store.getSession(session.id)?.signs.newMessages, true);

      mgr.markPhoneSessionRead(session.id, latest.id);
      const read = ws.store.getSession(session.id)!;
      assert.equal(read.lastReadTurnId, latest.id);
      assert.equal(read.signs.newMessages, false);
      assert.equal(read.signs.failed, true);
      assert.ok(
        ws.events.some(
          (event) => event.type === 'session_updated' && event.session.lastReadTurnId === latest.id,
        ),
      );
    }));

  it('replays a phone first message once and preserves the desktop Blank Chat draft', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const projectId = (await ws.store.createNewProject('phone-first')).id;
      ws.store.saveBlankDraft(projectId, 'desktop draft', []);
      const request = {
        projectId,
        harnessId: 'codex' as const,
        text: 'first phone message',
        phoneMessageId: 'phone-' + 'a'.repeat(32),
      };

      const [first, retry] = await Promise.all([
        mgr.createSessionAndSend(request),
        mgr.createSessionAndSend(request),
      ]);
      assert.equal(retry.session.id, first.session.id);
      assert.equal(retry.turn.id, first.turn.id);
      assert.equal(ws.store.listSessions(projectId).length, 1);
      await waitFor(() => held.sent.length === 1, 'the first phone turn');
      held.finish();
      await waitFor(
        () => !ws.store.getSession(first.session.id)?.activeTurnId,
        'the finished turn',
      );
      assert.equal(ws.store.getBlankDrafts()[projectId]?.text, 'desktop draft');

      const store = new SinkStore(ws.config);
      const restarted = createTestSessionManager({ ...ws, store }, { codex: held.connector });
      const laterRetry = await restarted.createSessionAndSend(request);
      assert.equal(laterRetry.turn.id, first.turn.id);
      assert.equal(held.sent.length, 1);
    }));

  it('accepts a phone send and queue once, even when the response is lost and the queue item is removed', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      ws.store.saveSessionDraft(session.id, 'desktop draft', []);
      const send = { text: 'first', phoneMessageId: 'phone-' + 'b'.repeat(32) };
      const queue = {
        text: 'next',
        mode: 'queue' as const,
        phoneMessageId: 'phone-' + 'c'.repeat(32),
      };

      const first = await mgr.sendTurn(session.id, send);
      assert.equal((await mgr.sendTurn(session.id, send)).turn?.id, first.turn?.id);
      await waitFor(() => held.sent.length === 1, 'the first turn');
      const queued = await mgr.sendTurn(session.id, queue);
      await mgr.sendTurn(session.id, queue);
      assert.equal(ws.store.getSession(session.id)?.queuedMessages.length, 1);
      mgr.removeQueuedMessage(session.id, queued.queued!.id);
      held.finish();
      await waitFor(() => !ws.store.getSession(session.id)?.activeTurnId, 'the finished turn');
      assert.equal(ws.store.getSession(session.id)?.draft.text, 'desktop draft');

      const store = new SinkStore(ws.config);
      const restarted = createTestSessionManager({ ...ws, store }, { codex: held.connector });
      await restarted.sendTurn(session.id, queue);
      assert.equal(store.getSession(session.id)?.queuedMessages.length, 0);
      assert.equal(store.getSessionTurns(session.id).length, 1);
      assert.equal(held.sent.length, 1);
    }));

  it('bounds accepted phone IDs and refuses an expired retry after restarting', () =>
    withWorkspace(async (ws) => {
      const session = await makeSession(ws);
      const phoneId = (timestamp: number) =>
        `phone2-${timestamp.toString(16).padStart(12, '0')}${'a'.repeat(20)}`;
      const legacy = 'phone-' + 'b'.repeat(32);
      session.phoneMessageIds = [legacy, ...Array.from({ length: 257 }, (_, i) => phoneId(i + 1))];
      ws.store.upsertSession(session);

      const store = new SinkStore(ws.config);
      const mgr = createTestSessionManager({ ...ws, store });
      assert.equal(store.getSession(session.id)?.phoneMessageIds?.length, 256);
      for (const id of [legacy, phoneId(1)]) {
        await assert.rejects(mgr.sendTurn(session.id, { text: 'retry', phoneMessageId: id }), {
          statusCode: 412,
        });
      }
      const retry = await mgr.sendTurn(session.id, { text: 'retry', phoneMessageId: phoneId(2) });
      assert.equal(retry.session.queuedMessages.length, 0);

      const queued = await mgr.sendTurn(session.id, {
        text: 'new',
        mode: 'queue',
        phoneMessageId: phoneId(258),
      });
      assert.equal(queued.session.queuedMessages.length, 1);
      assert.equal(queued.session.phoneMessageIds?.length, 256);
      assert.equal(queued.session.phoneMessageIdFloor, 2);
    }));

  it('refuses a delayed phone Stop without stopping the newer turn', () =>
    withWorkspace(async (ws) => {
      const interrupted: string[] = [];
      const held = heldConnector({
        async interruptTurn(_sessionId, turnId) {
          if (turnId) interrupted.push(turnId);
        },
      });
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      const first = await mgr.sendTurn(session.id, { text: 'first' });
      await waitFor(() => held.sent.length === 1, 'the first turn');
      held.finish();
      await waitFor(() => !ws.store.getSession(session.id)?.activeTurnId, 'the finished turn');
      const second = await mgr.sendTurn(session.id, { text: 'second' });
      await waitFor(() => held.sent.length === 2, 'the second turn');

      await assert.rejects(mgr.interruptSession(session.id, first.turn!.id), /already ended/);
      assert.deepEqual(interrupted, []);
      assert.equal(ws.store.getSession(session.id)?.activeTurnId, second.turn?.id);
      await mgr.interruptSession(session.id, second.turn!.id);
      assert.deepEqual(interrupted, [second.turn!.id]);
      held.finish();
    }));
  it('SINK-39: a queued message that cannot be sent stays in the queue and the user is told', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await mgr.addQueuedMessage(session.id, 'second');
      await waitFor(() => held.sent.length === 1, 'the first turn');

      // The project folder disappears, so the next message can't be sent.
      fs.rmSync(ws.store.getProject(session.projectId)!.path, { recursive: true });
      held.finish();
      await waitFor(() => ws.events.some((e) => e.type === 'error'), 'the error message');

      assert.deepEqual(
        ws.store.getSession(session.id)!.queuedMessages.map((q) => q.text),
        ['second'],
      );
      // Still there after a restart.
      assert.equal(new SinkStore(ws.config).getSession(session.id)!.queuedMessages.length, 1);
    }));

  it('SINK-39: a queued message leaves the queue when its turn starts, and the draft stays', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await mgr.addQueuedMessage(session.id, 'second');
      await waitFor(() => held.sent.length === 1, 'the first turn');
      ws.store.saveSessionDraft(session.id, 'still typing this', []);

      held.finish();
      await waitFor(() => held.sent.length === 2, 'the queued turn');
      const now = ws.store.getSession(session.id)!;
      assert.equal(held.sent[1].text, 'second');
      assert.equal(now.queuedMessages.length, 0);
      assert.equal(now.draft.text, 'still typing this');
      held.finish();
    }));

  it('SINK-39: a message queued just after its turn ended is sent instead of waiting forever', () =>
    withWorkspace(async (ws) => {
      const sent: string[] = [];
      const codex = createMockConnector('codex', {
        async sendTurn(ctx) {
          sent.push(ctx.text);
          ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
        },
      });
      const mgr = createTestSessionManager(ws, { codex });
      const session = await makeSession(ws);
      ws.store.saveSessionTurns(session.id, [makeTurn(session.id, 'earlier')]);
      await mgr.addQueuedMessage(session.id, 'late');
      await waitFor(() => sent.includes('late'), 'the late message');
      assert.equal(ws.store.getSession(session.id)!.queuedMessages.length, 0);
    }));

  it('SINK-49: attachments go with the session or project that owned them, shared ones stay', () =>
    withWorkspace(async (ws) => {
      const save = (name: string) =>
        ws.store.saveAttachmentFile({
          buffer: Buffer.from(name),
          originalName: name,
          mimeType: 'text/plain',
        });
      const own = save('own.txt');
      const queued = save('queued.txt');
      const drafted = save('drafted.txt');
      const shared = save('shared.txt');
      const steered = save('steered.txt');
      const blank = save('blank.txt');

      const project = await ws.store.createNewProject('att');
      const a = await makeSession(ws, {
        projectId: project.id,
        draft: { ...EMPTY_DRAFT, attachments: [drafted] },
        queuedMessages: [
          {
            id: 'q1',
            sessionId: 'x',
            text: '',
            attachments: [queued],
            createdAt: '',
            updatedAt: '',
          },
        ],
      });
      const b = await makeSession(ws, { projectId: project.id });
      const turn = makeTurn(a.id, 'hi');
      turn.userMessage.attachments = [own, shared];
      turn.workItems = [
        { id: 's', type: 'steer', text: 'x', attachments: [steered], createdAt: turn.startedAt },
      ];
      ws.store.saveSessionTurns(a.id, [turn]);
      const turnB = makeTurn(b.id, 'hi');
      turnB.userMessage.attachments = [shared];
      ws.store.saveSessionTurns(b.id, [turnB]);
      ws.store.saveBlankDraft(project.id, '', [blank]);

      ws.store.deleteSession(a.id);
      for (const gone of [own, queued, drafted, steered]) {
        assert.equal(ws.store.getAttachment(gone.id), null, `${gone.name} should be gone`);
        assert.equal(fs.existsSync(gone.storagePath!), false);
      }
      assert.ok(ws.store.getAttachment(shared.id), 'still used by the other session');

      ws.store.removeProject(project.id, true);
      assert.equal(ws.store.getAttachment(shared.id), null);
      assert.equal(ws.store.getAttachment(blank.id), null);
    }));

  it('SINK-49: removing a project but keeping its data keeps its attachments, sessions and draft', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('kept');
      const att = ws.store.savePastedTextAttachment({ textContent: 'long text' });
      const session = await makeSession(ws, { projectId: project.id });
      ws.store.saveSessionTurns(session.id, [makeTurn(session.id, 'hello')]);
      ws.store.saveBlankDraft(project.id, 'half a message', [att]);

      ws.store.removeProject(project.id, false);
      const again = (await new SinkStore(ws.config).openExistingProject(project.path)).project;
      const reopened = new SinkStore(ws.config);
      const reopenedProject = reopened.listProjects().find((p) => p.path === project.path)!;
      assert.equal(reopenedProject.id, again.id);
      assert.equal(reopened.getBlankDrafts()[again.id]?.text, 'half a message');
      assert.ok(reopened.getAttachment(att.id));
      const sessions = reopened.listSessions(again.id);
      assert.equal(sessions.length, 1);
      assert.equal(reopened.getSessionTurns(sessions[0].id)[0].userMessage.text, 'hello');
    }));

  it('SINK-59: a slow preference change keeps the queue and draft saved meanwhile', () =>
    withWorkspace(async (ws) => {
      const hold = gate();
      const codex = createMockConnector('codex', {
        async setModel() {
          await hold.promise;
        },
      });
      const mgr = createTestSessionManager(ws, { codex });
      const session = await makeSession(ws);
      const update = mgr.updateSession(session.id, { model: 'some-model' });
      await mgr.addQueuedMessage(session.id, 'queued meanwhile');
      ws.store.saveSessionDraft(session.id, 'typed meanwhile', []);
      hold.open();
      await update;
      const now = ws.store.getSession(session.id)!;
      assert.equal(now.model, 'some-model');
      assert.equal(now.draft.text, 'typed meanwhile');
      assert.deepEqual(
        now.queuedMessages.map((q) => q.text),
        ['queued meanwhile'],
      );
    }));

  it('SINK-60: a late transcript import never replaces a turn that started meanwhile', () =>
    withWorkspace(async (ws) => {
      const hold = gate();
      const held = heldConnector({
        async loadSessionTranscript(_p: string, externalId: string) {
          await hold.promise;
          return {
            turns: [makeTurn('x', 'old', { externalTurnId: externalId })],
            title: 'Imported',
          };
        },
      });
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws, {
        externalSessionId: 'ext-1',
        lastActivityAt: new Date().toISOString(),
      });
      const load = mgr.getSessionTranscript(session.id);
      await mgr.sendTurn(session.id, { text: 'new message', attachments: [] });
      hold.open();
      const result = await load;

      assert.equal(result.turns[result.turns.length - 1].userMessage.text, 'new message');
      assert.ok(ws.store.getSession(session.id)!.activeTurnId);
      assert.deepEqual(
        ws.store.getSessionTurns(session.id).map((t) => t.userMessage.text),
        ['new message'],
      );
      await waitFor(() => held.sent.length === 1, 'the harness to get the turn');
      held.finish();
    }));

  it('SINK-60: an import that returns less than the session copy removes nothing from it', () =>
    withWorkspace(async (ws) => {
      const codex = createMockConnector('codex', {
        async loadSessionTranscript() {
          return { turns: [makeTurn('x', 'two'), makeTurn('x', 'three')] };
        },
      });
      const mgr = createTestSessionManager(ws, { codex });
      const session = await makeSession(ws, {
        externalSessionId: 'ext-1',
        lastActivityAt: new Date().toISOString(),
      });
      const localTwo = makeTurn(session.id, 'two', { answerText: 'full local answer' });
      ws.store.saveSessionTurns(session.id, [makeTurn(session.id, 'one'), localTwo]);
      const { turns } = await mgr.getSessionTranscript(session.id);
      assert.deepEqual(
        turns.map((t) => t.userMessage.text),
        ['one', 'two', 'three'],
      );
      assert.equal(turns[1].answerText, 'full local answer');
    }));

  it('SINK-60: imported messages are matched exactly unless the attachments explain the difference', () => {
    const yes = makeTurn('s', 'yes');
    const other = makeTurn('s', 'yes, and also rename it');
    assert.deepEqual(
      mergeImportedTurns([yes], [makeTurn('s', 'yes'), other]).map((t) => t.userMessage.text),
      ['yes', 'yes, and also rename it'],
    );
    // A different message that merely begins the same is kept.
    assert.equal(mergeImportedTurns([yes], [other]).length, 2);

    const withFile = makeTurn('s', 'look at this');
    withFile.userMessage.attachments = [
      {
        id: 'a',
        kind: 'pasted_text',
        name: 'P',
        mimeType: 'text/plain',
        sizeBytes: 3,
        createdAt: '',
        textContent: 'abc',
      },
    ];
    assert.equal(mergeImportedTurns([withFile], [makeTurn('s', 'look at this\n\nabc')]).length, 1);

    // A message steered into a turn isn't a turn of its own.
    const steeredTurn = makeTurn('s', 'go', {
      workItems: [{ id: 'i', type: 'steer', text: 'stop early', attachments: [], createdAt: '' }],
    });
    assert.equal(
      mergeImportedTurns([steeredTurn], [makeTurn('s', 'go'), makeTurn('s', 'stop early')]).length,
      1,
    );
  });

  it('CHAT.md: a native transcript containing only post-compact turns keeps older messages above them', () => {
    const earlier = makeTurn('s', 'before compaction', {
      startedAt: '2026-01-01T10:00:00Z',
      answerText: 'old reply',
    });
    const compact = makeTurn('s', '/compact', {
      startedAt: '2026-01-01T10:01:00Z',
      harnessEvents: [
        {
          id: 'boundary',
          type: 'compact_boundary',
          label: 'Context compacted',
          timestamp: '2026-01-01T10:01:02Z',
        },
      ],
    });
    const newest = makeTurn('s', 'after compaction', {
      startedAt: '2026-01-01T10:02:00Z',
      answerText: 'new reply',
    });
    assert.deepEqual(mergeImportedTurns([earlier, compact], [newest]), [earlier, compact, newest]);
  });

  it('CHAT.md: Pi native history can repair a truncated copy with a different Sink turn id', () => {
    const user = 'ask the subagent';
    const local = makeTurn('s', user, { id: 'sink-id', harnessId: 'pi', answerText: 'I asked' });
    const native = makeTurn('s', user, {
      id: 'pi-id',
      harnessId: 'pi',
      externalTurnId: 'pi-id',
      answerText: 'I asked the subagent. Here is the full report.',
    });
    assert.deepEqual(
      mergeImportedTurns([local], [native]).map((t) => [t.id, t.answerText]),
      [['sink-id', native.answerText]],
    );
  });

  it('PROJECTS-SESSIONS.md: Pi history repair keeps live-only reports and steered messages', () => {
    const liveReport = {
      id: 'bridged',
      type: 'subagents:steered',
      label: 'Worker steered',
      timestamp: '2026-01-01T10:00:00Z',
    };
    const nativeReport = {
      id: 'saved',
      type: 'subagent-notification',
      label: 'Worker finished',
      timestamp: '2026-01-01T10:00:01Z',
    };
    const local = makeTurn('s', 'delegate', {
      id: 'sink',
      harnessId: 'pi',
      answerText: 'Partial',
      harnessEvents: [liveReport],
      workItems: [
        {
          id: 'steer',
          type: 'steer',
          text: 'Keep going',
          attachments: [],
          createdAt: liveReport.timestamp,
        },
      ],
    });
    const native = makeTurn('s', 'delegate', {
      id: 'native',
      harnessId: 'pi',
      answerText: 'Complete report from the parent agent',
      harnessEvents: [nativeReport],
    });
    const [repaired] = mergeImportedTurns([local], [native]);
    assert.deepEqual(repaired.harnessEvents, [liveReport, nativeReport]);
    assert.ok(
      repaired.workItems.some((item) => item.type === 'steer' && item.text === 'Keep going'),
    );
  });

  it('PROJECTS-SESSIONS.md: a native Pi turn identity wins over an earlier identical prompt', () => {
    const earlier = makeTurn('s', 'repeat', {
      id: 'one',
      harnessId: 'pi',
      answerText: 'first answer',
    });
    const later = makeTurn('s', 'repeat', {
      id: 'two',
      harnessId: 'pi',
      externalTurnId: 'native-two',
      answerText: 'partial',
    });
    const imported = makeTurn('s', 'repeat', {
      id: 'native',
      harnessId: 'pi',
      externalTurnId: 'native-two',
      answerText: 'second answer in full',
    });
    assert.deepEqual(
      mergeImportedTurns([earlier, later], [imported]).map((t) => [t.id, t.answerText]),
      [
        ['one', 'first answer'],
        ['two', 'second answer in full'],
      ],
    );
  });

  it('SINK-61: discovery still running when a project is removed adds no sessions to it', () =>
    withWorkspace(async (ws) => {
      const hold = gate();
      const codex = createMockConnector('codex', {
        async listSessions() {
          await hold.promise;
          return [
            {
              externalSessionId: 'ext-9',
              title: 'Found',
              lastActivityAt: new Date().toISOString(),
            },
          ];
        },
      });
      const mgr = createTestSessionManager(ws, { codex });
      const project = await ws.store.createNewProject('gone');
      const refresh = mgr.refreshProjectSessions(project.id);
      ws.store.removeProject(project.id, true);
      hold.open();
      await refresh;
      assert.equal(ws.store.listSessions(project.id).length, 0);
    }));

  it('SINK-67: a queued message can not be edited into one that could never be sent', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      const { item } = await mgr.addQueuedMessage(session.id, 'keep me');
      assert.throws(
        () => mgr.updateQueuedMessage(session.id, item.id, { text: '  \n ' }),
        (err: unknown) => err instanceof StoreError && err.statusCode === 400,
      );
      assert.equal(ws.store.getSession(session.id)!.queuedMessages[0].text, 'keep me');
      await waitFor(() => held.sent.length === 1, 'the turn');
      held.finish();
    }));

  it('SINK-70: steering a queued message sends its text and attachments, and the chat keeps it', () =>
    withWorkspace(async (ws) => {
      const steered: Array<{ text: string; names: string[] }> = [];
      const held = heldConnector({
        async steerTurn(_id: string, text: string, attachments = []) {
          steered.push({ text, names: attachments.map((a) => a.name) });
          return true;
        },
      });
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      const att = ws.store.savePastedTextAttachment({ textContent: 'abc', name: 'notes' });
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      const { item } = await mgr.addQueuedMessage(session.id, '', [att]);

      assert.equal(await mgr.steerSession(session.id, '', undefined, item.id), true);
      assert.deepEqual(steered, [{ text: '', names: ['notes'] }]);
      assert.equal(ws.store.getSession(session.id)!.queuedMessages.length, 0);
      const recorded = ws.store
        .getSessionTurns(session.id)[0]
        .workItems.find((i) => i.type === 'steer');
      assert.ok(recorded && recorded.type === 'steer');
      assert.equal(recorded.attachments[0].id, att.id);
      assert.ok((await mgr.exportSessionMarkdown(session.id)).markdown.includes('notes'));
      await waitFor(() => held.sent.length === 1, 'the turn');
      held.finish();
    }));

  it('SINK-70: a steer the harness refuses keeps the message queued', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector({
        async steerTurn() {
          throw new Error('not now');
        },
      });
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      const { item } = await mgr.addQueuedMessage(session.id, 'queued');
      await assert.rejects(
        () => mgr.steerSession(session.id, 'queued', undefined, item.id),
        /not now/,
      );
      assert.equal(ws.store.getSession(session.id)!.queuedMessages.length, 1);
      await waitFor(() => held.sent.length === 1, 'the turn');
      held.finish('failed');
    }));

  it('SINK-70: steering a queued message outside a turn sends it once, as a new message', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      const att = ws.store.savePastedTextAttachment({ textContent: 'abc', name: 'notes' });
      const { item } = await mgr.addQueuedMessage(session.id, 'hello', [att]);
      await mgr.steerSession(session.id, '', undefined, item.id);
      await assert.rejects(
        () => mgr.steerSession(session.id, '', undefined, item.id),
        /not found/i,
      );
      await waitFor(() => held.sent.length === 1, 'the turn');
      assert.equal(held.sent[0].text, 'hello');
      assert.equal(held.sent[0].attachments[0].name, 'notes');
      held.finish();
    }));

  it('A failed first message leaves the Blank Chat draft and no empty session', () =>
    withWorkspace(async (ws) => {
      const mgr = createTestSessionManager(ws);
      const project = await ws.store.createNewProject('blank');
      ws.store.saveBlankDraft(project.id, 'my message', []);
      ws.store.saveSessionTurns = () => {
        throw new Error('disk full');
      };
      await assert.rejects(() =>
        mgr.createSessionAndSend({ projectId: project.id, harnessId: 'codex', text: 'my message' }),
      );
      assert.equal(ws.store.listSessions(project.id).length, 0);
      assert.equal(ws.store.getBlankDrafts()[project.id]?.text, 'my message');
      assert.equal(
        ws.events.some((e) => e.type === 'session_created'),
        false,
      );
    }));

  it('A damaged data file is kept aside and reported, never overwritten', () =>
    withWorkspace((ws) => {
      const file = path.join(ws.dataDir, 'sessions.json');
      fs.writeFileSync(file, '[{"id": "half a fi');
      const store = new SinkStore(ws.config);
      assert.equal(store.getDataWarnings().length, 1);
      const kept = fs.readdirSync(ws.dataDir).find((f) => f.startsWith('sessions.json.damaged-'));
      assert.ok(kept);
      assert.equal(fs.readFileSync(path.join(ws.dataDir, kept), 'utf8'), '[{"id": "half a fi');
    }));

  it('219: restart recovers the last saved work and marks the interrupted turn', () =>
    withWorkspace(async (ws) => {
      const session = await makeSession(ws);
      const turn = makeTurn(session.id, 'resume after restart');
      turn.status = 'running';
      turn.completedAt = null;
      ws.store.saveLiveTurn(turn);
      turn.answerText = 'partial reply';
      ws.store.saveLiveTurn(turn);
      const restarted = new SinkStore(ws.config);
      const [saved] = restarted.getSessionTurns(session.id);
      assert.equal(saved.answerText, turn.answerText);
      assert.equal(saved.status, 'interrupted');
      assert.equal(saved.interruptedByServerRestart, true);
      assert.equal(restarted.getSession(session.id)?.signs.working, false);
    }));

  it('A damaged transcript stops neither Sink from starting nor a running turn', () =>
    withWorkspace(async (ws) => {
      const held = heldConnector();
      const mgr = createTestSessionManager(ws, { codex: held.connector });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'first', attachments: [] });
      await waitFor(() => held.sent.length === 1, 'the turn');
      const file = path.join(ws.dataDir, 'sessions', `${session.id}.json`);
      assert.ok(fs.existsSync(file));
      fs.writeFileSync(file, '{"broken');
      held.sent[0].onEvent({ type: 'text_delta', delta: 'more' } as never);
      held.finish();
      await waitFor(() => !ws.store.getSession(session.id)!.activeTurnId, 'the turn to end');
      assert.ok(ws.events.some((e) => e.type === 'error'));
      assert.equal(fs.readFileSync(file, 'utf8'), '{"broken');
      assert.doesNotThrow(() => new SinkStore(ws.config));
    }));

  it('Every saved change to a session carries a newer revision', () =>
    withWorkspace(async (ws) => {
      const session = await makeSession(ws);
      const first = ws.store.getSession(session.id)!.rev!;
      ws.store.saveSessionDraft(session.id, 'x', []);
      const second = ws.store.getSession(session.id)!.rev!;
      ws.store.clearSessionDraft(session.id);
      const third = ws.store.getSession(session.id)!.rev!;
      assert.ok(first < second && second < third);
    }));

  it('A pasted text too long to keep inline still reaches Codex in full', () =>
    withWorkspace((ws) => {
      const text = 'x'.repeat(600 * 1024);
      const att = ws.store.savePastedTextAttachment({ textContent: text });
      const inputs = buildCodexUserInputs('', [att]);
      assert.ok(inputs.some((i) => i.type === 'text' && i.text.length === text.length));
    }));
});
