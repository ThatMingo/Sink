import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  showPanelInFloating,
  computeLayoutInvariants,
  createDefaultLayoutState,
  PANEL_REGISTRY,
  type ApprovalRequest,
  type Project,
  type Session,
  type StepItem,
  type Turn,
} from '@sink/shared';
import { buildActivity, currentAction, formatClock, newestFilesFirst } from '../src/lib/activity';
import {
  checklistFromMarkdown,
  currentPlan,
  currentPlanState,
  planProgress,
} from '../src/lib/plan';

const signs = {
  approval: false,
  approvalCount: 0,
  working: false,
  workingOutside: false,
  failed: false,
  newMessages: false,
  readOnly: false,
};
const session = (id: string, patch: Partial<Session> = {}): Session =>
  ({
    id,
    projectId: 'p1',
    harnessId: 'pi',
    title: id,
    signs: { ...signs },
    activeTurnId: null,
    ...patch,
  }) as Session;
const turn = (id: string, patch: Partial<Turn> = {}): Turn =>
  ({
    id,
    startedAt: '2026-01-01T00:00:00Z',
    workItems: [],
    answerText: '',
    status: 'running',
    ...patch,
  }) as Turn;
const step = (patch: Partial<StepItem>) => ({
  id: 'w',
  type: 'step' as const,
  step: { id: 's', kind: 'command', verb: '', status: 'running', ...patch } as StepItem,
});
const projects = [
  { id: 'p1', name: 'One' },
  { id: 'p2', name: 'Two' },
] as Project[];

describe('Step 4: Agent Activity', () => {
  it('puts the file changed last first, however the harness names it', () => {
    const file = (path: string) => ({
      path,
      status: 'modified' as const,
      additions: 1,
      deletions: 0,
    });
    const done = { kind: 'edit' as const, status: 'completed' as const };
    const names = (workItems: Turn['workItems'], paths: string[]) =>
      newestFilesFirst(turn('t', { workItems, filesChanged: paths.map(file) })).map((f) => f.path);
    const all = ['a.ts', 'b.ts', 'src/a.ts', 'c.ts'];
    // No step names them: the order the turn first touched them, turned round.
    assert.deepEqual(names([], all), ['c.ts', 'src/a.ts', 'b.ts', 'a.ts']);
    assert.deepEqual(
      names(
        [
          step({ ...done, target: 'c.ts' }),
          step({ ...done, target: 'src/a.ts', input: { file_path: '/work/p/src/a.ts' } }),
          step({ ...done, diff: { path: 'b.ts' } as StepItem['diff'] }),
          // Neither of these changed a file.
          step({ kind: 'read', status: 'completed', target: 'c.ts' }),
          step({ kind: 'edit', status: 'running', target: 'c.ts' }),
          step({ ...done, status: 'failed', target: 'c.ts' }),
        ],
        all,
      ),
      ['b.ts', 'src/a.ts', 'c.ts', 'a.ts'],
    );
    assert.deepEqual(newestFilesFirst(undefined), []);
  });

  it('lists waiting and working sessions of every project, and those working outside Sink', () => {
    const files = [{ path: 'a.ts', status: 'modified' as const, additions: 1, deletions: 2 }];
    const { waiting, working } = buildActivity(
      [
        session('idle'),
        session('w2', { activeTurnId: 't2', projectId: 'p2', customLabel: 'Named' }),
        session('w1', { activeTurnId: 't1' }),
        session('ask', { activeTurnId: 't3' }),
        session('out', { signs: { ...signs, workingOutside: true } }),
      ],
      projects,
      [
        { id: 'a2', sessionId: 'ask', status: 'pending', createdAt: '2', title: 'Later' },
        {
          id: 'a1',
          sessionId: 'ask',
          status: 'pending',
          createdAt: '1',
          title: 'Run',
          command: 'npm test',
        },
        { id: 'a0', sessionId: 'w1', status: 'resolved', createdAt: '0', title: 'Old' },
      ] as ApprovalRequest[],
      {
        w1: [
          turn('t0', { startedAt: '2025-01-01T00:00:00Z' }),
          turn('t1', { filesChanged: files }),
        ],
        w2: [
          turn('t2', {
            startedAt: '2026-01-01T00:01:00Z',
            workItems: [step({ target: 'npm run build' })],
          }),
        ],
        ask: [turn('t3')],
      },
    );
    assert.deepEqual(
      waiting.map((e) => [e.session.id, e.verb, e.object, e.state]),
      [['ask', 'Waiting for approval', 'npm test', 'waiting']],
    );
    assert.deepEqual(
      working.map((e) => [e.session.id, e.projectName, e.title, e.state, e.verb, e.object]),
      [
        ['w1', 'One', 'w1', 'working', 'Working', ''],
        ['w2', 'Two', 'Named', 'working', 'Running', 'npm run build'],
        ['out', 'One', 'out', 'outside', '', ''],
      ],
    );
    assert.deepEqual(working[0].files, files);
    assert.equal(working[2].startedAt, null);
  });

  it('HARNESSES.md Agents: reports working subagents alongside their parent session', () => {
    const running = turn('t1', {
      workItems: [
        step({ kind: 'command', target: 'npm test' }),
        step({
          id: 'a',
          kind: 'read',
          subagentId: 'a',
          subagentName: 'Scout',
          target: 'src/index.ts',
        }),
        step({
          id: 'b',
          kind: 'subagent',
          subagentId: 'b',
          subagentName: 'Reviewer',
          target: 'Review output',
        }),
        step({
          id: 'done',
          kind: 'subagent',
          subagentId: 'done',
          subagentName: 'Finished',
          status: 'completed',
        }),
      ],
    });
    const { working } = buildActivity([session('parent', { activeTurnId: 't1' })], projects, [], {
      parent: [running],
    });
    assert.equal(working[0].object, 'npm test');
    assert.deepEqual(
      working.slice(1).map((entry) => [entry.title, entry.object, entry.session.id]),
      [
        ['Scout', 'src/index.ts', 'parent'],
        ['Reviewer', 'Review output', 'parent'],
      ],
    );
  });

  it('HARNESSES.md Agents: a reported background subagent keeps its parent session reachable after the main run settles', () => {
    const finished = turn('t1', {
      status: 'completed',
      agents: [
        {
          id: 'bg',
          name: 'Background scout',
          startedAt: '2026-01-01T00:00:00Z',
          action: 'Reading the project',
        },
      ],
    });
    const { working } = buildActivity([session('parent')], projects, [], { parent: [finished] });
    assert.deepEqual(
      working.map((entry) => [entry.title, entry.verb, entry.object, entry.session.id]),
      [['Background scout', 'Reading', 'the project', 'parent']],
    );
  });

  it('says what the agent does from what the harness reported, and the time of the turn', () => {
    assert.deepEqual(currentAction(undefined), { verb: 'Working', object: '' });
    assert.deepEqual(
      currentAction(turn('t', { workItems: [step({ kind: 'edit', target: 'a.ts' })] })),
      { verb: 'Editing', object: 'a.ts' },
    );
    assert.equal(
      currentAction(
        turn('t', {
          workItems: [{ id: 'x', type: 'thinking', text: '', streaming: true } as never],
        }),
      ).verb,
      'Thinking',
    );
    assert.equal(currentAction(turn('t', { answerText: 'So' })).verb, 'Writing');
    assert.equal(formatClock(38_400), '0:38');
    assert.equal(formatClock(725_000), '12:05');
    assert.equal(formatClock(3_723_000), '1:02:03');
  });
});

