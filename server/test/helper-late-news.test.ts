// What Sink hears late, and messages a phone sends again: GPT's fourth check of "Any agent asks any agent"
// (docs/WORK/REVIEW-AGENTS-ASKING-CHECK-4.md) and what goes with it. helper-orders.test.ts tries more, in random orders.
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { HarnessId, Project, Session, TurnPatch } from '@sink/shared';
import type { AgentDoorPass } from '../src/agent-door.js';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import { LiveTurns } from '../src/live-turns.js';
import { PhonePush } from '../src/phone-push.js';
import type { SessionManager } from '../src/session-manager.js';
import { SinkStore } from '../src/store.js';
import { callTool, helperName } from './fake-agent-client.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
  waitFor,
} from './test-helpers.js';

/** A running fake turn the test ends when it wants. */
interface Running {
  ctx: SendTurnContext;
  answer(text: string): void;
  fail(message: string): void;
  end(): void;
}

let ws: TestWorkspace;
let sm: SessionManager;
let project: Project;
let running: Running[];
const doors: AgentDoorPass[] = [];

/** Every turn runs until the test ends it or Sink stops it. */
function heldConnector(id: HarnessId): HarnessConnector {
  const stops = new Map<string, () => void>();
  return createMockConnector(id, {
    async interruptTurn(sessionId) {
      stops.get(sessionId)?.();
    },
    sendTurn(ctx) {
      return new Promise<void>((resolve) => {
        stops.set(ctx.sessionId, resolve);
        const done = (event: Parameters<SendTurnContext['onEvent']>[0]) => {
          ctx.onEvent(event);
          resolve();
        };
        running.push({
          ctx,
          answer: (answerText) => done({ type: 'completed', status: 'completed', answerText }),
          fail: (message) => done({ type: 'error', message, fatal: true }),
          end: resolve,
        });
      });
    },
  });
}

/** The running turn of a chat, once it reached its harness. */
const runOf = (sessionId: string) =>
  running.find((r) => r.ctx.turnId === sm.activeTurns.get(sessionId)?.turnId);

async function startChat(harnessId: HarnessId = 'claude', projectId = project.id) {
  const { session } = await sm.createSessionAndSend({ projectId, harnessId, text: 'be the boss' });
  await waitFor(() => Boolean(runOf(session.id)), 'the boss to run');
  return session;
}

/** A pass to the door as the chat's harness gets it. `waitMs` 0: every call answers at once. */
async function doorOf(session: Session, waitMs = 0): Promise<AgentDoorPass> {
  const open = runOf(session.id)!.ctx.openAgentDoor;
  assert.ok(open, 'the chat may ask');
  const door = await open(waitMs);
  doors.push(door);
  return door;
}

async function askCodex(door: AgentDoorPass, args: Record<string, unknown> = {}) {
  const answer = await callTool(door, 'ask_agent', { agent: 'codex', task: 'help me', ...args });
  const helper = helperName(answer)!;
  await waitFor(() => Boolean(runOf(helper)), 'the helper to run');
  return { answer, helper };
}

const idle = (id: string) => waitFor(() => !sm.activeTurns.has(id), 'the turn to end');

beforeEach(async () => {
  ws = createTestWorkspace();
  running = [];
  project = await ws.store.createNewProject('demo');
  sm = createTestSessionManager(ws, {
    claude: heldConnector('claude'),
    codex: heldConnector('codex'),
    pi: heldConnector('pi'),
  });
  await sm.refreshHarnessStatuses(false);
});

afterEach(async () => {
  for (const door of doors.splice(0)) door.revoke();
  await sm.stopAllRunningWork();
  await waitFor(() => sm.activeTurns.size === 0, 'everything to stop');
  await sm.helperChats.door.close();
  ws.cleanup();
});

/** Tells the reply that a background subagent works, or ended. */
const child = (r: Running, id: string, active: boolean) =>
  r.ctx.onEvent({
    type: 'agent_activity',
    active,
    agent: { id, name: id, startedAt: '2026-01-01T00:00:00.000Z' },
  });
