import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  HARNESS_IDS,
  attachmentRefusal,
  findFormProblem,
  parseUnifiedDiff,
  unknownCapabilities,
  type ApprovalFormAnswers,
  type Attachment,
  type ResolveApprovalRequest,
  type Session,
  type Turn,
} from '@sink/shared';
import { buildMcpElicitationForm, mcpContentFromForm } from '../src/connectors/approval-forms.js';
import {
  buildClaudeApprovalRequest,
  claudeTranscriptFromLines,
  resolveClaudeApprovalToPermissionResult,
  type ClaudeCanUseToolContext,
} from '../src/connectors/claude-utils.js';
import { createClaudeConnector } from '../src/connectors/claude.js';
import {
  activeCodexTurnId,
  mapCodexThreadToTranscript,
  isCodexSubagent,
  buildCodexUserInputs,
  buildMcpElicitationApprovalRequest,
  buildUserInputApprovalRequest,
  codexUserInputAnswers,
  mcpElicitationResponse,
} from '../src/connectors/codex-mapper.js';
import type { CodexThread } from '../src/connectors/codex-rpc.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import { scanCodexSessionsOnDisk } from '../src/connectors/codex/session-files.js';
import { createPiConnector } from '../src/connectors/pi.js';
import type { ConnectorApprovalRequest, SendTurnContext } from '../src/connectors/types.js';
import { getPiAgentDir } from '../src/agents/paths.js';
import { findInvalidSetting } from '../src/settings-validation.js';
import { SinkStore } from '../src/store.js';
import {
  turnContext,
  withEnv,
  writeFakeClaudeSdk,
  fakeClaudeSdkEntry,
  writeFakeCodex,
  installFakePiAddOn,
  writeFakePi,
} from './fake-harnesses.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
  useTestProviders,
} from './test-helpers.js';

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await tick(10);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

/** A provider for the harnesses (going public, step 10: a chat's model is always a provider's). */
const BOX_RUNTIME = defaultLiteLLMRuntime({ providers: [testProvider()] });

const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];

/** Closed after the test, also when a check failed: a left over process would keep the run waiting. */
function closeLater<T extends { closeAllProcesses: () => Promise<void> }>(connector: T): T {
  opened.push(connector);
  return connector;
}

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void> | void): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    for (const connector of opened.splice(0)) await connector.closeAllProcesses();
    await tick(20);
    ws.cleanup();
  }
}

async function makeSession(ws: TestWorkspace, patch: Partial<Session> = {}): Promise<Session> {
  const projectId =
    patch.projectId ?? (await ws.store.createNewProject(`p-${crypto.randomUUID()}`)).id;
  return ws.store.upsertSession({
    id: crypto.randomUUID(),
    projectId,
    harnessId: 'codex',
    externalSessionId: null,
    externalSessionPath: null,
    title: 'Test session',
    customLabel: null,
    pinned: false,
    worktreeBranch: null,
    createdAt: new Date(0).toISOString(),
    lastActivityAt: new Date(0).toISOString(),
    approvalMode: 'ask',
    model: null,
    effort: null,
    extraControlValues: {},
    contextUsage: null,
    signs: {
      approval: false,
      approvalCount: 0,
      working: false,
      workingOutside: false,
      failed: false,
      newMessages: false,
      readOnly: false,
    },
    readOnly: false,
    readOnlyReason: null,
    createdOutsideSink: false,
    supportsDelete: true,
    lastReadTurnId: null,
    activeTurnId: null,
    queuedMessages: [],
    draft: { text: '', attachments: [], updatedAt: new Date(0).toISOString() },
    ...patch,
  });
}

function attachment(patch: Partial<Attachment>): Attachment {
  return {
    id: 'att',
    name: 'file.bin',
    kind: 'file',
    mimeType: 'application/octet-stream',
    size: 4,
    createdAt: new Date().toISOString(),
    ...patch,
  } as Attachment;
}

function jsonLinesOf(file: string): Record<string, unknown>[] {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function claudeFor(ws: TestWorkspace) {
  return closeLater(
    createClaudeConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => BOX_RUNTIME,
      sdkEntryForTests: fakeClaudeSdkEntry(ws),
    } as Parameters<typeof createClaudeConnector>[0]),
  );
}

const CLAUDE_CONTEXT = {
  signal: new AbortController().signal,
  toolUseID: 'tool-1',
  suggestions: [],
} as unknown as ClaudeCanUseToolContext;

const QUESTIONS = {
  questions: [
    {
      question: 'Which colour?',
      header: 'Colour',
      multiSelect: false,
      options: [{ label: 'Red' }, { label: 'Blue', description: 'Like the sky' }],
    },
    {
      question: 'Which parts?',
      header: 'Parts',
      multiSelect: true,
      options: [{ label: 'Top' }, { label: 'Side' }, { label: 'Bottom' }],
    },
  ],
};

