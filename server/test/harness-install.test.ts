import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { HarnessId, HarnessStatus } from '@sink/shared';
import type { AgentsBox } from '../src/agents-box.js';
import { createSinkServer } from '../src/app.js';
import type { HarnessConnector } from '../src/connectors/types.js';
import { installHarness } from '../src/sessions/harnesses.js';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  waitFor,
  type TestWorkspace,
} from './test-helpers.js';

// What a stranger ran into on 2026-12-25 (docs/WORK/M6-PLAN.md, step 6): Settings → Harnesses said "Connected" for a
// harness that was gone with the old agents' box, and the first harness didn't become the default one.
describe('Installed harnesses', () => {
  let ws: TestWorkspace;
  let there: Set<HarnessId>;
  let looked: HarnessId[];
  let connectors: Record<'claude' | 'codex' | 'pi', HarnessConnector>;

  const harness = (id: HarnessId): HarnessConnector => {
    const mock = createMockConnector(id);
    return Object.assign(mock, {
      checkHealth: async (): Promise<HarnessStatus> => {
        looked.push(id);
        const card = await createMockConnector(id).checkHealth({} as never);
        return { ...card, installed: there.has(id) };
      },
      installHarness: async () => {
        there.add(id);
        return { ok: true, version: '1.0.0' };
      },
    });
  };

  beforeEach(() => {
    ws = createTestWorkspace();
    there = new Set();
    looked = [];
    connectors = { claude: harness('claude'), codex: harness('codex'), pi: harness('pi') };
  });
  afterEach(() => ws.cleanup());

  it('the first one becomes the default harness, a later one changes nothing', async () => {
    const sm = createTestSessionManager(ws, connectors);
    await sm.refreshHarnessStatuses(false);
    const usual = () => ws.store.getSettings().harnesses.defaultHarness;
    assert.equal(usual(), null);
    looked = [];
    await installHarness(sm, 'codex');
    assert.equal(usual(), 'codex');
    assert.deepEqual(looked, ['codex'], 'the answer doesn’t wait for the other harnesses');
    await installHarness(sm, 'pi');
    assert.equal(usual(), 'codex');
    ws.store.updateSettings({ harnesses: { defaultHarness: null } });
    await installHarness(sm, 'claude');
    assert.equal(usual(), null, 'Ask each time stays the user’s choice');
  });

  it('are looked for again when another agents’ box answers', async () => {
    there.add('pi');
    const box = { onChange: null, onOtherBox: null, status: () => ({ state: 'ready' }) };
    const { sessionManager } = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors,
      agentsBox: box as unknown as AgentsBox,
    });
    const shown = () => sessionManager.getHarnessStatuses().find((s) => s.id === 'pi')!.installed;
    await sessionManager.refreshHarnessStatuses(false);
    assert.equal(shown(), true);
    there.clear();
    (box.onOtherBox as unknown as () => void)();
    await waitFor(() => !shown(), 'the card to say that Pi is gone');
  });
});
