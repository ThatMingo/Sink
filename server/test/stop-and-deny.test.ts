// Stop really stops the agent, and Deny really tells it no. Until 2026-12-27 no unit test noticed when Sink told Claude
// Code nothing on Stop, when a Deny reached Codex or Pi as a yes, or when the Stop and answer addresses did something
// else than asked: only agents that ended by themselves, and only Approve, were tried.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { TurnStatus } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import { createPiConnector } from '../src/connectors/pi.js';
import type {
  ApprovalResolution,
  ConnectorApprovalRequest,
  HarnessConnector,
  SendTurnContext,
} from '../src/connectors/types.js';
import {
  fakeClaudeSdkEntry,
  turnContext,
  withEnv,
  writeFakeClaudeSdk,
  writeFakeCodex,
  writeFakePi,
} from './fake-harnesses.js';
import { withSinkServer } from './sink-server.js';
import {
  createMockConnector,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  waitFor,
  type TestWorkspace,
} from './test-helpers.js';

const MODEL = 'sink-box-1/qwen';

/** Runs with a workspace, a project and a connector that is closed at the end. */
async function withConnector(
  make: (ws: TestWorkspace) => HarnessConnector,
  run: (
    connector: HarnessConnector,
    context: (patch?: Partial<SendTurnContext>) => SendTurnContext,
  ) => Promise<void>,
  ws: TestWorkspace,
): Promise<void> {
  const connector = make(ws);
  try {
    const project = await ws.store.createNewProject('stop-and-deny');
    await run(connector, (patch) => turnContext(ws, project, { model: MODEL, ...patch }));
  } finally {
    await connector.closeAllProcesses();
    ws.cleanup();
  }
}

const options = (ws: TestWorkspace) => ({
  dataDir: ws.dataDir,
  harnessesDir: ws.harnessesDir,
  litellm: () => defaultLiteLLMRuntime({ providers: [testProvider()] }),
});

/** How the turn ended, as Sink is told. */
function watch(): { onEvent: SendTurnContext['onEvent']; ended: TurnStatus[] } {
  const ended: TurnStatus[] = [];
  return {
    ended,
    onEvent: (e) => {
      if (e.type === 'completed') ended.push(e.status);
    },
  };
}

describe('Stop: Claude Code', () => {
  const claude = (ws: TestWorkspace) =>
    createClaudeConnector({ ...options(ws), sdkEntryForTests: fakeClaudeSdkEntry(ws) });

  it('is told to stop, ends the reply as stopped, and takes the next message in the same program', async () => {
    const ws = createTestWorkspace();
    const state = writeFakeClaudeSdk(ws);
    await withConnector(
      claude,
      async (connector, context) => {
        state.script = [{ until_stopped: true }];
        const first = watch();
        const turn = connector.sendTurn(context({ turnId: 'turn-1', onEvent: first.onEvent }));
        await waitFor(() => state.sent.length === 1, 'the message to reach Claude Code');
        await connector.interruptTurn('sess', 'another-turn');
        assert.equal(state.interrupted, 0, 'Stop for a reply that already ended stops nothing');
        await connector.interruptTurn('sess', 'turn-1');
        await turn;
        assert.equal(state.interrupted, 1);
        assert.deepEqual(first.ended, ['interrupted']);
        const next = watch();
        await connector.sendTurn(context({ text: 'and now', onEvent: next.onEvent }));
        assert.deepEqual(next.ended, ['completed']);
        assert.equal(state.started, 1, 'Stop does not cost the running program');
      },
      ws,
    );
  });

  it("is told to stop when Sink ends the reply through the turn's own signal", async () => {
    const ws = createTestWorkspace();
    const state = writeFakeClaudeSdk(ws);
    await withConnector(
      claude,
      async (connector, context) => {
        state.script = [{ until_stopped: true }];
        const stop = new AbortController();
        const seen = watch();
        const turn = connector.sendTurn(context({ signal: stop.signal, onEvent: seen.onEvent }));
        await waitFor(() => state.sent.length === 1, 'the message to reach Claude Code');
        stop.abort();
        await turn;
        assert.equal(state.interrupted, 1);
        assert.deepEqual(seen.ended, ['interrupted']);
      },
      ws,
    );
  });

  it('that does not take the stop is closed, so the reply ends all the same', async () => {
    const ws = createTestWorkspace();
    const state = writeFakeClaudeSdk(ws);
    state.refuse.add('interrupt');
    await withConnector(
      claude,
      async (connector, context) => {
        state.script = [{ until_stopped: true }];
        const seen = watch();
        const turn = connector.sendTurn(context({ onEvent: seen.onEvent }));
        await waitFor(() => state.sent.length === 1, 'the message to reach Claude Code');
        await connector.interruptTurn('sess');
        await turn;
        assert.deepEqual(seen.ended, ['interrupted']);
        assert.deepEqual(connector.listRunningProcesses(), []);
      },
      ws,
    );
  });
});