describe('Group 4 — What Sink says is what the harness did', () => {
  it('SINK-17: an effort Claude Code refuses is reported and not recorded as applied', () =>
    withWorkspace(async (ws) => {
      const state = writeFakeClaudeSdk(ws);
      const claude = claudeFor(ws);
      const project = await ws.store.createNewProject('p17');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/m-1', effort: 'low' }));
      state.refuse.add('effort');
      await assert.rejects(() => claude.setEffort!('sess', 'high'), /effort refused/);
      state.refuse.clear();
      const done: unknown[] = [];
      await claude.sendTurn(
        turnContext(ws, project, { model: 'sink-box-1/m-1', onEvent: (e) => done.push(e) }),
      );
      assert.equal(state.sent[1].effort, 'low', 'the turn ran with the effort it really had');
      const completed = done.find((e) => (e as { type: string }).type === 'completed') as {
        effortUsed?: string;
      };
      assert.equal(completed.effortUsed, 'low');
      await claude.closeAllProcesses();
    }));

  it("a turn without a level (a model with none) doesn't get the level picked before (GPT's re-check of the recovery, A)", () =>
    withWorkspace(async (ws) => {
      const state = writeFakeClaudeSdk(ws);
      const claude = claudeFor(ws);
      const project = await ws.store.createNewProject('p17b');
      await claude.setEffort!('sess', 'high');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/m-1', effort: null }));
      assert.equal(state.sent[0].effort ?? null, null);
      await claude.closeAllProcesses();
    }));

  it('SINK-17/18: the session keeps its old effort or model when the harness refuses a new one', () =>
    withWorkspace(async (ws) => {
      const refuse = async () => {
        throw new Error('no such thing');
      };
      const mgr = createTestSessionManager(ws, {
        codex: createMockConnector('codex', { setModel: refuse, setEffort: refuse }),
      });
      const session = await makeSession(ws, { model: 'old-model', effort: 'low' });
      await assert.rejects(
        () => mgr.updateSession(session.id, { effort: 'high' }),
        /no such thing/,
      );
      await assert.rejects(() => mgr.updateSession(session.id, { model: 'new' }), /no such thing/);
      const now = ws.store.getSession(session.id)!;
      assert.equal(now.effort, 'low');
      assert.equal(now.model, 'old-model');
    }));

  it('SINK-18: Claude Code restarts with the chosen model when a running one refuses it', () =>
    withWorkspace(async (ws) => {
      const state = writeFakeClaudeSdk(ws);
      const claude = claudeFor(ws);
      const project = await ws.store.createNewProject('p18');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/m-1' }));
      state.refuse.add('setModel');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/m-2', text: 'second' }));
      assert.equal(state.started, 2);
      // A provider's model by its picker name (review M3, finding 10).
      assert.equal(state.sent[1].model, 'sink-box-1/m-2');
      assert.equal(state.sent[1].resume, 'claude-ext', 'the conversation goes on');
      await claude.closeAllProcesses();
    }));

  for (const [command, patch] of [
    ['set_model', { model: 'sink-box-1/some-model' }],
    ['set_thinking_level', { effort: 'high' }],
  ] as Array<[string, Partial<SendTurnContext>]>) {
    it(`SINK-18: Pi does not get the message when it refuses ${command}`, () =>
      withWorkspace(async (ws) => {
        const fake = writeFakePi(ws, { fail: [command] });
        await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
          const pi = closeLater(
            createPiConnector({
              dataDir: ws.dataDir,
              harnessesDir: ws.harnessesDir,
              litellm: () => BOX_RUNTIME,
            }),
          );
          const project = await ws.store.createNewProject('p18b');
          await assert.rejects(
            () =>
              pi.sendTurn(
                turnContext(ws, project, { permissionModes: { piPermissions: 'allow' }, ...patch }),
              ),
            /Pi could not switch/,
          );
          assert.ok(fake.sent().some((m) => m.type === command));
          assert.ok(!fake.sent().some((m) => m.type === 'prompt'));
          await pi.closeAllProcesses();
        });
      }));
  }

  it('SINK-20: a refused delete keeps the session and says why', () =>
    withWorkspace(async (ws) => {
      const mgr = createTestSessionManager(ws, {
        codex: createMockConnector('codex', {
          async deleteSession() {
            throw new Error('still in use');
          },
        }),
      });
      const session = await makeSession(ws, { externalSessionId: 'thr-1' });
      await assert.rejects(() => mgr.deleteSession(session.id), /could not delete.*still in use/);
      assert.ok(ws.store.getSession(session.id));
      assert.ok(!ws.events.some((e) => e.type === 'session_deleted'));
    }));

  it('SINK-20: Codex delete never turns into archive', () =>
    withWorkspace(async (ws) => {
      const fake = writeFakeCodex(ws, { fail: ['thread/delete'] });
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const codex = closeLater(
          createCodexConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => BOX_RUNTIME,
          }),
        );
        const project = await ws.store.createNewProject('p20');
        await assert.rejects(
          () => codex.deleteSession!(project.path, 'thr-1', { dataDir: ws.dataDir }),
          /refused by the fake/,
        );
        const methods = fake.sent().map((m) => m.method);
        assert.ok(methods.includes('thread/delete'));
        assert.ok(!methods.includes('thread/archive'));
        await codex.closeAllProcesses();
      });
    }));

  it('SINK-20: Claude Code delete goes through the SDK, and a failure is not success', () =>
    withWorkspace(async (ws) => {
      const state = writeFakeClaudeSdk(ws);
      const claude = claudeFor(ws);
      const project = await ws.store.createNewProject('p20c');
      await claude.deleteSession!(project.path, 'one', {});
      assert.deepEqual(state.deleted, ['one']);
      assert.equal(state.deletedWithStore, true, 'the SDK reaches the files through the Workspace');

      state.deleteError = new Error('disk is read-only');
      await assert.rejects(() => claude.deleteSession!(project.path, 'two', {}), /read-only/);
    }));

  it('SINK-23: Pi no longer claims a queue Sink does not use, and Stop gives steered messages back', () =>
    withWorkspace(async (ws) => {
      const fake = writeFakePi(ws, { hold: true, steering: ['also do this'] });
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = closeLater(
          createPiConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => BOX_RUNTIME,
          }),
        );
        assert.equal('queueFollowUp' in pi, false);
        useTestProviders(ws);
        const mgr = createTestSessionManager(ws, { pi });
        const session = await makeSession(ws, {
          harnessId: 'pi',
          permissionModes: { piPermissions: 'allow' },
        });
        await mgr.sendTurn(session.id, { text: 'work', attachments: [] });
        await waitFor(() => fake.sent().some((m) => m.type === 'prompt'), 'the turn');
        await tick(50);
        assert.equal(await mgr.steerSession(session.id, 'also do this'), true);
        await mgr.interruptSession(session.id);
        await waitFor(() => fake.sent().some((m) => m.type === 'abort'), 'the abort');
        await waitFor(
          () => ws.store.getSessionTurns(session.id)[0].completedAt !== null,
          'the end',
        );

        const order = fake.sent().map((m) => m.type);
        assert.ok(order.indexOf('clear_queue') < order.indexOf('abort'));
        assert.deepEqual(
          ws.store.getSession(session.id)!.queuedMessages.map((q) => q.text),
          ['also do this'],
        );
        assert.ok(
          !ws.store.getSessionTurns(session.id)[0].workItems.some((i) => i.type === 'steer'),
          'it is not shown as sent',
        );
        // Stop does not send it by itself.
        await tick(100);
        assert.equal(fake.sent().filter((m) => m.type === 'prompt').length, 2);
        await pi.closeAllProcesses();
      });
    }));
});

describe('Group 4 — Observations with a clear fix', () => {
  it('Update asks first while a session works, and never stops it', () =>
    withWorkspace(async (ws) => {
      let finish: (() => void) | undefined;
      let updates = 0;
      let retired = 0;
      const closed: string[] = [];
      const mgr = createTestSessionManager(ws, {
        codex: createMockConnector('codex', {
          async sendTurn(ctx) {
            await new Promise<void>((resolve) => {
              finish = resolve;
            });
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'all done' });
          },
          async updateHarness() {
            updates += 1;
            return { ok: true, newVersion: '2.0.0' };
          },
          listRunningProcesses: () =>
            [
              { processId: 'busy', working: true },
              { processId: 'idle', working: false },
            ] as never,
          async closeProcess(id) {
            closed.push(id);
          },
          async closeAllProcesses() {
            closed.push('all');
          },
          retireProcesses() {
            retired += 1;
          },
        }),
      });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'long work', attachments: [] });
      await waitFor(() => finish !== undefined, 'the turn');

      await assert.rejects(
        () => mgr.updateHarness('codex'),
        (err: { statusCode?: number }) => err.statusCode === 409,
      );
      assert.equal(updates, 0);

      assert.equal((await mgr.updateHarness('codex', true)).ok, true);
      assert.deepEqual(closed, ['idle']);
      assert.equal(retired, 1);
      finish!();
      await waitFor(() => ws.store.getSessionTurns(session.id)[0].completedAt !== null, 'the end');
      const turn = ws.store.getSessionTurns(session.id)[0];
      assert.equal(turn.status, 'completed');
      assert.equal(turn.answerText, 'all done');
    }));

  it('After an update a session continues in a new program from its next turn', () =>
    withWorkspace(async (ws) => {
      const state = writeFakeClaudeSdk(ws);
      const claude = claudeFor(ws);
      const project = await ws.store.createNewProject('upd');
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/m' }));
      claude.retireProcesses!();
      await claude.sendTurn(turnContext(ws, project, { model: 'sink-box-1/m' }));
      assert.equal(state.started, 2);
      assert.equal(state.sent[1].resume, 'claude-ext');

      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = closeLater(
          createPiConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => BOX_RUNTIME,
          }),
        );
        const ctx = turnContext(ws, project, { permissionModes: { piPermissions: 'allow' } });
        await pi.sendTurn(ctx);
        const first = pi.listRunningProcesses()[0].processId;
        pi.retireProcesses!();
        await pi.sendTurn(ctx);
        assert.equal(pi.listRunningProcesses().length, 1);
        assert.notEqual(pi.listRunningProcesses()[0].processId, first);
      });
    }));

  it("SINK-04: Pi's permission question is shown as Pi wrote it", () =>
    withWorkspace(async (ws) => {
      installFakePiAddOn(ws);
      const command = 'echo one\n\nMatched nothing.\n\nrm -rf important';
      const title = `pi-kit permissions\n\n  bash: ${command}`;
      const fake = writeFakePi(ws, {
        select: {
          title,
          options: ['Allow once', 'Allow for this session', 'Deny', 'Deny with message…'],
        },
      });
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = closeLater(
          createPiConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => BOX_RUNTIME,
          }),
        );
        const asked: ConnectorApprovalRequest[] = [];
        await pi.sendTurn(
          turnContext(ws, await ws.store.createNewProject('perm'), {
            permissionModes: { piPermissions: 'rules' },
            requestApproval: async (req) => {
              asked.push(req);
              const deny = req.options.find((o) => o.shortcut === 'deny')!;
              return { approvalId: req.id, optionId: deny.id };
            },
          }),
        );
        assert.equal(asked[0].title, 'Pi wants to run a command');
        assert.equal(asked[0].command, `  bash: ${command}`);
        assert.deepEqual(
          asked[0].options.map((o) => [o.label, o.shortcut]),
          [
            ['Allow once', 'approve'],
            ['Allow for this session', undefined],
            ['Deny', 'deny'],
            ['Deny with message…', undefined],
          ],
        );
        assert.equal(fake.sent().find((m) => m.type === 'extension_ui_response')!.value, 'Deny');
      });
    }));

  it("SINK-04: another extension's choices get no meaning from how they sound", () =>
    withWorkspace(async (ws) => {
      const fake = writeFakePi(ws, { select: { title: 'Deploy?', options: ['Yes', 'No'] } });
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = closeLater(
          createPiConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => BOX_RUNTIME,
          }),
        );
        const asked: ConnectorApprovalRequest[] = [];
        await pi.sendTurn(
          turnContext(ws, await ws.store.createNewProject('perm2'), {
            permissionModes: { piPermissions: 'allow' },
            requestApproval: async (req) => {
              asked.push(req);
              return { approvalId: req.id, optionId: req.options[1].id };
            },
          }),
        );
        assert.ok(asked[0].options.every((o) => !o.shortcut));
        assert.equal(fake.sent().find((m) => m.type === 'extension_ui_response')!.value, 'No');
      });
    }));

  it("SINK-33: an extension's file name says nothing about what it does", () =>
    withWorkspace(async (ws) => {
      const fake = writeFakePi(ws);
      const extDir = path.join(getPiAgentDir(ws.dataDir), 'extensions');
      fs.mkdirSync(extDir, { recursive: true });
      fs.writeFileSync(path.join(extDir, 'stargate-approval-theme.ts'), '');
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = closeLater(
          createPiConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => BOX_RUNTIME,
          }),
        );
        const status = await pi.checkHealth(defaultLiteLLMRuntime(), {
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
        });
        assert.ok(!status.warnings.some((w) => w.code === 'pi_double_prompt'));
      });
    }));

  it('A Pi conversation that can not be read is an error, not an empty chat', () =>
    withWorkspace(async (ws) => {
      const pi = createPiConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => BOX_RUNTIME,
      });
      const dir = path.join(getPiAgentDir(ws.dataDir), 'sessions', 'x');
      const file = path.join(dir, 'abc.jsonl');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, '{"type":"session","id":"abc"}\n');
      fs.chmodSync(file, 0o000);
      await assert.rejects(
        () => pi.loadSessionTranscript('/tmp', 'abc', { externalSessionPath: file }),
        /EACCES|permission/i,
      );
      fs.chmodSync(file, 0o600);
    }));
});

