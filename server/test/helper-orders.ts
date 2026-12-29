// Work in the background, in every order (docs/WORK/REVIEW-AGENTS-ASKING-CHECK-4.md): GPT's checks found the same few
// faults again and again in orders nobody had thought of. So here a helper's program does what it likes, in many random
// orders, and after each step Sink must agree with it: what works counts as working, for the chat that asked, on the
// screen and on the disk, and after Stop nothing goes on. The chat that asked may stop working first: then it is woken
// with the answer, only when the helper is really done, once for each time it ends (it can go on by itself later), and
// never after Stop or while a limit holds it.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { HarnessId, Project, ServerEvent } from '@sink/shared';
import type { AgentDoorPass } from '../src/agent-door.js';
import type { SendTurnContext } from '../src/connectors/types.js';
import type { SessionManager } from '../src/session-manager.js';
import { refreshLimitHolds } from '../src/sessions/limits.js';
import { SinkStore } from '../src/store.js';
import { callTool, helperName } from './fake-agent-client.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

/** How many orders to try. A finding elsewhere is a good reason to run it once with thousands. */
const ORDERS = Number(process.env.SINK_ORDERS ?? 240);
const FIRST = Number(process.env.SINK_ORDERS_FROM ?? 1);

/**
 * Looks again after each round of Node's own work, not every 5 ms as the other tests do: this one waits thousands of
 * times, nearly always for less than that, and the pauses were two thirds of its time.
 */
async function waitFor(check: () => boolean, what: string, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

let ws: TestWorkspace;
let sm: SessionManager;
let project: Project;
/** The first (and only) time each reply reached its harness: what the harness says goes through here. */
const programs = new Map<
  string,
  {
    ctx: SendTurnContext;
    end: () => void;
    interrupted?: () => void;
    ended?: (ids: string[]) => void;
  }
>();
let closed: Set<string>;
let heldSave: { turnId: string; gate: Promise<void> } | null;

function connector(id: HarnessId) {
  return createMockConnector(id, {
    sendTurn: (ctx) =>
      new Promise<void>((resolve) => void programs.set(ctx.turnId, { ctx, end: resolve })),
    async interruptTurn(sessionId) {
      const program = programs.get(sm.activeTurns.get(sessionId)!.turnId);
      program?.ctx.onEvent({ type: 'completed', status: 'interrupted', answerText: '' });
      program?.interrupted?.();
      program?.end();
    },
    listRunningProcesses: () =>
      ws.store
        .listSessions()
        .filter((s) => s.harnessId === id && !closed.has(s.id))
        .map((s) => ({ processId: s.id, activeSessionIds: [s.id] })) as never,
    // Only Claude Code can end single subagents.
    ...(id === 'claude' && {
      async stopSubagents(chat: string, ids: string[]) {
        for (const program of programs.values())
          if (program.ctx.sessionId === chat) program.ended?.(ids);
        return true;
      },
    }),
    closeProcess: async (chat: string) => void closed.add(chat),
  });
}

async function setUp(): Promise<void> {
  ws = createTestWorkspace();
  programs.clear();
  closed = new Set();
  heldSave = null;
  project = await ws.store.createNewProject('demo');
  sm = createTestSessionManager(ws, {
    claude: connector('claude'),
    codex: connector('codex'),
    pi: connector('pi'),
  });
  await sm.refreshHarnessStatuses(false);
  const finish = sm.changes.finishTurn.bind(sm.changes);
  sm.changes.finishTurn = async (turnId) => {
    if (heldSave?.turnId === turnId) await heldSave.gate;
    return finish(turnId);
  };
}

async function tidyUp(): Promise<void> {
  await sm.stopAllRunningWork();
  await waitFor(() => sm.activeTurns.size === 0, 'everything to stop');
  await sm.helperChats.door.close();
  ws.cleanup();
}

/** The same numbers for the same seed, so an order that failed can be run again. */
function dice(seed: number): (below: number) => number {
  let a = seed * 0x9e3779b1;
  return (below) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % below;
  };
}

const running = (chat: string) => {
  const active = sm.activeTurns.get(chat);
  return active && !active.completed ? programs.get(active.turnId) : undefined;
};

