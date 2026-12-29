import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { modelProviderLabel, type Turn, type WorkBlockItem } from '@sink/shared';
import {
  partTurns,
  splitAtMessages,
  steersAfterMessage,
  turnEndLine,
} from '../src/lib/reply-parts.ts';

const at = (s: number) => new Date(Date.UTC(2026, 11, 8, 20, 0, s)).toISOString();
const step = (id: string, s: number, parent: string | null = null): WorkBlockItem => ({
  id: `item-${id}`,
  type: 'step',
  step: {
    id,
    toolCallId: id,
    sessionId: 's',
    turnId: 't',
    kind: 'read',
    verb: 'Read',
    target: id,
    status: 'completed',
    startedAt: at(s),
    parentToolUseId: parent,
  },
});
const turn = (workItems: WorkBlockItem[], patch: Partial<Turn> = {}): Turn => ({
  id: 't',
  sessionId: 's',
  harnessId: 'claude',
  userMessage: { id: 'u', text: 'go', attachments: [], createdAt: at(0) },
  status: 'completed',
  startedAt: at(0),
  completedAt: at(60),
  durationMs: 60_000,
  preWorkText: '',
  workItems,
  answerText: 'Second answer',
  ...patch,
});

const prose = (id: string, s: number, patch: object = {}): WorkBlockItem => ({
  id,
  type: 'prose',
  text: id,
  createdAt: at(s),
  ...patch,
});
const steer = (id: string, s: number, patch: object = {}): WorkBlockItem => ({
  id,
  type: 'steer',
  text: id,
  attachments: [],
  createdAt: at(s),
  ...patch,
});
const done = (id: string, from: number, to: number, parent: string | null = null) => {
  const item = step(id, from, parent);
  if (item.type === 'step') item.step.completedAt = at(to);
  return item;
};
const running = (id: string, from: number) => {
  const item = step(id, from);
  if (item.type === 'step') item.step.status = 'running';
  return item;
};
const shape = (t: Turn) =>
  splitAtMessages(t).map((p) => [p.workItems.map((w) => w.id), p.end?.id ?? null]);

