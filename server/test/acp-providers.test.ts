import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Session, Turn } from '@sink/shared';
import { acpProvider, acpProviderEnv, createAcpConnector } from '../src/connectors/acp.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { SessionManager } from '../src/session-manager.js';
import { createMockConnector, createTestWorkspace, defaultLiteLLMRuntime } from './test-helpers.js';

// Going public, step 7d (PROVIDERS.md "Harnesses and providers"): an added (ACP) harness uses one provider at a
// time, chosen in Settings → Harnesses, and gets its address and key by the names the OpenAI and Anthropic
// libraries read. Since M3 the address is the provider's door in Sink's model gateway and the key is the program's
// pass: the provider's own key never reaches the harness.

const agent = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-acp-agent.mjs');

const openai: HarnessProvider = {
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: 'box-key',
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'qwen' }] },
};
const anthropic: HarnessProvider = {
  ...openai,
  id: 'anth-2',
  type: 'cloud',
  address: 'https://api.anthropic.com/v1/',
  key: 'anth-key',
  models: { anthropic: [{ name: 'claude-x' }] },
};
const litellmProvider: HarnessProvider = { ...openai, id: 'gw' };
const GW = 'http://127.0.0.1:1';
const PASS = 'sink-pass-test';

function runtime(providers: HarnessProvider[]): LiteLLMRuntimeConfig {
  return defaultLiteLLMRuntime({
    baseUrl: 'http://litellm:4000',
    apiKey: 'litellm-key',
    providers,
  } as never);
}

