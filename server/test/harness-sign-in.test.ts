import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import { codexModelRoute } from '../src/connectors/codex/connector.js';
import { createCodexConnector } from '../src/connectors/codex.js';
import type { CodexRuntime } from '../src/connectors/codex/runtime.js';
import { codexSignInAccount } from '../src/connectors/codex/sign-in.js';
import {
  buildCodexModelCatalog,
  type CodexNativeModel,
  ensureCodexConfigToml,
  resetCodexBaseInstructionsCache,
} from '../src/connectors/codex-rpc.js';
import type { HarnessSignIn, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { HarnessSignIns } from '../src/harness-sign-ins.js';
import { withEnv } from './fake-harnesses.js';
import { FAKE_CODEX_OWN_MODELS, fakeSignIn } from './fake-sign-in.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
} from './test-helpers.js';

// Going public, step 9 (HARNESSES.md "Harness sign-in"): Claude Code and Codex can use their own sign-in. The harness
// keeps the login; Sink starts its own way of signing in, shows the link and code, and offers its models while
// **Use own sign-in** is On.

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await tick(10);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

function signIns(dataDir: string) {
  const changes: Array<{ id: string; loginChanged: boolean }> = [];
  const errors: string[] = [];
  const s = new HarnessSignIns(
    dataDir,
    (id, loginChanged) => changes.push({ id, loginChanged }),
    (_id, m) => errors.push(m),
  );
  return { s, changes, errors };
}

describe('Asking who is signed in of a harness that is not installed', () => {
  it('reports nothing, and still reports every other failure', async () => {
    const ws = createTestWorkspace();
    const codex = createCodexConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => defaultLiteLLMRuntime(),
    });
    try {
      const { s, errors } = signIns(ws.dataDir);
      await withEnv({ SINK_CODEX_BIN: undefined, PATH: ws.dataDir }, () =>
        s.read('codex', codex.signIn!, ws.dataDir),
      );
      assert.deepEqual(errors, []);
      assert.equal(s.account('codex'), null);
      const broken = {
        ...fakeSignIn('codex', 'device-code'),
        read: () => Promise.reject(new Error('it broke')),
      };
      await s.read('codex', broken, ws.dataDir);
      assert.deepEqual(errors, ["Couldn't ask whether it is signed in: it broke"]);
    } finally {
      await codex.closeAllProcesses();
      ws.cleanup();
    }
  });
});