describe('Group 4 — Questions from a harness', () => {
  it('SINK-25: every Claude Code question keeps its own choices and answer', async () => {
    const request = await buildClaudeApprovalRequest({
      approvalId: 'a',
      toolName: 'AskUserQuestion',
      input: QUESTIONS,
      context: CLAUDE_CONTEXT,
      projectPath: '/tmp',
    });
    assert.equal(request.form!.length, 2);
    assert.deepEqual(
      request.form!.map((f) => [f.label, f.kind, f.options!.map((o) => o.label)]),
      [
        ['Which colour?', 'single', ['Red', 'Blue']],
        ['Which parts?', 'multi', ['Top', 'Side', 'Bottom']],
      ],
    );
    const [colour, parts] = request.form!;
    const submit = request.options.find((o) => o.submitsForm)!;
    const result = resolveClaudeApprovalToPermissionResult(
      request,
      QUESTIONS,
      {
        approvalId: 'a',
        optionId: submit.id,
        formAnswers: {
          [colour.id]: { selected: [colour.options![1].id] },
          [parts.id]: { selected: [parts.options![0].id, parts.options![2].id], text: 'the lid' },
        },
      },
      'tool-1',
    );
    assert.deepEqual(result, {
      behavior: 'allow',
      updatedInput: {
        ...QUESTIONS,
        answers: { 'Which colour?': 'Blue', 'Which parts?': 'Top, Bottom, the lid' },
      },
      toolUseID: 'tool-1',
    });
  });

  it('SINK-25: an answer is never made up or repeated', async () => {
    const request = await buildClaudeApprovalRequest({
      approvalId: 'a',
      toolName: 'AskUserQuestion',
      input: QUESTIONS,
      context: CLAUDE_CONTEXT,
      projectPath: '/tmp',
    });
    const submit = request.options.find((o) => o.submitsForm)!.id;
    const none = resolveClaudeApprovalToPermissionResult(
      request,
      QUESTIONS,
      { approvalId: 'a', optionId: submit, formAnswers: {} },
      'tool-1',
    );
    assert.equal(none.behavior, 'deny');
    const one = resolveClaudeApprovalToPermissionResult(
      request,
      QUESTIONS,
      {
        approvalId: 'a',
        optionId: submit,
        formAnswers: { [request.form![0].id]: { selected: ['o0'] } },
      },
      'tool-1',
    ) as { updatedInput: { answers: unknown } };
    assert.deepEqual(one.updatedInput.answers, { 'Which colour?': 'Red' });
  });

  it('SINK-25: one Claude Code question is answered with its buttons or typed words', async () => {
    const input = { questions: [QUESTIONS.questions[0]] };
    const request = await buildClaudeApprovalRequest({
      approvalId: 'a',
      toolName: 'AskUserQuestion',
      input,
      context: CLAUDE_CONTEXT,
      projectPath: '/tmp',
    });
    const answer = (optionId: string, inputValue?: string) =>
      resolveClaudeApprovalToPermissionResult(
        request,
        input,
        { approvalId: 'a', optionId, inputValue },
        'tool-1',
      ) as { behavior: string; updatedInput?: { answers: unknown } };
    const blue = request.options.find((o) => o.label === 'Blue')!;
    assert.deepEqual(answer(blue.id, 'leftover text').updatedInput!.answers, {
      'Which colour?': 'Blue',
    });
    const typed = request.options.find((o) => o.submitsInput)!;
    assert.deepEqual(answer(typed.id, 'Green').updatedInput!.answers, { 'Which colour?': 'Green' });
    assert.equal(answer(typed.id, '  ').behavior, 'deny');
  });

  it('SINK-29: an MCP form keeps every field, its type and its secret', () => {
    const requestedSchema = {
      type: 'object',
      required: ['name', 'port'],
      properties: {
        name: { type: 'string', title: 'Name' },
        port: { type: 'integer', minimum: 1, maximum: 65535 },
        secure: { type: 'boolean' },
        level: { type: 'string', enum: ['low', 'high'], enumNames: ['Low', 'High'] },
        tags: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } },
        token: { type: 'string', format: 'password' },
      },
    };
    const form = buildMcpElicitationForm(requestedSchema)!;
    assert.deepEqual(
      form.map((f) => [f.id, f.kind, Boolean(f.required), Boolean(f.secret)]),
      [
        ['name', 'text', true, false],
        ['port', 'integer', true, false],
        ['secure', 'boolean', false, false],
        ['level', 'single', false, false],
        ['tags', 'multi', false, false],
        ['token', 'text', false, true],
      ],
    );
    const answers: ApprovalFormAnswers = {
      name: { text: 'box' },
      port: { text: '8080' },
      secure: { checked: false },
      level: { selected: ['o1'] },
      tags: { selected: ['o0', 'o1'] },
    };
    assert.equal(findFormProblem(form, answers), null);
    assert.deepEqual(mcpContentFromForm(requestedSchema, answers), {
      name: 'box',
      port: 8080,
      secure: false,
      level: 'high',
      tags: ['a', 'b'],
    });
    assert.match(findFormProblem(form, { name: { text: 'box' } })!, /port: an answer is needed/);
    assert.match(findFormProblem(form, { ...answers, port: { text: '1.5' } })!, /whole number/);
    assert.match(findFormProblem(form, { ...answers, other: { text: 'x' } })!, /no question/);
  });

  it('SINK-29: an MCP request Sink can not show can only be declined or canceled', () => {
    const params = {
      threadId: 't',
      turnId: 'u',
      serverName: 'srv',
      mode: 'form',
      message: 'Fill in',
      requestedSchema: { type: 'object', properties: { deep: { type: 'object' } } },
    } as unknown as Parameters<typeof buildMcpElicitationApprovalRequest>[1];
    const request = buildMcpElicitationApprovalRequest('a', params);
    assert.deepEqual(
      request.options.map((o) => o.id),
      ['decline', 'cancel'],
    );
    assert.ok(request.blockedWarning);
    assert.deepEqual(
      mcpElicitationResponse(request, params, { approvalId: 'a', optionId: 'accept' }),
      { action: 'cancel', content: null, _meta: null },
    );
  });

  it('SINK-29: Codex questions: each has its own answer, and a secret is typed hidden', () => {
    const questions = [
      {
        id: 'q1',
        header: 'Where',
        question: 'Which server?',
        isOther: false,
        isSecret: false,
        options: [
          { label: 'A', description: '' },
          { label: 'B', description: '' },
        ],
      },
      {
        id: 'q2',
        header: 'Key',
        question: 'The key?',
        isOther: false,
        isSecret: true,
        options: null,
      },
    ] as unknown as Parameters<typeof buildUserInputApprovalRequest>[1];
    const request = buildUserInputApprovalRequest('a', questions, 'item');
    assert.equal(request.form!.find((f) => f.id === 'q2')!.secret, true);
    const submit = request.options.find((o) => o.submitsForm)!.id;
    assert.deepEqual(
      codexUserInputAnswers(request, questions, {
        approvalId: 'a',
        optionId: submit,
        formAnswers: { q1: { selected: ['o1'] }, q2: { text: 's3cret' } },
      }),
      { q1: { answers: ['B'] }, q2: { answers: ['s3cret'] } },
    );
    assert.deepEqual(
      codexUserInputAnswers(request, questions, { approvalId: 'a', optionId: 'cancel' }),
      { q1: { answers: [] }, q2: { answers: [] } },
    );
  });

  it('SINK-25/29: answers are checked before they are sent, and typed values go only to the harness', () =>
    withWorkspace(async (ws) => {
      let got: unknown;
      const request: ConnectorApprovalRequest = {
        id: 'appr-1',
        kind: 'user_input',
        title: 'Question',
        form: [{ id: 'key', label: 'Key', kind: 'text', secret: true, required: true }],
        options: [
          { id: 'submit', label: 'Submit', role: 'custom', submitsForm: true },
          { id: 'typed', label: 'Send', role: 'custom', submitsInput: true },
        ],
      } as ConnectorApprovalRequest;
      const mgr = createTestSessionManager(ws, {
        codex: createMockConnector('codex', {
          async sendTurn(ctx) {
            got = await ctx.requestApproval(request);
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
      });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'go', attachments: [] });
      await waitFor(() => ws.events.some((e) => e.type === 'approval_requested'), 'the question');
      const resolve = (req: ResolveApprovalRequest) =>
        mgr.resolveApproval('appr-1', req, 'tab') as { ok: boolean; statusCode?: number };
      assert.equal(resolve({ optionId: 'submit' }).statusCode, 400);
      assert.equal(resolve({ optionId: 'submit', formAnswers: {} }).statusCode, 400);
      assert.equal(resolve({ optionId: 'typed', inputValue: ' ' }).statusCode, 400);
      const sent = resolve({ optionId: 'submit', formAnswers: { key: { text: 's3cret' } } });
      assert.equal(sent.ok, true);
      await waitFor(() => got !== undefined, 'the answer');
      assert.deepEqual((got as { formAnswers: unknown }).formAnswers, { key: { text: 's3cret' } });
      assert.ok(!JSON.stringify(sent).includes('s3cret'));
      assert.ok(!JSON.stringify(ws.events).includes('s3cret'));
    }));
});

