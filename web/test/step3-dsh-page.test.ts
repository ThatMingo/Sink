import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dshPageState } from '../src/lib/dsh-page.ts';

const status = (state: string, processes: number) =>
  ({ connectionState: state, runningProcesses: new Array(processes).fill({}) }) as never;
const base = { startedUrl: null, opening: false, error: null, wasRunning: false };

describe('Step 3: dsh in the Chat place', () => {
  it('shows its page only while it runs', () => {
    const url = 'http://host:3089/?token=x';
    assert.equal(dshPageState({ ...base, status: status('not_installed', 0) }), 'unavailable');
    assert.equal(
      dshPageState({ ...base, status: status('connected', 0), opening: true }),
      'opening',
    );
    assert.equal(dshPageState({ ...base, status: status('connected', 0), error: 'x' }), 'failed');
    // Started, but the list of running processes isn't there yet.
    assert.equal(
      dshPageState({ ...base, status: status('connected', 0), startedUrl: url }),
      'shown',
    );
    assert.equal(
      dshPageState({ ...base, status: status('connected', 1), startedUrl: url, wasRunning: true }),
      'shown',
    );
    assert.equal(
      dshPageState({ ...base, status: status('connected', 0), startedUrl: url, wasRunning: true }),
      'closed',
    );
  });
});
