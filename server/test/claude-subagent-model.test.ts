// Which model a Claude Code subagent runs on, shown while it works, and what it is called (docs/WORK/ASK-ANY-AGENT-PLAN.md,
// part 5). The messages have the shape real Claude Code 2.1.357 sent on 2026-12-23.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { claudeSubagentModel } from '../src/connectors/claude/models.js';
import type { ConnectorEvent } from '../src/connectors/types.js';
import { fakeClaudeSdkEntry, turnContext, writeFakeClaudeSdk } from './fake-harnesses.js';
import { createTestWorkspace, defaultLiteLLMRuntime, testProvider } from './test-helpers.js';

const QWEN = 'sink-box/qwen';
const BIG = 'sink-cloud/big';
const qwen = { providerId: 'box', model: 'qwen' };
const big = { providerId: 'cloud', model: 'big' };
const proc = (anthropicRoutes: Record<string, typeof qwen>, anthropicLogin = false) => ({
  modelPrefix: 'sink-box/',
  anthropicRoutes,
  anthropicLogin,
});

describe('The model of a Claude Code subagent', () => {
  it('is the one Claude Code asked for, never the name of a role', () => {
    const both = proc({ [QWEN]: qwen, [BIG]: big }, true);
    assert.equal(claudeSubagentModel(both, { asked: BIG }), BIG);
    assert.equal(
      claudeSubagentModel(both, { asked: 'claude-opus-5-6' }),
      'sink-signin/claude-opus-5-6',
    );
    assert.equal(
      claudeSubagentModel(proc({}, true), { asked: 'claude-haiku-5-5' }),
      'sink-signin/claude-haiku-5-5',
    );
  });

  it('is told by what answered only when that leaves no doubt', () => {
    const answered = 'qwen.gguf';
    assert.equal(claudeSubagentModel(proc({ [QWEN]: qwen }), { answered }), QWEN);
    assert.equal(claudeSubagentModel(proc({ [QWEN]: qwen }, true), { answered }), QWEN);
    const both = proc({ [QWEN]: qwen, [BIG]: big }, true);
    assert.equal(claudeSubagentModel(both, { answered }), null, 'either could have answered');
    assert.equal(claudeSubagentModel(both, { answered: 'big' }), BIG);
    assert.equal(
      claudeSubagentModel(both, { answered: 'claude-opus-5-6' }),
      'sink-signin/claude-opus-5-6',
    );
  });

  const run = async (input: object, messages: unknown[], providers = [testProvider()]) => {
    const ws = createTestWorkspace();
    try {
      const fake = writeFakeClaudeSdk(ws);
      const litellm = defaultLiteLLMRuntime({ providers });
      const claude = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => litellm,
        sdkEntryForTests: fakeClaudeSdkEntry(ws),
      } as Parameters<typeof createClaudeConnector>[0]);
      const project = await ws.store.createNewProject('subagent-model');
      const events: ConnectorEvent[] = [];
      fake.script = [
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            id: 'm-1',
            content: [{ type: 'tool_use', id: 'agent-1', name: 'Agent', input }],
          },
        },
        {
          type: 'system',
          subtype: 'task_started',
          task_id: 'task-1',
          tool_use_id: 'agent-1',
          description: 'Check the paths',
          subagent_type: 'general-purpose',
          task_type: 'local_agent',
        },
        ...messages,
        { type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: {} },
      ];
      await claude.sendTurn(
        turnContext(ws, project, {
          model: 'sink-box-1/qwen',
          litellm,
          onEvent: (e: ConnectorEvent) => void events.push(e),
        }),
      );
      await claude.closeAllProcesses();
      const models = events.flatMap((e) =>
        e.type === 'step_update' && e.patch.subagentModel
          ? [[e.stepId, e.patch.subagentModel]]
          : [],
      );
      const started = events.find((e) => e.type === 'step_start');
      const read = events.find((e) => e.type === 'step_start' && e.step.toolName === 'Read');
      return {
        models,
        title: started?.type === 'step_start' ? started.step.target : null,
        name: read?.type === 'step_start' ? read.step.subagentName : null,
      };
    } finally {
      ws.cleanup();
    }
  };
  const works = {
    type: 'assistant',
    parent_tool_use_id: 'agent-1',
    message: {
      id: 'm-2',
      model: 'qwen.gguf',
      content: [{ type: 'tool_use', id: 'read-1', name: 'Read', input: { file_path: 'a.md' } }],
    },
  };
  const result = (resolvedModel?: string) => ({
    type: 'user',
    parent_tool_use_id: null,
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'agent-1', content: 'Started' }],
    },
    tool_use_result: { status: 'async_launched', resolvedModel },
  });

  it('comes with the start of a background subagent, once', async () => {
    const seen = await run({ description: 'Check the paths', subagent_type: 'Explore' }, [
      result('sink-box-1/qwen'),
      works,
    ]);
    assert.deepEqual(seen.models, [['agent-1', 'sink-box-1/qwen']]);
    assert.equal(seen.name, 'Explore');
  });

  it('comes with the first message of one the agent waits for', async () => {
    const seen = await run({ description: 'Check the paths' }, [works, result('sink-box-1/qwen')]);
    assert.deepEqual(seen.models, [['agent-1', 'sink-box-1/qwen']]);
  });

  it('a subagent started without a type has the type Claude Code took, not its title twice', async () => {
    const seen = await run({ description: 'Check the paths' }, [result(), works]);
    assert.equal(seen.title, 'Check the paths');
    assert.equal(seen.name, 'general-purpose');
  });
});