describe('Step 4: Plan', () => {
  const plan = (...statuses: string[]) =>
    ({
      items: statuses.map((status, i) => ({ text: String(i), status })),
      updatedAt: '',
    }) as Turn['plan'];
  it('shows the newest plan and how much of it is done', () => {
    assert.equal(currentPlan([turn('a')]), null);
    assert.equal(
      currentPlan([turn('a', { plan: plan('pending') }), turn('b', { plan: plan() })]),
      null,
    );
    const items = currentPlan([
      turn('a', { plan: plan('completed', 'in_progress', 'cancelled', 'pending') }),
      turn('b'),
    ])!;
    assert.deepEqual(planProgress(items), { done: 1, total: 3 });
  });
  it('shows a written plan as a checklist of its steps, never as a document', () => {
    const written = {
      items: [],
      text: '# Fix nav\n\nWhy it breaks.\n\n## Steps\n\n1. Find why the **menu** covers the logo.\n2. Stack `nav` under the logo\n   - sub point\n\n```sh\n1. not a step\n```\n',
      updatedAt: '',
    };
    assert.deepEqual(currentPlanState([turn('a', { plan: written })])?.items, [
      { text: 'Find why the menu covers the logo.', status: 'pending' },
      { text: 'Stack nav under the logo', status: 'pending' },
    ]);
    // A to-do list wins over the written plan.
    assert.equal(
      currentPlanState([
        turn('a', { plan: { ...written, items: [{ text: 'x', status: 'completed' }] } }),
      ])?.items[0].text,
      'x',
    );
    assert.deepEqual(checklistFromMarkdown('- [x] One\n- [ ] Two\n- [~] Three\n1. not this'), [
      { text: 'One', status: 'completed' },
      { text: 'Two', status: 'pending' },
      { text: 'Three', status: 'in_progress' },
    ]);
    assert.deepEqual(
      checklistFromMarkdown('Intro\n\n- a\n- b').map((i) => i.text),
      ['a', 'b'],
    );
    assert.deepEqual(
      checklistFromMarkdown('## Look\ntext\n## Fix\nmore').map((i) => i.text),
      ['Look', 'Fix'],
    );
    assert.deepEqual(
      checklistFromMarkdown('# Plan\n\nDo the thing.\n\nThen test it.').map((i) => i.text),
      ['Do the thing.', 'Then test it.'],
    );
    assert.equal(
      currentPlanState([turn('a', { plan: { items: [], text: '  ', updatedAt: '' } })]),
      null,
    );
  });
});

describe('Step 4: Panels in the layout', () => {
  it('can be added, and Changed Files takes the list out of the replies while its place is shown', () => {
    for (const id of ['plan', 'agent-activity', 'changed-files'] as const) {
      assert.equal(PANEL_REGISTRY[id].available, true);
    }
    const before = createDefaultLayoutState();
    assert.equal(computeLayoutInvariants(before, null, new Set()).hideFilesChangedInChat, false);
    const after = showPanelInFloating(before, 'changed-files', 'new');
    assert.equal(computeLayoutInvariants(after, null, new Set()).hideFilesChangedInChat, true);
  });
});