describe('Group 4 — Attachments, steps, diffs, export and settings', () => {
  it('SINK-34: an attachment the harness can not take is refused with the reason', () => {
    const binary = attachment({ name: 'data.zip', mimeType: 'application/zip' });
    const refuse = (harnessId: 'claude' | 'pi' | 'codex', att: Attachment) =>
      attachmentRefusal({ harnessId, harnessName: harnessId, attachment: att });
    assert.match(refuse('claude', binary)!, /data\.zip/);
    assert.match(refuse('pi', binary)!, /data\.zip/);
    assert.equal(refuse('codex', binary), null, 'Codex gets the file itself');
    const image = attachment({ kind: 'image', mimeType: 'image/png', name: 'a.png' });
    assert.equal(refuse('codex', image), null);
    assert.equal(refuse('claude', attachment({ textContent: 'hi' })), null);
  });

  it('SINK-34: the server refuses it too, before anything is sent or queued', () =>
    withWorkspace(async (ws) => {
      let sent = 0;
      const mgr = createTestSessionManager(ws, {
        claude: createMockConnector('claude', {
          async sendTurn(ctx) {
            sent += 1;
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
      });
      const session = await makeSession(ws, { harnessId: 'claude' });
      const att = ws.store.saveAttachmentFile({
        originalName: 'data.zip',
        mimeType: 'application/zip',
        kind: 'file',
        buffer: Buffer.from([0, 1, 2, 3]),
        projectId: session.projectId,
      } as never);
      await assert.rejects(
        async () => mgr.sendTurn(session.id, { text: 'look', attachments: [att] }),
        /data\.zip/,
      );
      await assert.rejects(
        async () => mgr.addQueuedMessage(session.id, 'look', [att]),
        /data\.zip/,
      );
      assert.equal(sent, 0);
      assert.equal(ws.store.getSessionTurns(session.id).length, 0);
    }));

  it('SINK-34: nothing is dropped or turned into something else on the way', () =>
    withWorkspace(async (ws) => {
      assert.throws(
        () =>
          buildCodexUserInputs('', [
            attachment({ kind: 'image', mimeType: 'image/png', name: 'gone.png' }),
          ]),
        /gone\.png/,
      );
      const state = writeFakeClaudeSdk(ws);
      const claude = claudeFor(ws);
      const project = await ws.store.createNewProject('p34');
      await assert.rejects(
        () => claude.sendTurn(turnContext(ws, project, { attachments: [attachment({})] })),
        /file\.bin/,
      );
      assert.equal(state.sent.length, 0);
      await claude.closeAllProcesses();

      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = closeLater(
          createPiConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => BOX_RUNTIME,
          }),
        );
        const events: Array<{ type: string; status?: string; error?: string }> = [];
        await pi.sendTurn(
          turnContext(ws, project, {
            permissionModes: { piPermissions: 'allow' },
            attachments: [attachment({})],
            onEvent: (e) => events.push(e as never),
          }),
        );
        assert.equal(events.find((e) => e.type === 'completed')?.status, 'failed');
        assert.match(JSON.stringify(events), /file\.bin/);
        assert.ok(!fake.sent().some((m) => m.type === 'prompt'));
        await pi.closeAllProcesses();
      });
    }));

  it('SINK-38: a step whose result never came is not called done or failed', () =>
    withWorkspace(async (ws) => {
      const mgr = createTestSessionManager(ws, {
        codex: createMockConnector('codex', {
          async sendTurn(ctx) {
            ctx.onEvent({
              type: 'step_start',
              step: {
                id: 'step-1',
                kind: 'command',
                verb: 'Ran',
                target: 'ls',
                status: 'running',
                startedAt: new Date().toISOString(),
              },
            } as never);
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
      });
      const session = await makeSession(ws);
      await mgr.sendTurn(session.id, { text: 'go', attachments: [] });
      await waitFor(() => ws.store.getSessionTurns(session.id)[0]?.completedAt != null, 'the end');
      const step = ws.store.getSessionTurns(session.id)[0].workItems.find((i) => i.type === 'step');
      assert.ok(step && step.type === 'step');
      assert.equal(step.step.status, 'unknown');
    }));

  it('a turn is never saved as ended while a step, thinking or reply is still open', () =>
    withWorkspace(async (ws) => {
      const mgr = createTestSessionManager(ws, {
        codex: createMockConnector('codex', {
          async sendTurn(ctx) {
            ctx.onEvent({ type: 'thinking_start', itemId: 'think-1' } as never);
            ctx.onEvent({ type: 'thinking_delta', itemId: 'think-1', delta: 'hm' } as never);
            ctx.onEvent({
              type: 'step_start',
              step: {
                id: 'step-1',
                kind: 'command',
                verb: 'Ran',
                target: 'ls',
                status: 'running',
                startedAt: new Date().toISOString(),
              },
            } as never);
            ctx.onEvent({ type: 'text_delta', delta: 'ok' });
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
      });
      const session = await makeSession(ws);
      // Every version of the turn that is saved, as it was at that moment.
      const saves: Turn[] = [];
      const save = ws.store.saveSessionTurns.bind(ws.store);
      ws.store.saveSessionTurns = (sessionId, turns) => {
        saves.push(...(JSON.parse(JSON.stringify(turns)) as Turn[]));
        return save(sessionId, turns);
      };
      const saveLive = ws.store.saveLiveTurn.bind(ws.store);
      ws.store.saveLiveTurn = (turn) => {
        saveLive(turn);
        saves.push(...ws.store.getSessionTurns(turn.sessionId));
      };
      await mgr.sendTurn(session.id, { text: 'go', attachments: [] });
      await waitFor(() => ws.store.getSessionTurns(session.id)[0]?.completedAt != null, 'the end');
      await waitFor(() => !mgr.activeTurns.has(session.id), 'the turn to be finalized');
      const ended = saves.filter((turn) => turn.completedAt != null);
      assert.ok(ended.length > 0);
      for (const turn of ended) {
        assert.equal(turn.status, 'completed');
        for (const item of turn.workItems) {
          if (item.type === 'step') assert.equal(item.step.status, 'unknown');
          if (item.type === 'thinking' || item.type === 'prose')
            assert.equal(item.streaming, false);
        }
      }
    }));

  it('SINK-48: settings that are not valid are refused, and nothing is saved', () =>
    withWorkspace((ws) => {
      const before = JSON.stringify(ws.store.getSettings());
      const bad: unknown[] = [
        null,
        [],
        { chat: { textSize: '14' } },
        { chat: { enterBehavior: 'explode' } },
        { chat: null },
        { harnesses: { idleMinutes: -1 } },
        { harnesses: { colors: { claude: 'red; background: url(x)' } } },
        { harnesses: { colors: { evil: '#ffffff' } } },
        { harnesses: { defaultHarness: 'nope' } },
        { harnesses: { defaultHarness: 'acp:not-added' } },
        { litellm: { baseUrl: 'file:///etc/passwd' } },
        { litellm: { defaultPiModel: 42 } },
        { litellm: { claudeRoles: { opus: {} } } },
        { litellm: { modelLimits: { m: { contextWindow: 'big' } } } },
        { notifications: { agentFailed: 'yes' } },
        { litellm: { apiKey: 'sk-x' } },
        { surprise: true },
      ];
      for (const patch of bad) {
        assert.throws(
          () => ws.store.updateSettings(patch as never),
          /Not a valid setting/,
          JSON.stringify(patch),
        );
      }
      assert.equal(JSON.stringify(ws.store.getSettings()), before);

      assert.equal(findInvalidSetting({ chat: { textSize: 16 } }), null);
      ws.store.updateSettings({
        chat: { textSize: 16 },
        harnesses: { colors: { claude: '#AABBCC' }, defaultHarness: null },
        litellm: { defaultCodexModel: 'sink-box-1/qwen' },
      } as never);
      assert.equal(ws.store.getSettings().chat.textSize, 16);
      // Every setting Sink itself has is a valid one; added harnesses and providers have their own routes.
      const { providers: _providers, ...all } = ws.store.getSettings();
      const { added: _added, ...harnesses } = all.harnesses;
      assert.equal(findInvalidSetting({ ...all, harnesses }), null);
    }));

  it('SINK-48: wrong values in the saved settings file fall back to the defaults', () =>
    withWorkspace((ws) => {
      ws.store.updateSettings({ chat: { textSize: 16 } } as never);
      const file = path.join(ws.dataDir, 'settings.json');
      const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, any>;
      saved.litellm.defaultPiModel = 42;
      saved.litellm.defaultCodexModel = { a: 1 };
      // Older files still hold Claude Code's roles here (before step 10c): they are left out, not refused.
      saved.litellm.claudeRoles = { opus: 'mac/qwen' };
      saved.litellm.baseUrl = 7; // From before 2026-12-28: left out too.
      fs.writeFileSync(file, JSON.stringify(saved));
      const settings = new SinkStore(ws.config).getSettings();
      assert.equal(typeof (settings.litellm.defaultCodexModel ?? ''), 'string');
      assert.equal('claudeRoles' in settings.litellm, false);
      assert.equal('baseUrl' in settings.litellm, false);
      assert.notEqual(settings.litellm.defaultPiModel as unknown, 42);
      assert.equal(settings.chat.textSize, 16);
    }));

  it('SINK-62: exporting a session that was never opened includes its conversation', () =>
    withWorkspace(async (ws) => {
      const now = new Date().toISOString();
      let loads = 0;
      const mgr = createTestSessionManager(ws, {
        codex: createMockConnector('codex', {
          async loadSessionTranscript() {
            loads += 1;
            return {
              turns: [
                {
                  id: 't1',
                  sessionId: '',
                  harnessId: 'codex',
                  externalTurnId: 'x1',
                  userMessage: {
                    id: 'u1',
                    text: 'the first question',
                    attachments: [],
                    createdAt: now,
                  },
                  status: 'completed',
                  coldStartNotice: null,
                  startedAt: now,
                  completedAt: now,
                  durationMs: 0,
                  preWorkText: '',
                  workItems: [],
                  answerText: 'the first answer',
                  harnessEvents: [],
                  modelUsed: null,
                  effortUsed: null,
                },
              ],
            };
          },
        }),
      });
      const session = await makeSession(ws, {
        externalSessionId: 'thr-ext',
        createdOutsideSink: true,
        title: 'Žuti šešir 🎩',
      });
      const { filename, markdown } = await mgr.exportSessionMarkdown(session.id);
      assert.equal(loads, 1);
      assert.ok(markdown.includes('the first question'));
      assert.ok(markdown.includes('the first answer'));
      assert.match(filename, /žuti-šešir/i);
    }));

  it('SINK-62: a conversation that can not be read is not exported as an empty one', () =>
    withWorkspace(async (ws) => {
      let broken = true;
      const mgr = createTestSessionManager(ws, {
        codex: createMockConnector('codex', {
          async loadSessionTranscript() {
            if (broken) throw new Error('disk trouble');
            return { turns: [] };
          },
        }),
      });
      const session = await makeSession(ws, { externalSessionId: 'thr-ext' });
      await assert.rejects(() => mgr.exportSessionMarkdown(session.id), /disk trouble/);
      assert.equal(ws.store.getSession(session.id)!.readOnly, true);
      // Readable again: the session isn't left read-only.
      broken = false;
      await mgr.exportSessionMarkdown(session.id);
      assert.equal(ws.store.getSession(session.id)!.readOnly, false);
    }));

  it('SINK-64: changed lines that look like file headers are kept', () => {
    const diff = [
      '--- a/file.sql',
      '+++ b/file.sql',
      '@@ -1,3 +1,3 @@',
      ' SELECT 1;',
      '--- old comment',
      '+++ plus',
      ' END;',
      '@@ -10 +10 @@',
      '-diff --git here',
      '+index thing',
      '\\ No newline at end of file',
    ].join('\n');
    const parsed = parseUnifiedDiff(diff);
    assert.equal(parsed.additions, 2);
    assert.equal(parsed.deletions, 2);
    assert.deepEqual(
      parsed.lines
        .filter((l) => l.type === 'add' || l.type === 'remove')
        .map((l) => [l.type, l.content, l.oldLineNumber ?? l.newLineNumber]),
      [
        ['remove', '-- old comment', 2],
        ['add', '++ plus', 2],
        ['remove', 'diff --git here', 10],
        ['add', 'index thing', 10],
      ],
    );
  });

  it('A harness that was not looked at yet has no capabilities', () =>
    withWorkspace((ws) => {
      for (const id of HARNESS_IDS) {
        assert.deepEqual(ws.store.getCapabilities(id), unknownCapabilities(id));
      }
    }));
});

describe('Chat and harness specification regressions', () => {
  it('SINK-WEB §3: Pi sends attached text verbatim without a Sink-authored envelope', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('attachment');
      const fake = writeFakePi(ws);
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = closeLater(
          createPiConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => BOX_RUNTIME,
          }),
        );
        await pi.sendTurn(
          turnContext(ws, project, {
            approvalMode: 'auto',
            text: 'Read this',
            attachments: [
              {
                id: 'att',
                kind: 'file',
                name: 'notes.txt',
                mimeType: 'text/plain',
                sizeBytes: 12,
                createdAt: '',
                textContent: 'exact text\n',
              },
            ],
          }),
        );
        assert.equal(
          fake.sent().find((msg) => msg.type === 'prompt')?.message,
          'Read this\n\nexact text\n',
        );
      });
    }));

  it('CHAT.md: Pi forwards a custom report and the following main-agent run after it has settled', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('pi-background');
      const report = {
        role: 'custom',
        customType: 'subagent-notification',
        content: 'Finished background work',
        display: true,
      };
      const fake = writeFakePi(ws, {
        promptEvents: [
          { type: 'turn_start' },
          { type: 'agent_settled' },
          { type: 'message_end', message: { role: 'assistant', content: 'Initial reply' } },
          { type: 'turn_end' },
          { type: 'agent_end' },
          { type: 'agent_settled' },
        ],
        laterEvents: [
          {
            type: 'entry_appended',
            entry: {
              id: 'record',
              type: 'custom',
              customType: 'subagents:record',
              data: { id: 'worker', type: 'Scout', status: 'completed', result: 'Detailed result' },
            },
          },
          { type: 'agent_start' },
          { type: 'message_end', message: report },
          {
            type: 'message_end',
            message: { role: 'assistant', content: 'The main agent reports the result' },
          },
          { type: 'turn_end' },
          { type: 'agent_end' },
          { type: 'agent_settled' },
        ],
      });
      await withEnv({ SINK_PI_BIN: fake.bin }, async () => {
        const pi = closeLater(
          createPiConnector({
            dataDir: ws.dataDir,
            harnessesDir: ws.harnessesDir,
            litellm: () => BOX_RUNTIME,
          }),
        );
        useTestProviders(ws);
        const mgr = createTestSessionManager(ws, { pi });
        const session = await makeSession(ws, {
          projectId: project.id,
          harnessId: 'pi',
          approvalMode: 'auto',
        });
        await mgr.sendTurn(session.id, { text: 'do background work', attachments: [] });
        const turns = () => ws.store.getSessionTurns(session.id);
        await waitFor(
          () => turns().some((t) => t.answerText === 'The main agent reports the result'),
          'Pi main agent follow-up',
        );
        const transcript = JSON.stringify(turns());
        assert.match(transcript, /Initial reply/);
        assert.match(transcript, /Finished background work/);
        assert.match(transcript, /Detailed result/);
      });
    }));

  it('CHAT.md: Claude Code background subagents show live, ask for approval and the main agent’s next reply ends the same turn', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('claude-background');
      const fake = writeFakeClaudeSdk(ws);
      const claude = claudeFor(ws);
      useTestProviders(ws);
      const mgr = createTestSessionManager(ws, { claude });
      const session = await makeSession(ws, {
        projectId: project.id,
        harnessId: 'claude',
        approvalMode: 'ask',
      });
      const say = (id: string, text: string, parent: string | null = null) => ({
        type: 'assistant',
        parent_tool_use_id: parent,
        message: { id, role: 'assistant', content: [{ type: 'text', text }] },
      });
      const use = (id: string, name: string, input: object, parent: string | null = null) => ({
        type: 'assistant',
        parent_tool_use_id: parent,
        message: {
          id: `m-${id}`,
          role: 'assistant',
          content: [{ type: 'tool_use', id, name, input }],
        },
      });
      const done = (id: string, output: string, parent: string | null = null) => ({
        type: 'user',
        parent_tool_use_id: parent,
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: id, content: output }],
        },
      });
      fake.script = [
        use('agent-1', 'Agent', {
          description: 'Sign the book',
          prompt: 'Sign',
          subagent_type: 'general-purpose',
          run_in_background: true,
        }),
        {
          type: 'system',
          subtype: 'task_started',
          task_id: 'task-1',
          tool_use_id: 'agent-1',
          description: 'Sign the book',
          subagent_type: 'general-purpose',
          is_backgrounded: true,
          task_type: 'local_agent',
        },
        done('agent-1', 'Started in the background'),
        say('m-first', 'I launched the subagent'),
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'I launched the subagent',
          usage: {},
        },
        { wait: 150 },
        use(
          'write-1',
          'Write',
          { file_path: 'signatures.html', content: '<p>signed</p>' },
          'agent-1',
        ),
        {
          ask: {
            tool: 'Write',
            input: { file_path: 'signatures.html', content: '<p>signed</p>' },
            id: 'write-1',
          },
        },
        done('write-1', 'File written', 'agent-1'),
        {
          type: 'system',
          subtype: 'task_notification',
          task_id: 'task-1',
          tool_use_id: 'agent-1',
          status: 'completed',
          summary: 'Signed the book',
        },
        say('m-last', 'The subagent signed the book'),
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'The subagent signed the book',
          usage: {},
        },
      ];
      await mgr.sendTurn(session.id, { text: 'spawn a subagent', attachments: [] });
      const turns = () => ws.store.getSessionTurns(session.id);
      await waitFor(
        () =>
          turns()[0]?.answerText === 'I launched the subagent' &&
          turns()[0]?.status === 'completed',
        'the first reply',
      );

      // The subagent asks after its turn ended: the same turn reopens and the question reaches the person.
      await waitFor(() => mgr.listPendingApprovals().length === 1, 'the subagent’s approval');
      const live = mgr.listActiveTurns().find((t) => t.sessionId === session.id);
      assert.equal(live?.status, 'running', 'the turn shows as working again');
      const approval = mgr.listPendingApprovals()[0];
      const allow = approval.options.find((o) => o.shortcut === 'approve') ?? approval.options[0];
      mgr.resolveApproval(approval.id, { optionId: allow.id }, 'admin');

      await waitFor(
        () =>
          turns()[0]?.answerText === 'The subagent signed the book' &&
          turns()[0]?.status === 'completed',
        'the main agent’s next reply',
      );
      assert.equal(turns().length, 1, 'one turn, no reply hidden until a refresh');
      assert.deepEqual(
        fake.answers.map((a) => (a as { behavior: string }).behavior),
        ['allow'],
      );
      const turn = JSON.stringify(turns()[0]);
      for (const text of ['I launched the subagent', 'signatures.html', 'Subagent completed']) {
        assert.ok(turn.includes(text), text);
      }
      const write = turns()[0].workItems.find(
        (w) => w.type === 'step' && w.step.toolName === 'Write',
      );
      assert.ok(write && write.type === 'step');
      assert.equal(write.step.status, 'completed');
      assert.equal(write.step.subagentId, 'task-1', 'shown under its subagent');
      assert.deepEqual(turns()[0].agents ?? [], [], 'no subagent is left showing as working');
      // Its changed files are looked at before it is saved for good, as at the end of the first reply.
      await waitFor(
        () => !mgr.listActiveTurns().some((t) => t.sessionId === session.id),
        'the end of the turn',
      );
      await claude.closeAllProcesses();
    }));

  it('CHAT.md: a shell command Claude Code reports as a task shows as its step only, not as a subagent', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('claude-shell-task');
      const fake = writeFakeClaudeSdk(ws);
      const claude = claudeFor(ws);
      useTestProviders(ws);
      const mgr = createTestSessionManager(ws, { claude });
      const session = await makeSession(ws, {
        projectId: project.id,
        harnessId: 'claude',
        approvalMode: 'auto',
      });
      fake.script = [
        {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            id: 'm-1',
            role: 'assistant',
            content: [
              {
                type: 'tool_use',
                id: 'bash-1',
                name: 'Bash',
                input: { command: 'sleep 3', description: 'wait' },
              },
            ],
          },
        },
        // What Claude Code 2.1.334+ sends for each Bash call (seen with the real program).
        {
          type: 'system',
          subtype: 'task_started',
          task_id: 'b1',
          tool_use_id: 'bash-1',
          description: 'wait',
          is_backgrounded: false,
          task_type: 'local_bash',
        },
        {
          type: 'system',
          subtype: 'task_notification',
          task_id: 'b1',
          tool_use_id: 'bash-1',
          status: 'completed',
          summary: 'wait',
          output_file: '',
        },
        {
          type: 'user',
          parent_tool_use_id: null,
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 'bash-1', content: '' }],
          },
        },
        { type: 'result', subtype: 'success', is_error: false, result: 'Waited', usage: {} },
      ];
      await mgr.sendTurn(session.id, { text: 'wait a bit', attachments: [] });
      const turns = () => ws.store.getSessionTurns(session.id);
      await waitFor(() => turns()[0]?.status === 'completed', 'the turn');
      const turn = turns()[0];
      assert.ok(
        !JSON.stringify(turn.harnessEvents ?? []).includes('Subagent'),
        'no "Subagent ..." notice',
      );
      assert.deepEqual(turn.agents ?? [], []);
      const step = turn.workItems.find((w) => w.type === 'step' && w.step.toolName === 'Bash');
      assert.ok(step && step.type === 'step');
      assert.equal(step.step.subagentId ?? null, null, 'the command is not shown under a subagent');
      await claude.closeAllProcesses();
    }));

  it('CHAT.md: Steer sends a message into a running Claude Code turn, and its answer stays in that turn', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('claude-steer');
      const fake = writeFakeClaudeSdk(ws);
      const claude = claudeFor(ws);
      useTestProviders(ws);
      const mgr = createTestSessionManager(ws, { claude });
      const session = await makeSession(ws, {
        projectId: project.id,
        harnessId: 'claude',
        approvalMode: 'auto',
      });
      const say = (id: string, text: string) => ({
        type: 'assistant',
        parent_tool_use_id: null,
        message: { id, role: 'assistant', content: [{ type: 'text', text }] },
      });
      fake.script = [
        say('m-1', 'Working on the first part'),
        { wait: 300 },
        {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'First part done',
          usage: {},
        },
      ];
      // Claude Code answers the steered message right after, when the turn ended before it read it.
      fake.laterScripts = [
        [
          say('m-2', 'Also made it blue'),
          {
            type: 'result',
            subtype: 'success',
            is_error: false,
            result: 'Also made it blue',
            usage: {},
          },
        ],
      ];
      // The Composer offers Steer during a turn only when the harness says it can take it.
      const caps = await claude.getCapabilities!(defaultLiteLLMRuntime(), { dataDir: ws.dataDir });
      assert.equal(caps.supportsSteer, true);
      await mgr.sendTurn(session.id, { text: 'make a page', attachments: [] });
      await waitFor(() => fake.sent.length === 1, 'the turn');
      assert.equal(await mgr.steerSession(session.id, 'make it blue'), true);
      const turns = () => ws.store.getSessionTurns(session.id);
      await waitFor(
        () => turns()[0]?.answerText === 'Also made it blue' && turns()[0]?.status === 'completed',
        'the steered answer',
      );
      assert.equal(fake.sent.length, 2);
      assert.equal(fake.sent[1].priority, 'next', 'joins the running turn');
      assert.equal(fake.sent[1].content, 'make it blue');
      assert.equal(turns().length, 1);
      assert.ok(
        turns()[0].workItems.some((w) => w.type === 'steer' && w.text === 'make it blue'),
        'shown in the turn',
      );
      assert.ok(JSON.stringify(turns()[0]).includes('Working on the first part'));
      // Nothing is running: Steer is refused, so the message stays queued instead of being lost.
      assert.equal(await claude.steerTurn!(session.id, 'too late'), false);
      await claude.closeAllProcesses();
    }));

  it('CHAT.md: a saved Claude Code background subagent report stays in the turn that started it', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('claude-notification');
      const file = path.join(ws.dataDir, 'notification.jsonl');
      const rows = [
        { type: 'user', uuid: 'ask', message: { content: 'spawn a subagent' } },
        {
          type: 'assistant',
          uuid: 'first',
          message: { content: [{ type: 'text', text: 'I launched the subagent' }] },
        },
        {
          type: 'user',
          uuid: 'note',
          message: {
            content:
              '<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Signed the book</summary>\n</task-notification>',
          },
        },
        {
          type: 'assistant',
          uuid: 'last',
          message: { content: [{ type: 'text', text: 'The subagent signed the book' }] },
        },
        { type: 'user', uuid: 'next', message: { content: 'thanks' } },
        {
          type: 'assistant',
          uuid: 'bye',
          message: { content: [{ type: 'text', text: 'You are welcome' }] },
        },
      ];
      fs.writeFileSync(
        file,
        rows
          .map((row, i) => JSON.stringify({ ...row, timestamp: new Date(i * 1000).toISOString() }))
          .join('\n'),
      );
      const loaded = await claudeTranscriptFromLines(
        jsonLinesOf(file),
        project.path,
        'claude-native',
      );
      assert.ok(loaded);
      assert.deepEqual(
        loaded.turns.map((t) => t.userMessage.text),
        ['spawn a subagent', 'thanks'],
      );
      assert.equal(loaded.turns[0].answerText, 'The subagent signed the book');
      const first = JSON.stringify(loaded.turns[0]);
      assert.ok(first.includes('I launched the subagent'));
      assert.ok(first.includes('Signed the book'));
    }));

  it('CHAT.md: Pi restores saved custom reports and preserves the main agent’s final reply', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('pi-reopen');
      const file = path.join(ws.dataDir, 'pi-reopen.jsonl');
      const rows = [
        { type: 'session', id: 'native', cwd: project.path },
        { type: 'message', id: 'system', parentId: null, message: { role: 'system', content: '' } },
        {
          type: 'message',
          id: 'user',
          parentId: 'system',
          message: { role: 'user', content: 'Please check' },
        },
        {
          type: 'message',
          id: 'first',
          parentId: 'user',
          message: { role: 'assistant', content: 'Checking' },
        },
        {
          type: 'custom',
          id: 'record',
          parentId: 'first',
          customType: 'subagents:record',
          data: {
            id: 'worker',
            type: 'Scout',
            status: 'completed',
            result: 'Complete subagent report',
          },
        },
        {
          type: 'custom_message',
          id: 'notice',
          parentId: 'record',
          customType: 'subagent-notification',
          content: 'Notification preview',
          display: true,
        },
        {
          type: 'message',
          id: 'last',
          parentId: 'notice',
          message: { role: 'assistant', content: 'Final main agent report' },
        },
      ];
      fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n'));
      const pi = closeLater(
        createPiConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => BOX_RUNTIME,
        }),
      );
      const { turns, internalTurnIds } = await pi.loadSessionTranscript(project.path, 'native', {
        externalSessionPath: file,
      });
      assert.equal(turns.length, 1);
      assert.deepEqual(internalTurnIds, ['system']);
      const transcript = JSON.stringify(turns[0]);
      for (const text of [
        'Checking',
        'Complete subagent report',
        'Notification preview',
        'Final main agent report',
      ]) {
        assert.ok(transcript.includes(text), text);
      }
    }));

  it('CHAT.md: Claude’s saved compact boundary stays in order and its hidden summary is never a user turn', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('claude-compact');
      const file = path.join(ws.dataDir, 'compact.jsonl');
      const user = (uuid: string, text: string) => ({
        type: 'user',
        uuid,
        message: { content: text },
      });
      const reply = (uuid: string, text: string) => ({
        type: 'assistant',
        uuid,
        message: { content: [{ type: 'text', text }] },
      });
      const rows = [
        user('first', 'Earlier request'),
        reply('old', 'Earlier reply'),
        user(
          'command',
          '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>',
        ),
        { type: 'system', subtype: 'compact_boundary', uuid: 'boundary' },
        { ...user('summary', 'Internal summary'), isCompactSummary: true },
        user('stdout', '<local-command-stdout>Compacted </local-command-stdout>'),
        reply('next', 'Continuation'),
        user('later', 'Later request'),
        reply('latest', 'Later reply'),
      ];
      fs.writeFileSync(
        file,
        rows
          .map((row, i) => JSON.stringify({ ...row, timestamp: new Date(i * 1000).toISOString() }))
          .join('\n'),
      );
      const loaded = await claudeTranscriptFromLines(
        jsonLinesOf(file),
        project.path,
        'claude-native',
      );
      assert.ok(loaded);
      assert.deepEqual(
        loaded.turns.filter((t) => t.userMessage.text).map((t) => t.userMessage.text),
        ['Earlier request', '/compact', 'Later request'],
      );
      assert.ok(loaded.internalTurnIds?.includes('stdout'));
      const compact = loaded.turns.findIndex((t) => JSON.stringify(t).includes('compact_boundary'));
      const later = loaded.turns.findIndex((t) => t.userMessage.text === 'Later request');
      assert.ok(compact >= 0 && compact < later);
      assert.ok(JSON.stringify(loaded.turns.slice(0, later)).includes('Continuation'));
    }));
});

