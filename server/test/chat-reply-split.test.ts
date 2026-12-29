// The main agent's reply while a background subagent works (owner's chat bugs, 2026-12-08), through the real
// Claude Code connector and a stand-in SDK that streams the reply word by word.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Session } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { mergeImportedTurns } from '../src/transcript-merge.js';
import { fakeClaudeSdkEntry, writeFakeClaudeSdk } from './fake-harnesses.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
  useTestProviders,
} from './test-helpers.js';

async function withWorkspace(fn: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await fn(ws);
  } finally {
    ws.cleanup();
  }
}

async function waitFor(check: () => boolean, label: string, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function claudeSession(ws: TestWorkspace, projectId: string): Session {
  const now = new Date().toISOString();
  return ws.store.upsertSession({
    id: crypto.randomUUID(),
    projectId,
    harnessId: 'claude',
    title: 'Reply',
    customLabel: null,
    model: null,
    effort: null,
    approvalMode: 'auto',
    externalSessionId: null,
    activeTurnId: null,
    createdAt: now,
    updatedAt: now,
    lastActivityAt: now,
    signs: { working: false, needsAttention: false, failed: false, newMessages: false },
  } as unknown as Session);
}

const REPLY =
  'I asked the geometry agent to confirm the early return, since that decides whether a solo run has any way out.';

/** The main agent streams REPLY while its background subagent reads files: the subagent's steps arrive between the words. */
function streamedReplyWithSubagentWork(): unknown[] {
  const ev = (event: object, parent: string | null = null) => ({
    type: 'stream_event',
    parent_tool_use_id: parent,
    event,
  });
  const out: unknown[] = [
    ev({ type: 'message_start', message: { id: 'm-reply', role: 'assistant' } }),
    ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
  ];
  const words = REPLY.split(' ');
  words.forEach((word, i) => {
    out.push(
      ev({
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: `${i ? ' ' : ''}${word}` },
      }),
    );
    if (i % 5 === 4) {
      const id = `sub-read-${i}`;
      out.push(
        {
          type: 'assistant',
          parent_tool_use_id: 'agent-1',
          message: {
            id: `m-${id}`,
            role: 'assistant',
            content: [
              { type: 'thinking', thinking: 'Next file.' },
              { type: 'tool_use', id, name: 'Read', input: { file_path: `paths_${i}.gd` } },
            ],
          },
        },
        {
          type: 'user',
          parent_tool_use_id: 'agent-1',
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: id, content: 'extends Node' }],
          },
        },
      );
    }
  });
  out.push(
    ev({ type: 'content_block_stop', index: 0 }),
    {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { id: 'm-reply', role: 'assistant', content: [{ type: 'text', text: REPLY }] },
    },
    ev({ type: 'message_stop' }),
  );
  return out;
}

