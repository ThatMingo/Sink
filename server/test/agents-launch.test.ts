import assert from 'node:assert/strict';
import os from 'node:os';
import { describe, it } from 'node:test';
import { buildAllowlistedHarnessEnv, buildTerminalEnv } from '../src/agents/env.js';
import { launchAgentProgram } from '../src/agents/launch.js';

// The one door for agent programs (docs/WORK/SPILLAGE-PLAN.md, step 2). Batch D makes it start programs as the
// agents' own user; until then it must start them exactly as before, with only the environment it is given.

function run(env: NodeJS.ProcessEnv): Promise<{ cwd: string; env: Record<string, string> }> {
  return new Promise((resolve, reject) => {
    const child = launchAgentProgram(
      process.execPath,
      ['-e', 'process.stdout.write(JSON.stringify({ cwd: process.cwd(), env: process.env }))'],
      { cwd: os.tmpdir(), env, stdio: ['ignore', 'pipe', 'inherit'] },
    );
    let out = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', () =>
      resolve(JSON.parse(out) as { cwd: string; env: Record<string, string> }),
    );
  });
}

describe('Agent launcher', () => {
  it('starts a program in the given folder with only the given environment', async () => {
    const saved = process.env.SINK_PASS;
    process.env.SINK_PASS = 'super-secret-pass';
    try {
      const result = await run({ PATH: process.env.PATH, SINK_TEST_MARK: 'yes' });
      assert.equal(result.env.SINK_TEST_MARK, 'yes');
      assert.equal(result.env.SINK_PASS, undefined);
      assert.ok(result.cwd.length > 0);
    } finally {
      if (saved === undefined) delete process.env.SINK_PASS;
      else process.env.SINK_PASS = saved;
    }
  });

  it('gives Terminal and harness programs no Sink secrets', async () => {
    const keys = [
      'SINK_PASS',
      'SINK_USERS',
      'SINK_SESSION_SECRET',
      'LITELLM_API_KEY',
      'SINK_GITHUB_CLIENT_SECRET',
    ];
    const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    for (const key of keys) process.env[key] = `secret-${key}`;
    try {
      for (const env of [buildTerminalEnv(), buildAllowlistedHarnessEnv()]) {
        const result = await run(env);
        for (const key of keys) assert.equal(result.env[key], undefined, key);
      }
    } finally {
      for (const key of keys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
    }
  });
});
