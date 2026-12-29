// Which chats' harness is on, as the screens hear it (owner, 2026-12-24): told the moment a program starts or ends, not
// only when a reply starts or ends; and a chat Claude Code deleted says so in plain words.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { Project } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import type { HarnessConnector, SendTurnContext } from '../src/connectors/types.js';
import {
  fakeClaudeSdkEntry,
  type FakeClaudeState,
  turnContext,
  withEnv,
  writeFakeClaudeSdk,
  writeFakeCodex,
} from './fake-harnesses.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
  useTestProviders,
  waitFor,
} from './test-helpers.js';

const litellm = defaultLiteLLMRuntime({ providers: [testProvider()] });

let ws: TestWorkspace;
let fake: FakeClaudeState;
let project: Project;
beforeEach(async () => {
  ws = createTestWorkspace();
  fake = writeFakeClaudeSdk(ws);
  project = await ws.store.createNewProject('demo');
});
afterEach(() => ws.cleanup());

const claudeFor = () =>
  createClaudeConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => litellm,
    sdkEntryForTests: fakeClaudeSdkEntry(ws),
  } as Parameters<typeof createClaudeConnector>[0]);

/** What each `programs_changed` found: the chats whose program is on. */
function chatsHeard(connector: HarnessConnector): string[][] {
  const heard: string[][] = [];
  connector.listenProgramNews!((news) => {
    if (news.type === 'programs_changed')
      heard.push(connector.listRunningProcesses().flatMap((p) => p.activeSessionIds));
  });
  return heard;
}

const turn = (sessionId: string, overrides: Partial<SendTurnContext> = {}) =>
  turnContext(ws, project, {
    sessionId,
    text: 'hello',
    model: 'sink-box-1/qwen',
    litellm,
    ...overrides,
  });

describe('which chats have their harness on', () => {
  it('Claude Code: told while the first reply still runs, and when each program closes', async () => {
    const claude = claudeFor();
    const heard = chatsHeard(claude);
    try {
      let duringReply: string[][] = [];
      fake.script = [
        { wait: 50 },
        { type: 'result', subtype: 'success', is_error: false, usage: {}, result: 'done' },
      ] as FakeClaudeState['script'];
      const reply = claude.sendTurn(
        turn('one', {
          onEvent: (e) => {
            if (e.type === 'completed') duringReply = structuredClone(heard);
          },
        }),
      );
      await reply;
      assert.deepEqual(duringReply, [['one']], 'on before the reply ended');
      await claude.sendTurn(turn('two'));
      assert.deepEqual(heard.at(-1), ['one', 'two']);

      const two = claude
        .listRunningProcesses()
        .find((p) => p.activeSessionIds.includes('two'))!.processId;
      await claude.closeProcess(two);
      assert.deepEqual(heard.at(-1), ['one'], 'only the closed chat is off');
    } finally {
      await claude.closeAllProcesses();
    }
    assert.deepEqual(heard.at(-1), []);
  });

  it('Codex: chats that share its program stay listed between their turns', async () => {
    const codexFake = writeFakeCodex(ws, { threads: true });
    await withEnv({ CODEX_BIN: codexFake.bin }, async () => {
      const codex = createCodexConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => litellm,
      } as Parameters<typeof createCodexConnector>[0]);
      const heard = chatsHeard(codex);
      try {
        await codex.sendTurn(turn('one'));
        await codex.sendTurn(turn('two'));
        const programs = codex.listRunningProcesses();
        assert.equal(programs.length, 1);
        assert.equal(programs[0].working, false);
        assert.deepEqual(programs[0].activeSessionIds, ['one', 'two']);
        assert.deepEqual(heard.at(-1), ['one', 'two']);
      } finally {
        await codex.closeAllProcesses();
      }
      assert.deepEqual(heard.at(-1), []);
    });
  });

  it('every screen is told when a program starts', async () => {
    const claude = claudeFor();
    createTestSessionManager(ws, { claude });
    ws.events.length = 0;
    try {
      await claude.sendTurn(turn('one'));
      const told = ws.events.flatMap((e) => (e.type === 'harness_status_updated' ? [e] : []));
      const status = told.at(-1)?.harnesses.find((h) => h.id === 'claude');
      assert.deepEqual(status?.runningProcesses[0]?.activeSessionIds, ['one']);
    } finally {
      await claude.closeAllProcesses();
    }
  });
});

