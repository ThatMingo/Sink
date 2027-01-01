import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Session, StepItem, Turn } from '@sink/shared';
import {
  helperWords,
  HelperLinksContext,
  HelperWordsContext,
  latestWords,
  waitsForHelper,
} from '../src/lib/helper-links';
import { rowOpen, startOfOutput } from '../src/lib/step-rows';
import { WaitsForOwnerContext } from '../src/lib/session-works';

// The test runner compiles JSX with the classic transform, which reads a global React.
(globalThis as { React?: typeof React }).React = React;
const { StepRow, summarizeWorkItems } = await import('../src/components/WorkBlock');
const { currentAction } = await import('../src/lib/activity');

const step = (more: Partial<StepItem> = {}): StepItem => ({
  id: 's',
  turnId: 'turn',
  sessionId: 'boss',
  kind: 'mcp',
  toolName: 'mcp__sink_agents__check_helper',
  verb: 'Called sink_agents',
  target: 'check_helper',
  input: { helper: 'h-1' },
  status: 'running',
  startedAt: '2026-01-01T00:00:00.000Z',
  ...more,
});
const reply = (more: Partial<Turn>) =>
  ({
    id: 'h-1-turn',
    status: 'running',
    workItems: [],
    answerText: '',
    preWorkText: '',
    ...more,
  }) as Turn;
const helper = {
  id: 'h-1',
  projectId: 'p',
  harnessId: 'codex' as const,
  helperOf: { sessionId: 'boss', askedInTurnId: 'turn', turnId: 'h-1-turn', task: 'count' },
  signs: { working: true } as Session['signs'],
};
const row = (
  s: StepItem,
  { words = {}, helpers = [helper], owner = false, ...props }: Record<string, unknown> = {},
) =>
  renderToStaticMarkup(
    createElement(
      WaitsForOwnerContext.Provider,
      { value: owner as boolean },
      createElement(
        HelperLinksContext.Provider,
        { value: { helpers, asks: [], askers: [], open: () => {} } as never },
        createElement(
          HelperWordsContext.Provider,
          { value: words as Record<string, string> },
          createElement(StepRow, {
            step: s,
            isOpen: false,
            onToggle: () => {},
            nowMs: Date.parse('2026-01-01T00:04:00.000Z'),
            ...props,
          }),
        ),
      ),
    ),
  );

describe('a step that waits for a helper', () => {
  it('says so instead of the name of the tool, with the time and the latest words', () => {
    for (const s of [
      step(),
      step({ toolName: 'sink_agents/answer_helper', input: { helper: 'h-1', answers: ['a'] } }),
      step({ toolName: 'sink_agents/ask_agent', input: { agent: 'codex', task: 'count' } }),
      step({ toolName: 'check_helper (sink_agents MCP Server)', toolTitle: true }),
    ]) {
      const html = row(s, { words: { 'h-1': 'I run the tests.' } });
      assert.match(html, /Waiting for helper/);
      assert.match(html, /4m/);
      assert.match(html, /data-helper-words[^>]*>I run the tests\.</);
      assert.doesNotMatch(html, /check_helper|sink_agents/);
      const items = [{ id: 'w', type: 'step', step: s }] as never;
      assert.equal(summarizeWorkItems(items).liveAction, 'Waiting for helper');
      assert.deepEqual(currentAction(reply({ workItems: items })), {
        verb: 'Waiting for helper',
        object: '',
      });
    }
  });

  it('is only one that waits, and only Sink’s own', () => {
    assert.equal(waitsForHelper(step({ input: {} })), false, 'a list of the helpers');
    assert.equal(waitsForHelper(step({ status: 'completed' })), false);
    assert.equal(waitsForHelper(step({ toolName: 'mcp__sink_agents__list_agents' })), false);
    assert.equal(waitsForHelper(step({ toolName: 'mcp__tickets__check_helper' })), false);
    assert.equal(waitsForHelper(step({ toolName: 'Ask someone', toolTitle: true })), false);
  });

  it('waits for no helper while the owner still has to allow the call', () => {
    const ask = step({ toolName: 'sink_agents/ask_agent', input: { agent: 'codex', task: 'x' } });
    assert.match(row(ask, { owner: true }), /Called sink_agents/);
    // Another request of the same chat waits, and this helper works.
    assert.match(row(step(), { owner: true }), /Waiting for helper/);
  });

  it('says when the helper waits for the owner, and then nothing turns', () => {
    const asks = { ...helper, waitsForOwner: true };
    const html = row(step(), { helpers: [asks] });
    assert.match(html, /Helper waits for you/);
    assert.doesNotMatch(html, /Waiting for helper/);
    assert.match(row(step()), /sink-spin/);
    assert.doesNotMatch(html, /sink-spin/);
    assert.match(
      row(step({ input: { helper: 'h-2' } }), { helpers: [asks] }),
      /Waiting for helper/,
    );
    assert.doesNotMatch(row(step({ status: 'completed' }), { helpers: [asks] }), /Helper waits/);
  });

  it('shows no words of another helper, nor of one that ended', () => {
    assert.doesNotMatch(row(step(), { words: { 'h-2': 'Other.' } }), /data-helper-words/);
    const turns = { 'h-1': [reply({ answerText: 'Done.' })] };
    assert.deepEqual(helperWords([helper], turns), { 'h-1': 'Done.' });
    assert.deepEqual(helperWords([{ ...helper, signs: { working: false } as never }], turns), {});
    const own = { 'h-1': [reply({ id: 'the owner asked this', answerText: 'Mine.' })] };
    assert.deepEqual(helperWords([helper], own), {});
  });

  it('gives the newest sentence, without the marks of Markdown', () => {
    const words = (answerText: string) => latestWords(reply({ answerText }));
    assert.equal(words('First I look. Then I **run** the `tests`'), 'Then I run the tests');
    assert.equal(words('Plan:\n\n- **Cause:** a fixed height\n```\n'), 'Cause: a fixed height');
    assert.equal(words('## 2. Версия 1.2.3 готова'), 'Версия 1.2.3 готова');
    assert.equal(words(''), '');
    const prose = { id: 'p', type: 'prose', text: 'Earlier.', createdAt: '' } as never;
    assert.equal(latestWords(reply({ workItems: [prose] })), 'Earlier.');
  });
});