const THREAD = {
  'thread/start': { thread: { id: 't1' } },
  'turn/start': { turn: { id: 'turn-1' } },
};
const turnEnded = (status: string) => ({
  method: 'turn/completed',
  params: { threadId: 't1', turn: { id: 'turn-1', status, items: [] } },
});
const isMessage = (m: Record<string, unknown>, method: string) => m.method === method;

describe('Stop: Codex', () => {
  it('is told which reply to stop, and the reply ends as stopped', async () => {
    const ws = createTestWorkspace();
    const fake = writeFakeCodex(ws, {
      results: THREAD,
      notify: { 'turn/interrupt': [turnEnded('interrupted')] },
    });
    await withEnv({ CODEX_BIN: fake.bin }, () =>
      withConnector(
        (w) => createCodexConnector(options(w)),
        async (connector, context) => {
          const seen = watch();
          let begun = false;
          const turn = connector.sendTurn(
            context({
              onEvent: (e) => {
                if (e.type === 'external_turn_id') begun = true;
                seen.onEvent(e);
              },
            }),
          );
          await waitFor(() => begun, 'Codex to begin');
          await connector.interruptTurn('sess');
          await turn;
          assert.deepEqual(
            fake
              .sent()
              .filter((m) => isMessage(m, 'turn/interrupt'))
              .map((m) => m.params),
            [{ threadId: 't1', turnId: 'turn-1' }],
          );
          assert.deepEqual(seen.ended, ['interrupted']);
        },
        ws,
      ),
    );
  });
});

/** What Codex gets for its question when the user presses this button (null: the card is taken away, as by Stop). */
async function codexGets(
  method: string,
  params: object,
  button: string | null,
  more: Partial<ApprovalResolution> = {},
): Promise<unknown> {
  const ws = createTestWorkspace();
  const fake = writeFakeCodex(ws, {
    results: THREAD,
    notify: {
      'turn/start': [
        {
          id: 'question',
          method,
          params: { threadId: 't1', conversationId: 't1', turnId: 'turn-1', ...params },
        },
      ],
      'turn/interrupt': [turnEnded('interrupted')],
    },
  });
  let answer: unknown;
  await withEnv({ CODEX_BIN: fake.bin }, () =>
    withConnector(
      (w) => createCodexConnector(options(w)),
      async (connector, context) => {
        const stop = new AbortController();
        const turn = connector.sendTurn(
          context({ signal: stop.signal, requestApproval: press(button, more) }),
        );
        const answered = () => fake.sent().find((m) => m.id === 'question');
        await waitFor(() => answered() !== undefined, `an answer to ${method}`);
        answer = answered()!.result;
        stop.abort();
        await turn;
      },
      ws,
    ),
  );
  return answer;
}

/** Presses the button with this name on the card (it has to be there). */
function press(button: string | null, more: Partial<ApprovalResolution> = {}) {
  return async (request: ConnectorApprovalRequest): Promise<ApprovalResolution> => {
    if (button === null) return { approvalId: request.id, optionId: 'cancel', cancelled: true };
    const option = request.options.find((o) => o.label === button);
    assert.ok(option, `a button "${button}" among ${request.options.map((o) => o.label)}`);
    return { approvalId: request.id, optionId: option.id, ...more };
  };
}