const soon = async () => {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
};
/** Which programs of this chat Sink closed. */
function closedPrograms(id: HarnessId, chat: string) {
  const closed: string[] = [];
  sm.connectors[id]!.listRunningProcesses = () =>
    [{ processId: 'program', activeSessionIds: [chat] }] as never;
  sm.connectors[id]!.closeProcess = async (program) => void closed.push(program);
  return closed;
}
/** What the owner was told about this chat. */
const told = (chat: string) =>
  ws.events.flatMap((e) => (e.type === 'notification' && e.sessionId === chat ? [e.kind] : []));
const phoneRequest = (letter: string) => ({
  projectId: project.id,
  harnessId: 'pi' as const,
  phoneMessageId: `phone-${letter.repeat(32)}`,
  text: 'do once',
});

describe('a phone sends the first message of a new chat again', () => {
  it('retry after actual Delete never runs twice', async () => {
    const id = 'phone2-' + Date.now().toString(16).padStart(12, '0') + 'b'.repeat(20);
    const req = {
      projectId: project.id,
      harnessId: 'pi' as const,
      phoneMessageId: id,
      text: 'do once',
    };
    await sm.createSessionAndSend(req);
    await waitFor(() => !!runOf(id), 'first');
    runOf(id)!.answer('done');
    await idle(id);
    await sm.deleteSession(id);
    assert.ok(!ws.store.getSession(id));
    await sm.createSessionAndSend(req).catch((e) => assert.match(e.message, /confirm|deleted/));
    if (ws.store.getSession(id)) await waitFor(() => running.length === 2, 'second');
    assert.equal(running.length, 1);
  });

  it('crash retry cannot replace the attachment', async () => {
    const id = 'phone-' + 'a'.repeat(32);
    const file = (name: string) =>
      ws.store.saveAttachmentFile({
        buffer: Buffer.from(name),
        originalName: name,
        mimeType: 'text/plain',
      });
    const a = file('a.txt'),
      b = file('b.txt');
    const req = {
      projectId: project.id,
      harnessId: 'pi' as const,
      phoneMessageId: id,
      text: '',
      attachments: [a],
    };
    const save = ws.store.saveSessionEdit.bind(ws.store);
    const takeBack = ws.store.takeBackTurn.bind(ws.store);
    const discard = ws.store.discardUnsentSession.bind(ws.store);
    ws.store.saveSessionEdit = () => {
      throw Error('power loss');
    };
    ws.store.takeBackTurn = () => {};
    ws.store.discardUnsentSession = () => {};
    await assert.rejects(sm.createSessionAndSend(req), /power loss/);
    ws.store.saveSessionEdit = save;
    ws.store.takeBackTurn = takeBack;
    ws.store.discardUnsentSession = discard;
    assert.equal(ws.store.getSessionTurns(id)[0].userMessage.attachments[0].id, a.id);
    await sm
      .createSessionAndSend({ ...req, attachments: [b] })
      .catch((e) => assert.match(e.message, /confirm/));
    assert.equal(ws.store.getSessionTurns(id)[0].userMessage.attachments[0].id, a.id);
  });

  it('discard only after validating a crash retry', async () => {
    const id = 'phone-' + 'c'.repeat(32);
    const req = {
      projectId: project.id,
      harnessId: 'pi' as const,
      phoneMessageId: id,
      text: 'keep',
    };
    const save = ws.store.saveSessionEdit.bind(ws.store);
    const takeBack = ws.store.takeBackTurn.bind(ws.store);
    const discard = ws.store.discardUnsentSession.bind(ws.store);
    ws.store.saveSessionEdit = () => {
      throw Error('power loss');
    };
    ws.store.takeBackTurn = () => {};
    ws.store.discardUnsentSession = () => {};
    await assert.rejects(sm.createSessionAndSend(req), /power loss/);
    ws.store.saveSessionEdit = save;
    ws.store.takeBackTurn = takeBack;
    ws.store.discardUnsentSession = discard;
    assert.equal(ws.store.getSessionTurns(id).length, 1);
    await sm
      .createSessionAndSend({ ...req, attachments: [{ id: 'missing' } as any] })
      .catch(() => {});
    assert.equal(ws.store.getSessionTurns(id).length, 1);
  });

  it('a deleted chat stays deleted for a late retry, also after Sink started again', async () => {
    const req = phoneRequest('d');
    await sm.createSessionAndSend(req);
    await waitFor(() => running.length === 1, 'the message to arrive');
    await sm.deleteSession(req.phoneMessageId);
    assert.equal(new SinkStore(ws.config).wasDeletedPhoneChat(req.phoneMessageId), true);
    await assert.rejects(sm.createSessionAndSend(req), /no longer confirm/);
    assert.equal(running.length, 1);
  });

  it('two tries of the same message at once start it once', async () => {
    const req = phoneRequest('e');
    const [one, two] = await Promise.all([
      sm.createSessionAndSend(req),
      sm.createSessionAndSend(req),
    ]);
    await waitFor(() => running.length > 0, 'the message to arrive');
    await soon();
    assert.equal(running.length, 1);
    assert.equal(one.session.id, two.session.id);
    assert.equal(ws.store.getSessionTurns(one.session.id).length, 1);
  });

  it('a start that was cut off begins again with the same files, once', async () => {
    const file = ws.store.saveAttachmentFile({
      buffer: Buffer.from('a'),
      originalName: 'a.txt',
      mimeType: 'text/plain',
    });
    const req = { ...phoneRequest('f'), attachments: [file] };
    const save = ws.store.saveSessionEdit.bind(ws.store);
    const takeBack = ws.store.takeBackTurn.bind(ws.store);
    const discard = ws.store.discardUnsentSession.bind(ws.store);
    ws.store.saveSessionEdit = () => {
      throw Error('power loss');
    };
    ws.store.takeBackTurn = () => {};
    ws.store.discardUnsentSession = () => {};
    await assert.rejects(sm.createSessionAndSend(req), /power loss/);
    ws.store.saveSessionEdit = save;
    ws.store.takeBackTurn = takeBack;
    ws.store.discardUnsentSession = discard;
    await sm.createSessionAndSend(req);
    await waitFor(() => running.length === 1, 'the message to arrive');
    await sm.createSessionAndSend(req);
    await soon();
    assert.equal(running.length, 1);
    assert.deepEqual(
      running[0].ctx.attachments.map((a) => a.id),
      [file.id],
    );
    assert.equal(ws.store.getSessionTurns(req.phoneMessageId).length, 1);
  });
});

