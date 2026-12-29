import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HarnessStatus } from '@sink/shared';
import { aggregateHarnessUsage } from '../src/usage.js';

function fakeHarness(id: 'pi' | 'codex' | 'claude', installed: boolean): HarnessStatus {
  return {
    id,
    displayName: id === 'pi' ? 'Pi' : id === 'codex' ? 'Codex' : 'Claude Code',
    badge: id === 'pi' ? 'Pi' : id === 'codex' ? 'Cx' : 'CC',
    installed,
    connectionState: installed ? 'connected' : 'not_installed',
    statusLabel: installed ? 'Connected' : 'Not installed',
    version: '1.0.0',
    installSource: 'sink',
    updateInfo: {
      currentVersion: '1.0.0',
      latestVersion: null,
      updateAvailable: false,
      checkedAt: null,
      canUpdate: true,
    },
    warnings: [],
    capabilities: {} as HarnessStatus['capabilities'],
    runningProcesses: [],
    lastCheckedAt: null,
  };
}

describe('Step 6: Usage passive aggregator', () => {
  it('lists installed harnesses without inventing limits or token counts, and starts no harness', () => {
    const harnesses = [
      fakeHarness('codex', true),
      fakeHarness('claude', true),
      fakeHarness('pi', false),
    ];
    const summary = aggregateHarnessUsage(harnesses);
    assert.deepEqual(
      summary.map((h) => h.harnessId),
      ['codex', 'claude'],
    );
    for (const h of summary) {
      assert.equal(h.hasUsage, false);
      assert.deepEqual(h.limits, []); // never invents subscription limits
      // How full a chat is was once added up as "tokens": it is not usage (owner, 2026-12-20).
      assert.equal('totalTokens' in h, false);
    }
  });
});