describe('Live feedback: Codex and Pi session discovery', () => {
  it('PROJECTS-SESSIONS.md: Codex hidden setup cannot become the session name', () => {
    const hidden = '<environment_context>\nHidden setup\n</environment_context>';
    const thread = {
      id: 'codex-thread',
      name: hidden,
      preview: hidden,
      createdAt: 1,
      updatedAt: 1,
      turns: [
        {
          id: 'turn',
          status: 'completed',
          items: [
            {
              type: 'userMessage',
              id: 'user',
              content: [{ type: 'text', text: 'My first real request' }],
            },
          ],
        },
      ],
    } as CodexThread;
    assert.equal(mapCodexThreadToTranscript(thread, 'sink-session').title, 'My first real request');
  });

  it('PROJECTS-SESSIONS.md: previously stored hidden Codex titles are repaired on restart', () =>
    withWorkspace(async (ws) => {
      const session = await makeSession(ws, { title: '<environment_context> Hidden setup' });
      const now = new Date().toISOString();
      ws.store.saveSessionTurns(session.id, [
        {
          id: 'one',
          sessionId: session.id,
          harnessId: 'codex',
          status: 'completed',
          startedAt: now,
          preWorkText: '',
          workItems: [],
          answerText: 'Done',
          userMessage: { id: 'u', text: 'My request', attachments: [], createdAt: now },
        },
      ]);
      assert.equal(new SinkStore(ws.config).getSession(session.id)?.title, 'My request');
    }));

  it('reads the real Codex first message and detects rollout metadata for a child', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('codex-titles');
      const home = path.join(ws.dataDir, 'codex-fixture');
      const sessions = path.join(home, 'sessions');
      fs.mkdirSync(sessions, { recursive: true });
      const writeRollout = (id: string, extra: object) => {
        const events = [
          { type: 'session_meta', payload: { id, cwd: project.path, ...extra } },
          {
            type: 'response_item',
            payload: {
              type: 'message',
              role: 'user',
              content: [{ text: '<environment_context>\nHidden setup\n</environment_context>' }],
            },
          },
          {
            type: 'event_msg',
            payload: { type: 'user_message', message: 'Keep my real title\nSecond line' },
          },
        ];
        fs.writeFileSync(
          path.join(sessions, id + '.jsonl'),
          events.map((event) => JSON.stringify(event)).join('\n'),
        );
      };
      writeRollout('main', { source: 'vscode' });
      writeRollout('child', {
        source: { subagent: { thread_spawn: { parent_thread_id: 'main' } } },
      });

      const found = await scanCodexSessionsOnDisk(home, project.path);
      assert.equal(
        found.find((session) => session.externalSessionId === 'main')?.title,
        'Keep my real title',
      );
      assert.equal(
        found.find((session) => session.externalSessionId === 'child')?.isSubagent,
        true,
      );
    }));

  it('marks saved Pi extension children while preserving regular Pi forks', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('pi-children');
      const sessions = path.join(getPiAgentDir(ws.dataDir), 'sessions');
      fs.mkdirSync(sessions, { recursive: true });
      const main = path.join(sessions, 'main.jsonl');
      const child = path.join(sessions, 'child.jsonl');
      const writeSession = (
        file: string,
        id: string,
        parentSession?: string,
        entries: object[] = [],
      ) => {
        const header = {
          type: 'session',
          id,
          cwd: project.path,
          timestamp: new Date().toISOString(),
          parentSession,
        };
        fs.writeFileSync(
          file,
          [header, ...entries].map((event) => JSON.stringify(event)).join('\n'),
        );
      };
      writeSession(main, 'main', undefined, [
        {
          type: 'custom',
          customType: 'subagents:record',
          data: { sessionFile: child },
        },
      ]);
      writeSession(child, 'child', main);
      writeSession(path.join(sessions, 'fork.jsonl'), 'fork', main, [
        { type: 'session_info', name: 'My fork' },
      ]);

      const connector = createPiConnector({ dataDir: ws.dataDir, harnessesDir: ws.harnessesDir });
      const found = await connector.listSessions(project.path);
      assert.equal(
        found.find((session) => session.externalSessionId === 'child')?.isSubagent,
        true,
      );
      assert.equal(
        found.find((session) => session.externalSessionId === 'fork')?.isSubagent,
        false,
      );
    }));

  it('PROJECTS-SESSIONS.md: refresh and restart hide a Pi child without hiding independent sessions with the same filename', () =>
    withWorkspace(async (ws) => {
      const project = await ws.store.createNewProject('pi-discovery');
      const root = path.join(getPiAgentDir(ws.dataDir), 'sessions');
      const parentFile = path.join(root, 'parent.jsonl');
      const childFile = path.join(root, 'nested', 'same.jsonl');
      const regularFile = path.join(root, 'same.jsonl');
      for (const [file, id, entries] of [
        [
          parentFile,
          'parent',
          [{ type: 'custom', customType: 'subagents:record', data: { sessionFile: childFile } }],
        ],
        [childFile, 'child', []],
        [regularFile, 'regular', []],
      ] as const) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(
          file,
          [{ type: 'session', id, cwd: project.path }, ...entries]
            .map((row) => JSON.stringify(row))
            .join('\n'),
        );
      }
      const pi = closeLater(
        createPiConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => BOX_RUNTIME,
        }),
      );
      await makeSession(ws, { projectId: project.id, harnessId: 'pi', externalSessionId: 'child' });
      useTestProviders(ws);
      const mgr = createTestSessionManager(ws, { pi });
      await mgr.refreshProjectSessions(project.id);
      const visible = (store: SinkStore) =>
        store
          .listSessions(project.id)
          .map((s) => s.externalSessionId)
          .sort();
      assert.deepEqual(visible(ws.store), ['parent', 'regular']);
      assert.deepEqual(visible(new SinkStore(ws.config)), ['parent', 'regular']);
    }));

  it('PROJECTS-SESSIONS.md: Codex subagent sources are never independent project sessions', () => {
    assert.equal(isCodexSubagent({ source: 'subAgentThreadSpawn' }), true);
    assert.equal(
      isCodexSubagent({ source: { subAgent: { threadSpawn: { parentThreadId: 'parent' } } } }),
      true,
    );
    assert.equal(isCodexSubagent({ source: 'exec' }), false);
  });

  it('requires an in-progress native turn, rather than only an active thread', () => {
    const nativeThread = {
      status: { type: 'active' },
      turns: [{ id: 'one', status: 'completed' }],
    } as CodexThread;
    assert.equal(activeCodexTurnId(nativeThread), undefined);
    nativeThread.turns[0].status = 'inProgress';
    assert.equal(activeCodexTurnId(nativeThread), 'one');
  });
});
