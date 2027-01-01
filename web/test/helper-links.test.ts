import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HELPER_TASK_CHARS, type Session, type StepItem, type Turn } from '@sink/shared';
import { askerOf, helperOfStep, HelperLinksContext, runningAsks } from '../src/lib/helper-links';

// The test runner compiles JSX with the classic transform, which reads a global React.
(globalThis as { React?: typeof React }).React = React;
const { StepRow } = await import('../src/components/WorkBlock');

const helper = (id: string, task = 'count', boss = 'boss', turn = 'turn') => ({
  id,
  projectId: 'p',
  harnessId: 'codex' as const,
  harnessName: 'Codex',
  helperOf: { sessionId: boss, askedInTurnId: turn, turnId: `${id}-turn`, task },
});
const step = (more: Partial<StepItem>): StepItem => ({
  id: 's',
  turnId: 'turn',
  sessionId: 'boss',
  kind: 'mcp',
  toolName: 'sink_agents/ask_agent',
  verb: 'Called sink_agents',
  target: 'ask_agent',
  status: 'completed',
  startedAt: '2026-01-01T00:00:00.000Z',
  completedAt: '2026-01-01T00:00:01.000Z',
  ...more,
});
const answer = (id: string) => `helper: ${id}\nagent: codex, GPT\nstate: done\n\nThere are 3.`;
const find = (s: Partial<StepItem>, helpers = [helper('h-1'), helper('h-2', 'other')]) =>
  helperOfStep(step(s), helpers)?.id;

describe('the helper chat a step asked', () => {
  it('is the one its answer names, however the harness shows that answer', () => {
    assert.equal(find({ output: answer('h-2') }), 'h-2');
    assert.equal(find({ output: JSON.stringify([{ type: 'text', text: answer('h-1') }]) }), 'h-1');
    assert.equal(find({ status: 'failed', error: answer('h-1') }), 'h-1');
    // A later step, after the helper was asked something else in another reply.
    assert.equal(find({ turnId: 'old', output: answer('h-1') }), 'h-1');
  });

  it('is found while it works: by the name given, or by the reply and the task', () => {
    assert.equal(find({ status: 'running', input: { helper: 'h-2' } }), 'h-2');
    assert.equal(find({ status: 'running', input: { agent: 'codex', task: ' count ' } }), 'h-1');
    const long = 'x'.repeat(HELPER_TASK_CHARS + 50);
    assert.equal(
      find({ status: 'running', input: { task: long } }, [
        helper('h-3', long.slice(0, HELPER_TASK_CHARS)),
      ]),
      'h-3',
    );
    assert.equal(find({ status: 'running', turnId: 'old', input: { task: 'count' } }), undefined);
    const world = { ...helper('h-4'), customLabel: 'Skate parks' };
    const named = { ...world, helperOf: { ...world.helperOf, name: 'World' } };
    for (const name of ['World', 'world', 'Skate parks'])
      assert.equal(find({ status: 'running', input: { helper: name } }, [named]), 'h-4', name);
    assert.equal(
      find({ status: 'running', input: { helper: 'World' } }, [
        { ...named, helperOf: { ...named.helperOf, sessionId: 'else' } },
      ]),
      undefined,
    );
    const twins = [helper('h-1'), helper('h-2')];
    assert.equal(find({ status: 'running', input: { task: 'count' } }, twins), undefined);
  });

  it('is never a chat of another boss, a deleted one, or a guess from other text', () => {
    assert.equal(find({ output: answer('h-1') }, [helper('h-1', 'count', 'else')]), undefined);
    assert.equal(find({ output: answer('gone') }), undefined);
    assert.equal(find({ output: 'the helper: h-1 is fine' }), undefined);
    assert.equal(find({ input: { task: 'count' }, output: 'refused' }), undefined);
    assert.equal(find({ input: 'text' }), undefined);
  });

  it('is no guess while another call could be meant (GPT, 2026-12-24)', () => {
    const now = (id: string, agent: string, more: Partial<StepItem> = {}) =>
      step({ id, status: 'running', input: { agent, task: 'count' }, ...more });
    const codex = helper('h-1');
    // The chat on the other agent isn't there yet.
    assert.equal(helperOfStep(now('s', 'pi'), [codex]), null);
    // Either of the names an agent may write.
    for (const agent of ['codex', 'Codex'])
      assert.equal(helperOfStep(now('s', agent), [codex]), codex);
    // Two calls with the same words: the first helper to appear could be either's.
    const asks = (...steps: StepItem[]) =>
      runningAsks([
        { status: 'running', workItems: steps.map((s) => ({ type: 'step', step: s })) },
      ] as Turn[]);
    const [a, b] = [now('a', 'codex'), now('b', 'codex')];
    assert.equal(helperOfStep(a, [codex], asks(a, b)), null);
    // One is known by its answer: the other isn't that one.
    const done = now('a', 'codex', { status: 'completed', output: answer('h-1') });
    assert.equal(helperOfStep(b, [codex], asks(done, b)), null);
    const second = helper('h-2');
    assert.equal(helperOfStep(b, [codex, second], asks(done, b)), second);
    // Another agent asked the same changes nothing.
    assert.equal(helperOfStep(a, [codex], asks(a, now('c', 'pi'))), codex);
  });

  it('is never read from a file or a command that shows an old answer', () => {
    for (const kind of ['read', 'search', 'command', 'web'] as const)
      assert.equal(find({ kind, target: 'log ask_agent', output: answer('h-1') }), undefined);
    assert.equal(
      find({ toolName: 'files/read_file', target: 'read_file', output: answer('h-1') }),
      undefined,
    );
  });

  it('is never the step of another tool that takes the same words (GPT, 2026-12-24)', () => {
    const other = { toolName: 'update_ticket', verb: 'tickets', target: 'update_ticket' };
    for (const input of [{ helper: 'h-1' }, { task: 'count' }, { agent: 'codex', task: 'count' }])
      for (const status of ['running', 'completed'] as const)
        assert.equal(find({ ...other, status, input }), undefined);
    // An added agent's title in words of its own: only when it takes just what Sink's tools take.
    const titled = {
      toolName: 'Ask someone',
      toolTitle: true,
      verb: 'Ask someone',
      target: undefined,
    };
    const now = { ...titled, status: 'running' as const };
    assert.equal(find({ ...now, input: { agent: 'codex', task: 'count' } }), 'h-1');
    assert.equal(find({ ...now, input: { helper: 'h-2' } }), 'h-2');
    assert.equal(find({ ...now, input: { task: 'count' } }), undefined);
    assert.equal(find({ ...now, input: { helper: 'h-2', ticket: 5 } }), undefined);
    // Each harness's own way of naming them.
    for (const toolName of [
      'mcp__sink_agents__ask_agent',
      'sink_agents/ask_agent',
      'sink_agents_ask_agent',
      'mcp__sink-agents__check_helper',
    ])
      assert.equal(
        find({
          toolName,
          verb: 'x',
          target: undefined,
          status: 'running',
          input: { helper: 'h-1' },
        }),
        'h-1',
        toolName,
      );
  });

  it('goes by the whole name of the tool, and by nothing else where there is one', () => {
    // GPT's third check, 2026-12-24: names that only hold Sink's, and another server's tool of the same name.
    for (const toolName of [
      'mcp__tickets__check_helper',
      'tickets/check_helper',
      'pre_check_helper',
      'check_helper2',
      'mcp__sink_agents__check_helper2',
      'mcp__my_sink_agents__check_helper',
      'mcp__tickets__mcp__sink_agents__check_helper',
      'check_helper',
      'Delegate',
    ])
      for (const more of [{ input: { helper: 'h-1' } }, { output: answer('h-1') }])
        for (const status of ['running', 'completed'] as const)
          assert.equal(
            find({ toolName, verb: 'sink_agents', target: 'ask_agent', status, ...more }),
            undefined,
            toolName,
          );
  });

  it("takes an added agent's title for what it is: words, not a name", () => {
    const titled = (title: string, more: Partial<StepItem>) =>
      find({
        kind: 'tool',
        toolName: title,
        toolTitle: true,
        verb: title,
        target: undefined,
        ...more,
      });
    const input = { agent: 'codex', task: 'count' };
    for (const title of [
      'Delegate',
      'Check',
      'Ask someone',
      'ask_agent',
      'sink_agents_ask_agent',
    ]) {
      assert.equal(titled(title, { status: 'running', input }), 'h-1', title);
      assert.equal(titled(title, { input, output: answer('h-2') }), 'h-2', title);
      assert.equal(titled(title, { input: { helper: 'h-2' } }), 'h-2', title);
    }
    // With Sink's name in it, also when the agent wraps what the call takes.
    const wrapped = { input: { arguments: input }, output: answer('h-1') };
    assert.equal(titled('ask_agent (sink_agents MCP Server)', wrapped), 'h-1');
    assert.equal(titled('Delegate', wrapped), undefined);
    // Another tool's name in the place of the title.
    for (const title of [
      'update_ticket',
      'mcp__tickets__check_helper',
      'tickets/check_helper',
      'pre_check_helper',
    ])
      assert.equal(titled(title, { input: { helper: 'h-1' } }), undefined, title);
  });

  it('gives its step a button, and no other step', () => {
    const row = (s: Partial<StepItem>, open = true) =>
      renderToStaticMarkup(
        createElement(
          HelperLinksContext.Provider,
          {
            value: open
              ? { helpers: [helper('h-1')], askers: [], asks: [], open: () => undefined }
              : null,
          },
          createElement(StepRow, { step: step(s), isOpen: false, onToggle: () => {}, nowMs: 0 }),
        ),
      );
    assert.match(row({ output: answer('h-1') }), /Open chat/);
    assert.doesNotMatch(row({ output: 'a file' }), /Open chat/);
    assert.doesNotMatch(row({ output: answer('h-1') }, false), /Open chat/);
  });
});

