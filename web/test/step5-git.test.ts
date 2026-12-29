import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computePanelSignMetrics } from '../src/components/layout/PanelRegistry.js';
import {
  getGitChangedCount,
  setGitChangedCount,
  subscribeGitChangedCount,
} from '../src/state/workspace-events.js';

describe('Step 5: Git panel badge & reactive count', () => {
  it('shows count sign on Git panel only when changedCount > 0', () => {
    const zero = computePanelSignMetrics('git', {
      pendingApprovalsCount: 0,
      activeSessionWorking: false,
      sessions: [],
      gitChangedCount: 0,
    });
    assert.deepEqual(zero, { tabSigns: [], iconKind: null });

    const some = computePanelSignMetrics('git', {
      pendingApprovalsCount: 0,
      activeSessionWorking: false,
      sessions: [],
      gitChangedCount: 5,
    });
    assert.deepEqual(some, { count: 5, tabSigns: [], iconKind: 'count' });
  });

  it('notifies subscribers when gitChangedCount updates and clears at zero', () => {
    let calls = 0;
    const unsub = subscribeGitChangedCount(() => {
      calls += 1;
    });
    try {
      setGitChangedCount('proj-test', 3);
      assert.equal(getGitChangedCount('proj-test'), 3);
      assert.equal(calls, 1);

      // Same value does not notify redundantly
      setGitChangedCount('proj-test', 3);
      assert.equal(calls, 1);

      setGitChangedCount('proj-test', 0);
      assert.equal(getGitChangedCount('proj-test'), 0);
      assert.equal(calls, 2);
    } finally {
      unsub();
    }
  });
});