describe('Harness sign-ins: the waiting sign-in, its outcome, and Use own sign-in', () => {
  it('a device code shows until the harness says it worked; then Use is On and the models are offered', async () => {
    const ws = createTestWorkspace();
    try {
      const fake = fakeSignIn('codex', 'device-code');
      const { s, changes } = signIns(ws.dataDir);
      await s.read('codex', fake, ws.dataDir);
      assert.deepEqual(s.status('codex', fake), {
        use: false,
        signedIn: false,
        howTo: fake.howTo,
      });
      assert.deepEqual(s.active(), []);

      await s.start('codex', fake, ws.dataDir);
      const waiting = s.status('codex', fake).pending!;
      assert.equal(waiting.url, 'https://sign-in.example.test/codex/device');
      assert.equal(waiting.userCode, 'ABCD-1234');
      assert.equal(waiting.needsCode, false);
      assert.ok(waiting.expiresAt > Date.now() + 14 * 60 * 1000);
      await assert.rejects(() => s.start('codex', fake, ws.dataDir), /already waiting/);
      assert.throws(() => s.sendCode('codex', 'x'), /needs no code here/);

      fs.writeFileSync(path.join(ws.dataDir, 'fake-sign-in-codex-ok'), '');
      await waitFor(() => s.status('codex', fake).signedIn === true, 'the sign-in');
      const after = s.status('codex', fake);
      assert.equal(after.pending, undefined);
      assert.equal(after.use, true, 'logging in turns Use own sign-in On');
      assert.equal(after.account, 'you@example.com · plus');
      assert.equal(after.message, 'Signed in.');
      assert.deepEqual(s.active(), ['codex']);
      assert.ok(
        changes.some((c) => c.loginChanged),
        'the login changed: running programs retire',
      );

      // Use own sign-in is saved: a new Sink start keeps it.
      const again = signIns(ws.dataDir).s;
      await again.read('codex', fake, ws.dataDir);
      assert.deepEqual(again.active(), ['codex']);
      again.setUse('codex', false);
      assert.deepEqual(again.active(), [], 'Off hides the models but keeps the login');
      assert.equal(again.status('codex', fake).signedIn, true);

      await s.logOut('codex', fake, ws.dataDir);
      assert.equal(s.status('codex', fake).signedIn, false);
      assert.equal(s.status('codex', fake).message, 'Logged out.');
      assert.deepEqual(s.active(), []);
    } finally {
      ws.cleanup();
    }
  });

  it('Cancel, an expired code and a refused sign-in each say so; the harness is stopped', async () => {
    const ws = createTestWorkspace();
    try {
      let cancelled = 0;
      const base = fakeSignIn('codex', 'device-code');
      const counting: HarnessSignIn = {
        ...base,
        start: async (o) => {
          const started = await base.start(o);
          return {
            ...started,
            cancel: async () => {
              cancelled += 1;
              await started.cancel();
            },
          };
        },
      };
      const { s } = signIns(ws.dataDir);
      await s.start('codex', counting, ws.dataDir);
      await s.cancel('codex');
      assert.equal(s.status('codex', counting).message, 'Sign-in cancelled.');
      assert.equal(s.status('codex', counting).messageIsError, false);
      assert.equal(s.status('codex', counting).pending, undefined);
      assert.equal(cancelled, 1);
      await tick(50);
      assert.equal(
        s.status('codex', counting).message,
        'Sign-in cancelled.',
        "the harness's own 'failed' doesn't replace it",
      );

      await withEnv({ SINK_FAKE_SIGNIN_EXPIRE_MS: '1200' }, async () => {
        const short = fakeSignIn('codex', 'device-code');
        await s.start('codex', short, ws.dataDir);
        await waitFor(() => !s.status('codex', short).pending, 'the code to expire');
        assert.equal(
          s.status('codex', short).message,
          'The code expired before the sign-in finished. Log in again.',
        );
        assert.equal(s.status('codex', short).messageIsError, true);
      });

      await s.start('codex', base, ws.dataDir);
      fs.writeFileSync(path.join(ws.dataDir, 'fake-sign-in-codex-fail'), '');
      await waitFor(() => !s.status('codex', base).pending, 'the refusal');
      assert.equal(s.status('codex', base).message, 'Device code authorization is turned off.');
      assert.equal(s.status('codex', base).messageIsError, true);
      assert.equal(s.status('codex', base).use, false);
    } finally {
      ws.cleanup();
    }
  });

  it('a pasted code: checked once, refused with the harness words, accepted', async () => {
    const ws = createTestWorkspace();
    try {
      const fake = fakeSignIn('claude', 'paste-code');
      const { s } = signIns(ws.dataDir);
      await s.start('claude', fake, ws.dataDir);
      assert.equal(s.status('claude', fake).pending?.needsCode, true);
      assert.equal(s.status('claude', fake).pending?.userCode, undefined);
      assert.throws(() => s.sendCode('claude', '  '), /Paste the whole code/);
      assert.throws(() => s.sendCode('claude', 'two words'), /Paste the whole code/);
      s.sendCode('claude', 'bad-code');
      assert.equal(s.status('claude', fake).pending?.checking, true);
      assert.throws(() => s.sendCode('claude', 'bad-code'), /being checked/);
      await waitFor(() => !s.status('claude', fake).pending, 'the refusal');
      assert.match(s.status('claude', fake).message ?? '', /That code wasn't accepted/);

      await s.start('claude', fake, ws.dataDir);
      s.sendCode('claude', 'good-code');
      await waitFor(() => s.status('claude', fake).signedIn === true, 'the sign-in');
      assert.equal(s.status('claude', fake).message, 'Signed in.');
      assert.throws(() => s.sendCode('claude', 'x'), /No sign-in is waiting/);
    } finally {
      ws.cleanup();
    }
  });

  it('the harness card carries the sign-in, and the routes refuse a harness without one', async () => {
    const ws = createTestWorkspace();
    try {
      const sm = createTestSessionManager(ws);
      (sm.connectors.codex as { signIn?: HarnessSignIn }).signIn = fakeSignIn(
        'codex',
        'device-code',
      );
      await sm.refreshHarnessStatuses(false);
      const codex = sm.getHarnessStatuses().find((h) => h.id === 'codex')!;
      assert.equal(codex.signIn?.signedIn, false);
      assert.equal(sm.getHarnessStatuses().find((h) => h.id === 'pi')!.signIn, undefined);
      await assert.rejects(
        () => sm.signInAction('pi', { kind: 'start' }),
        /has no sign-in of its own/,
      );
      await sm.signInAction('codex', { kind: 'start' });
      assert.equal(
        sm.getHarnessStatuses().find((h) => h.id === 'codex')!.signIn?.pending?.userCode,
        'ABCD-1234',
      );
      await assert.rejects(
        () => sm.signInAction('codex', { kind: 'code', code: 'x' }),
        (err: Error & { statusCode?: number }) =>
          /needs no code/.test(err.message) && err.statusCode === 400,
      );
      await sm.signInAction('codex', { kind: 'cancel' });
      assert.ok(ws.events.some((e) => e.type === 'harness_status_updated'));
      await sm.signIns.closeAll();
    } finally {
      ws.cleanup();
    }
  });
});

describe("Codex's own sign-in", () => {
  it('reads only a ChatGPT sign-in as signed in, with email and plan', () => {
    assert.deepEqual(codexSignInAccount({ account: null }), { signedIn: false });
    assert.deepEqual(codexSignInAccount({ account: { type: 'apiKey' } }), { signedIn: false });
    assert.deepEqual(
      codexSignInAccount({ account: { type: 'chatgpt', email: 'a@b.c', planType: 'plus' } }),
      { signedIn: true, account: 'a@b.c · plus', identity: 'a@b.c' },
    );
    assert.deepEqual(
      codexSignInAccount({ account: { type: 'chatgpt', email: null, planType: 'unknown' } }),
      { signedIn: true },
    );
  });

  it('Codex\'s own models: in the catalog as Codex describes them, and as the group "Codex"', () => {
    const native = FAKE_CODEX_OWN_MODELS as unknown as CodexNativeModel[];
    const off = buildCodexModelCatalog({ models: [] }, 'generic', [], []);
    assert.deepEqual(off.slugs, []);
    const on = buildCodexModelCatalog(
      { models: [{ id: 'gpt-fake-codex' }] },
      'generic',
      [],
      native,
    );
    // A LiteLLM model of the same name: one entry, as Codex describes it (review B re-check, finding 9); the hidden one
    // never shows.
    assert.equal(on.catalog.models.length, 1);
    assert.equal(on.catalog.models[0].display_name, 'GPT Fake Codex');
    const own = buildCodexModelCatalog(
      { models: [] },
      'generic',
      ['sink-signin/gpt-fake-codex'],
      native,
    );
    assert.deepEqual(own.slugs, ['gpt-fake-codex']);
    assert.equal(own.catalog.models[0].display_name, 'GPT Fake Codex');
    assert.deepEqual(
      own.catalog.models[0].supported_reasoning_levels,
      native[0].supported_reasoning_levels,
    );

    const runtime = (signIns: string[]): LiteLLMRuntimeConfig =>
      defaultLiteLLMRuntime({ signIns: signIns as LiteLLMRuntimeConfig['signIns'] });
    const codex = {
      cachedCodexModels: [],
      cachedSkills: [],
      nativeModels: native,
    } as unknown as CodexRuntime;
    const caps = createCodexCapabilities(codex);
    assert.equal(
      caps.buildCapabilitiesSnapshot(runtime([])).models.some((m) => m.group === 'Codex'),
      false,
    );
    const shown = caps
      .buildCapabilitiesSnapshot(runtime(['codex']))
      .models.filter((m) => m.group === 'Codex');
    assert.deepEqual(
      shown.map((m) => [m.id, m.label, m.contextWindow, m.effortLevels?.map((e) => e.id)]),
      [['sink-signin/gpt-fake-codex', 'GPT Fake Codex', 272000, ['low', 'high']]],
    );
  });

  it("a sign-in model runs on Codex's own provider; off or signed out, the turn says why", () => {
    assert.deepEqual(
      codexModelRoute(defaultLiteLLMRuntime({ signIns: ['codex'] }), 'sink-signin/gpt-fake-codex'),
      { provider: 'openai', model: 'gpt-fake-codex' },
    );
    assert.throws(
      () => codexModelRoute(defaultLiteLLMRuntime(), 'sink-signin/gpt-fake-codex'),
      /Codex's own sign-in is off or signed out/,
    );
  });

  it("Codex keeps the login in its own folder; the catalog holds the sign-in's models only while On", async () => {
    const ws = createTestWorkspace();
    try {
      const bin = path.join(ws.rootDir, 'fake-codex.mjs');
      fs.writeFileSync(
        bin,
        `#!/usr/bin/env node\nconsole.log(JSON.stringify({ models: [{ slug: 'gpt-generic', base_instructions: 'native', visibility: 'list' }, ${JSON.stringify(FAKE_CODEX_OWN_MODELS[0])}] }));\n`,
        { mode: 0o755 },
      );
      resetCodexBaseInstructionsCache();
      const home = path.join(ws.rootDir, 'codex-home');
      const opts = { binPath: bin, dataDir: ws.dataDir };
      const provider = testProvider({ models: { openai: [{ name: 'qwen' }] } });
      const { configArgs, catalogPath } = await ensureCodexConfigToml(
        home,
        defaultLiteLLMRuntime({ providers: [provider] }),
        opts,
      );
      assert.ok(configArgs.includes('cli_auth_credentials_store="file"'), configArgs.join(' '));
      const read = (file: string) =>
        (
          JSON.parse(fs.readFileSync(file, 'utf8')) as {
            models: Array<{ slug: string }>;
          }
        ).models.map((m) => m.slug);
      assert.deepEqual(read(catalogPath), ['qwen']);
      const on = await ensureCodexConfigToml(
        home,
        defaultLiteLLMRuntime({ signIns: ['codex'] }),
        opts,
      );
      assert.deepEqual(read(on.catalogPath), ['gpt-fake-codex', 'gpt-generic']);
      // Another model list is a new file next to the first; the first stays as it was (Sink only adds).
      assert.notEqual(on.catalogPath, catalogPath);
      assert.deepEqual(read(catalogPath), ['qwen']);
      // No provider and no sign-in: Codex gets no list, as it doesn't start with an empty one.
      const none = await ensureCodexConfigToml(home, defaultLiteLLMRuntime(), opts);
      assert.equal(none.catalogPath, '');
      assert.ok(!none.configArgs.join(' ').includes('model_catalog_json'));
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it("signs in through Codex's app server: device code, completion, cancel, log out", async () => {
    const ws = createTestWorkspace();
    const bin = path.join(ws.rootDir, 'fake-codex.mjs');
    const authFile = path.join(ws.rootDir, 'auth.json');
    fs.writeFileSync(
      bin,
      `#!/usr/bin/env node
import fs from 'node:fs';
import readline from 'node:readline';
if (process.argv[2] === 'debug') { console.log(JSON.stringify({ models: [{ slug: 'g', base_instructions: 'native' }] })); process.exit(0); }
if (process.argv[2] === 'sandbox') process.exit(0);
// As the real Codex (0.146 to 0.180): it doesn't start with an empty model list.
const list = /model_catalog_json="([^"]+)"/.exec(process.argv.join(' '))?.[1];
if (list && !JSON.parse(fs.readFileSync(list, 'utf8')).models.length) {
  console.error('Error: model_catalog_json path ' + list + ' must contain at least one model');
  process.exit(1);
}
const auth = ${JSON.stringify(authFile)};
const send = (o) => console.log(JSON.stringify({ jsonrpc: '2.0', ...o }));
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  if (msg.method === 'initialize') return send({ id: msg.id, result: {} });
  if (msg.method === 'account/read')
    return send({ id: msg.id, result: { account: fs.existsSync(auth) ? JSON.parse(fs.readFileSync(auth, 'utf8')) : null, requiresOpenaiAuth: true } });
  if (msg.method === 'account/login/start') {
    send({ id: msg.id, result: { type: 'chatgptDeviceCode', loginId: 'L1', verificationUrl: 'https://auth.example.test/codex/device', userCode: 'WXYZ-9876' } });
    // Codex gets only the allowed environment: a file says whether the user finishes the sign-in.
    if (fs.existsSync(auth + '.finish'))
      setTimeout(() => {
        fs.writeFileSync(auth, JSON.stringify({ type: 'chatgpt', email: 'me@example.com', planType: 'pro' }));
        send({ method: 'account/login/completed', params: { loginId: 'L1', success: true, error: null } });
      }, 200);
    return;
  }
  if (msg.method === 'account/login/cancel') {
    send({ id: msg.id, result: { status: 'canceled' } });
    return send({ method: 'account/login/completed', params: { loginId: 'L1', success: false, error: 'Login was not completed' } });
  }
  if (msg.method === 'account/logout') { fs.rmSync(auth, { force: true }); return send({ id: msg.id, result: {} }); }
  send({ id: msg.id, result: {} });
});
`,
      { mode: 0o755 },
    );
    try {
      fs.writeFileSync(`${authFile}.finish`, '');
      await withEnv({ CODEX_BIN: bin }, async () => {
        resetCodexBaseInstructionsCache();
        const codex = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
        });
        const signIn = codex.signIn!;
        assert.deepEqual(await signIn.read({ dataDir: ws.dataDir }), { signedIn: false });
        const started = await signIn.start({ dataDir: ws.dataDir });
        assert.equal(started.url, 'https://auth.example.test/codex/device');
        assert.equal(started.userCode, 'WXYZ-9876');
        assert.equal(started.needsCode, false);
        assert.deepEqual(await started.done, { ok: true });
        assert.deepEqual(await signIn.read({ dataDir: ws.dataDir }), {
          signedIn: true,
          account: 'me@example.com · pro',
          identity: 'me@example.com',
        });
        await signIn.logOut({ dataDir: ws.dataDir });
        assert.deepEqual(await signIn.read({ dataDir: ws.dataDir }), { signedIn: false });
      });
      fs.rmSync(`${authFile}.finish`);
      await withEnv({ CODEX_BIN: bin }, async () => {
        const codex = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
        });
        const started = await codex.signIn!.start({ dataDir: ws.dataDir });
        await started.cancel();
        assert.equal((await started.done).ok, false);
      });
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });

  it("says Codex's own words when it doesn't start, without its unrelated warning", async () => {
    const ws = createTestWorkspace();
    const bin = path.join(ws.rootDir, 'fake-codex.mjs');
    fs.writeFileSync(
      bin,
      `#!/usr/bin/env node
if (process.argv[2] === 'debug') { console.log(JSON.stringify({ models: [{ slug: 'g', base_instructions: 'native' }] })); process.exit(0); }
if (process.argv[2] === 'sandbox') process.exit(0);
console.error('WARNING: proceeding, even though we could not create PATH aliases: no folder');
console.error('\\u001b[31mError: the settings are damaged\\u001b[0m');
process.exitCode = 1;
`,
      { mode: 0o755 },
    );
    try {
      await withEnv({ CODEX_BIN: bin }, async () => {
        resetCodexBaseInstructionsCache();
        const logged: string[] = [];
        const signIn = createCodexConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
          onLog: (_level, msg) => logged.push(msg),
        }).signIn!;
        const words = {
          message: "Codex didn't start. Codex said: Error: the settings are damaged",
        };
        await assert.rejects(signIn.read({ dataDir: ws.dataDir }), words);
        await assert.rejects(signIn.start({ dataDir: ws.dataDir }), words);
        // And in Sink's log, which the Diagnostics report shows.
        assert.equal(logged.filter((m) => m === `Codex sign-in: ${words.message}`).length, 2);
      });
    } finally {
      resetCodexBaseInstructionsCache();
      ws.cleanup();
    }
  });
});
