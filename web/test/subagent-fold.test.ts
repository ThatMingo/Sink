import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { StepItem, WorkBlockItem } from '@sink/shared';

// The test runner compiles JSX with the classic transform, which reads a global React.
(globalThis as { React?: typeof React }).React = React;
const {
  StepRow,
  groupSubagentChildren,
  subagentLiveAction,
  subagentGroupElapsedMs,
  subagentPromptText,
} = await import('../src/components/WorkBlock');

const sub = { parentToolUseId: 'agent-1', subagentId: 'agent-1', subagentName: 'general-purpose' };
const agentStep = {
  id: 'agent-1',
  toolCallId: 'agent-1',
  kind: 'subagent',
  verb: 'Subagent',
  target: 'Read two UI files',
  note: 'general-purpose',
  status: 'completed',
  startedAt: '2026-01-01T00:00:00.000Z',
  completedAt: '2026-01-01T00:00:00.100Z',
  input: {
    description: 'Read two UI files',
    subagent_type: 'general-purpose',
    prompt: 'Read both files and report.',
  },
} as StepItem;
const read = (id: string, at: number, status = 'completed') =>
  ({
    id,
    kind: 'read',
    verb: 'Read',
    target: `${id}.gd`,
    status,
    startedAt: new Date(Date.parse(agentStep.startedAt) + at).toISOString(),
    completedAt:
      status === 'running'
        ? null
        : new Date(Date.parse(agentStep.startedAt) + at + 500).toISOString(),
    ...sub,
  }) as StepItem;
const thought = (id: string, text = '', streaming = false): WorkBlockItem => ({
  id,
  type: 'thinking',
  text,
  streaming,
  startedAt: agentStep.startedAt,
  completedAt: streaming ? null : agentStep.startedAt,
  ...sub,
});
const items: WorkBlockItem[] = [
  { id: 'w-agent', type: 'step', step: agentStep },
  thought('t1'),
  thought('t2'),
  thought('t3'),
  { id: 'w-r1', type: 'step', step: read('r1', 1000) },
  thought('t4'),
  { id: 'w-r2', type: 'step', step: read('r2', 4000) },
  thought('t5', 'Both files connect signals.'),
  {
    id: 'p1',
    type: 'subagent_prose',
    text: 'Four signals in total.',
    createdAt: '2026-01-01T00:00:06.000Z',
    ...sub,
  },
];

describe('Subagent work in the Chat (owner, 2026-12-07)', () => {
  it('keeps the subagent’s work in the order it happened; only thoughts with no text at all are left out', () => {
    const { topLevelItems, nestedByParentId } = groupSubagentChildren(items);
    assert.deepEqual(
      topLevelItems.map((i) => i.id),
      ['w-agent'],
    );
    const nested = nestedByParentId.get('agent-1')!;
    assert.deepEqual(
      nested.ordered.map((e) => (e.kind === 'step' ? e.step.id : e.item.id)),
      ['r1', 'r2', 't5', 'p1'],
    );
  });

  it('the subagent row is folded by default and opens to its own card with the prompt', () => {
    // Without the prose row: Markdown needs a browser DOM (the browser test covers it).
    const nested = groupSubagentChildren(
      items.filter((i) => i.type !== 'subagent_prose'),
    ).nestedByParentId.get('agent-1')!;
    const props = {
      step: agentStep,
      onToggle: () => {},
      nowMs: Date.parse('2026-01-01T00:01:00Z'),
      nested,
    };
    const closed = renderToStaticMarkup(createElement(StepRow, { ...props, isOpen: false }));
    assert.match(closed, /data-subagent-fold="closed"/);
    assert.doesNotMatch(closed, /data-subagent-group/);
    assert.doesNotMatch(closed, /r1\.gd/);
    assert.match(closed, /2 steps/);
    const open = renderToStaticMarkup(createElement(StepRow, { ...props, isOpen: true }));
    assert.match(open, /data-subagent-fold="open"/);
    assert.match(open, /data-subagent-group="agent-1"/);
    assert.match(open, /data-subagent-text="Prompt"/);
    assert.match(open, /r1\.gd[\s\S]*r2\.gd[\s\S]*Both files connect signals\./);
    // The row above names the subagent; rows on the card don't repeat it.
    assert.equal((open.match(/>general-purpose</g) ?? []).length, 0);
    // A subagent's short thought shows its own words, not "Thought for <1s".
    assert.equal((open.match(/Thought for/g) ?? []).length, 0);
    assert.match(open, /data-subagent-thought="t5"/);
  });

  it('a background subagent’s time runs to its last item, not the 0.1s launch', () => {
    const nested = groupSubagentChildren(items).nestedByParentId.get('agent-1')!;
    assert.equal(
      subagentGroupElapsedMs(agentStep, nested, Date.parse('2026-01-01T00:01:00Z')),
      6000,
    );
  });

  it('a folded subagent says what it is doing right now', () => {
    const live = groupSubagentChildren([
      ...items,
      { id: 'w-r3', type: 'step', step: read('r3', 7000, 'running') },
    ]).nestedByParentId.get('agent-1')!;
    assert.equal(subagentLiveAction(live), 'Read r3.gd');
    assert.equal(
      subagentLiveAction(groupSubagentChildren(items).nestedByParentId.get('agent-1')!),
      null,
    );
    const thinking = groupSubagentChildren([
      ...items,
      thought('t6', '', true),
    ]).nestedByParentId.get('agent-1')!;
    assert.equal(subagentLiveAction(thinking), 'Thinking');
  });

  it('back-to-back thoughts merge into one', () => {
    const nested = groupSubagentChildren([
      ...items,
      thought('t7', 'First.'),
      thought('t8', ''),
      thought('t9', 'Second.'),
    ]).nestedByParentId.get('agent-1')!;
    const last = nested.ordered.at(-1)!;
    assert.equal(nested.ordered.length, 5);
    assert.equal(last.kind === 'thinking' ? last.item.text : '', 'First.\n\nSecond.');
    // The original items are untouched.
    assert.equal(items.length, 9);
  });

  it('the prompt is the prompt text, not the whole tool input', () => {
    assert.equal(subagentPromptText(agentStep.input), 'Read both files and report.');
    assert.match(subagentPromptText({ other: 1 }) ?? '', /"other": 1/);
  });
});