/** `begin`: the steps it always begins with, before the random ones. */
async function tryOrder(seed: number, begin: readonly string[] = []): Promise<void> {
  const roll = dice(seed);
  const agent = (['claude', 'pi'] as const)[seed % 2];
  // Half of the chats that ask read the answer as soon as it is there; the others only see how the helper is.
  const reads = seed % 4 < 2;
  const start = { projectId: project.id, harnessId: 'codex' as const, text: 'boss' };
  const { session: boss } = await sm.createSessionAndSend(start);
  await waitFor(() => Boolean(running(boss.id)), 'the boss');
  const door: AgentDoorPass = await running(boss.id)!.ctx.openAgentDoor!(0);
  const helper = helperName(await callTool(door, 'ask_agent', { agent, task: 'job' }))!;
  await waitFor(() => Boolean(running(helper)), 'the helper');
  const program = running(helper)!;
  const { turnId } = program.ctx;

  // The truth, which only the program knows.
  let replying = true;
  const children = new Set<string>();
  let stopped = false;
  let release: (() => void) | null = null;
  const done: string[] = [];
  // Stop on a running reply: Claude Code ends its subagents with it, Pi doesn't.
  program.interrupted = () => {
    replying = false;
    if (agent === 'claude') children.clear();
  };
  program.ended = (ids) => ids.forEach((id) => children.delete(id));
  /** The owner's own reply in the helper chat, while it runs. */
  let own: { ctx: SendTurnContext; end: () => void } | undefined;
  let crashed = false;
  let bossHeld = false;
  /** The boss's reply ends; Sink may wake it at once. */
  const endBoss = async (refused = false) => {
    const now = running(boss.id)!;
    if (refused) {
      const rateLimit = { message: 'Limit', limitName: 'week', resetsAt: null };
      now.ctx.onEvent({ type: 'rate_limit', rateLimit } as never);
      now.ctx.onEvent({ type: 'completed', status: 'rate_limited' } as never);
    } else now.ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'later' });
    now.end();
    await waitFor(
      () => sm.activeTurns.get(boss.id)?.turnId !== now.ctx.turnId,
      'the reply of the boss to end',
    );
  };
  /** How often Sink told the boss how this helper ended, or what it asks. */
  const wakes = (what: 'end' | 'question') =>
    ws.store
      .getSessionTurns(boss.id)
      .filter((t) => t.userMessage.helperAnswers?.some((a) => !a.question === (what === 'end')))
      .length;
  const allWakes = () => wakes('end') + wakes('question');
  /** The question the helper's model waits for an answer to, and how many it asked. */
  let asking: string | null = null;
  let asked = 0;
  let toldBefore = 0;
  /** How often it had been told an end when the helper last went on: what comes after that is told again. */
  let endsBefore = 0;
  const askedOne = () => sm.listPendingApprovals().some((a) => a.id === asking);
  let heard = false;
  let wakesAtStop = 0;
  const works = () => (replying || children.size > 0) && !closed.has(helper) && !stopped;

  const say = (event: Parameters<SendTurnContext['onEvent']>[0]) => program.ctx.onEvent(event);
  const child = (id: string, active: boolean) => {
    if (active) children.add(id);
    else children.delete(id);
    say({ type: 'agent_activity', active, agent: { id, name: id, startedAt: '2026-01-01' } });
  };
  const steps: Record<string, { can: () => boolean; go: () => unknown }> = {
    ...Object.fromEntries(
      ['a', 'b'].flatMap((id) => [
        [`${id} starts`, { can: () => !children.has(id) && !crashed, go: () => child(id, true) }],
        [`${id} ends`, { can: () => children.has(id), go: () => child(id, false) }],
      ]),
    ),
    answers: {
      can: () => replying,
      go: () => {
        replying = false;
        say({ type: 'completed', status: 'completed', answerText: 'words' });
        program.end();
      },
    },
    'its model asks something': {
      can: () => replying && !askedOne() && Boolean(running(helper)) && !own,
      go: () => {
        toldBefore = wakes('question');
        asking = `q-${seed}-${++asked}`;
        void program.ctx.requestApproval({
          id: asking,
          kind: 'user_input',
          title: 'Which one?',
          options: [{ id: 'a', label: 'A', style: 'harness', role: 'custom' }],
          agentQuestions: [
            { id: 'q0', label: 'Which one?', kind: 'single', options: [{ id: 'a', label: 'A' }] },
          ],
        });
      },
    },
    'the owner answers it': {
      can: () => askedOne(),
      go: () => assert.ok(sm.resolveApproval(asking!, { optionId: 'a' }, 'owner').ok),
    },
    'the boss answers it': {
      can: () => askedOne() && Boolean(running(boss.id)),
      go: async () => {
        const answer = await callTool(door, 'answer_helper', { helper, answers: ['a'] });
        assert.equal(answer.isError, false, answer.text);
        assert.equal(askedOne(), false);
      },
    },
    'goes on': {
      // While the owner's own reply runs, the harness would go on in that one.
      can: () => !replying && !own && !crashed,
      go: () => {
        replying = true;
        endsBefore = wakes('end');
        heard = false;
        say({ type: 'turn_resumed' });
      },
    },
    'the save takes long': {
      can: () => replying && !heldSave,
      go: () => {
        heldSave = { turnId, gate: new Promise((resolve) => (release = resolve)) };
      },
    },
    'the save ends': {
      can: () => Boolean(release),
      go: () => {
        release!();
        release = null;
      },
    },
    'the boss begins its next reply': {
      can: () => !stopped,
      go: async () => {
        if (running(boss.id)) await endBoss();
        // Sink may have woken it already.
        if (!sm.activeTurns.has(boss.id)) {
          bossHeld = false;
          sm.limitHolds.forget(boss.id);
          await sm.sendTurn(boss.id, { text: 'next', mode: 'send' });
        }
        await waitFor(() => Boolean(running(boss.id)), 'the next reply of the boss');
      },
    },
    'the boss stops working': {
      can: () => !stopped && Boolean(running(boss.id)),
      go: () => endBoss(),
    },
    'a limit refuses the boss': {
      can: () => !stopped && Boolean(running(boss.id)),
      go: () => {
        bossHeld = true;
        return endBoss(true);
      },
    },
    'the limit ends': {
      can: () => bossHeld,
      go: () => {
        bossHeld = false;
        sm.limitHolds.forget(boss.id);
        refreshLimitHolds(sm, { sessionId: boss.id });
      },
    },
    'the owner writes': {
      can: () => !own && !crashed && !closed.has(helper) && !sm.activeTurns.has(helper),
      go: async () => {
        await sm.sendTurn(helper, { text: 'mine', mode: 'send' });
        await waitFor(() => Boolean(running(helper)), "the owner's own reply");
        own = running(helper);
      },
    },
    'the owner is answered': {
      can: () => Boolean(own),
      go: async () => {
        const { ctx, end } = own!;
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'yours' });
        end();
        await waitFor(() => !sm.activeTurns.has(helper), "the end of the owner's own reply");
        own = undefined;
        const turn = ws.store.getSessionTurns(helper).find((t) => t.id === ctx.turnId)!;
        assert.deepEqual([turn.status, turn.answerText], ['completed', 'yours']);
      },
    },
    'the program crashes': {
      can: () => !own && !crashed && !closed.has(helper) && (replying || children.size > 0),
      go: () => {
        crashed = true;
        // As Pi and Claude Code: a reply always ends with `completed`, also one it went on with.
        if (replying) {
          say({ type: 'error', message: 'crashed', fatal: true });
          say({ type: 'completed', status: 'failed', answerText: '' });
        }
        for (const id of [...children]) {
          children.delete(id);
          const agent = { id, name: id, startedAt: '2026-01-01' };
          say({ type: 'agent_activity', active: false, programEnded: true, agent });
        }
        replying = false;
        program.end();
      },
    },
    Stop: {
      can: () => !stopped,
      go: async () => {
        const stopping = sm.interruptSession(boss.id);
        stopped = true;
        wakesAtStop = allWakes();
        release?.();
        release = null;
        await stopping;
      },
    },
  };

  let early = false;
  let wokenEarly = false;
  const check = async () => {
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
    const where = `order ${seed}, ${agent}: ${done.join(', ')}`;
    assert.equal(early, false, `told as finished too early, ${where}`);
    assert.equal(wokenEarly, false, `woken too early, ${where}`);
    const { text } = await callTool(door, 'check_helper', reads ? { helper } : {})
      // The list says it in fewer words.
      .then((a) => (reads ? a : { text: a.text.replace(/^.*?: \w+, (.*), ".*"$/, 'state: $1') }))
      .then((a) => ({ text: a.text.replace('state: working', 'state: still working') }))
      .catch(() => ({ text: '' }));
    if (stopped) assert.equal(allWakes(), wakesAtStop, `not woken after Stop, ${where}`);
    else {
      const over = /state: (done|failed|cut off)/.test(text);
      if (askedOne()) assert.match(text, /asks you|your answer/, `it asks, ${where}`);
      assert.ok(wakes('question') <= asked, `one wake for a question, ${where}`);
      assert.ok(wakes('end') - endsBefore <= 1, `woken once at most for an end, ${where}`);
      // It read the answer itself before it stopped working, so there is nothing to tell.
      if (reads && over && wakes('end') === endsBefore) heard = true;
      if (heard) assert.equal(wakes('end'), endsBefore, `not told twice, ${where}`);
      else if (over && !bossHeld)
        // Idle with an answer nobody gave it: that is what must never last.
        await waitFor(
          () => wakes('end') > endsBefore || sm.activeTurns.has(boss.id),
          `a wake, ${where}`,
        );
      if (askedOne() && !reads && !bossHeld)
        await waitFor(
          () => sm.activeTurns.has(boss.id) || wakes('question') > toldBefore,
          `a wake for the question, ${where}`,
        );
      if (bossHeld) assert.equal(sm.activeTurns.has(boss.id), false, `the limit holds, ${where}`);
    }
    const onDisk = new SinkStore(ws.config).getSessionTurns(helper).find((t) => t.id === turnId)!;
    if (stopped) {
      if (own) assert.equal(running(helper), own, `the owner's own reply goes on, ${where}`);
      else await waitFor(() => !sm.activeTurns.has(helper), `an end after Stop, ${where}`);
      assert.equal(sm.background.has(turnId), false, `nothing works after Stop, ${where}`);
      assert.equal(ws.store.getSession(helper)!.signs.agentsWorking, false, where);
      // The program may go on only when it had nothing left to do; hearing of more ends it.
      if (!own && (children.size || replying))
        assert.ok(closed.has(helper), `the program ended, ${where}`);
      return;
    }
    if (crashed && !release) assert.doesNotMatch(text, /state: done/, `not done, ${where}`);
    if (!works()) return;
    if (!askedOne()) assert.match(text, /still working/, `the boss hears that it works, ${where}`);
    assert.equal(onDisk.status, 'interrupted', `a restart cuts it off, ${where}`);
  };

  // What is told as finished, at the moment it is told.
  const broadcast = sm.broadcast.bind(sm);
  sm.broadcast = (event: ServerEvent) => {
    if (event.type === 'turn_started' && event.turn.userMessage.helperAnswers)
      wokenEarly ||=
        stopped ||
        (event.turn.userMessage.helperAnswers.some((a) => a.question) ? !askedOne() : works());
    if (event.type === 'turn_completed' && event.turn.id === turnId && !stopped)
      if (event.turn.status === 'completed' && !event.turn.waitsForAgents) early ||= works();
    broadcast(event);
  };
  try {
    for (const name of begin) {
      done.push(name);
      await steps[name].go();
      await check();
    }
    for (let i = 0; i < 10; i++) {
      const can = Object.entries(steps).filter(
        ([name, s]) => s.can() && (i > 2 || name !== 'Stop'),
      );
      if (!can.length) break; // stopped, and the program is gone
      const [name, step] = can[roll(can.length)];
      done.push(name);
      await step.go();
      await check();
    }
  } finally {
    sm.broadcast = broadcast;
    release?.();
    heldSave = null;
    door.revoke();
  }
  await sm.deleteSession(helper);
  await sm.deleteSession(boss.id);
}

async function tryOrders(from: number, howMany: number, begin?: readonly string[]): Promise<void> {
  const failed: string[] = [];
  for (let seed = from; seed < from + howMany; seed++)
    await tryOrder(seed, begin).catch((err: Error) => failed.push(err.message.split('\n')[0]));
  assert.deepEqual(failed, []);
}

/**
 * The orders take a while, so three test files share them (helper-orders*.test.ts): files run side by side, and each
 * stays far from the time limit of a test file. Together they try all of them.
 */
export function backgroundOrders(part: 'first half' | 'second half' | 'goes on by itself'): void {
  const half = Math.ceil(ORDERS / 2);
  describe(`background work in every order, ${part}`, () => {
    beforeEach(setUp);
    afterEach(tidyUp);
    // Among all orders this beginning is rare, and it once hid that nobody heard what came next.
    if (part === 'goes on by itself')
      it('also after a helper that was done, and told as done, goes on by itself', () =>
        tryOrders(FIRST, Math.ceil(ORDERS / 3), ['answers', 'the boss stops working', 'goes on']));
    else
      it('Sink never says less than what the program does, and Stop ends it all', () =>
        part === 'first half' ? tryOrders(FIRST, half) : tryOrders(FIRST + half, ORDERS - half));
  });
}
