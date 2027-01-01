import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { TerminalManager, trimBufferToLines } from '../src/terminal.js';
import {
  buildAllowlistedHarnessEnv,
  buildTerminalEnv,
  TOOLCHAIN_ENV_KEYS,
} from '../src/agents/env.js';
import { createTestWorkspace } from './test-helpers.js';

describe('Step 5: Terminal PTY server', () => {
  it('allowlists terminal environment and never leaks Sink secrets', () => {
    const prevPass = process.env.SINK_PASS;
    const prevKey = process.env.LITELLM_API_KEY;
    const prevSec = process.env.SINK_SESSION_SECRET;
    process.env.SINK_PASS = 'super-secret-pass';
    process.env.LITELLM_API_KEY = 'sk-super-secret';
    process.env.SINK_SESSION_SECRET = 'sess-secret';
    try {
      const env = buildTerminalEnv();
      assert.equal(env.TERM, 'xterm-256color');
      assert.equal(env.SINK_PASS, undefined);
      assert.equal(env.LITELLM_API_KEY, undefined);
      assert.equal(env.SINK_SESSION_SECRET, undefined);
    } finally {
      if (prevPass === undefined) delete process.env.SINK_PASS;
      else process.env.SINK_PASS = prevPass;
      if (prevKey === undefined) delete process.env.LITELLM_API_KEY;
      else process.env.LITELLM_API_KEY = prevKey;
      if (prevSec === undefined) delete process.env.SINK_SESSION_SECRET;
      else process.env.SINK_SESSION_SECRET = prevSec;
    }
  });

  it('forwards persistent toolchain paths to terminals and harnesses, but not secrets', () => {
    const saved: Record<string, string | undefined> = {};
    const keys = [...TOOLCHAIN_ENV_KEYS, 'SINK_PASS', 'LITELLM_API_KEY'];
    for (const k of keys) saved[k] = process.env[k];
    for (const k of TOOLCHAIN_ENV_KEYS) process.env[k] = `/data/tools/${k.toLowerCase()}`;
    process.env.SINK_PASS = 'super-secret-pass';
    process.env.LITELLM_API_KEY = 'sk-super-secret';
    try {
      const term = buildTerminalEnv();
      const harness = buildAllowlistedHarnessEnv({
        prependPaths: ['/data/harnesses/node_modules/.bin'],
      });
      for (const k of TOOLCHAIN_ENV_KEYS) {
        assert.equal(term[k], `/data/tools/${k.toLowerCase()}`);
        assert.equal(harness[k], `/data/tools/${k.toLowerCase()}`);
      }
      for (const env of [term, harness] as Record<string, string | undefined>[]) {
        assert.equal(env.SINK_PASS, undefined);
        assert.equal(env.LITELLM_API_KEY, undefined);
      }
      assert.ok(harness.PATH?.startsWith('/data/harnesses/node_modules/.bin'));
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  });

  it('caps kept output buffer to configured line limit', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line-${i}`).join('\n');
    const trimmed = trimBufferToLines(lines, 5);
    assert.deepEqual(trimmed.split('\n'), ['line-15', 'line-16', 'line-17', 'line-18', 'line-19']);
  });

  it('spawns a real PTY shell, streams I/O, detects self-exit, and enforces idle close', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'term-demo');
    fs.mkdirSync(projectDir, { recursive: true });

    let output = '';
    const exited: Array<{ shellId: string; state: string; idleClosedMinutes?: number }> = [];
    const mgr = new TerminalManager({
      getIdleMinutes: () => 10,
      getOutputLimitLines: () => 500,
      onShellsUpdated: () => {},
      onOutput: (_sid, data) => {
        output += data;
      },
      onExited: (shellId, state, _code, idleClosedMinutes) => {
        exited.push({ shellId, state, idleClosedMinutes });
      },
      pollIntervalMs: 60_000,
      idleCheckIntervalMs: 60_000,
    });

    try {
      // 1. Spawn shell, attach, run echo, then exit
      const sh1 = await mgr.createShell({
        projectId: 'p1',
        cwd: projectDir,
        cols: 90,
        rows: 24,
        shellBinary: '/bin/sh',
      });
      mgr.attachClient('c1', sh1.id);
      mgr.resize(sh1.id, 100, 30);
      mgr.writeInput(sh1.id, 'echo SINK_PTY_MARKER_123\n');

      const deadline = Date.now() + 4000;
      while (Date.now() < deadline && !output.includes('SINK_PTY_MARKER_123')) {
        await new Promise((r) => setTimeout(r, 40));
      }
      assert.ok(output.includes('SINK_PTY_MARKER_123'));
      assert.ok(mgr.getShellBuffer(sh1.id).includes('SINK_PTY_MARKER_123'));

      // Claude Code in this shell leaves updating to Settings → Harnesses.
      mgr.writeInput(sh1.id, 'echo "updater off: [$DISABLE_AUTOUPDATER]"\n');
      while (Date.now() < deadline && !output.includes('updater off: [1]')) {
        await new Promise((r) => setTimeout(r, 40));
      }
      assert.ok(output.includes('updater off: [1]'));

      mgr.writeInput(sh1.id, 'exit 0\n');
      const exitDeadline = Date.now() + 4000;
      while (Date.now() < exitDeadline && !exited.some((e) => e.shellId === sh1.id)) {
        await new Promise((r) => setTimeout(r, 40));
      }
      const ev1 = exited.find((e) => e.shellId === sh1.id);
      assert.equal(ev1?.state, 'exited');

      // 2. Spawn second shell and verify idle auto-close triggers closed_idle
      const sh2 = await mgr.createShell({
        projectId: 'p1',
        cwd: projectDir,
        shellBinary: '/bin/sh',
      });
      await new Promise((r) => setTimeout(r, 150));
      const closedCount = mgr.checkIdleShells(Date.now() + 11 * 60_000);
      assert.equal(closedCount, 1);

      const idleDeadline = Date.now() + 4000;
      while (Date.now() < idleDeadline && !exited.some((e) => e.shellId === sh2.id)) {
        await new Promise((r) => setTimeout(r, 40));
      }
      const ev2 = exited.find((e) => e.shellId === sh2.id);
      assert.equal(ev2?.state, 'closed_idle');
      assert.equal(ev2?.idleClosedMinutes, 10);
    } finally {
      mgr.dispose();
      ws.cleanup();
    }
  });
});
