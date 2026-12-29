import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  ApprovalRequest,
  Project,
  Session,
  StepItem,
  Turn,
  WorkBlockItem,
} from '@sink/shared';
import { buildActivity } from '../src/lib/activity';
import { subagentModelLabel, subagentView } from '../src/lib/subagent-page';

const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const of = { parentToolUseId: 'call-1', subagentId: 'call-1', subagentName: 'Explore' };
const step = (more: Partial<StepItem>): WorkBlockItem => {
  const s: StepItem = {
    id: 'x',
    turnId: 't',
    sessionId: 's',
    kind: 'read',
    verb: 'Read',
    target: 'a.ts',
    status: 'completed',
    startedAt: at(2),
    completedAt: at(3),
    ...more,
  };
  return { id: `w-${s.id}`, type: 'step', step: s };
};
const start = (more: Partial<StepItem> = {}) =>
  step({
    id: 'agent',
    toolCallId: 'call-1',
    kind: 'subagent',
    verb: 'Subagent',
    target: 'Look around',
    startedAt: at(1),
    completedAt: at(9),
    input: { prompt: 'Look at all files.' },
    output: 'Two files.\nagentId: 1',
    ...more,
  });
const says = (id: string, text: string, s = 4): WorkBlockItem => ({
  id,
  type: 'subagent_prose',
  text,
  createdAt: at(s),
  ...of,
});
const thinks = (id: string, text: string): WorkBlockItem => ({
  id,
  type: 'thinking',
  text,
  streaming: false,
  startedAt: at(2),
  completedAt: at(2),
  ...of,
});
const turn = (workItems: WorkBlockItem[], more: Partial<Turn> = {}): Turn =>
  ({
    id: 't',
    sessionId: 's',
    harnessId: 'claude',
    status: 'completed',
    startedAt: at(0),
    completedAt: at(20),
    userMessage: { text: 'hi', attachments: [] },
    preWorkText: 'main text',
    answerText: 'main answer',
    workItems,
    ...more,
  }) as unknown as Turn;
const kinds = (t: Turn) => t.workItems.map((i) => (i.type === 'step' ? i.step.id : i.id));

