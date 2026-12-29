import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  claudePlanState,
  createClaudePlanTracker,
  trackClaudePlanInput,
  trackClaudePlanResult,
} from '../src/connectors/claude-utils.js';

describe('Claude Code plan for the Plan Panel', () => {
  it('shows the plan written in plan mode, from the plan file and from ExitPlanMode', () => {
    const t = createClaudePlanTracker();
    assert.equal(
      trackClaudePlanInput(
        t,
        'Write',
        { file_path: '/home/u/.claude/plans/a-b.md', content: '# Plan\n1. x' },
        'w1',
      ),
      true,
    );
    assert.equal(claudePlanState(t).text, '# Plan\n1. x');
    assert.equal(
      trackClaudePlanInput(t, 'Write', { file_path: '/p/src/app.ts', content: 'code' }, 'w2'),
      false,
    );
    assert.equal(trackClaudePlanInput(t, 'ExitPlanMode', { plan: '# Final plan' }, 'e1'), true);
    assert.equal(claudePlanState(t).text, '# Final plan');
    assert.deepEqual(claudePlanState(t).items, []);
  });

  it('follows the Task tools: created tasks get their ids from the result, updates change them', () => {
    const t = createClaudePlanTracker();
    assert.equal(
      trackClaudePlanInput(t, 'TaskCreate', { subject: 'Fix nav', description: 'd' }, 'c1'),
      false,
    );
    assert.equal(
      trackClaudePlanInput(t, 'TaskCreate', { subject: 'Run build', description: 'd' }, 'c2'),
      false,
    );
    assert.equal(
      trackClaudePlanResult(t, 'c1', { task: { id: '1', subject: 'Fix nav' } }, '', false),
      true,
    );
    assert.equal(
      trackClaudePlanResult(t, 'c2', undefined, 'Task #2 created successfully: Run build', false),
      true,
    );
    assert.equal(
      trackClaudePlanInput(t, 'TaskUpdate', { taskId: '1', status: 'completed' }, 'u1'),
      true,
    );
    assert.equal(
      trackClaudePlanInput(t, 'TaskUpdate', { taskId: '2', status: 'in_progress' }, 'u2'),
      true,
    );
    assert.deepEqual(
      claudePlanState(t).items.map((i) => [i.text, i.status]),
      [
        ['Fix nav', 'completed'],
        ['Run build', 'in_progress'],
      ],
    );
    assert.equal(
      trackClaudePlanInput(t, 'TaskUpdate', { taskId: '1', status: 'deleted' }, 'u3'),
      true,
    );
    assert.deepEqual(
      claudePlanState(t).items.map((i) => i.text),
      ['Run build'],
    );
    assert.equal(
      trackClaudePlanInput(t, 'TaskUpdate', { taskId: '9', status: 'completed' }, 'u4'),
      false,
    );
  });

  it('keeps TodoWrite lists, and shows whichever list Claude Code used last', () => {
    const t = createClaudePlanTracker();
    trackClaudePlanInput(
      t,
      'TodoWrite',
      { todos: [{ content: 'A', status: 'pending', activeForm: 'a' }] },
      't1',
    );
    assert.deepEqual(
      claudePlanState(t).items.map((i) => i.text),
      ['A'],
    );
    trackClaudePlanInput(t, 'TaskCreate', { subject: 'B', description: '' }, 'c1');
    trackClaudePlanResult(t, 'c1', { task: { id: '1' } }, '', false);
    assert.deepEqual(
      claudePlanState(t).items.map((i) => i.text),
      ['B'],
    );
    assert.equal(trackClaudePlanResult(t, 'nope', undefined, '', false), false);
  });
});