describe('Deny stays Deny: Codex gets exactly what the user pressed', () => {
  const permissions = { network: { enabled: true } };
  const rejected = { decision: { denied: { rejection: 'Denied by user' } } };
  const question = {
    id: 'q1',
    header: 'Colour',
    question: 'Which one?',
    isOther: true,
    isSecret: false,
    options: [
      { label: 'Red', description: '' },
      { label: 'Blue', description: '' },
    ],
  };
  const cases: Array<{
    what: string;
    method: string;
    params: object;
    /** Each button and what Codex gets for it; the empty name is a card that was taken away. */
    buttons: Record<string, unknown>;
  }> = [
    {
      what: 'a command',
      method: 'item/commandExecution/requestApproval',
      params: { itemId: 'i1', command: 'rm -r build', cwd: '/tmp' },
      buttons: {
        Approve: { decision: 'accept' },
        'Allow for session': { decision: 'acceptForSession' },
        Deny: { decision: 'decline' },
        'Cancel turn': { decision: 'cancel' },
        '': { decision: 'cancel' },
      },
    },
    {
      what: 'a file change',
      method: 'item/fileChange/requestApproval',
      params: { itemId: 'i1' },
      buttons: {
        Approve: { decision: 'accept' },
        'Allow for session': { decision: 'acceptForSession' },
        Deny: { decision: 'decline' },
        'Cancel turn': { decision: 'cancel' },
        '': { decision: 'cancel' },
      },
    },
    {
      what: 'more permissions',
      method: 'item/permissions/requestApproval',
      params: { itemId: 'i1', cwd: '/tmp', reason: null, permissions },
      buttons: {
        'Approve for this turn': { permissions, scope: 'turn' },
        'Allow for session': { permissions, scope: 'session' },
        Deny: { permissions: {}, scope: 'turn' },
        '': { permissions: {}, scope: 'turn' },
      },
    },
    {
      what: "an MCP server's tool",
      method: 'mcpServer/elicitation/request',
      params: {
        serverName: 'docs',
        mode: 'form',
        message: 'Run it?',
        _meta: {
          codex_approval_kind: 'mcp_tool_call',
          tool_name: 'search',
          persist: ['session'],
        },
      },
      buttons: {
        Approve: { action: 'accept', content: {}, _meta: null },
        'Allow for session': { action: 'accept', content: {}, _meta: { persist: 'session' } },
        Deny: { action: 'decline', content: null, _meta: null },
        '': { action: 'cancel', content: null, _meta: null },
      },
    },
    {
      what: 'a command, the older way',
      method: 'execCommandApproval',
      params: { callId: 'c1', command: ['rm', 'x'], cwd: '/tmp', reason: null },
      buttons: {
        Approve: { decision: 'approved' },
        Deny: rejected,
        '': { decision: 'abort' },
      },
    },
    {
      what: 'a file change, the older way',
      method: 'applyPatchApproval',
      params: { callId: 'c1', fileChanges: {}, reason: null, grantRoot: null },
      buttons: {
        Approve: { decision: 'approved' },
        Deny: rejected,
        '': { decision: 'abort' },
      },
    },
    {
      what: 'a question with choices',
      method: 'item/tool/requestUserInput',
      params: { itemId: 'i1', questions: [question] },
      buttons: {
        Blue: { answers: { q1: { answers: ['Blue'] } } },
        Cancel: { answers: { q1: { answers: [] } } },
        '': { answers: { q1: { answers: [] } } },
      },
    },
  ];
  for (const { what, method, params, buttons } of cases)
    it(what, async () => {
      // One after the other: each starts a program, and the environment variable for it is the whole test file's.
      for (const [button, wanted] of Object.entries(buttons))
        assert.deepEqual(await codexGets(method, params, button || null), wanted, button);
    });

  it("a typed answer arrives with the user's words", async () => {
    const params = { itemId: 'i1', questions: [question] };
    assert.deepEqual(
      await codexGets('item/tool/requestUserInput', params, 'Submit custom answer', {
        inputValue: 'Green, please',
      }),
      { answers: { q1: { answers: ['Green, please'] } } },
    );
  });
});

/** What Pi gets for its question when the user presses this button. */
async function piGets(
  question: object,
  button: string | null,
  more?: Partial<ApprovalResolution>,
): Promise<unknown> {
  const ws = createTestWorkspace();
  const fake = writeFakePi(ws, {
    promptEvents: [{ type: 'extension_ui_request', id: 'ui-1', title: 'Sure?', ...question }],
  });
  let answers: unknown[] = [];
  await withEnv({ SINK_PI_BIN: fake.bin }, () =>
    withConnector(
      (w) => createPiConnector(options(w)),
      async (connector, context) => {
        const permissionModes = { piPermissions: 'allow' };
        await connector.sendTurn(
          context({ permissionModes, requestApproval: press(button, more) }),
        );
        answers = fake.sent().filter((m) => m.type === 'extension_ui_response');
      },
      ws,
    ),
  );
  assert.equal(answers.length, 1, 'one answer');
  const { type: _type, id, ...answer } = answers[0] as Record<string, unknown>;
  assert.equal(id, 'ui-1');
  return answer;
}

