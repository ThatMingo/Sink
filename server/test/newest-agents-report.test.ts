import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
// @ts-expect-error -- a plain script of GitHub's checks, without types
import { decide, readResults } from '../../.github/ci/newest-agents-report.mjs';

// The nightly check of the newest agents: one issue per broken agent, not one per night.

const result = (patch = {}) => ({
  agent: 'codex',
  state: 'broken',
  version: '0.181.0',
  tested: '0.180.0',
  failed: ['asks the user before a command'],
  output: 'some output',
  ...patch,
});
const issue = (patch = {}) => ({
  number: 7,
  state: 'open',
  state_reason: null,
  user: { login: 'github-actions[bot]' },
  body: '<!-- sink-newest-agent: codex 0.181.0 -->\nThe nightly check…',
  ...patch,
});
const steps = (results: object[], issues: object[]) =>
  (decide(results, issues, 'https://run') as Array<{ do: string; number?: number }>).map((s) =>
    [s.do, s.number].filter((x) => x !== undefined).join(' '),
  );

describe('Newest agents: what the nightly check does on GitHub', () => {
  it('says nothing when all is well, or when it can’t be told', () => {
    assert.deepEqual(steps([result({ state: 'ok' }), result({ state: 'unchecked' })], []), []);
    assert.deepEqual(steps([result({ state: 'unchecked' })], [issue()]), []);
  });

  it('opens one issue that names the agent and the version', () => {
    const [step] = decide([result()], [], 'https://run');
    assert.equal(step.do, 'open');
    assert.equal(step.title, 'Codex 0.181.0 breaks Sink');
    assert.match(step.body, /asks the user before a command/);
    // The next night finds the issue it wrote itself.
    assert.deepEqual(steps([result()], [issue({ body: step.body })]), []);
  });

  it('keeps to that issue when a newer version is broken too, and to each agent’s own', () => {
    assert.deepEqual(steps([result({ version: '0.182.0' })], [issue()]), ['update 7']);
    assert.deepEqual(steps([result({ agent: 'pi', version: '1.12.0' })], [issue()]), ['open']);
  });

  it('closes the issue once the newest version works', () => {
    assert.deepEqual(steps([result({ state: 'ok', version: '0.182.0' })], [issue()]), ['close 7']);
  });

  it('a closed issue: opened again when it was called done, left alone when it was not planned', () => {
    const closed = (state_reason: string) => [issue({ state: 'closed', state_reason })];
    assert.deepEqual(steps([result()], closed('completed')), ['reopen 7']);
    assert.deepEqual(steps([result()], closed('not_planned')), []);
    assert.deepEqual(steps([result({ version: '0.182.0' })], closed('not_planned')), ['open']);
  });

  it('believes only its own issues', () => {
    assert.deepEqual(steps([result()], [issue({ user: { login: 'stranger' } })]), ['open']);
  });

  it('reads the result as data: no way out of the code block, nothing unknown', () => {
    const [read] = readResults(
      JSON.stringify([result({ output: '```\n@someone', failed: ['`x`'] })]),
    );
    assert.equal(read.output.includes('`'), false);
    assert.equal(read.failed[0], "'x'");
    for (const bad of [{ agent: 'other' }, { version: '1; rm' }, { state: 'fine' }])
      assert.throws(() => readResults(JSON.stringify([result(bad)])), /Not a result/);
    assert.throws(() => readResults('[]'));
  });
});
