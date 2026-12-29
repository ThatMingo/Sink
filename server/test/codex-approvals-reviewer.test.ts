import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCodexConnector } from '../src/connectors/codex.js';
import { createTestWorkspace } from './test-helpers.js';
import { turnContext, withEnv, writeFakeCodex } from './fake-harnesses.js';

// Codex 0.180.0 lets an AI reviewer answer approvals unless it is told who answers. In Sink the user answers
// (CHAT.md "Approvals"), so every request that carries Codex's permissions must say so, in every permission mode.

const THREAD_REQUESTS = ['thread/start', 'thread/resume', 'thread/fork', 'turn/start'];

/** Runs one turn against a stand-in Codex and gives back what it was started with and asked. */
async function turn(patch: Parameters<typeof turnContext>[2]) {
  const ws = createTestWorkspace();
  const done = [
    {
      method: 'turn/completed',
      params: { threadId: 't1', turn: { id: 'turn-1', status: 'completed' } },
    },
  ];
  const fake = writeFakeCodex(ws, {
    results: {
      'thread/start': { thread: { id: 't1' } },
      // The saved chat was on another provider, so Sink goes on in a fork of it.
      'thread/resume': { thread: { id: 't0' }, modelProvider: 'another' },
      'thread/fork': { thread: { id: 't1' } },
      'turn/start': { turn: { id: 'turn-1' } },
    },
    notify: { 'turn/start': done },
  });
  try {
    return await withEnv({ CODEX_BIN: fake.bin }, async () => {
      const codex = createCodexConnector({ dataDir: ws.dataDir, harnessesDir: ws.harnessesDir });
      try {
        const project = await ws.store.createNewProject('p');
        await codex.sendTurn(turnContext(ws, project, { model: 'sink-box-1/qwen', ...patch }));
        const asked = fake
          .sent()
          .filter((m) => THREAD_REQUESTS.includes(m.method as string)) as Array<{
          method: string;
          params: Record<string, unknown>;
        }>;
        return { asked, starts: fake.starts() };
      } finally {
        await codex.closeAllProcesses();
      }
    });
  } finally {
    ws.cleanup();
  }
}

describe('Who answers Codex’s approvals', () => {
  for (const codexAskPolicy of ['on-request', 'untrusted', 'never']) {
    for (const codexSandboxMode of ['read-only', 'workspace-write', 'danger-full-access']) {
      for (const [chat, externalSessionId, methods] of [
        ['a new chat', null, ['thread/start', 'turn/start']],
        [
          'a saved chat, moved to another provider',
          't0',
          ['thread/resume', 'thread/fork', 'turn/start'],
        ],
      ] as const) {
        it(`the user, in ${chat} with ${codexAskPolicy} and ${codexSandboxMode}`, async () => {
          const { asked } = await turn({
            externalSessionId,
            permissionModes: { codexAskPolicy, codexSandboxMode },
          });
          assert.deepEqual(
            asked.map((m) => [m.method, m.params.approvalPolicy, m.params.approvalsReviewer]),
            methods.map((method) => [method, codexAskPolicy, 'user']),
          );
        });
      }
    }
  }

  it('the user, also in a chat that Codex opens by itself: Sink starts Codex with that setting', async () => {
    const { starts } = await turn({});
    const app = starts.find((args) => args.includes('app-server'));
    assert.ok(app?.includes('approvals_reviewer="user"'), JSON.stringify(app));
  });
});
