import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessModelOption, Provider, ProviderCheck, ProviderModel } from '@sink/shared';
import { claudeSignInAccount } from '../src/connectors/claude/sign-in.js';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import { createCodexNotifications } from '../src/connectors/codex/notifications.js';
import { createCodexProbes } from '../src/connectors/codex/probes.js';
import { createCodexProcesses } from '../src/connectors/codex/processes.js';
import { createCodexState, type CodexRuntime } from '../src/connectors/codex/runtime.js';
import { createCodexServerRequests } from '../src/connectors/codex/server-requests.js';
import { codexSignInAccount } from '../src/connectors/codex/sign-in.js';
import type { CodexProcessEntry } from '../src/connectors/codex/types.js';
import { createPiModels } from '../src/connectors/pi/models.js';
import { createPiProcesses } from '../src/connectors/pi/processes.js';
import { createPiState, type PiRuntime } from '../src/connectors/pi/runtime.js';
import type { PiManagedProcess } from '../src/connectors/pi/types.js';
import type { HarnessSignIn, HarnessSignInAccount } from '../src/connectors/types.js';
import { HarnessSignIns } from '../src/harness-sign-ins.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// GPT's fifth re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-5.md, master 7b9aaca):
// findings 46 to 50. Each test failed on master 7b9aaca.

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const TOKEN = 'access_token=Ab3/dE9+fGh1/JkLm2NoPq3/RsTu4VwXy5/Za6bC7dE8fG==';

/** The card's account field, for an account a harness's reader made. */
async function shown(account: HarnessSignInAccount): Promise<string | undefined> {
  const ws = createTestWorkspace();
  try {
    const signIn: HarnessSignIn = {
      howTo: 'test',
      read: async () => account,
      start: async () => {
        throw new Error('not used');
      },
      logOut: async () => {},
    };
    const s = new HarnessSignIns(ws.dataDir, () => {});
    await s.read('claude', signIn, ws.dataDir);
    return s.status('claude', signIn).account;
  } finally {
    ws.cleanup();
  }
}

function codexRuntime(): CodexRuntime {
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
  return codex;
}

/** A current Codex program whose model/list answers with these models. */
function codexProgram(codex: CodexRuntime, ids: string[]): CodexProcessEntry {
  const entry = {
    processId: 'codex-1',
    poolKey: 'p',
    projectPath: '/tmp',
    catalogHash: 'h',
    capabilitiesFetched: false,
    client: {
      async request(method: string) {
        if (method !== 'model/list') return { data: [] };
        return {
          data: ids.map((id) => ({
            id,
            model: id,
            displayName: id,
            description: '',
            hidden: false,
            isDefault: true,
            supportedReasoningEfforts: [],
            defaultReasoningEffort: 'medium',
          })),
        };
      },
    },
  } as unknown as CodexProcessEntry;
  codex.processesByKey.set('p', entry);
  codex.processesById.set('codex-1', entry);
  return entry;
}

const ids = (models: HarnessModelOption[]) => models.map((m) => m.id);

describe('Review B fifth re-check (46-50)', () => {
  it('46: an account label is shown only when it is a plain email (and plan), for both harnesses', async () => {
    // Claude Code's and Codex's own readers make the label; the card shows it or just "Signed in".
    for (const account of [
      claudeSignInAccount({ loggedIn: true, email: TOKEN }),
      claudeSignInAccount({ loggedIn: true, email: 'someone@example.test', plan: TOKEN }),
      codexSignInAccount({ account: { type: 'chatgpt', email: TOKEN } }),
      codexSignInAccount({ account: { type: 'chatgpt', email: 'a@b.test', planType: TOKEN } }),
    ]) {
      assert.equal(account.signedIn, true);
      assert.equal(await shown(account), undefined, JSON.stringify(account));
    }
    assert.equal(
      await shown(
        claudeSignInAccount({ loggedIn: true, email: 'someone@example.test', plan: 'max' }),
      ),
      'someone@example.test · max',
    );
    assert.equal(
      await shown(
        codexSignInAccount({ account: { type: 'chatgpt', email: 'a@b.test', planType: 'plus' } }),
      ),
      'a@b.test · plus',
    );
  });

  it('47: back at a key after another one, a fresh check runs and stands', async () => {
    const ws = createTestWorkspace();
    try {
      const provider = {
        id: 'p1',
        name: 'One',
        type: 'own',
        address: 'http://127.0.0.1:9/v1',
        formats: ['openai'],
      } as Provider;
      let otherKey = false;
      let checks = 0;
      const check: typeof checkProviderListed = async (p) => {
        const n = ++checks;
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
        keyFor: () => (otherKey ? 'other' : 'k'),
        check,
      });
      const first = service.check(provider);
      await tick(20);
      otherKey = true;
      await service.check(provider);
      otherKey = false;
      const last = await service.check(provider);
      await first;
      assert.equal(checks, 3, 'a fresh check ran');
      assert.deepEqual(
        last.models.map((m) => m.id),
        ['new'],
      );
      assert.deepEqual(
        (service.harnessProviders()[0].models.openai ?? []).map((m) => m.name),
        ['new'],
      );
    } finally {
      ws.cleanup();
    }
  });

  it('48: a model asked for earlier is never a choice or default once its provider is gone', async () => {
    const codex = codexRuntime();
    // Asked for during this run (an old chat), then its provider was removed: nothing is offered now.
    codex.seenRequestedModels.add('sink-p1/alpha');
    const now = defaultLiteLLMRuntime();
    // The current program, under the current settings, reports the catalogue with that old name in it.
    await codex.refreshCapabilitiesFromClient(codexProgram(codex, ['alpha']), now);
    const caps = codex.buildCapabilitiesSnapshot(now);
    assert.deepEqual(ids(caps.models), []);
    assert.equal(caps.defaultModel ?? null, null);
  });

  it("49's kind (step 10): a harness's own report of its models never adds a choice", async () => {
    const none = defaultLiteLLMRuntime();
    const codex = codexRuntime();
    await codex.refreshCapabilitiesFromClient(codexProgram(codex, ['alpha']), none);
    const caps = codex.buildCapabilitiesSnapshot(none);
    assert.deepEqual(ids(caps.models), []);
    assert.equal(caps.defaultModel ?? null, null);

    const pi = createPiState({ dataDir: '/nonexistent', litellm: () => none }) as PiRuntime;
    Object.assign(pi, createPiModels(pi));
    Object.assign(pi, createPiProcesses(pi));
    pi.sendRpcCommand = (async (_p: unknown, cmd: { type: string }) =>
      cmd.type === 'get_available_models'
        ? { success: true, data: { models: [{ id: 'alpha', provider: 'litellm', name: 'Alpha' }] } }
        : { success: false }) as never;
    await pi.syncProcessStateAndCapabilities({} as PiManagedProcess);
    assert.deepEqual(ids(pi.mergeModels(none)), []);
  });
});
