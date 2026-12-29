import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createCodexConnector } from '../src/connectors/codex.js';
import type { HarnessSignIn } from '../src/connectors/types.js';
import { HarnessSignIns } from '../src/harness-sign-ins.js';
import { createTestWorkspace, defaultLiteLLMRuntime, type TestWorkspace } from './test-helpers.js';

// GPT's second re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-2.md, master
// fcfe517), sign-ins: findings 22, 23 and 24. Each test failed on master fcfe517.

const CODE = 'WXYZ-9876';

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  const prevCodexBin = process.env.CODEX_BIN;
  try {
    await run(ws);
  } finally {
    if (prevCodexBin === undefined) delete process.env.CODEX_BIN;
    else process.env.CODEX_BIN = prevCodexBin;
    ws.cleanup();
  }
}

/**
 * A Codex app server whose sign-in writes its device code in its diagnostics (before and after it answers), and that
 * takes `stopMs` to close once asked. Its process id goes to `pidFile`. With `cancelFails`, Cancel is answered with an
 * error.
 */
function fakeCodex(ws: TestWorkspace, opts: { stopMs: number; cancelFails?: boolean }) {
  const bin = path.join(ws.rootDir, 'fake-codex-sign-in.mjs');
  const pidFile = path.join(ws.rootDir, 'codex.pid');
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
if (process.argv[2] === 'debug' && process.argv[3] === 'models') {
  console.log(JSON.stringify({ models: [{ base_instructions: 'native codex instructions' }] }));
  process.exit(0);
}
if (process.argv[2] === 'sandbox') process.exit(0);
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
const stopMs = ${opts.stopMs};
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(0), stopMs);
};
process.on('SIGTERM', stop);
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('close', stop);
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === 'initialize') {
    send({ id: msg.id, result: { serverInfo: { name: 'codex', version: '0.175.0' } } });
  } else if (msg.method === 'account/login/start') {
    process.stderr.write('WARN asking for device code ${CODE}\\n');
    send({ id: msg.id, result: { type: 'chatgptDeviceCode', loginId: 'L1', verificationUrl: 'https://auth.example.test/device', userCode: '${CODE}' } });
    process.stderr.write('ERROR device code ${CODE} is waiting\\n');
    process.stdout.write('not json, device code ${CODE}\\n');
  } else if (msg.method === 'account/login/cancel') {
    ${
      opts.cancelFails
        ? `send({ id: msg.id, error: { code: -32000, message: 'cancel failed' } });`
        : `send({ id: msg.id, result: {} });`
    }
  } else if (msg.id !== undefined) {
    send({ id: msg.id, result: {} });
  }
});
`,
    { mode: 0o755 },
  );
  process.env.CODEX_BIN = bin;
  return {
    alive(): boolean {
      const pid = Number(fs.readFileSync(pidFile, 'utf8'));
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
  };
}

function codexSignIn(ws: TestWorkspace, logs: string[]): HarnessSignIn {
  const codex = createCodexConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => defaultLiteLLMRuntime(),
    onLog: (level, msg) => logs.push(`${level} ${msg}`),
  });
  assert.ok(codex.signIn);
  return codex.signIn;
}

describe('Review B second re-check: sign-ins (22, 23, 24)', () => {
  it("22: Codex's diagnostics during a sign-in never put its device code in Sink's log", () =>
    withWorkspace(async (ws) => {
      fakeCodex(ws, { stopMs: 0 });
      const logs: string[] = [];
      const started = await codexSignIn(ws, logs).start({ dataDir: ws.dataDir });
      assert.equal(started.userCode, CODE);
      await started.cancel();
      assert.deepEqual(
        logs.filter((l) => l.includes(CODE)),
        [],
      );
    }));

  it('23: Cancel ends only once the Codex program has closed', () =>
    withWorkspace(async (ws) => {
      const codex = fakeCodex(ws, { stopMs: 700 });
      const started = await codexSignIn(ws, []).start({ dataDir: ws.dataDir });
      await started.cancel();
      assert.equal(codex.alive(), false, 'Codex still running after Cancel');
      assert.deepEqual(await started.done, { ok: false, error: 'Sign-in cancelled.' });
    }));

  it('23: a Cancel that Codex refuses also ends only once the program has closed', () =>
    withWorkspace(async (ws) => {
      const codex = fakeCodex(ws, { stopMs: 700, cancelFails: true });
      const started = await codexSignIn(ws, []).start({ dataDir: ws.dataDir });
      await assert.rejects(() => started.cancel(), /cancel failed/);
      assert.equal(codex.alive(), false, 'Codex still running after Cancel');
    }));

  it('23: a Log in right after Cancel is refused until the program has closed', () =>
    withWorkspace(async (ws) => {
      fakeCodex(ws, { stopMs: 700 });
      const signIn = codexSignIn(ws, []);
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
      );
      await s.start('codex', signIn, ws.dataDir);
      const cancelling = s.cancel('codex');
      await new Promise((r) => setTimeout(r, 200));
      await assert.rejects(() => s.start('codex', signIn, ws.dataDir), /still stopping/);
      await cancelling;
    }));

  it('24: Log out says "Logged out." only after the harness says signed out', () =>
    withWorkspace(async (ws) => {
      let readFails = false;
      const signIn: HarnessSignIn = {
        howTo: 'steered',
        async read() {
          if (readFails) throw new Error('account check timed out');
          return { signedIn: true, account: 'someone' };
        },
        async start() {
          throw new Error('not used');
        },
        async logOut() {
          readFails = true;
        },
      };
      const s = new HarnessSignIns(
        ws.dataDir,
        () => {},
        () => {},
      );
      await s.read('codex', signIn, ws.dataDir);
      assert.equal(s.status('codex', signIn).signedIn, true);
      await s.logOut('codex', signIn, ws.dataDir);
      const after = s.status('codex', signIn);
      assert.notEqual(after.message, 'Logged out.');
      assert.equal(after.messageIsError, true);
      assert.match(after.message ?? '', /could not confirm/i);
      assert.notEqual(after.signedIn, false, 'unconfirmed Log out must not count as signed out');
      assert.deepEqual(s.active(), []);
    }));
});