describe('A reply in the order it happened: Work, message, Work, message (issue #155)', () => {
  it('a turn with no message in between is one part', () => {
    const t = turn([done('a', 1, 3), done('b', 4, 9)]);
    assert.deepEqual(shape(t), [[['item-a', 'item-b'], null]]);
    const [only] = partTurns(t, splitAtMessages(t));
    assert.equal(only.status, 'completed');
    assert.equal(
      only.durationMs,
      9_000,
      'the time of the work; the whole turn stands under the reply',
    );
  });

  it('every message of the agent and every steered one stands between two stretches of Work', () => {
    const t = turn([
      step('a', 1),
      prose('found it', 2),
      step('b', 3),
      steer('also the tablet', 4),
      step('c', 5),
      prose('nearly done', 6),
      step('d', 7),
    ]);
    assert.deepEqual(shape(t), [
      [['item-a'], 'found it'],
      [['item-b'], 'also the tablet'],
      [['item-c'], 'nearly done'],
      [['item-d'], null],
    ]);
  });

  it('a notice of the harness is not a message: it stays in the Work', () => {
    const event = { id: 'e', type: 'status', label: 'Note', timestamp: at(2) };
    assert.deepEqual(
      shape(turn([step('a', 1), prose('e', 2, { harnessEvent: event }), step('b', 3)])),
      [[['item-a', 'e', 'item-b'], null]],
    );
  });

  it('a subagent’s text is not a message: it folds under its step, also when it comes later', () => {
    const sub = (id: string, s: number): WorkBlockItem => ({
      id,
      type: 'subagent_prose',
      text: id,
      subagentName: 'Explore',
      parentToolUseId: 'agent-1',
      createdAt: at(s),
    });
    const t = turn([
      step('agent-1', 1),
      sub('early', 2),
      prose('I started a subagent', 3),
      step('sub-2', 21, 'agent-1'),
      sub('report', 22),
      {
        id: 'th',
        type: 'thinking',
        text: 'hm',
        streaming: false,
        startedAt: at(22),
        parentToolUseId: 'agent-1',
      },
      step('main-2', 23),
    ]);
    assert.deepEqual(shape(t), [
      [['item-agent-1', 'early', 'item-sub-2', 'report', 'th'], 'I started a subagent'],
      [['item-main-2'], null],
    ]);
  });

  it('each stretch has its own time, and a reply that ended a run ends its stretch', () => {
    const t = turn([
      done('a', 1, 8),
      prose('r1', 20, { replyEndedAt: at(10) }),
      done('b', 21, 25),
      prose('r2', 40),
      done('c', 41, 44),
    ]);
    const parts = splitAtMessages(t);
    assert.deepEqual(
      partTurns(t, parts).map((p) => p.durationMs),
      [10_000, 5_000, 4_000],
    );
  });

  it('while the turn works, only the newest stretch works, for as long as the agent has been working', () => {
    const t = turn([done('a', 1, 2), prose('m', 3), done('b', 4, 5)], {
      status: 'running',
      completedAt: null,
      answerText: '',
    });
    const [first, last] = partTurns(t, splitAtMessages(t));
    assert.equal(first.status, 'completed');
    assert.equal(last.status, 'running');
    assert.equal(last.startedAt, t.startedAt);
    // The agent writes its next message: the Work before it is done.
    const writing = { ...t, answerText: 'Now' };
    assert.deepEqual(
      partTurns(writing, splitAtMessages(writing)).map((p) => p.status),
      ['completed', 'completed'],
    );
    // It started again by itself after a reply: the time counts from there.
    const again = turn(
      [done('a', 1, 2), prose('m', 30, { replyEndedAt: at(9) }), running('b', 31)],
      {
        status: 'running',
        completedAt: null,
        answerText: '',
      },
    );
    assert.equal(partTurns(again, splitAtMessages(again))[1].startedAt, at(30));
  });

  it('a command that runs on after a steered message still says so', () => {
    const t = turn([running('a', 1), steer('faster', 5)], {
      status: 'running',
      completedAt: null,
      answerText: '',
    });
    assert.equal(partTurns(t, splitAtMessages(t))[0].status, 'running');
  });

  it('a background agent belongs to the Work that started it', () => {
    const agent = { id: 'x', name: 'Explore', startedAt: at(1), toolUseId: 'agent-1' };
    const t = turn([done('agent-1', 1, 1), prose('m', 3), step('b', 4)], {
      status: 'running',
      completedAt: null,
      answerText: '',
      agents: [agent],
    });
    assert.deepEqual(
      partTurns(t, splitAtMessages(t)).map((p) => p.agents?.length),
      [1, 0],
    );
  });

  it('no time where the harness kept none (a saved Codex chat)', () => {
    const t = turn([done('a', 0, 60), prose('m', 0), done('b', 0, 60)]);
    for (const part of partTurns(t, splitAtMessages(t))) {
      assert.equal(part.durationMs, null);
      assert.equal(part.completedAt, null);
    }
  });

  it('a message steered in while the agent wrote stands after that message', () => {
    const t = turn([step('a', 1), steer('wait', 5, { duringMessage: true })], {
      answerText: 'Halfway',
    });
    assert.deepEqual(shape(t), [[['item-a'], null]]);
    assert.deepEqual(
      steersAfterMessage(t).map((s) => s.id),
      ['wait'],
    );
  });
});

describe("Which provider a model comes from (step 10; owner's Mac test: the same model at two providers)", () => {
  const providers = [
    { id: 'a1', name: 'OpenRouter' },
    { id: 'b2', name: 'OpenRouter 2' },
  ];
  it('names the provider, or the own sign-in, next to the model', () => {
    assert.equal(modelProviderLabel('sink-b2/nvidia/nemotron:free', providers), 'OpenRouter 2');
    assert.equal(modelProviderLabel('sink-a1/nvidia/nemotron:free', providers), 'OpenRouter');
    assert.equal(modelProviderLabel('sink-signin/gpt-5', providers), 'own sign-in');
    assert.equal(modelProviderLabel('sink-gone/m', providers), null);
    assert.equal(modelProviderLabel('', providers), null);
  });
  it('the line under a reply ends with the model and its provider', () => {
    assert.equal(
      turnEndLine('14:02', '3s', 'sink-b2/nvidia/nemotron:free', providers),
      '14:02 · 3s · nvidia/nemotron:free · OpenRouter 2',
    );
  });
});