describe("which tools are Sink's, and which only look like it", () => {
  const task = { agent: 'codex', task: 'count' };
  const titled = (title: string, more: Partial<StepItem>) =>
    find({ kind: 'tool', toolTitle: true, toolName: title, verb: title, ...more });

  it("another server's tool of the same name asked nobody", () => {
    for (const toolName of ['sink-agents/check_helper', 'mcp__sink_agents/check_helper'])
      assert.equal(find({ toolName, input: { helper: 'h-1' } }), undefined, toolName);
  });

  it('an ask counts under any title an added agent gives it', () => {
    for (const title of ['Delegate:', 'ask_agent:'])
      assert.equal(titled(title, { input: task, output: answer('h-1') }), 'h-1', title);
  });

  it("an added agent's other tool with a helper field asked nobody", () => {
    for (const title of ['Assign ticket', 'Assign'])
      assert.equal(
        titled(title, { input: { helper: 'h-1' }, output: 'ticket updated' }),
        undefined,
        title,
      );
  });
});

describe('the way back from a helper chat', () => {
  it('leads to the chat that asked, and is gone when that chat is', () => {
    const boss = { id: 'boss' } as Session;
    const sessions = [{ id: 'x' } as Session, boss];
    assert.equal(askerOf(helper('h-1') as unknown as Session, sessions), boss);
    assert.equal(askerOf(helper('h-1', 'count', 'gone') as unknown as Session, sessions), null);
    assert.equal(askerOf(boss, sessions), null);
    assert.equal(askerOf(null, sessions), null);
  });
});
