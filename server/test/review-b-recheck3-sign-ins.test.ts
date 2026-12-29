import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createCodexConnector } from '../src/connectors/codex.js';
import { claudeSignInAccount } from '../src/connectors/claude/sign-in.js';
import { codexSignInAccount } from '../src/connectors/codex/sign-in.js';
import type { HarnessSignIn } from '../src/connectors/types.js';
import { HarnessSignIns } from '../src/harness-sign-ins.js';
import { createTestWorkspace, defaultLiteLLMRuntime, type TestWorkspace } from './test-helpers.js';

// GPT's third re-check of review checkpoint B (/mnt/project-files/public-plan/REVIEW-B-RECHECK-3.md, master f909fb2),
// sign-ins: findings 31, 32, 33 and 34 (35 is in web/test/sign-in-part.test.ts). Each test failed on master f909fb2.
// They run a fake Codex program through Sink's own sign-in handling, not a helper.

const CODE = 'WXYZ-9876';
const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, what: string, ms = 3000): Promise<void> {
  for (let waited = 0; waited < ms; waited += 20) {
    if (check()) return;
    await tick(20);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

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

interface FakeOptions {
  /** How `account/read` answers: an error that repeats the device code, an empty answer, or signed in. */
  account?: 'error-with-code' | 'empty' | 'signed-in' | 'signed-out';
  /** Ignores the polite stop (SIGTERM), so Sink has to force it. */
  ignoreStop?: boolean;
  /** Exits right after giving the code. */
  exitAfterCode?: boolean;
}

/** A fake Codex app server for sign-ins. Each program writes its process id to a file of its own. */
function fakeCodex(ws: TestWorkspace, opts: FakeOptions = {}) {
  const bin = path.join(ws.rootDir, 'fake-codex-sign-in.mjs');
  const pidDir = fs.mkdtempSync(path.join(ws.rootDir, 'pids-'));
  const account = {
    'error-with-code': `send({ id: msg.id, error: { code: -32000, message: 'login ${CODE} still pending' } });`,
    empty: `send({ id: msg.id, result: {} });`,
    'signed-in': `send({ id: msg.id, result: { account: { type: 'chatgpt', email: 'someone@example.test' } } });`,
    'signed-out': `send({ id: msg.id, result: { account: null } });`,
  }[opts.account ?? 'signed-out'];
  fs.writeFileSync(
    bin,
    `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
if (process.argv[2] === 'debug' && process.argv[3] === 'models') {
  console.log(JSON.stringify({ models: [{ base_instructions: 'native codex instructions' }] }));
  process.exit(0);
}
if (process.argv[2] === 'sandbox') process.exit(0);
fs.writeFileSync(path.join(${JSON.stringify(pidDir)}, String(process.pid)), '');
process.on('SIGTERM', () => { ${opts.ignoreStop ? '' : 'process.exit(0);'} });
${opts.ignoreStop ? '// Stays alive until it is killed, even with its input closed (GPT fourth re-check, 32).\nsetInterval(() => {}, 1000);' : ''}
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('close', () => { ${opts.ignoreStop ? '' : 'process.exit(0);'} });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === 'initialize') {
    send({ id: msg.id, result: { serverInfo: { name: 'codex', version: '0.175.0' } } });
  } else if (msg.method === 'account/login/start') {
    send({ id: msg.id, result: { type: 'chatgptDeviceCode', loginId: 'L1', verificationUrl: 'https://auth.example.test/device', userCode: '${CODE}' } });
    ${opts.exitAfterCode ? 'setTimeout(() => process.exit(1), 50);' : ''}
  } else if (msg.method === 'account/read') {
    ${account}
  } else if (msg.id !== undefined) {
    send({ id: msg.id, result: {} });
  }
});
`,
    { mode: 0o755 },
  );
  process.env.CODEX_BIN = bin;
  return {
    /** Whether any of the sign-in's Codex programs still runs. */
    anyAlive(): boolean {
      return fs.readdirSync(pidDir).some((pid) => {
        try {
          process.kill(Number(pid), 0);
          return true;
        } catch {
          return false;
        }
      });
    },
  };
}

function codexSignIn(ws: TestWorkspace, logs: string[] = []): HarnessSignIn {
  const codex = createCodexConnector({
    dataDir: ws.dataDir,
    harnessesDir: ws.harnessesDir,
    litellm: () => defaultLiteLLMRuntime(),
    onLog: (level, msg) => logs.push(`${level} ${msg}`),
  });
  assert.ok(codex.signIn);
  return codex.signIn;
}

function signIns(ws: TestWorkspace, errors: string[] = []) {
  return new HarnessSignIns(
    ws.dataDir,
    () => {},
    (_id, message) => errors.push(message),
  );
}

describe('Review B third re-check: sign-ins (31, 32, 33, 34)', () => {
  it("31: an account check's error never shows the device code, while it waits and after", () =>
    withWorkspace(async (ws) => {
      fakeCodex(ws, { account: 'error-with-code' });
      const errors: string[] = [];
      const logs: string[] = [];
      const signIn = codexSignIn(ws, logs);
      const s = signIns(ws, errors);
      await s.start('codex', signIn, ws.dataDir);
      assert.equal(s.status('codex', signIn).pending?.userCode, CODE);
      await s.read('codex', signIn, ws.dataDir);
      await s.cancel('codex');
      await s.read('codex', signIn, ws.dataDir);
      assert.equal(errors.length, 2, 'both failed checks are reported');
      for (const text of [...errors, ...logs]) assert.doesNotMatch(text, new RegExp(CODE));
      assert.doesNotMatch(s.status('codex', signIn).message ?? '', new RegExp(CODE));
    }));

  it('31: the words of a failed Log in never show a code the harness gave earlier', () =>
    withWorkspace(async (ws) => {
      fakeCodex(ws, { account: 'error-with-code' });
      const signIn = codexSignIn(ws);
      const s = signIns(ws);
      await s.start('codex', signIn, ws.dataDir);
      await s.cancel('codex');
      // A code this short hides the whole text (the rule for short secrets, review A).
      assert.doesNotMatch(s.words('codex', `Codex said: ${CODE} expired`), new RegExp(CODE));
    }));

  it(
    '32: a Codex that must be forced to stop has exited when Cancel ends',
    { timeout: 20_000 },
    () =>
      withWorkspace(async (ws) => {
        const codex = fakeCodex(ws, { ignoreStop: true });
        const signIn = codexSignIn(ws);
        const s = signIns(ws);
        await s.start('codex', signIn, ws.dataDir);
        await s.cancel('codex');
        assert.equal(codex.anyAlive(), false, 'Codex still running when Cancel ended');
      }),
  );

  it('33: a Codex that exits after giving its code ends the sign-in, and Log in works again', () =>
    withWorkspace(async (ws) => {
      fakeCodex(ws, { exitAfterCode: true });
      const signIn = codexSignIn(ws);
      const s = signIns(ws);
      await s.start('codex', signIn, ws.dataDir);
      await waitFor(() => !s.status('codex', signIn).pending, 'the sign-in to end');
      const after = s.status('codex', signIn);
      assert.equal(after.messageIsError, true);
      assert.match(after.message ?? '', /stopped/i);
      await s.start('codex', signIn, ws.dataDir);
      assert.ok(s.status('codex', signIn).pending, 'a new Log in started');
      await s.cancel('codex');
    }));

  it('34: an account answer Sink cannot read counts as unknown, never signed out', () =>
    withWorkspace(async (ws) => {
      fakeCodex(ws, { account: 'empty' });
      const signIn = codexSignIn(ws);
      const s = signIns(ws);
      await s.logOut('codex', signIn, ws.dataDir);
      const after = s.status('codex', signIn);
      assert.notEqual(after.message, 'Logged out.');
      assert.equal(after.signedIn, null);
    }));

  it("34: the account readers refuse answers they don't recognise", () => {
    assert.throws(() => codexSignInAccount({} as never));
    assert.throws(() => codexSignInAccount(null as never));
    assert.deepEqual(codexSignInAccount({ account: null }), { signedIn: false });
    assert.throws(() => claudeSignInAccount({}));
    assert.throws(() => claudeSignInAccount({ loggedIn: 'yes' }));
    assert.deepEqual(claudeSignInAccount({ loggedIn: false }), { signedIn: false });
  });

  it('34: a Codex signed in with an API key (not ChatGPT) counts as no own sign-in', () => {
    assert.deepEqual(codexSignInAccount({ account: { type: 'apiKey' } }), { signedIn: false });
  });
});