describe('Chat: the main agent’s reply while a subagent works', () => {
  it('CHAT.md: a subagent’s work never cuts the main agent’s reply into pieces or shows it twice', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('reply-pieces');
      const fake = writeFakeClaudeSdk(ws);
      const claude = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime({ providers: [testProvider()] }),
        sdkEntryForTests: fakeClaudeSdkEntry(ws),
      } as Parameters<typeof createClaudeConnector>[0]);
      useTestProviders(ws);
      const mgr = createTestSessionManager(ws, { claude });
      const session = claudeSession(ws, project.id);
      fake.script = [
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            id: 'm-agent',
            role: 'assistant',
            content: [
              {
                type: 'tool_use',
                id: 'agent-1',
                name: 'Agent',
                input: {
                  description: 'Check the paths',
                  prompt: 'Check',
                  subagent_type: 'general-purpose',
                  run_in_background: true,
                },
              },
            ],
          },
        },
        {
          type: 'system',
          subtype: 'task_started',
          task_id: 'task-1',
          tool_use_id: 'agent-1',
          description: 'Check the paths',
          subagent_type: 'general-purpose',
          is_backgrounded: true,
          task_type: 'local_agent',
        },
        {
          type: 'user',
          parent_tool_use_id: null,
          message: {
            role: 'user',
            content: [
              { type: 'tool_result', tool_use_id: 'agent-1', content: 'Started in the background' },
            ],
          },
        },
        ...streamedReplyWithSubagentWork(),
        { type: 'result', subtype: 'success', is_error: false, result: REPLY, usage: {} },
      ];
      try {
        await mgr.sendTurn(session.id, { text: 'check the paths', attachments: [] });
        const turn = () => ws.store.getSessionTurns(session.id)[0];
        await waitFor(() => turn()?.status === 'completed', 'the reply');
        const t = turn();
        assert.equal(t.answerText, REPLY, 'the whole reply is the answer');
        const mainProse = t.workItems.filter((w) => w.type === 'prose' && !w.harnessEvent);
        assert.deepEqual(
          mainProse.map((w) => (w.type === 'prose' ? w.text : '')),
          [],
          'no piece of the reply in the Work block',
        );
        const reads = t.workItems.filter((w) => w.type === 'step' && w.step.toolName === 'Read');
        assert.equal(reads.length, 4, 'the subagent’s steps are all there');
        assert.ok(
          reads.every((w) => w.type === 'step' && w.step.parentToolUseId === 'agent-1'),
          'under their subagent',
        );
        assert.equal(
          JSON.stringify(t).split('since that decides').length - 1,
          1,
          'the reply shows once',
        );
      } finally {
        await claude.closeAllProcesses();
      }
    }));

  it('CHAT.md: when the agent starts again by itself, its earlier reply stays a reply, not text in the Work', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('reply-resume');
      const fake = writeFakeClaudeSdk(ws);
      const claude = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime({ providers: [testProvider()] }),
        sdkEntryForTests: fakeClaudeSdkEntry(ws),
      } as Parameters<typeof createClaudeConnector>[0]);
      useTestProviders(ws);
      const mgr = createTestSessionManager(ws, { claude });
      const session = claudeSession(ws, project.id);
      const say = (id: string, text: string) => ({
        type: 'assistant',
        parent_tool_use_id: null,
        message: { id, role: 'assistant', content: [{ type: 'text', text }] },
      });
      fake.script = [
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            id: 'm-agent',
            role: 'assistant',
            content: [
              {
                type: 'tool_use',
                id: 'agent-1',
                name: 'Agent',
                input: {
                  description: 'Check the paths',
                  prompt: 'Check',
                  subagent_type: 'general-purpose',
                  run_in_background: true,
                },
              },
            ],
          },
        },
        {
          type: 'system',
          subtype: 'task_started',
          task_id: 'task-1',
          tool_use_id: 'agent-1',
          description: 'Check the paths',
          subagent_type: 'general-purpose',
          is_backgrounded: true,
          task_type: 'local_agent',
        },
        {
          type: 'user',
          parent_tool_use_id: null,
          message: {
            role: 'user',
            content: [
              { type: 'tool_result', tool_use_id: 'agent-1', content: 'Started in the background' },
            ],
          },
        },
        say('m-first', 'I asked the subagent to check the paths.'),
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'I asked the subagent to check the paths.',
          usage: {},
        },
        { wait: 150 },
        {
          type: 'assistant',
          parent_tool_use_id: 'agent-1',
          message: {
            id: 'm-sub',
            role: 'assistant',
            content: [
              { type: 'tool_use', id: 'sub-read', name: 'Read', input: { file_path: 'paths.gd' } },
            ],
          },
        },
        {
          type: 'user',
          parent_tool_use_id: 'agent-1',
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 'sub-read', content: 'extends Node' }],
          },
        },
        {
          type: 'system',
          subtype: 'task_notification',
          task_id: 'task-1',
          tool_use_id: 'agent-1',
          status: 'completed',
          summary: 'Paths are fine',
        },
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            id: 'm-main-read',
            role: 'assistant',
            content: [
              {
                type: 'tool_use',
                id: 'main-read',
                name: 'Read',
                input: { file_path: 'report.md' },
              },
            ],
          },
        },
        {
          type: 'user',
          parent_tool_use_id: null,
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 'main-read', content: 'ok' }],
          },
        },
        say('m-last', 'The subagent says the paths are fine.'),
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'The subagent says the paths are fine.',
          usage: {},
        },
      ];
      try {
        await mgr.sendTurn(session.id, { text: 'check the paths', attachments: [] });
        const turn = () => ws.store.getSessionTurns(session.id)[0];
        await waitFor(
          () =>
            turn()?.answerText === 'I asked the subagent to check the paths.' &&
            turn()?.status === 'completed',
          'the first reply',
        );
        const firstEnd = turn().completedAt;
        await waitFor(
          () =>
            turn()?.answerText === 'The subagent says the paths are fine.' &&
            turn()?.status === 'completed',
          'the reply after the restart',
        );
        const t = turn();
        const replies = t.workItems.filter((w) => w.type === 'prose' && w.replyEndedAt);
        assert.equal(replies.length, 1, 'the first reply is kept as a reply');
        assert.equal(
          replies[0].type === 'prose' && replies[0].text,
          'I asked the subagent to check the paths.',
        );
        assert.equal(
          replies[0].type === 'prose' && replies[0].replyEndedAt,
          firstEnd,
          'with the time its run ended',
        );
        const plainText = t.workItems.filter(
          (w) => w.type === 'prose' && !w.harnessEvent && !w.replyEndedAt,
        );
        assert.deepEqual(plainText, [], 'no reply filed as text between steps');
        const order = t.workItems
          .map((w) =>
            w.type === 'step' ? w.step.id : w.type === 'prose' && w.replyEndedAt ? 'reply' : null,
          )
          .filter(Boolean);
        assert.ok(
          order.indexOf('reply') < order.indexOf('main-read'),
          `the new work comes after the reply: ${order.join(', ')}`,
        );
      } finally {
        await claude.closeAllProcesses();
      }
    }));
});

