import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { buildAllowlistedHarnessEnv, buildGitEnv, buildTerminalEnv } from '../src/agents/env.js';
import { agentCommand, agentUser } from '../src/agents/launch.js';

/**
 * Batch D step 4 (docs/WORK/WALL-PLAN.md): with an agent user (the Docker image), every agent program starts as that
 * user with no special powers; without one (Mac, fake Sink, tests) nothing changes.
 */
const saved = process.env.SINK_AGENT_USER;
afterEach(() => {
  if (saved === undefined) delete process.env.SINK_AGENT_USER;
  else process.env.SINK_AGENT_USER = saved;
});

describe('Starting agent programs as the agents’ own user', () => {
  it('starts programs as given when there is no agent user', () => {
    delete process.env.SINK_AGENT_USER;
    assert.equal(agentUser(), null);
    assert.deepEqual(agentCommand('claude', ['--version']), {
      command: 'claude',
      args: ['--version'],
    });
  });

  it('starts every program through setpriv as the agent user, dropping every power', () => {
    process.env.SINK_AGENT_USER = 'agent';
    assert.deepEqual(agentCommand('/bin/sh', ['-c', 'echo hi']), {
      command: '/usr/bin/setpriv',
      args: [
        '--reuid=agent',
        '--regid=agent',
        '--init-groups',
        '--inh-caps=-all',
        '--ambient-caps=-all',
        '--',
        '/bin/sh',
        '-c',
        'echo hi',
      ],
    });
  });

  it('gives agents their own user name and not Sink’s private temporary folder', () => {
    process.env.SINK_AGENT_USER = 'agent';
    const before = {
      USER: process.env.USER,
      LOGNAME: process.env.LOGNAME,
      TMPDIR: process.env.TMPDIR,
    };
    process.env.USER = 'sink';
    process.env.LOGNAME = 'sink';
    process.env.TMPDIR = '/data/sink/tmp';
    try {
      for (const env of [buildAllowlistedHarnessEnv(), buildTerminalEnv(), buildGitEnv()]) {
        assert.equal(env.USER, 'agent');
        assert.equal(env.LOGNAME, 'agent');
        assert.equal(env.TMPDIR, undefined);
      }
      delete process.env.SINK_AGENT_USER;
      assert.equal(buildTerminalEnv().TMPDIR, '/data/sink/tmp', 'unchanged without an agent user');
    } finally {
      for (const [k, v] of Object.entries(before)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