describe("a subagent's page", () => {
  it('is its own conversation, with nothing of the main agent', () => {
    const view = subagentView(
      [
        turn([
          step({ id: 'mine' }),
          start(),
          thinks('t1', 'First the names.'),
          thinks('t2', ' '),
          step({ id: 'r1', ...of }),
          says('p1', 'Now the second.'),
          step({ id: 'other', parentToolUseId: 'call-2' }),
          step({ id: 'r2', ...of }),
          says('p2', 'Two files.', 8),
          { id: 'mp', type: 'prose', text: 'main goes on', createdAt: at(5) },
        ]),
      ],
      'agent',
    )!;
    assert.deepEqual(
      [view.name, view.title, view.task, view.working],
      ['Explore', 'Look around', 'Look at all files.', false],
    );
    assert.deepEqual(kinds(view.turn), ['t1', 'r1', 'p1', 'r2']);
    // Its messages stand in the open like any agent's, the last one as its answer and not again as its report.
    assert.equal(view.turn.workItems[2].type, 'prose');
    assert.deepEqual([view.turn.preWorkText, view.turn.answerText], ['', 'Two files.']);
    assert.equal(view.turn.durationMs, 8000);
  });

  it('is found by the id the harness gave the call too, as an Agent Activity card has it', () => {
    const turns = [turn([]), turn([start(), step({ id: 'r1', ...of })])];
    assert.ok(subagentView(turns, 'call-1'));
    assert.equal(subagentView(turns, 'gone'), null);
    assert.equal(subagentView([turn([start()])], 'agent'), null, 'nothing it did is known');
  });

  it('shows the report when no message ends its work, but not "launched" of a background one', () => {
    const report = (more: Partial<StepItem>) =>
      subagentView([turn([start(more), step({ id: 'r1', ...of })])], 'agent')!.turn.answerText;
    assert.equal(report({ output: 'The report.' }), 'The report.');
    assert.equal(report({ output: 'Async agent launched.', completedAt: at(1) }), '');
  });

  it('works while its step, its own work or the harness says so', () => {
    const working = (items: WorkBlockItem[], more: Partial<Turn> = {}) =>
      subagentView([turn(items, more)], 'agent')!.working;
    const done = step({ id: 'r1', ...of });
    assert.equal(working([start({ status: 'running', completedAt: null }), done]), true);
    assert.equal(working([start(), step({ id: 'r1', status: 'running', ...of })]), true);
    const agents = [{ id: 'bg', name: 'Explore', startedAt: at(1), toolUseId: 'call-1' }];
    assert.equal(working([start(), done], { agents }), true);
    assert.equal(working([start(), done]), false);
  });

  it('opens from its card in Agent Activity by the step that started it', () => {
    const session = {
      id: 's',
      projectId: 'p',
      harnessId: 'claude',
      title: 'chat',
      activeTurnId: 't',
      signs: { working: true },
    } as unknown as Session;
    const cards = (t: Turn) =>
      buildActivity([session], [] as Project[], [] as ApprovalRequest[], { s: [t] }).working.map(
        (e) => e.stepId,
      );
    const running = step({ id: 'r1', status: 'running', ...of });
    assert.deepEqual(cards(turn([start(), running])), [undefined, 'call-1']);
    const agents = [{ id: 'bg', name: 'Explore', startedAt: at(1), toolUseId: 'call-1' }];
    assert.deepEqual(cards(turn([start()], { agents })), [undefined, 'call-1']);
  });

  it('says which model it runs on, with the provider: on its page and its card', () => {
    const model = 'sink-lite/pc/qwen';
    const session = {
      id: 's',
      projectId: 'p',
      harnessId: 'claude',
      title: 'chat',
      activeTurnId: 't2',
      signs: { working: true },
    } as unknown as Session;
    const agents = [{ id: 'bg', name: 'Explore', startedAt: at(1), toolUseId: 'call-1' }];
    const first = turn([start({ subagentModel: model }), step({ id: 'r1', ...of })], { agents });
    assert.equal(subagentView([first], 'agent')!.model, model);
    assert.equal(subagentView([turn([start(), step({ id: 'r1', ...of })])], 'agent')!.model, null);
    // Also when the agent already writes a later reply.
    const later = turn([], { id: 't2' });
    const cards = buildActivity([session], [], [], { s: [first, later] }).working;
    assert.deepEqual(
      cards.map((c) => c.model),
      [undefined, model],
    );
    assert.equal(subagentModelLabel(model, [{ id: 'lite', name: 'LiteLLM' }]), 'pc/qwen · LiteLLM');
    assert.equal(subagentModelLabel('sink-signin/opus', []), 'opus · own sign-in');
    assert.equal(subagentModelLabel(null, []), null);
  });

  it("a chat's own card has the model of its reply, and a subagent's never borrows it", () => {
    const session = {
      id: 's',
      projectId: 'p',
      harnessId: 'claude',
      title: 'chat',
      model: 'sink-lite/chosen',
      activeTurnId: 't1',
      signs: { working: true },
    } as unknown as Session;
    const agents = [{ id: 'bg', name: 'Explore', startedAt: at(1), toolUseId: 'call-1' }];
    const models = (t: Turn, approvals: ApprovalRequest[] = []) => {
      const { waiting, working } = buildActivity([session], [], approvals, { s: [t] });
      return [...waiting, ...working].map((e) => e.model);
    };
    const running = turn([start()], { id: 't1', agents, modelUsed: 'sink-lite/used' });
    assert.deepEqual(models(running), ['sink-lite/used', undefined]);
    assert.deepEqual(models(turn([], { id: 't1', modelUsed: null })), ['sink-lite/chosen']);
    const approval = { id: 'a', sessionId: 's', status: 'pending', title: 'Run' };
    assert.deepEqual(models(turn([], { id: 't1' }), [approval as ApprovalRequest]), [
      'sink-lite/chosen',
    ]);
  });
});
