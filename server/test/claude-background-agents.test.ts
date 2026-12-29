// Claude Code's background subagents when their program ends or a new one takes the chat over. The messages are as
// 2.1.358 sent them (2026-12-24; the same with the real one: server/real-agents/agents.test.ts).
import assert from 'node:assert/strict';
import { afterEach, beforeEach, it } from 'node:test';
import type { Project } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import {
  fakeClaudeSdkEntry,
  type FakeClaudeState,
  turnContext,
  writeFakeClaudeSdk,
} from './fake-harnesses.js';
import {
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
} from './test-helpers.js';

type Event = Parameters<SendTurnContext['onEvent']>[0];

let ws: TestWorkspace;
let fake: FakeClaudeState;
let claude: HarnessConnector;
let project: Project;
beforeEach(async () => {
  ws = createTestWorkspace();
  fake = writeFakeClaudeSdk(ws);
  project = await ws.store.createNewProject('demo');
  claude = createClaudeConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => defaultLiteLLMRuntime({ providers: [testProvider()] }),
    sdkEntryForTests: fakeClaudeSdkEntry(ws),
  } as Parameters<typeof createClaudeConnector>[0]);
});
afterEach(async () => {
  await claude.closeAllProcesses();
  ws.cleanup();
});

async function send(script: unknown[]): Promise<Event[]> {
  const events: Event[] = [];
  fake.script = script as FakeClaudeState['script'];
  await claude.sendTurn(
    turnContext(ws, project, {
      text: 'hello',
      model: 'sink-box-1/qwen',
      litellm: defaultLiteLLMRuntime({ providers: [testProvider()] }),
      onEvent: (e) => events.push(e),
    }),
  );
  return events;
}

const result = { type: 'result', subtype: 'success', is_error: false, usage: {} };
const ends = (events: Event[]) =>
  events.flatMap((e) => (e.type === 'completed' ? [[e.status, e.answerText]] : []));

it("the note about a subagent that was cut off is not the new message's answer", async () => {
  const events = await send([
    {
      type: 'system',
      subtype: 'task_notification',
      task_id: 'cut-off',
      status: 'stopped',
      reason: 'unfinished_at_resume',
      task_type: 'local_agent',
    },
    { ...result, num_turns: 0, result: '', origin: { kind: 'task-notification' } },
    { wait: 50 },
    { ...result, result: 'the real answer' },
  ]);
  assert.deepEqual(ends(events), [['completed', 'the real answer']]);
});

it('a reply Claude Code went on with by itself still ends with that result', async () => {
  const words = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'It finished.' }] },
  };
  const events = await send([
    { ...result, result: 'Started' },
    { wait: 50 },
    words,
    { ...result, result: 'It finished.', origin: { kind: 'task-notification' } },
  ]);
  for (let i = 0; ends(events).length < 2 && i < 100; i++)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(events.filter((e) => e.type === 'turn_resumed').length, 1);
  assert.deepEqual(ends(events), [
    ['completed', 'Started'],
    ['completed', 'It finished.'],
  ]);
});

it('its background subagents end with the program', async () => {
  const events = await send([
    {
      type: 'system',
      subtype: 'task_started',
      task_id: 'bg',
      task_type: 'local_agent',
      is_backgrounded: true,
      description: 'a job',
    },
    { ...result, result: 'Started' },
  ]);
  const activity = () => events.flatMap((e) => (e.type === 'agent_activity' ? [e.active] : []));
  assert.deepEqual(activity(), [true]);
  // Not idle meanwhile: neither waiting nor an update closes it.
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(await claude.reapIdle(0.0001), []);
  assert.deepEqual(
    claude.listRunningProcesses().map((p) => p.working),
    [true],
  );
  for (const p of claude.listRunningProcesses()) await claude.closeProcess(p.processId);
  assert.deepEqual(activity(), [true, false]);
  const last = events.findLast((e) => e.type === 'agent_activity');
  assert.equal(last?.type === 'agent_activity' && last.programEnded, true);
});
