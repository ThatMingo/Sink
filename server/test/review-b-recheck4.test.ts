import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessModelOption, Provider, ProviderCheck, ProviderModel } from '@sink/shared';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import { createCodexNotifications } from '../src/connectors/codex/notifications.js';
import { createCodexProbes } from '../src/connectors/codex/probes.js';
import { createCodexProcesses } from '../src/connectors/codex/processes.js';
import { createCodexState, type CodexRuntime } from '../src/connectors/codex/runtime.js';
import { createCodexServerRequests } from '../src/connectors/codex/server-requests.js';
import type { CodexProcessEntry } from '../src/connectors/codex/types.js';
import { codexSignInAccount } from '../src/connectors/codex/sign-in.js';
import type { HarnessSignIn, StartedHarnessSignIn } from '../src/connectors/types.js';
import { HarnessSignIns } from '../src/harness-sign-ins.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  type TestWorkspace,
} from './test-helpers.js';

// GPT's fourth re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-4.md, master e012b55):
// findings 40 to 45. Each test failed on master e012b55.

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const CODE = 'WXYZ-98765';

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

/** A harness sign-in the test steers: its code, its account label, and how its program stops. */
function steeredSignIn(opts: { label?: string; cancelHangsMs?: number }) {
  let finish!: (r: { ok: boolean }) => void;
  let signedIn = false;
  const signIn: HarnessSignIn = {
    howTo: 'test',
    async read() {
      return signedIn
        ? { signedIn: true, ...(opts.label ? { account: opts.label } : {}) }
        : { signedIn: false };
    },
    async start(): Promise<StartedHarnessSignIn> {
      const done = new Promise<{ ok: boolean }>((resolve) => (finish = resolve));
      return {
        url: 'https://auth.example.test/device',
        userCode: CODE,
        needsCode: false,
        expiresInMs: 60_000,
        done,
        async cancel() {
          // The program takes this long to exit; `done` ends only then.
          await tick(opts.cancelHangsMs ?? 0);
          finish({ ok: false });
        },
      };
    },
    async logOut() {},
  };
  return {
    signIn,
    succeed() {
      signedIn = true;
      finish({ ok: true });
    },
  };
}