describe('a failed step', () => {
  const failed = step({ kind: 'command', toolName: 'Bash', status: 'failed', target: 'x' });

  it('opens by itself only with the setting on; what the person chose wins', () => {
    assert.deepEqual(rowOpen(failed, {}, true), { isOpen: true, openedItself: true });
    assert.deepEqual(rowOpen(failed, {}, false), { isOpen: false, openedItself: false });
    assert.deepEqual(rowOpen(failed, { s: true }, false), { isOpen: true, openedItself: false });
    assert.deepEqual(rowOpen(failed, { s: false }, true), { isOpen: false, openedItself: false });
    assert.equal(rowOpen(step(), {}, true).isOpen, false);
  });

  it('that opened by itself shows 5 lines, one that was opened 16', () => {
    const error = Array.from({ length: 60 }, (_, i) => `line ${i + 1}.`).join('\n');
    const itself = row({ ...failed, error }, { isOpen: true, openedItself: true });
    assert.match(itself, /line 5\./);
    assert.doesNotMatch(itself, /line 6\./);
    assert.match(itself, /Show 55 more lines/);
    const opened = row({ ...failed, error }, { isOpen: true });
    assert.match(opened, /line 16\./);
    assert.match(opened, /Show 44 more lines/);
  });

  it('cuts a line without an end too', () => {
    const cut = startOfOutput('x'.repeat(5000), { lines: 5, letters: 300 });
    assert.equal(cut?.start.length, 301);
    assert.equal(startOfOutput('short\ntext', { lines: 5, letters: 300 }), null);
    assert.match(row({ ...failed, error: 'x'.repeat(5000) }, { isOpen: true }), /Show all/);
  });

  it('with a subagent under it shows its error and stays folded', () => {
    const child = step({
      id: 'c',
      kind: 'read',
      toolName: 'Read',
      status: 'completed',
      target: 'child.ts',
    });
    const nested = {
      steps: [child],
      prose: [],
      thinking: [],
      ordered: [{ kind: 'step', step: child }],
    };
    const agent = { ...failed, kind: 'subagent' as const, error: 'It broke.' };
    const html = row(agent, { isOpen: true, openedItself: true, nested });
    assert.match(html, /It broke\./);
    assert.match(html, /data-subagent-fold="closed"/);
    assert.doesNotMatch(html, /child\.ts/);
    assert.match(row(agent, { isOpen: true, nested }), /child\.ts/);
  });
});
