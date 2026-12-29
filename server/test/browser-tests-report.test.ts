import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
// @ts-expect-error -- a plain script of GitHub's checks, without types
import { decide, readResult } from '../../.github/ci/browser-tests-report.mjs';
// @ts-expect-error -- a plain script of the browser tests, without types
import { allTests, LEFT_OUT, MOST_IMPORTANT, NEEDS } from '../../web/test/run-browser-tests.mjs';

// The browser tests on GitHub: one issue while any fails at night, not one per night.

const failed = (...names: string[]) => names.map((name) => ({ name, output: 'FAIL it shows' }));
const issue = (patch = {}) => ({
  number: 7,
  state: 'open',
  state_reason: null,
  user: { login: 'github-actions[bot]' },
  body: '<!-- sink-browser-tests: reply, uploads -->\nEvery night…',
  ...patch,
});
const steps = (broken: object[], issues: object[]) =>
  (decide(broken, issues, 'https://run') as Array<{ do: string; number?: number }>).map((s) =>
    [s.do, s.number].filter((x) => x !== undefined).join(' '),
  );

describe('Browser tests: what the nightly run does on GitHub', () => {
  it('says nothing when all pass, and closes the issue once they do', () => {
    assert.deepEqual(steps([], []), []);
    assert.deepEqual(steps([], [issue()]), ['close 7']);
    assert.deepEqual(steps([], [issue({ state: 'closed', state_reason: 'completed' })]), []);
  });

  it('opens one issue that names the tests, and finds it again the next night', () => {
    const broken = failed('reply', 'phone-files');
    const [step] = decide(broken, [], 'https://run');
    assert.equal(step.do, 'open');
    assert.match(step.body, /reply, phone-files/);
    assert.match(step.body, /FAIL it shows/);
    assert.deepEqual(steps(broken, [issue({ body: step.body })]), []);
  });

  it('brings the open issue up to date when others fail', () => {
    assert.deepEqual(steps(failed('uploads', 'reply'), [issue()]), []);
    assert.deepEqual(steps(failed('reply'), [issue()]), ['update 7']);
    assert.deepEqual(steps(failed('reply', 'chat-open'), [issue()]), ['update 7']);
  });

  it('stays quiet about an issue closed as not planned, until another test fails', () => {
    const closed = (state_reason: string) => [issue({ state: 'closed', state_reason })];
    assert.deepEqual(steps(failed('reply'), closed('not_planned')), []);
    assert.deepEqual(steps(failed('reply', 'chat-open'), closed('not_planned')), ['open']);
    assert.deepEqual(steps(failed('reply'), closed('completed')), ['open']);
  });

  it('believes only its own issues', () => {
    assert.deepEqual(steps(failed('reply'), [issue({ user: { login: 'stranger' } })]), ['open']);
  });

  it('reads the result as data: no way out of the code block, nothing unknown', () => {
    const read = (value: object) => readResult(JSON.stringify(value));
    const [test] = read({ ran: 2, broken: [{ name: 'reply', output: '```\n@someone' }] });
    assert.equal(test.output.includes('`'), false);
    assert.throws(() => read({ ran: 2, broken: [{ name: 'a -->', output: '' }] }), /Not a result/);
    assert.throws(() => read({ ran: 0, broken: [] }), /Not a result/);
    assert.throws(() => read({}), /Not a result/);
  });
});

describe('Browser tests: which run', () => {
  it('every name in the lists is a test that exists', () => {
    const names = [...MOST_IMPORTANT, ...Object.keys(LEFT_OUT), ...Object.keys(NEEDS)];
    assert.deepEqual(
      names.filter((n) => !allTests().includes(n)),
      [],
    );
  });

  it('the browsers of the image and the Playwright package have the same version', () => {
    const file = fs.readFileSync(
      new URL('../../.github/ci/browser-tests.Dockerfile', import.meta.url),
      'utf8',
    );
    const image = /^FROM mcr\.microsoft\.com\/playwright:v([\d.]+)-/m.exec(file)?.[1];
    assert.equal(/ playwright@([\d.]+)$/m.exec(file)?.[1], image);
    assert.ok(image);
  });
});