describe('what a helper does is known at once', () => {
  it('work already resumed during save is unfinished on restart', async () => {
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'claude' });
    const r = runOf(helper)!;
    const finish = sm.changes.finishTurn.bind(sm.changes);
    let release!: () => void,
      saving = false;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    sm.changes.finishTurn = async (id) => {
      if (id === r.ctx.turnId) {
        saving = true;
        await gate;
      }
      return finish(id);
    };
    r.answer('Started');
    await waitFor(() => saving, 'save');
    r.ctx.onEvent({ type: 'turn_resumed' });
    r.ctx.onEvent({
      type: 'agent_activity',
      active: true,
      agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
    });
    try {
      assert.equal(new SinkStore(ws.config).getSessionTurns(helper)[0].status, 'interrupted');
    } finally {
      release();
      await waitFor(() => sm.activeTurns.get(helper)?.completed === false, 'resume');
      r.answer('done');
      await idle(helper);
    }
  });

  it('no Finished notice while waiting for a helper child', async () => {
    ws.store.updateSettings({ notifications: { agentFinished: true } });
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'pi' });
    runOf(boss.id)!.answer('bye');
    await idle(boss.id);
    const r = runOf(helper)!;
    r.ctx.onEvent({
      type: 'agent_activity',
      active: true,
      agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
    });
    r.answer('started');
    await idle(helper);
    assert.ok(sm.background.has(r.ctx.turnId));
    assert.equal(
      ws.events.some(
        (e) => e.type === 'notification' && e.sessionId === helper && e.kind === 'agent_finished',
      ),
      false,
    );
  });

  it('Check waits for a resume already reported during save', async () => {
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'claude' });
    const r = runOf(helper)!;
    const finish = sm.changes.finishTurn.bind(sm.changes);
    let release!: () => void,
      saving = false;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    sm.changes.finishTurn = async (id) => {
      if (id === r.ctx.turnId) {
        saving = true;
        await gate;
      }
      return finish(id);
    };
    r.answer('Started');
    await waitFor(() => saving, 'save');
    r.ctx.onEvent({ type: 'turn_resumed' });
    r.ctx.onEvent({
      type: 'agent_activity',
      active: true,
      agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
    });
    const checking = callTool(await doorOf(boss, 2000), 'check_helper', { helper });
    await waitFor(() => (sm.helperChats as any).waiters.has(helper), 'check');
    release();
    await waitFor(() => sm.activeTurns.get(helper)?.completed === false, 'resume');
    r.ctx.onEvent({
      type: 'agent_activity',
      active: false,
      agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
    });
    r.answer('final words');
    await idle(helper);
    assert.match((await checking).text, /final words/);
  });

  it('Stop in the next boss reply still covers the first late child', async () => {
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'pi' });
    const r = runOf(helper)!;
    runOf(boss.id)!.answer('I will check later');
    await idle(boss.id);
    await sm.sendTurn(boss.id, { text: 'check progress', mode: 'send' });
    await waitFor(() => !!runOf(boss.id), 'next boss reply');
    r.answer('Started');
    await idle(helper);
    const closed: string[] = [];
    sm.connectors.pi!.listRunningProcesses = () =>
      [{ processId: 'p', activeSessionIds: [helper] }] as never;
    sm.connectors.pi!.closeProcess = async (id) => {
      closed.push(id);
    };
    await sm.interruptSession(boss.id);
    await idle(boss.id);
    r.ctx.onEvent({
      type: 'agent_activity',
      active: true,
      agent: { id: 'bg', name: 'bg', startedAt: new Date().toISOString() },
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual([[...closed], sm.background.has(r.ctx.turnId)], [['p'], false]);
  });

  for (const agent of ['pi', 'claude'] as const) {
    it(agent + ' still waits for the second child after the first returns', async () => {
      const boss = await startChat('codex');
      const door = await doorOf(boss);
      const { helper } = await askCodex(door, { agent });
      const r = runOf(helper)!;
      const child = (id: string, active: boolean) =>
        r.ctx.onEvent({
          type: 'agent_activity',
          active,
          agent: { id, name: id, startedAt: new Date().toISOString() },
        });
      child('one', true);
      child('two', true);
      r.answer('Started both');
      await idle(helper);
      assert.ok(sm.background.has(r.ctx.turnId));
      child('one', false);
      r.ctx.onEvent({ type: 'turn_resumed' });
      await waitFor(() => !!runOf(helper), 'resume');
      r.answer('First result');
      await idle(helper);
      const check = await callTool(door, 'check_helper', { helper });
      assert.deepEqual(
        [
          sm.background.has(r.ctx.turnId),
          /still working/.test(check.text),
          new SinkStore(ws.config).getSessionTurns(helper)[0].status,
        ],
        [true, true, 'interrupted'],
      );
    });
  }

  it('a late child of a stopped task ends, and the task asked after it goes on', async () => {
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'pi' });
    const closed = closedPrograms('pi', helper);
    const first = runOf(helper)!;
    first.answer('Started');
    await idle(helper);
    await sm.interruptSession(boss.id);
    await idle(boss.id);
    await sm.sendTurn(boss.id, { text: 'try again', mode: 'send' });
    await waitFor(() => Boolean(runOf(boss.id)), 'the next reply of the boss');
    await callTool(await doorOf(boss), 'ask_agent', { helper, task: 'once more' });
    await waitFor(() => Boolean(runOf(helper)), 'the next task');
    const second = runOf(helper)!;
    closed.length = 0;
    child(first, 'late', true);
    await soon();
    assert.equal(runOf(helper), second, 'the new task goes on');
    assert.deepEqual(closed, [], 'in its program');
    second.answer('Done');
    await idle(helper);
    await waitFor(() => closed.length > 0, 'the program to end with the new task');
    assert.equal(sm.background.has(first.ctx.turnId), false);
  });

  it("a stopped helper can't start more beside the owner's own message", async () => {
    const boss = await startChat('codex');
    const { helper } = await askCodex(await doorOf(boss), { agent: 'claude' });
    const closed = closedPrograms('claude', helper);
    const ended: string[] = [];
    sm.connectors.claude!.stopSubagents = async (_chat, ids) => Boolean(ended.push(...ids));
    const task = runOf(helper)!;
    child(task, 'one', true);
    task.answer('Started');
    await idle(helper);
    await sm.sendTurn(helper, { text: 'mine', mode: 'send' });
    await waitFor(() => Boolean(runOf(helper)), "the owner's own reply");
    await sm.interruptSession(boss.id);
    child(task, 'two', true);
    await waitFor(() => ended.length === 2, 'both to end');
    assert.deepEqual([ended, closed], [['one', 'two'], []]);
    // It may also go on by itself. Then its program ends as soon as the owner has the answer.
    task.ctx.onEvent({ type: 'turn_resumed' });
    await soon();
    assert.deepEqual(closed, []);
    runOf(helper)!.answer('yours');
    await idle(helper);
    await waitFor(() => closed.length > 0, 'the program to end');
    assert.equal(ws.store.getSessionTurns(helper).at(-1)!.answerText, 'yours');
  });

  describe('"finished" is told once, at the real end', () => {
    /** A chat nobody looks at, whose reply ended while a subagent works. */
    async function waiting() {
      ws.store.updateSettings({ notifications: { agentFinished: true, agentFailed: true } });
      const { id } = await startChat('pi');
      const r = runOf(id)!;
      child(r, 'bg', true);
      r.answer('Started');
      await idle(id);
      assert.deepEqual(told(id), []);
      return { id, r };
    }

    it('after the subagent, when the agent goes on', async () => {
      const { id, r } = await waiting();
      child(r, 'bg', false);
      r.ctx.onEvent({ type: 'turn_resumed' });
      await waitFor(() => Boolean(runOf(id)), 'it to go on');
      assert.deepEqual(told(id), []);
      r.answer('All done');
      await idle(id);
      assert.deepEqual(told(id), ['agent_finished']);
    });

    it('after a short wait, when it does not go on', async () => {
      const { id, r } = await waiting();
      child(r, 'bg', false);
      await soon();
      assert.deepEqual(told(id), []);
      await new Promise((resolve) => setTimeout(resolve, 5_200));
      assert.deepEqual(told(id), ['agent_finished']);
    });

    it('and a failure at once', async () => {
      const { id, r } = await waiting();
      r.ctx.onEvent({
        type: 'agent_activity',
        active: false,
        programEnded: true,
        agent: { id: 'bg', name: 'bg', startedAt: '2026-01-01T00:00:00.000Z' },
      });
      await soon();
      assert.deepEqual(told(id), ['agent_failed']);
    });

    it('on the phone too', async () => {
      const { id } = await waiting();
      const turn = structuredClone(ws.store.getSessionTurns(id)[0]);
      assert.equal(turn.waitsForAgents, true);
      const sent: string[] = [];
      const push = new PhonePush({
        dataDir: ws.config.dataDir,
        cookieTtlMs: 86_400_000,
        users: { admin: 'test' },
        contact: 'sink-test@example.com',
        report: (message: string) => assert.fail(message),
        send: (async (_to: unknown, data: string) => void sent.push(data)) as never,
      });
      const keys = {
        p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
        auth: randomBytes(16).toString('base64url'),
      };
      const phone = { id: 'phone', user: { username: 'admin' } };
      push.replace(phone, { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys });
      const stream = new LiveTurns();
      stream.event({ type: 'turn_started', sessionId: id, turn }, () => turn);
      // Two ways to the phone: a push while Sink is closed, and what an open page is sent.
      const end = (waitsForAgents?: boolean) => {
        turn.waitsForAgents = waitsForAgents;
        const event = { type: 'turn_completed' as const, sessionId: id, turn };
        push.notify(event, () => false);
        return [(stream.event(event, () => turn) as TurnPatch).waits, sent.length];
      };
      assert.deepEqual(end(true), [true, 0]);
      assert.deepEqual(end(), [undefined, 1]);
    });
  });
});