describe('Pi: a restart after Sink starts again', () => {
  it('a reply that ended a run stays a reply when Sink reads Pi’s own file again', () => {
    const base = {
      sessionId: 's',
      harnessId: 'pi' as const,
      externalTurnId: 'pi-1',
      status: 'completed' as const,
      userMessage: { id: 'u', text: 'go', attachments: [], createdAt: '2026-12-08T20:00:00.000Z' },
      startedAt: '2026-12-08T20:00:00.000Z',
      completedAt: '2026-12-08T20:01:00.000Z',
      durationMs: 60_000,
      preWorkText: '',
    };
    const local = {
      ...base,
      id: 'local',
      answerText: 'Done.',
      workItems: [
        {
          id: 'r',
          type: 'prose' as const,
          text: 'First reply',
          createdAt: '2026-12-08T20:00:30.000Z',
          replyEndedAt: '2026-12-08T20:00:20.000Z',
        },
      ],
    };
    const native = {
      ...base,
      id: 'native',
      answerText: 'Done.',
      workItems: [
        {
          id: 'p',
          type: 'prose' as const,
          text: 'First reply',
          createdAt: '2026-12-08T20:00:30.000Z',
        },
        {
          id: 'q',
          type: 'prose' as const,
          text: 'Some text between steps of the new run',
          createdAt: '2026-12-08T20:00:40.000Z',
        },
      ],
    };
    const [merged] = mergeImportedTurns([local], [native]);
    const prose = merged.workItems.filter((w) => w.type === 'prose');
    assert.deepEqual(
      prose.map((w) => (w.type === 'prose' ? [w.text, w.replyEndedAt ?? null] : null)),
      [
        ['First reply', '2026-12-08T20:00:20.000Z'],
        ['Some text between steps of the new run', null],
      ],
    );
  });
});
