import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { ClaudeRuntime } from '../src/connectors/claude/runtime.js';
import { createClaudeSignIn } from '../src/connectors/claude/sign-in.js';
import type { HarnessSignIn, StartedHarnessSignIn } from '../src/connectors/types.js';
import { HarnessSignIns } from '../src/harness-sign-ins.js';
import { createTestWorkspace, type TestWorkspace } from './test-helpers.js';

// Review checkpoint B, findings 4, 6 and 7 (docs/WORK/REVIEW-B.md): one sign-in at a time, each ended only by its own
// timer, a Claude Code that ignores the polite stop is made to stop, and an account check older than a Log out is
// dropped. Each test failed on the code the review read (master cea63ac).

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

/** A sign-in the test steers: how long start and read take, and what read answers. */
function steeredSignIn() {
  const started: Array<{
    cancelled: boolean;
    finish: (r: { ok: boolean; error?: string }) => void;
  }> = [];
  const reads: Array<{ ms: number; signedIn: boolean }> = [];
  let readAnswer = { ms: 0, signedIn: false };
  const codes: string[] = [];
  const signIn: HarnessSignIn = {
    howTo: 'steered',
    async read() {
      const now = readAnswer;
      reads.push(now);
      await tick(now.ms);
      return { signedIn: now.signedIn };
    },
    async start() {
      await tick(50);
      let finish!: (r: { ok: boolean; error?: string }) => void;
      const done = new Promise<{ ok: boolean; error?: string }>((r) => (finish = r));
      const entry = { cancelled: false, finish };
      started.push(entry);
      return {
        url: 'https://sign-in.example.test/',
        needsCode: true,
        expiresInMs: 1000,
        done,
        sendCode: (code: string) => codes.push(code),
        async cancel() {
          entry.cancelled = true;
          finish({ ok: false });
        },
      } satisfies StartedHarnessSignIn;
    },
    async logOut() {},
  };
  return {
    signIn,
    started,
    codes,
    setRead: (r: { ms: number; signedIn: boolean }) => (readAnswer = r),
  };
}

describe('Review B 4, 6, 7: sign-ins', () => {
  it('B4: two Log in at the same moment start one sign-in; closing Sink stops every one', () =>
    withWorkspace(async (ws) => {
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
      );
      const fake = steeredSignIn();
      const results = await Promise.allSettled([
        s.start('codex', fake.signIn, ws.dataDir),
        s.start('codex', fake.signIn, ws.dataDir),
      ]);
      await s.closeAll();
      assert.deepEqual(
        results.map((r) => r.status),
        ['fulfilled', 'rejected'],
      );
      assert.ok(
        fake.started.every((x) => x.cancelled),
        'nothing is left running',
      );
    }));

  it('B4: Sink closing while a Log in is still starting stops that sign-in too', () =>
    withWorkspace(async (ws) => {
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
      );
      const fake = steeredSignIn();
      const starting = s.start('codex', fake.signIn, ws.dataDir);
      await s.closeAll();
      await starting;
      assert.equal(fake.started.length, 1);
      assert.equal(fake.started[0].cancelled, true);
      assert.equal(s.status('codex', fake.signIn).pending, undefined);
    }));

  it('B6: Cancel stops a Claude Code that ignores the polite stop', () =>
    withWorkspace(async (ws) => {
      const bin = path.join(ws.rootDir, 'stubborn-claude.mjs');
      fs.writeFileSync(
        bin,
        `#!/usr/bin/env node
import fs from 'node:fs';
fs.writeFileSync(${JSON.stringify(`${bin}.pid`)}, String(process.pid));
process.on('SIGTERM', () => {});
process.stdout.write("If the browser didn't open, visit:\\nhttps://claude.example.test/oauth?x=1\\nPaste code here if prompted > ");
setInterval(() => {}, 1000);
`,
        { mode: 0o755 },
      );
      const runtime = {
        opts: {},
        resolveClaudeExecutable: async () => bin,
        resolveHarnessesBinDir: async () => null,
      } as unknown as ClaudeRuntime;
      const started = await createClaudeSignIn(runtime).start({ dataDir: ws.dataDir });
      const stopped = await Promise.race([
        started.cancel().then(() => 'stopped'),
        tick(8000).then(() => 'still waiting'),
      ]);
      // A left over program would keep the test run waiting.
      try {
        process.kill(Number(fs.readFileSync(`${bin}.pid`, 'utf8')), 'SIGKILL');
      } catch {
        // already gone
      }
      assert.equal(stopped, 'stopped');
    }));

  it('B7: an account check that began before Log out does not bring the old account back', () =>
    withWorkspace(async (ws) => {
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
      );
      const fake = steeredSignIn();
      fake.setRead({ ms: 0, signedIn: true });
      await s.read('codex', fake.signIn, ws.dataDir);
      fake.setRead({ ms: 300, signedIn: true });
      const slow = s.read('codex', fake.signIn, ws.dataDir);
      fake.setRead({ ms: 0, signedIn: false });
      await s.logOut('codex', fake.signIn, ws.dataDir);
      await slow;
      assert.equal(s.status('codex', fake.signIn).signedIn, false);
    }));
});
