import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  type TestWorkspace,
} from './test-helpers.js';

// GPT's re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK.md, master 806d816): finding
// 21, a harness card that changed arrives late. The test failed on master 806d816.

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

describe('Review B re-check: harness cards follow at once (21)', () => {
  it("21: a fast harness's new card is sent without waiting for a slow one, and an older check never wins", () =>
    withWorkspace(async (ws) => {
      let label = 'old';
      const fast = createMockConnector('pi');
      const fastHealth = fast.checkHealth.bind(fast);
      let firstFast = true;
      fast.checkHealth = async (...args) => {
        const seen = label;
        // The first check is the slow one (it started before the change): it answers after the second.
        if (firstFast) {
          firstFast = false;
          await tick(300);
        }
        return { ...(await fastHealth(...args)), statusLabel: seen };
      };
      const slow = createMockConnector('claude');
      const slowHealth = slow.checkHealth.bind(slow);
      slow.checkHealth = async (...args) => {
        await tick(600);
        return slowHealth(...args);
      };
      const mgr = createTestSessionManager(ws, { pi: fast, claude: slow });
      const before = mgr.refreshHarnessStatuses(false);
      await tick(20);
      label = 'new';
      const after = mgr.refreshHarnessStatuses(false);
      const piLabel = () =>
        (
          ws.events as Array<{
            type: string;
            harnesses?: Array<{ id: string; statusLabel: string }>;
          }>
        )
          .filter((e) => e.type === 'harness_status_updated')
          .map((e) => e.harnesses?.find((h) => h.id === 'pi')?.statusLabel)
          .at(-1);
      await tick(150);
      assert.equal(piLabel(), 'new', 'sent before the slow harness answers');
      await Promise.all([before, after]);
      assert.equal(piLabel(), 'new', 'the older check, finishing later, never wins');
    }));
});
