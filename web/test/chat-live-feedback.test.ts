import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Project, Session, StepItem, Turn } from '@sink/shared';

// The test runner compiles JSX with the classic transform, which reads a global React.
(globalThis as { React?: typeof React }).React = React;
// Cleaning HTML needs a browser; these tests look at what shows and in which order, not at the cleaning.
const purify = (await import('dompurify')).default as { sanitize?: (html: string) => string };
purify.sanitize ??= (html) => html;
const { HarnessNotice } = await import('../src/components/HarnessNotice');
const { StepRow, summarizeWorkItems, WorkBlock } = await import('../src/components/WorkBlock');
const { ReplyRows } = await import('../src/components/ReplyRows');
const { buildActivity, currentAction } = await import('../src/lib/activity');
const { noticesAfterReply } = await import('../src/lib/notices');

const signs = {
  approval: false,
  approvalCount: 0,
  working: false,
  workingOutside: false,
  failed: false,
  newMessages: false,
  readOnly: false,
};
const projects = [{ id: 'p1', name: 'One' }] as Project[];
const turn = (patch: Partial<Turn> = {}): Turn =>
  ({
    id: 't1',
    sessionId: 's1',
    harnessId: 'claude',
    startedAt: '2026-01-01T00:00:00Z',
    workItems: [],
    answerText: '',
    status: 'running',
    userMessage: { id: 'u', text: 'go', attachments: [], createdAt: '' },
    ...patch,
  }) as Turn;
const agent = {
  id: 'task-1',
  name: 'general-purpose',
  startedAt: '2026-01-01T00:00:00Z',
  action: 'Read: Reading /app/server/index.ts',
};

const step = (id: string, kind: string, target: string) => ({
  id: `w-${id}`,
  type: 'step',
  step: { id, kind, status: 'completed', target },
});
const renderReply = (t: Turn, chat: object = {}) =>
  renderToStaticMarkup(
    createElement(ReplyRows, {
      turn: t,
      phone: false,
      settings: {
        chat: {
          stepsWhileWorking: 'last_10',
          stepsAfterTurn: 'folded',
          thinkingOpen: 'while_thinking',
          ...chat,
        },
      } as never,
      stepsPanelVisible: false,
      harnessHex: '#fff',
      onJumpToSteps: () => {},
    } as never),
  );