describe('Deny stays Deny: Pi gets exactly what the user pressed', () => {
  it('a yes-or-no question', async () => {
    const question = { method: 'confirm', message: 'Delete the folder?' };
    assert.deepEqual(await piGets(question, 'Deny'), { confirmed: false });
    assert.deepEqual(await piGets(question, 'Approve'), { confirmed: true });
    assert.deepEqual(await piGets(question, null), { cancelled: true });
  });

  it("a question with a typed answer: the user's words arrive, and Cancel sends none", async () => {
    for (const method of ['input', 'editor']) {
      const typed = { inputValue: 'two\nlines' };
      assert.deepEqual(await piGets({ method }, 'Submit', typed), { value: 'two\nlines' });
      assert.deepEqual(await piGets({ method }, 'Cancel', typed), { cancelled: true });
    }
  });
});

describe('The buttons Stop, Approve and Deny, through their web addresses', () => {
  /** An agent whose replies run until Stop; it notes every Stop it is told of. */
  const running = () => {
    const stops: Array<[string, string | undefined]> = [];
    const texts: string[] = [];
    const connector = createMockConnector('codex', {
      async sendTurn(ctx) {
        texts.push(ctx.text);
        await new Promise<void>((resolve) => ctx.signal.addEventListener('abort', () => resolve()));
        ctx.onEvent({ type: 'completed', status: 'interrupted', answerText: '' });
      },
      async interruptTurn(sessionId, turnId) {
        stops.push([sessionId, turnId]);
      },
    });
    return { connector, stops, texts };
  };

  it('Stop ends the reply of that chat, and of no other', async () => {
    const agent = running();
    await withSinkServer({ codex: agent.connector }, async ({ ws, call, startChat }) => {
      const one = await startChat('codex', 'one');
      const two = await startChat('codex', 'two');
      await waitFor(() => agent.texts.length === 2, 'both replies');
      const turnOf = (id: string) => ws.store.getSessionTurns(id).at(-1)!;
      const turnId = turnOf(one.id).id;
      await call('POST', `/sessions/${one.id}/interrupt`, { turnId: 'an-older-one' }, 409);
      assert.deepEqual(agent.stops, [], 'Stop for a reply that already ended stops nothing');
      await call('POST', `/sessions/${one.id}/interrupt`, { turnId });
      assert.deepEqual(agent.stops, [[one.id, turnId]]);
      await waitFor(() => turnOf(one.id).status === 'interrupted', 'the first reply to end');
      assert.equal(turnOf(two.id).status, 'running');
      await call('POST', `/sessions/${two.id}/interrupt`);
      await waitFor(() => turnOf(two.id).status === 'interrupted', 'the second reply to end');
    });
  });

  it('the agent gets the button that was pressed and the words that were typed', async () => {
    const got: ApprovalResolution[] = [];
    const connector = createMockConnector('codex', {
      async sendTurn(ctx) {
        got.push(
          await ctx.requestApproval({
            id: `ask-${ctx.sessionId}`,
            kind: 'command',
            title: 'Run command',
            command: 'rm -r build',
            options: [
              { id: 'yes', label: 'Approve', style: 'harness', role: 'approve' },
              { id: 'no', label: 'Deny', style: 'destructive', role: 'deny' },
            ],
          }),
        );
        ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
      },
    });
    await withSinkServer({ codex: connector }, async ({ ws, call, startChat }) => {
      for (const [optionId, inputValue] of [['no'], ['yes'], ['no', 'use another folder']]) {
        const before = got.length;
        const chat = await startChat('codex', 'clean up');
        await waitFor(() => ws.store.getSession(chat.id)!.signs.approval, 'the card');
        const id = `ask-${chat.id}`;
        assert.equal(got.length, before, 'nothing goes on before the user answers');
        await call('POST', `/approvals/${id}/resolve`, {}, 400);
        await call('POST', `/approvals/${id}/resolve`, { optionId, inputValue });
        await waitFor(() => got.length === before + 1, 'the answer to reach the agent');
        assert.equal(got[before].optionId, optionId);
        assert.equal(got[before].inputValue, inputValue);
        assert.equal(Boolean(got[before].cancelled), false);
      }
    });
  });
});
