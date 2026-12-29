import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { harnessTraits, testedUpTo } from '@sink/shared';

// The versions Settings → Harnesses says Sink was tested with (HARNESSES.md). Pi's stood at 1.7.0 while the tests ran
// with 1.8.0, so the two that are packages of the repository are compared with what the tests really use.

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function packageJson(name: string): { version: string; claudeCodeVersion?: string } {
  const paths = require.resolve.paths(name) ?? [];
  const file = [root, ...paths.map((p) => path.dirname(p))]
    .map((dir) => path.join(dir, 'node_modules', name, 'package.json'))
    .find((f) => fs.existsSync(f));
  assert.ok(file, `${name} is not installed`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

describe('Tested versions', () => {
  it('are the ones the tests run with, for Pi and Claude Code', () => {
    const pi = packageJson('@earendil-works/pi-coding-agent').version;
    assert.equal(harnessTraits('pi').testedVersion, pi);
    const sdk = packageJson('@anthropic-ai/claude-agent-sdk');
    assert.equal(harnessTraits('claude').testedVersion, sdk.claudeCodeVersion);
  });

  it('are named only for a newer version', () => {
    const tested = harnessTraits('pi').testedVersion!;
    assert.equal(testedUpTo('pi', '99.0.0'), tested);
    assert.equal(testedUpTo('pi', tested), null);
    assert.equal(testedUpTo('pi', '1.0.0'), null);
    assert.equal(testedUpTo('pi', null), null);
    assert.equal(testedUpTo('acp:any', '99.0.0'), null);
  });
});
