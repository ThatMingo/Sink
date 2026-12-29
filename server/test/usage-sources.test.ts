import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Provider } from '@sink/shared';
import { buildUsageSummary, ReportedLimits } from '../src/usage.js';
import { createTestWorkspace } from './test-helpers.js';

// Owner (2026-12-20): the Usage Panel shows one card per subscription (a harness's own sign-in, or a provider whose
// service says how much of its plan is left), never one per harness.

describe('Usage Panel: one card per subscription', () => {
  it('a signed-in harness is its plan’s card; signed out or no sign-in, no card', () => {
    const ws = createTestWorkspace();
    try {
      const reported = new ReportedLimits(ws.dataDir);
      reported.record('claude', [{ id: 'five_hour', label: '5-hour limit', percent: 47 }]);
      reported.record('codex', [{ id: 'codex-300m', label: '5-hour limit', percent: 5 }]);
      const summary = buildUsageSummary({
        store: ws.store,
        harnesses: [],
        reported,
        signIns: [
          {
            harnessId: 'claude',
            service: 'Claude',
            account: { signedIn: true, account: 'you@example.com · max' },
          },
          { harnessId: 'codex', service: 'ChatGPT', account: null },
        ],
      });
      assert.equal(summary.sources.length, 1, 'Codex is signed out: no ChatGPT card');
      const [claude] = summary.sources;
      assert.equal(claude.kind, 'sign-in');
      assert.ok(claude.kind === 'sign-in');
      assert.equal(claude.service, 'Claude');
      assert.equal(claude.account, 'you@example.com · max');
      assert.deepEqual(claude.limits, [{ label: '5-hour limit', percent: 47, resetsAt: null }]);
    } finally {
      ws.cleanup();
    }
  });

  it('before Sink has read a sign-in since it started, its kept numbers still show', () => {
    const ws = createTestWorkspace();
    try {
      const reported = new ReportedLimits(ws.dataDir);
      reported.record('claude', [{ id: 'five_hour', label: '5-hour limit', percent: 47 }]);
      const summary = buildUsageSummary({
        store: ws.store,
        harnesses: [],
        reported,
        signIns: [
          { harnessId: 'claude', service: 'Claude', account: undefined },
          { harnessId: 'codex', service: 'ChatGPT', account: undefined },
        ],
      });
      assert.deepEqual(
        summary.sources.map((s) => (s.kind === 'sign-in' ? s.service : s.name)),
        ['Claude'],
        'only the one with numbers',
      );
    } finally {
      ws.cleanup();
    }
  });

  it('a provider without tokens is a card only when its service says how much of its plan is left', () => {
    const ws = createTestWorkspace();
    try {
      const go = ws.store.providers.add({
        name: 'OpenCode Go',
        type: 'cloud',
        formats: ['openai'],
        address: 'https://opencode.ai/inference/go/v1',
        key: 'sk-go-key-123456',
        service: 'opencode-go',
      });
      ws.store.providers.add({
        name: 'OpenAI',
        type: 'cloud',
        formats: ['openai'],
        address: 'https://api.openai.com/v1',
        key: 'sk-openai-123456',
      });
      const summary = buildUsageSummary({
        store: ws.store,
        harnesses: [],
        planUsage: {
          current: (p: Provider) =>
            p.id === go.id
              ? {
                  reportedAt: '2027-01-01T00:00:00.000Z',
                  limits: [{ label: 'Weekly limit', percent: 84, resetsAt: null }],
                }
              : null,
        },
      });
      assert.deepEqual(summary.sources, [
        {
          kind: 'provider',
          providerId: go.id,
          name: 'OpenCode Go',
          reportsPlan: true,
          reportedAt: '2027-01-01T00:00:00.000Z',
          limits: [{ label: 'Weekly limit', percent: 84, resetsAt: null }],
        },
      ]);
    } finally {
      ws.cleanup();
    }
  });
});