describe('Live feedback (2026-12-05): chat while agents work', () => {
  it('a harness’s passing state never piles up under a reply; real notices stay', () => {
    const t = turn({
      harnessEvents: [
        { id: 'a', type: 'status', label: 'requesting', timestamp: '' },
        { id: 'b', type: 'status', label: 'requesting', timestamp: '' },
        { id: 'c', type: 'task_started', label: 'Subagent started: Audit', timestamp: '' },
        {
          id: 'd',
          type: 'task_notification',
          label: 'Subagent completed',
          detail: 'report',
          timestamp: '',
        },
      ],
    });
    assert.deepEqual(
      noticesAfterReply(t).map((e) => e.label),
      ['Subagent started: Audit', 'Subagent completed'],
    );
  });

  it('a finished subagent has one line: "started" turns into "completed" in place', () => {
    const t = turn({
      harnessEvents: [
        {
          id: 's1',
          type: 'task_started',
          label: 'Subagent started: Cross-verify pass 1',
          timestamp: '',
          raw: { task_id: 'a', description: 'Cross-verify pass 1' },
        },
        {
          id: 's2',
          type: 'task_started',
          label: 'Subagent started: Get context',
          timestamp: '',
          raw: { task_id: 'b', description: 'Get context' },
        },
        {
          id: 'n2',
          type: 'task_notification',
          label: 'Subagent completed',
          detail: 'Get context',
          timestamp: '',
          raw: { task_id: 'b', status: 'completed' },
        },
        {
          id: 'n9',
          type: 'task_notification',
          label: 'Subagent failed',
          detail: 'Out of time',
          timestamp: '',
          raw: { task_id: 'z' },
        },
      ],
    });
    assert.deepEqual(
      noticesAfterReply(t).map((e) => [e.id, e.label, e.detail]),
      [
        ['s1', 'Subagent started: Cross-verify pass 1', undefined],
        ['s2', 'Subagent completed: Get context', undefined],
        ['n9', 'Subagent failed', 'Out of time'],
      ],
    );
  });

  it('a long subagent report shows as one line until it is opened', () => {
    const report = `### 1. Headers\n${'Long finding text. '.repeat(80)}`;
    const html = renderToStaticMarkup(
      createElement(HarnessNotice, { label: 'Subagent completed', detail: report }),
    );
    assert.match(html, /Subagent completed/);
    assert.match(html, /data-notice-detail="line"/);
    assert.match(html, /white-space:nowrap/);
    assert.doesNotMatch(html, /data-notice-detail="full"/, 'the full report is folded away');
    assert.match(html, /aria-expanded="false"/);
  });

  it('DESIGN.md SinkWorkLine: says what the subagents do instead of just "Working", and shimmers', () => {
    assert.equal(
      summarizeWorkItems([], [agent]).liveAction,
      'general-purpose: Reading /app/server/index.ts',
    );
    assert.equal(
      summarizeWorkItems(
        [],
        [agent, { ...agent, id: 'task-2', name: 'Explore', action: undefined }],
      ).liveAction,
      'Explore working · 2 subagents',
    );
    assert.equal(summarizeWorkItems([]).liveAction, 'Working');
    const html = renderToStaticMarkup(
      createElement(WorkBlock, {
        turn: turn({
          agents: [agent],
          workItems: [
            {
              id: 'w',
              type: 'step',
              step: {
                id: 's',
                kind: 'subagent',
                verb: 'Delegated',
                status: 'completed',
                target: 'Audit',
              } as StepItem,
            },
          ],
        }),
        settings: {
          chat: {
            stepsWhileWorking: 'last_10',
            stepsAfterTurn: 'folded',
            thinkingOpen: 'while_thinking',
          },
        } as never,
        stepsPanelVisible: false,
      } as never),
    );
    const shim = html.match(/<span class="shim"[^>]*>([^<]*)</);
    assert.ok(shim, 'the current action shimmers');
    assert.equal(shim[1], 'general-purpose: Reading /app/server/index.ts');
    assert.doesNotMatch(shim[0], /color:/, 'no set colour hides the shimmer');
  });

  it('DESIGN.md SinkActivityCard: a subagent’s action as verb and object; its parent waits for it', () => {
    const session = {
      id: 's1',
      projectId: 'p1',
      harnessId: 'claude',
      title: 'audit',
      signs: { ...signs },
      activeTurnId: 't1',
    } as Session;
    const { working } = buildActivity([session], projects, [], { s1: [turn({ agents: [agent] })] });
    assert.deepEqual(
      working.map((e) => [e.title, e.verb, e.object]),
      [
        ['audit', 'Waiting for subagents', ''],
        ['general-purpose', 'Reading', '/app/server/index.ts'],
      ],
    );
    assert.deepEqual(currentAction(turn()), { verb: 'Working', object: '' });
  });

  it('CHAT.md: a steered message stays visible when the Work block folds, with room around it', () => {
    const steer = {
      id: 'st1',
      type: 'steer',
      text: 'make it blue',
      attachments: [],
      createdAt: '',
    };
    const items = [
      {
        id: 'w1',
        type: 'step',
        step: { id: 's1', kind: 'read', verb: 'Read', status: 'completed', target: 'page.html' },
      },
      steer,
      {
        id: 'w2',
        type: 'step',
        step: { id: 's2', kind: 'edit', verb: 'Edited', status: 'completed', target: 'page.css' },
      },
    ];
    const render = (status: string, stepsAfterTurn: string) =>
      renderReply(turn({ status: status as Turn['status'], workItems: items as never }), {
        stepsWhileWorking: 'all',
        stepsAfterTurn,
      });
    const folded = render('completed', 'folded');
    assert.doesNotMatch(folded, /page\.html/, 'the work is folded');
    assert.match(folded, /make it blue/, 'the user’s own message is not');
    assert.match(folded, /data-steer-message="st1"[^>]*margin-block:var\(--space-12\)/);
    assert.ok(
      folded.indexOf('Read 1 file') < folded.indexOf('make it blue') &&
        folded.indexOf('make it blue') < folded.indexOf('Edited 1 file'),
      'it stands where it was sent, between the work before and after it (issue #155)',
    );
    const open = render('running', 'folded');
    assert.equal(open.match(/make it blue/g)?.length, 1, 'shown once while the Work is open');
    assert.match(open, /data-steer-message="st1"[^>]*margin-block:var\(--space-12\)/);
  });

  it('CHAT.md: every message of the agent stays visible, in order; only thinking and steps fold (issue #155)', () => {
    const t = (patch: Partial<Turn>) =>
      turn({
        preWorkText: 'I will fix the menu',
        workItems: [
          { id: 'th', type: 'thinking', text: 'secret thought', streaming: false, startedAt: '' },
          step('s1', 'read', 'nav.css'),
          { id: 'p', type: 'prose', text: 'Found it', createdAt: '' },
          step('s2', 'command', 'npm test'),
          {
            id: 'sub',
            type: 'subagent_prose',
            text: 'subagent report',
            subagentName: 'Explore',
            createdAt: '',
          },
        ] as never,
        ...patch,
      });
    const inOrder = (html: string, words: string[]) => {
      const at = words.map((w) => html.indexOf(w));
      assert.ok(
        at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])),
        `${words.join(' | ')} in order: ${at}`,
      );
    };
    const after = renderReply(t({ status: 'completed', answerText: 'All done' }));
    inOrder(after, ['I will fix', 'Read 1 file', 'Found it', 'Ran 1 command', 'All done']);
    for (const hidden of ['secret thought', 'nav.css', 'npm test', 'subagent report'])
      assert.doesNotMatch(after, new RegExp(hidden), `${hidden} is folded`);

    // Working on: the stretch before the message is folded, the newest one open.
    const live = renderReply(t({ status: 'running' }));
    inOrder(live, ['I will fix', 'Read 1 file', 'Found it', 'npm test']);
    assert.doesNotMatch(live, /nav\.css/);
    assert.equal(live.match(/class="shim"/g)?.length, 1, 'one line says what the agent does now');

    // Writing: all work is folded, and a line under the text says that the agent still works.
    const writing = renderReply(t({ status: 'running', answerText: 'Almost' }));
    inOrder(writing, ['Found it', 'Ran 1 command', 'Almost', 'Working']);
    assert.equal(writing.match(/class="shim"/g)?.length, 1);

    // All: every stretch stays open while the agent works.
    const all = renderReply(t({ status: 'running' }), { stepsWhileWorking: 'all' });
    inOrder(all, ['nav.css', 'Found it', 'npm test']);
  });

  it('tool calls stand out: the step’s verb is bold', () => {
    const html = renderToStaticMarkup(
      createElement(StepRow, {
        step: {
          id: 's',
          kind: 'command',
          verb: 'Run',
          status: 'completed',
          target: 'npm test',
        } as StepItem,
        isOpen: false,
        onToggle: () => {},
        nowMs: 0,
      } as never),
    );
    assert.match(html, /<span style="font-weight:600">Run<\/span>/);
  });
});

describe('Chat width (owner, 2026-12-25)', () => {
  it('the transcript is at most 850 wide, in the tokens and in CHAT.md and DESIGN.md alike', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const root = path.resolve(import.meta.dirname, '..', '..');
    const tokens = fs.readFileSync(path.join(root, 'web/src/styles/tokens.css'), 'utf8');
    assert.match(tokens, /--width-transcript:\s*850px;/);
    assert.match(
      fs.readFileSync(path.join(root, 'docs/NEW DOCS/CHAT.md'), 'utf8'),
      /at most 850 points wide/,
    );
    assert.match(
      fs.readFileSync(path.join(root, 'docs/NEW DOCS/DESIGN.md'), 'utf8'),
      /\| `width-transcript` \| 850px \|/,
    );
  });
});