describe('a harness nobody needs any more is closed', () => {
  const start = async (sm: ReturnType<typeof createTestSessionManager>, projectId: string) => {
    useTestProviders(ws);
    const { session } = await sm.createSessionAndSend({
      projectId,
      harnessId: 'claude',
      text: 'hello',
      model: 'sink-box-1/qwen',
    });
    await waitFor(() => !sm.activeTurns.has(session.id), 'the reply to end');
    return session.id;
  };
  const on = (claude: HarnessConnector) =>
    claude.listRunningProcesses().flatMap((p) => p.activeSessionIds);

  it('with its project, whose data is kept or deleted; other projects go on', async () => {
    const claude = claudeFor();
    const sm = createTestSessionManager(ws, { claude });
    try {
      const other = await ws.store.createNewProject('other');
      const third = await ws.store.createNewProject('third');
      const stays = await start(sm, third.id);
      for (const [id, deleteData] of [
        [project.id, false],
        [other.id, true],
      ] as const) {
        await start(sm, id);
        await start(sm, id);
        assert.equal(on(claude).length, 3);
        ws.events.length = 0;
        const left = await sm.removeProject(id, deleteData);
        assert.ok(!left.some((p) => p.id === id));
        assert.deepEqual(on(claude), [stays]);
        const told = ws.events.flatMap((e) => (e.type === 'harness_status_updated' ? [e] : []));
        const status = told.at(-1)?.harnesses.find((h) => h.id === 'claude');
        assert.deepEqual(
          status?.runningProcesses.flatMap((p) => p.activeSessionIds),
          [stays],
          'the screens hear it',
        );
      }
    } finally {
      await claude.closeAllProcesses();
    }
  });

  it('never while an agent works in the project, also only in the background', async () => {
    const claude = claudeFor();
    const sm = createTestSessionManager(ws, { claude });
    try {
      const chat = await start(sm, project.id);
      const state = { projectId: project.id, sessionId: chat, turnId: 't', turn: {} };
      const refused = () =>
        assert.rejects(() => sm.removeProject(project.id, true), /agent is actively working/);
      sm.activeTurns.set(chat, state as never);
      await refused();
      sm.activeTurns.delete(chat);
      sm.background.willReturn(state as never);
      await refused();
      sm.background.forget(state as never);
      assert.deepEqual(on(claude), [chat]);
      assert.ok(ws.store.getProject(project.id));
    } finally {
      await claude.closeAllProcesses();
    }
  });

  it('with its chat, before the files go; a program that another chat shares stays', async () => {
    const programs = new Map([
      ['own', ['a']],
      ['shared', ['b', 'c']],
    ]);
    const steps: string[] = [];
    const sm = createTestSessionManager(ws, {
      pi: {
        ...claudeFor(),
        id: 'pi',
        listRunningProcesses: () =>
          [...programs].map(([processId, activeSessionIds]) => ({
            processId,
            harnessId: 'pi',
            projectPath: project.path,
            startedAt: '',
            lastActivityAt: '',
            working: false,
            activeSessionIds,
          })),
        closeProcess: async (id: string) => {
          steps.push(`close ${id}`);
          programs.delete(id);
        },
        deleteSession: async (_path: string, id: string) => void steps.push(`delete ${id}`),
      } as HarnessConnector,
    });
    const claude = claudeFor();
    const made = await start(createTestSessionManager(ws, { claude }), project.id);
    const template = ws.store.getSession(made)!;
    await claude.closeAllProcesses();
    for (const id of ['a', 'b', 'c'])
      ws.store.upsertSession({
        ...template,
        id,
        harnessId: 'pi',
        externalSessionId: `ext-${id}`,
      });
    await sm.deleteSession('a');
    await sm.deleteSession('b');
    assert.deepEqual(steps, ['close own', 'delete ext-a', 'delete ext-b']);
  });
});

it('a conversation Claude Code deleted is said in plain words; another error stays as it is', async () => {
  const claude = claudeFor();
  const send = async (error: string) => {
    let said: string | undefined;
    // As 2.1.358 answers a resume of a conversation it no longer has.
    fake.script = [
      { type: 'result', subtype: 'error_during_execution', is_error: true, errors: [error] },
    ] as FakeClaudeState['script'];
    await claude
      .sendTurn(
        turn('old', {
          externalSessionId: 'gone-1',
          onEvent: (e) => {
            if (e.type === 'error') said = e.message;
          },
        }),
      )
      .catch(() => undefined);
    return said;
  };
  try {
    assert.match(
      (await send('No conversation found with session ID: gone-1'))!,
      /^Claude Code no longer has this conversation\..*need a new chat to go on\.$/,
    );
    assert.equal(
      await send('No conversation found with session ID: another'),
      'No conversation found with session ID: another',
    );
  } finally {
    await claude.closeAllProcesses();
  }
});