describe("step 7d: an added harness's provider", () => {
  it('hands over the gateway door of the chosen provider only, with the pass as its key', () => {
    const r = runtime([openai, anthropic, litellmProvider]);
    // Never chosen: nothing (step 10b). The LiteLLM provider chosen: like any other provider.
    assert.equal(acpProvider(r, undefined), undefined);
    assert.equal(acpProvider(r, 'gw'), litellmProvider);
    assert.deepEqual(acpProviderEnv(openai, GW, PASS), {
      OPENAI_BASE_URL: `${GW}/gw/p/box-1/openai`,
      OPENAI_API_KEY: PASS,
    });
    assert.deepEqual(acpProviderEnv(anthropic, GW, PASS), {
      ANTHROPIC_BASE_URL: `${GW}/gw/p/anth-2/anthropic`,
      ANTHROPIC_API_KEY: PASS,
    });
    const both = { ...openai, models: { openai: [], anthropic: [] } };
    assert.deepEqual(Object.keys(acpProviderEnv(both, GW, PASS)).sort(), [
      'ANTHROPIC_API_KEY',
      'ANTHROPIC_BASE_URL',
      'OPENAI_API_KEY',
      'OPENAI_BASE_URL',
    ]);
    // None, a provider no longer in Settings → Providers, or one with neither format: the harness uses its own settings.
    assert.equal(acpProvider(r, null), undefined);
    assert.equal(acpProvider(r, 'gone'), undefined);
    assert.equal(acpProvider(runtime([{ ...openai, models: { google: [] } }]), 'box-1'), undefined);
  });

  it('is chosen in Settings, and a chat continues under the new one from its next message', async () => {
    const ws = createTestWorkspace();
    const log = path.join(ws.rootDir, 'acp.log');
    let providers: HarnessProvider[] = [];
    ws.litellm.useHarnessProviders(() => providers);
    const manager = new SessionManager({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors: { pi: createMockConnector('pi') },
      createAcpConnector: (h) =>
        createAcpConnector(h, {
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => ws.litellm.getRuntimeConfig(),
        }),
      broadcast: (e) => void ws.events.push(e),
    });
    const starts = () =>
      fs.existsSync(log)
        ? fs
            .readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((l) => JSON.parse(l) as Record<string, any>)
            .filter((l) => l.env)
        : [];
    const finished = async (id: string): Promise<Turn> => {
      for (let i = 0; i < 300 && ws.store.getSession(id)?.activeTurnId !== null; i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      return ws.store.getSessionTurns(id).at(-1)!;
    };
    try {
      const box = ws.store.providers.add({
        name: 'Box',
        type: 'own',
        formats: ['openai'],
        address: 'http://box:8000',
        key: 'box-key',
      });
      const other = ws.store.providers.add({
        name: 'Other',
        type: 'own',
        formats: ['openai'],
        address: 'http://other:8000',
        key: 'other-key',
      });
      const as = (id: string, key: string): HarnessProvider => ({
        ...openai,
        id,
        address: `http://${id === box.id ? 'box' : 'other'}:8000`,
        key,
      });
      providers = [as(box.id, 'box-key'), as(other.id, 'other-key')];

      const harness = await manager.addHarness(
        'Fake Agent',
        `"${process.execPath}" '${agent}' "${log}"`,
      );
      await assert.rejects(
        manager.setHarnessProvider(harness.id, 'nope'),
        /not in Settings → Providers/,
      );
      await manager.setHarnessProvider(harness.id, box.id);
      assert.equal(ws.store.getSettings().harnesses.added[0].provider, box.id);

      const projectId = (await ws.store.createNewProject('demo')).id;
      const { session } = (await manager.createSessionAndSend({
        projectId,
        harnessId: harness.id,
        text: 'hi',
      })) as { session: Session };
      assert.equal((await finished(session.id)).status, 'completed');
      const gw = await ws.litellm.gateway.address();
      const first = starts().at(-1)!.env;
      assert.equal(first.OPENAI_BASE_URL, `${gw}/gw/p/${box.id}/openai`);
      assert.match(first.OPENAI_API_KEY, /^sink-pass-/);
      assert.equal(first.LITELLM_API_KEY, undefined);
      // No provider key anywhere in what the program got.
      for (const key of ['box-key', 'other-key'])
        assert.ok(!JSON.stringify(first).includes(key), `${key} reached the harness`);
      assert.equal(ws.litellm.gateway.passCount, 1);

      // Another provider: the program starts again before the next message, with the new door and a new pass; the
      // old program's pass stops working.
      await manager.setHarnessProvider(harness.id, other.id);
      await manager.sendTurn(session.id, { text: 'again', mode: 'send' });
      assert.equal((await finished(session.id)).status, 'completed');
      assert.equal(starts().length, 2);
      const second = starts().at(-1)!.env;
      assert.equal(second.OPENAI_BASE_URL, `${gw}/gw/p/${other.id}/openai`);
      assert.notEqual(second.OPENAI_API_KEY, first.OPENAI_API_KEY);
      assert.equal(ws.litellm.gateway.passCount, 1);

      // A new key for the same provider: the gateway uses it on the next call, the program keeps running.
      providers = [as(box.id, 'box-key'), as(other.id, 'new-key')];
      await manager.sendTurn(session.id, { text: 'third', mode: 'send' });
      assert.equal((await finished(session.id)).status, 'completed');
      assert.equal(starts().length, 2);

      // Its provider removed: Settings → Harnesses says so, and it gets no address.
      providers = [as(box.id, 'box-key')];
      await manager.refreshHarnessStatuses(false);
      const status = manager.getHarnessStatuses().find((h) => h.id === harness.id)!;
      assert.deepEqual(
        status.warnings.map((w) => w.id),
        ['acp-provider-gone'],
      );
      await manager.setHarnessProvider(harness.id, null);
      await manager.sendTurn(session.id, { text: 'fourth', mode: 'send' });
      assert.equal((await finished(session.id)).status, 'completed');
      assert.equal(starts().at(-1)!.env.OPENAI_BASE_URL, undefined);
      // A program without a provider gets no pass; the one before it lost its own.
      assert.equal(ws.litellm.gateway.passCount, 0);
    } finally {
      await manager.stopAllRunningWork();
      ws.cleanup();
    }
  });
});