describe('Review B fourth re-check (40-45)', () => {
  it('40: an account label that repeats a sign-in code never reaches the screen', () =>
    withWorkspace(async (ws) => {
      for (const label of [
        `someone-${CODE}@example.test`,
        'sk-ant-oat01-abcdefghijklmnopqrstuvwxyz',
      ]) {
        const s = new HarnessSignIns(ws.dataDir, () => {});
        const steered = steeredSignIn({ label });
        await s.start('codex', steered.signIn, ws.dataDir);
        steered.succeed();
        await tick(50);
        const status = s.status('codex', steered.signIn);
        assert.equal(status.signedIn, true);
        assert.equal(status.account, undefined, label);
        assert.doesNotMatch(JSON.stringify(status), /WXYZ-98765|abcdefghijklmnop/);
      }
    }));

  it('40: a plain account label still shows', () =>
    withWorkspace(async (ws) => {
      const s = new HarnessSignIns(ws.dataDir, () => {});
      const steered = steeredSignIn({ label: 'someone@example.test · plus' });
      await s.start('codex', steered.signIn, ws.dataDir);
      steered.succeed();
      await tick(50);
      assert.equal(s.status('codex', steered.signIn).account, 'someone@example.test · plus');
    }));

  it("41: Cancel answers within the stop wait when the program doesn't exit, and Log in stays blocked", () =>
    withWorkspace(async (ws) => {
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
        { stopWaitMs: 200 },
      );
      const steered = steeredSignIn({ cancelHangsMs: 1500 });
      await s.start('codex', steered.signIn, ws.dataDir);
      const began = Date.now();
      await s.cancel('codex');
      assert.ok(Date.now() - began < 1000, `Cancel took ${Date.now() - began} ms`);
      assert.match(s.status('codex', steered.signIn).message ?? '', /has not stopped yet/);
      await assert.rejects(s.start('codex', steered.signIn, ws.dataDir), /still stopping/);
      // Once it has exited, the warning goes and Log in works again.
      await tick(1600);
      assert.doesNotMatch(s.status('codex', steered.signIn).message ?? '', /has not stopped yet/);
      await s.start('codex', steered.signIn, ws.dataDir);
      await s.cancel('codex');
    }));

  it("42: a blank or unknown Codex account type is no answer; an API-key login isn't an own sign-in", () => {
    assert.throws(() => codexSignInAccount({ account: { type: '' } }));
    assert.throws(() => codexSignInAccount({ account: { type: 'somethingNew' } }));
    assert.deepEqual(codexSignInAccount({ account: { type: 'apiKey' } }), { signedIn: false });
    assert.equal(
      codexSignInAccount({ account: { type: 'chatgpt', email: 'a@example.test' } }).signedIn,
      true,
    );
  });

  it('43: switching keys A, B, A: the first A check, answering last, never replaces the newest', () =>
    withWorkspace(async (ws) => {
      const provider: Provider = {
        id: 'p1',
        name: 'One',
        type: 'own',
        address: 'http://127.0.0.1:9/v1',
        formats: ['openai'],
      } as Provider;
      let key = 'key-a';
      let checks = 0;
      const check: typeof checkProviderListed = async (p) => {
        const n = ++checks;
        // The first check is slow and lists "old"; the later ones are quick and list "new".
        if (n === 1) await tick(300);
        const models: ProviderModel[] = [{ id: n === 1 ? 'old' : 'new', format: 'openai' }];
        return {
          check: {
            providerId: p.id,
            status: 'online',
            answers: [],
            models,
            checkedAt: new Date().toISOString(),
          } satisfies ProviderCheck,
          listed: { openai: models },
        };
      };
      const service = new ProviderModels({
        dataDir: ws.dataDir,
        providers: () => [provider],
        keyFor: () => key,
        check,
      });
      const first = service.check(provider);
      await tick(20);
      key = 'key-b';
      await service.check(provider);
      key = 'key-a';
      await service.check(provider);
      await first;
      const offered = () => (service.harnessProviders()[0].models.openai ?? []).map((m) => m.name);
      assert.deepEqual(offered(), ['new']);
      // After a restart, the kept list is the newest one too.
      const again = new ProviderModels({
        dataDir: ws.dataDir,
        providers: () => [provider],
        keyFor: () => key,
        check: async (p) => ({
          check: {
            providerId: p.id,
            status: 'offline',
            answers: [],
            models: [],
            checkedAt: new Date().toISOString(),
          },
          listed: {},
        }),
      });
      await again.check(provider);
      assert.deepEqual(
        (again.harnessProviders()[0].models.openai ?? []).map((m) => m.name),
        ['new'],
      );
    }));

  it("44: Codex's own remembered list never brings back a model Sink no longer gives it", async () => {
    // The Codex connector's parts, put together as the connector does.
    const codex = createCodexState({
      dataDir: '/nonexistent',
      harnessesDir: '/nonexistent',
      litellm: () => defaultLiteLLMRuntime(),
    }) as CodexRuntime;
    Object.assign(codex, createCodexCapabilities(codex));
    Object.assign(codex, createCodexNotifications(codex));
    Object.assign(codex, createCodexServerRequests(codex));
    Object.assign(codex, createCodexProcesses(codex));
    Object.assign(codex, createCodexProbes(codex));
    const withAlpha = defaultLiteLLMRuntime({
      providers: [testProvider({ id: 'p1', models: { openai: [{ name: 'alpha' }] } })],
    });
    // A Codex program started while "alpha" was offered, answering model/list with it.
    const entry = {
      processId: 'codex-1',
      poolKey: 'p',
      projectPath: '/tmp',
      catalogHash: 'h',
      capabilitiesFetched: false,
      client: {
        async request(method: string) {
          if (method === 'model/list')
            return {
              data: [
                {
                  id: 'alpha',
                  model: 'alpha',
                  displayName: 'alpha',
                  description: '',
                  hidden: false,
                  isDefault: true,
                  supportedReasoningEfforts: [],
                  defaultReasoningEffort: 'medium',
                },
              ],
            };
          return { data: [] };
        },
      },
    } as unknown as CodexProcessEntry;
    codex.processesByKey.set('p', entry);
    codex.processesById.set('codex-1', entry);
    await codex.refreshCapabilitiesFromClient(entry, withAlpha);
    // "alpha" is gone: no model is offered now.
    const caps = codex.buildCapabilitiesSnapshot(defaultLiteLLMRuntime());
    assert.deepEqual(
      caps.models.map((m: HarnessModelOption) => m.id),
      [],
    );
    assert.equal(caps.defaultModel ?? null, null);
  });

  it('45: a requested update check is not lost when the account answer starts a new check', () =>
    withWorkspace(async (ws) => {
      const codex = createMockConnector('codex');
      Object.assign(codex, {
        signIn: {
          howTo: 'test',
          async read() {
            return { signedIn: false };
          },
          async start() {
            throw new Error('not used');
          },
          async logOut() {},
        } satisfies HarnessSignIn,
      });
      const health = codex.checkHealth.bind(codex);
      const asked: boolean[] = [];
      codex.checkHealth = async (runtime, options) => {
        asked.push(Boolean(options?.checkUpdates));
        const status = await health(runtime, options);
        return { ...status, statusLabel: options?.checkUpdates ? 'updates checked' : 'plain' };
      };
      const mgr = createTestSessionManager(ws, { codex });
      await mgr.refreshHarnessStatuses(true);
      await tick(50);
      assert.ok(asked.includes(true), `asked: ${asked.join(', ')}`);
      assert.equal(
        mgr.getHarnessStatuses().find((h) => h.id === 'codex')?.statusLabel,
        'updates checked',
      );
    }));
});
