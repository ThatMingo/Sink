import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import { createCodexConnectorObject } from '../src/connectors/codex/connector.js';
import { createCodexNotifications } from '../src/connectors/codex/notifications.js';
import { createCodexProbes } from '../src/connectors/codex/probes.js';
import { createCodexProcesses } from '../src/connectors/codex/processes.js';
import { createCodexState, type CodexRuntime } from '../src/connectors/codex/runtime.js';
import { createCodexServerRequests } from '../src/connectors/codex/server-requests.js';
import type { ProgramNews } from '../src/connectors/types.js';
import { withEnv, writeFakeCodex } from './fake-harnesses.js';
import {
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
} from './test-helpers.js';

// CHAT.md "Usage": the ChatGPT plan's 5-hour and weekly limits, as Codex says them: while it works
// (`account/rateLimits/updated`), and when the Usage Panel opens or Refresh is pressed (`account/rateLimits/read`,
// asked of a Codex that already runs, never one started for it). Only a program on the login signed in now speaks for
// it (GPT's second M3 re-check).

const RUNTIME = defaultLiteLLMRuntime({ providers: [testProvider()] });

const snapshot = (used: number) => ({
  limitId: 'codex',
  primary: { usedPercent: used, windowDurationMins: 300, resetsAt: 1_798_000_000 },
  secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: 1_798_500_000 },
});

/** The connector and its shared object, built the way `createCodexConnector` builds them. */
function codexFor(ws: TestWorkspace) {
  const codex = createCodexState({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => RUNTIME,
  }) as CodexRuntime;
  Object.assign(codex, createCodexCapabilities(codex));
  Object.assign(codex, createCodexNotifications(codex));
  Object.assign(codex, createCodexServerRequests(codex));
  Object.assign(codex, createCodexProcesses(codex));
  Object.assign(codex, createCodexProbes(codex));
  const connector = createCodexConnectorObject(codex);
  const news: ProgramNews[] = [];
  // Which programs run is other news (chat-programs.test.ts).
  connector.listenProgramNews?.((n) => {
    if (n.type !== 'programs_changed') news.push(n);
  });
  return { codex, connector, news };
}

async function withWorkspace(fn: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await fn(ws);
  } finally {
    ws.cleanup();
  }
}

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('Codex: the ChatGPT plan in the Usage Panel', () => {
  it('asks a running Codex, never starts one, and reads its answer', () =>
    withWorkspace(async (ws) => {
      const fake = writeFakeCodex(ws, {
        results: {
          'account/rateLimits/read': { rateLimits: snapshot(12), rateLimitsByLimitId: null },
        },
      });
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const { codex, connector } = codexFor(ws);
        try {
          assert.deepEqual(await connector.readPlanLimits!(), { none: 'no-chat' });
          assert.ok(
            !fake.sent().some((m) => m.method === 'initialize'),
            'no Codex was started to ask',
          );
          const project = await ws.store.createNewProject('p');
          await codex.getOrSpawnProcess(project.path, RUNTIME, ws.dataDir);
          const answer = await connector.readPlanLimits!();
          assert.ok('limits' in answer);
          assert.deepEqual(
            answer.limits.map((l) => [l.label, l.percent]),
            [
              ['5-hour limit', 12],
              ['Weekly limit', 40],
            ],
          );
          const asked = fake.sent().find((m) => m.method === 'account/rateLimits/read');
          assert.deepEqual(asked?.params, { excludeResetCreditDetails: true });

          // After another login, the program that runs still has the old one: it isn't asked for the new account.
          connector.retireProcesses!('login');
          assert.deepEqual(await connector.readPlanLimits!(), { none: 'no-chat' });
        } finally {
          await connector.closeAllProcesses();
        }
      });
    }));

  it('without a ChatGPT sign-in there is no plan, which is not a failure', () =>
    withWorkspace(async (ws) => {
      const fake = writeFakeCodex(ws, {
        fail: ['account/rateLimits/read'],
        // Codex 0.179's own words without a sign-in.
        failMessage: 'codex account authentication required to read rate limits',
      });
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const { codex, connector } = codexFor(ws);
        try {
          const project = await ws.store.createNewProject('p');
          await codex.getOrSpawnProcess(project.path, RUNTIME, ws.dataDir);
          assert.deepEqual(await connector.readPlanLimits!(), { none: 'no-plan' });
        } finally {
          await connector.closeAllProcesses();
        }
      });
    }));

  it('another refusal is no answer', () =>
    withWorkspace(async (ws) => {
      const fake = writeFakeCodex(ws, { fail: ['account/rateLimits/read'] });
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const { codex, connector } = codexFor(ws);
        try {
          const project = await ws.store.createNewProject('p');
          await codex.getOrSpawnProcess(project.path, RUNTIME, ws.dataDir);
          assert.deepEqual(await connector.readPlanLimits!(), { none: 'no-answer' });
        } finally {
          await connector.closeAllProcesses();
        }
      });
    }));

  it('tells what Codex says while it works, only from a program on the login signed in now', () =>
    withWorkspace(async (ws) => {
      const update = (used: number) => ({
        method: 'account/rateLimits/updated',
        params: { rateLimits: { ...snapshot(used), secondary: null } },
      });
      const fake = writeFakeCodex(ws, {
        notify: {
          'test/now': [update(55)],
          // Another bucket's news is not the plan Codex's chats use.
          'test/other': [
            {
              method: 'account/rateLimits/updated',
              params: { rateLimits: { ...snapshot(99), limitId: 'other' } },
            },
          ],
        },
      });
      await withEnv({ CODEX_BIN: fake.bin }, async () => {
        const { codex, connector, news } = codexFor(ws);
        try {
          const project = await ws.store.createNewProject('p');
          const entry = await codex.getOrSpawnProcess(project.path, RUNTIME, ws.dataDir);
          await entry.client.request('test/other', {}, 5000);
          await entry.client.request('test/now', {}, 5000);
          await tick(50);
          assert.deepEqual(news, [
            {
              type: 'usage_limits',
              limits: [
                {
                  id: 'codex-300m',
                  label: '5-hour limit',
                  percent: 55,
                  resetsAt: new Date(1_798_000_000_000).toISOString(),
                },
              ],
            },
          ]);
          // Another login: the program that still runs speaks for the last account, so its news is dropped.
          connector.retireProcesses!('login');
          await entry.client.request('test/now', {}, 5000);
          await tick(50);
          assert.equal(news.length, 1);
          // Retired for an update (same login): still this account's news.
          const next = await codex.getOrSpawnProcess(project.path, RUNTIME, ws.dataDir);
          connector.retireProcesses!('update');
          await next.client.request('test/now', {}, 5000);
          await tick(50);
          assert.equal(news.length, 2);
        } finally {
          await connector.closeAllProcesses();
        }
      });
    }));
});
