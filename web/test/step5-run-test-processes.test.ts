import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isLocalAddressUrl, stripAnsi } from '../src/components/CommandOutputView.js';
import { formatRamBytes } from '../src/components/RunningProcessesPanel.js';
import { applyStartedTest, withRunHeader } from '../src/components/run-state.js';

describe('Step 5: Run, Test & Running Processes UI helpers', () => {
  it('strips ANSI color escape sequences cleanly', () => {
    const colored = '\x1b[32mVITE v6.0.3\x1b[0m ready in \x1b[1m412 ms\x1b[0m';
    assert.equal(stripAnsi(colored), 'VITE v6.0.3 ready in 412 ms');
  });

  it('detects local addresses for Open in Preview', () => {
    assert.equal(isLocalAddressUrl('http://localhost:5173/'), true);
    assert.equal(isLocalAddressUrl('http://127.0.0.1:3000'), true);
    assert.equal(isLocalAddressUrl('http://192.168.1.50:3088/'), true);
    assert.equal(isLocalAddressUrl('https://github.com/org/repo'), false);
  });

  it('formats RAM bytes clearly', () => {
    assert.equal(formatRamBytes(null), '—');
    assert.equal(formatRamBytes(182 * 1024 * 1024), '182 MB');
    assert.equal(formatRamBytes(1.25 * 1024 * 1024 * 1024), '1.3 GB');
  });

  it('keeps a finished test result when the start reply arrives late', () => {
    const base = { id: 't1', projectId: 'p', cwd: '/p', command: 'npm test', startedAt: 'x' };
    const started = { ...base, state: 'running' as const };
    const passed = { ...base, state: 'passed' as const, exitCode: 0 };
    assert.equal(applyStartedTest(passed, started), passed);
    assert.equal(applyStartedTest(null, started), started);
    const older = { ...base, id: 't0', state: 'failed' as const };
    assert.equal(applyStartedTest(older, started), started);
  });

  it('keeps run output that arrived before the start reply', () => {
    assert.equal(withRunHeader(undefined, 'ls'), '$ ls\n');
    assert.equal(withRunHeader('a.txt\n', 'ls'), '$ ls\na.txt\n');
  });
});
