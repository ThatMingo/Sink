import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { buildClaudeSubprocessEnv, createClaudeConnector } from '../src/connectors/claude.js';
import { claudeModelRoute, createClaudeModels } from '../src/connectors/claude/models.js';
import type { ClaudeRuntime } from '../src/connectors/claude/runtime.js';
import {
  claudeSignInAccount,
  claudeSignInLink,
  createClaudeSignIn,
} from '../src/connectors/claude/sign-in.js';
import type { LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { FAKE_CLAUDE_OWN_MODELS } from './fake-sign-in.js';
import { createTestWorkspace, defaultLiteLLMRuntime, testProvider } from './test-helpers.js';

// Going public, step 9 (HARNESSES.md "Harness sign-in"): Claude Code's own sign-in, through its own commands. Real
// Claude Code 2.1.341 was checked through this code: not signed in, the link, a wrong code refused with its own words,
// Cancel, log out, and its own model list with no address or key (default, opus, fable, sonnet, haiku).

const on = (extra: Partial<LiteLLMRuntimeConfig> = {}) =>
  defaultLiteLLMRuntime({ signIns: ['claude'], providers: [testProvider()], ...extra });

describe("Claude Code's own sign-in", () => {
  it('reads who is signed in and the link Claude Code prints', () => {
    assert.deepEqual(claudeSignInAccount({ loggedIn: false, authMethod: 'none' }), {
      signedIn: false,
    });
    assert.deepEqual(
      claudeSignInAccount({ loggedIn: true, email: 'me@example.com', subscriptionType: 'max' }),
      { signedIn: true, account: 'me@example.com · max', identity: 'me@example.com' },
    );
    assert.deepEqual(claudeSignInAccount({ loggedIn: true }), { signedIn: true });
    assert.equal(
      claudeSignInLink(
        "Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?code=true&x=1\nPaste code here if prompted > ",
      ),
      'https://claude.ai/oauth/authorize?code=true&x=1',
    );
    assert.equal(claudeSignInLink('Opening browser to sign in…\n'), null);
  });

  it('a sign-in model runs with no address, no key and no model settings; off, the message says why', async () => {
    assert.deepEqual(claudeModelRoute('sink-signin/opus', on()), {
      signIn: true,
      model: 'opus',
      name: 'opus',
      prefix: 'sink-signin/',
    });
    assert.throws(
      () => claudeModelRoute('sink-signin/opus', defaultLiteLLMRuntime()),
      /Claude Code's own sign-in is off or signed out/,
    );
    const ws = createTestWorkspace();
    try {
      const runtime = {
        opts: {},
        resolveHarnessesBinDir: async () => null,
      } as unknown as ClaudeRuntime;
      const models = createClaudeModels(runtime);
      // Roles on Claude Code's own models are names only: nothing goes through Sink.
      const r = on({ claudeRoles: { opus: 'sink-signin/opus' } });
      const { env, fingerprint } = await models.buildClaudeEnv(r, 'sink-signin/opus');
      for (const name of Object.keys(env)) {
        if (name === 'ANTHROPIC_DEFAULT_OPUS_MODEL') continue;
        assert.ok(!/^ANTHROPIC_/.test(name), `${name} must not go to Claude Code's own sign-in`);
      }
      assert.equal(env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'opus');
      for (const name of [
        'CLAUDE_CODE_DISABLE_1M_CONTEXT',
        'CLAUDE_CODE_AUTO_MODE_SERVER',
        'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS',
        'CLAUDE_CODE_SUBAGENT_MODEL',
        'CLAUDE_CODE_MAX_CONTEXT_TOKENS',
      ]) {
        assert.equal(env[name], undefined, name);
      }
      const providerEnv = await models.buildClaudeEnv(r, 'sink-box-1/qwen');
      assert.ok(providerEnv.env.ANTHROPIC_BASE_URL, "a provider's model goes through the gateway");
      assert.notEqual(
        fingerprint,
        providerEnv.fingerprint,
        'moving to the sign-in starts Claude Code again',
      );
    } finally {
      ws.cleanup();
    }
  });

  it('"no 1M context" only for a local model whose context is under 1M (owner, 2026-12-10)', () => {
    const env = (contextWindow?: number) =>
      buildClaudeSubprocessEnv({
        sourceEnv: {},
        localModels: true,
        ...(contextWindow ? { limits: { contextWindow } } : {}),
      }).CLAUDE_CODE_DISABLE_1M_CONTEXT;
    assert.equal(env(), '1', 'unknown size: as before');
    assert.equal(env(262_144), '1');
    assert.equal(env(1_000_000), undefined);
    assert.equal(env(1_048_576), undefined);
    assert.equal(
      buildClaudeSubprocessEnv({
        sourceEnv: {},
        localModels: true,
        limits: { contextWindow: 1_048_576 },
      }).CLAUDE_CODE_AUTO_MODE_SERVER,
      '0',
      'the other local-model settings stay',
    );
  });

  it('its own models as the group "Claude Code" while On and signed in', () => {
    const runtime = {
      signInModels: FAKE_CLAUDE_OWN_MODELS,
      cachedSlashCommands: [],
      capabilitiesUpdatedAt: null,
      providerModelEfforts: new Map(),
      effortAsks: new Map(),
    } as unknown as ClaudeRuntime;
    const models = createClaudeModels(runtime);
    const off = models.buildCapabilitiesCache(
      defaultLiteLLMRuntime({ providers: [testProvider()] }),
    );
    assert.equal(
      off.models.some((m) => m.group === 'Claude Code'),
      false,
    );
    const shown = models
      .buildCapabilitiesCache(on())
      .models.filter((m) => m.group === 'Claude Code');
    assert.deepEqual(
      shown.map((m) => [m.id, m.label, m.provider, m.effortLevels?.map((e) => e.id)]),
      [
        ['sink-signin/default', 'Default (recommended)', 'sink-signin', ['low', 'medium', 'high']],
        ['sink-signin/sonnet', 'Sonnet', 'sink-signin', []],
        ['sink-signin/claude-haiku-4-5', 'Haiku 4.5', 'sink-signin', []],
      ],
    );
  });

  it('signs in through `claude auth`: link, pasted code, refusal, cancel, status, log out', async () => {
    const ws = createTestWorkspace();
    try {
      // A stand-in `claude` in Sink's harness folder, answering like the real one.
      const bin = path.join(ws.harnessesDir, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      const state = path.join(ws.rootDir, 'claude-login.json');
      fs.writeFileSync(
        path.join(bin, 'claude'),
        `#!/usr/bin/env node
const fs = require('node:fs');
const state = ${JSON.stringify(state)};
const [a, b] = process.argv.slice(2);
if (a === 'auth' && b === 'status') {
  const s = fs.existsSync(state) ? JSON.parse(fs.readFileSync(state, 'utf8')) : { loggedIn: false, authMethod: 'none' };
  console.log(JSON.stringify(s, null, 2));
  process.exit(s.loggedIn ? 0 : 1);
}
if (a === 'auth' && b === 'logout') { fs.rmSync(state, { force: true }); console.log('Successfully logged out'); process.exit(0); }
if (a === 'auth' && b === 'login') {
  process.stdout.write("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://claude.ai/oauth/authorize?code=true&state=s1\\nPaste code here if prompted > ");
  let input = '';
  process.stdin.on('data', (d) => {
    input += d;
    if (!input.includes('\\n')) return;
    if (input.trim() === 'good#s1') {
      fs.writeFileSync(state, JSON.stringify({ loggedIn: true, email: 'me@example.com', subscriptionType: 'pro' }));
      console.log('Login successful.');
      process.exit(0);
    }
    console.log("Couldn't log in: That code wasn't accepted.");
    process.exit(1);
  });
  return;
}
process.exit(2);
`,
        { mode: 0o755 },
      );
      const runtime = {
        opts: { dataDir: ws.dataDir, harnessesDir: ws.harnessesDir },
        resolveClaudeExecutable: async () => path.join(bin, 'claude'),
        resolveHarnessesBinDir: async () => bin,
      } as unknown as ClaudeRuntime;
      const signIn = createClaudeSignIn(runtime);
      const o = { dataDir: ws.dataDir };
      assert.deepEqual(await signIn.read(o), { signedIn: false });

      const wrong = await signIn.start(o);
      assert.equal(wrong.url, 'https://claude.ai/oauth/authorize?code=true&state=s1');
      assert.equal(wrong.needsCode, true);
      wrong.sendCode!('bad#s1');
      assert.deepEqual(await wrong.done, {
        ok: false,
        error: "Couldn't log in: That code wasn't accepted.",
      });

      const cancelled = await signIn.start(o);
      await cancelled.cancel();
      assert.equal((await cancelled.done).ok, false);
      assert.deepEqual(await signIn.read(o), { signedIn: false });

      const right = await signIn.start(o);
      right.sendCode!('good#s1');
      assert.deepEqual(await right.done, { ok: true });
      assert.deepEqual(await signIn.read(o), {
        signedIn: true,
        account: 'me@example.com · pro',
        identity: 'me@example.com',
      });

      await signIn.logOut(o);
      assert.deepEqual(await signIn.read(o), { signedIn: false });
    } finally {
      ws.cleanup();
    }
  });

  it('the connector has its sign-in', () => {
    const ws = createTestWorkspace();
    try {
      const connector = createClaudeConnector({
        dataDir: ws.dataDir,
        harnessesDir: ws.harnessesDir,
        litellm: () => defaultLiteLLMRuntime(),
      });
      assert.ok(connector.signIn);
      assert.match(connector.signIn.howTo, /paste the code/);
    } finally {
      ws.cleanup();
    }
  });
});
