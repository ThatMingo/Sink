// M3 (docs/WORK/M3-PLAN.md), Claude Code through Sink's model gateway: one role list where each role is any model of
// any provider, no provider key in Claude Code's environment, and Claude Code's own login kept.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Session } from '@sink/shared';
import { createClaudeConnector } from '../src/connectors/claude.js';
import { type ClaudeEnv, createClaudeModels } from '../src/connectors/claude/models.js';
import type { ClaudeRuntime } from '../src/connectors/claude/runtime.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from '../src/connectors/types.js';
import { ModelGateway, PASS_HEADER } from '../src/model-gateway.js';
import { SinkStore } from '../src/store.js';
import { fakeClaudeSdkEntry, writeFakeClaudeSdk } from './fake-harnesses.js';
import {
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  testProvider,
  useTestProviders,
} from './test-helpers.js';

interface Seen {
  url: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
}

/** A stand-in Anthropic-format provider that records what reaches it. */
async function standIn() {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      seen.push({
        url: req.url ?? '',
        headers: req.headers,
        body: text ? (JSON.parse(text) as Record<string, unknown>) : {},
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ type: 'message', content: [] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

const box = (over: Partial<HarnessProvider> = {}): HarnessProvider =>
  testProvider({
    id: 'box',
    name: 'Box',
    key: 'sk-box-real',
    models: { anthropic: [{ name: 'qwen', contextWindow: 65536 }, { name: 'small' }] },
    ...over,
  });
const cloud = (over: Partial<HarnessProvider> = {}): HarnessProvider =>
  testProvider({
    id: 'cloud',
    name: 'Cloud',
    type: 'cloud',
    key: 'sk-cloud-real',
    localModels: false,
    // The same name as one of Box's models: each still goes to its own provider.
    models: { anthropic: [{ name: 'qwen' }, { name: 'big' }] },
    ...over,
  });

const models = createClaudeModels({
  opts: {},
  resolveHarnessesBinDir: async () => null,
} as unknown as ClaudeRuntime);

/** Every value in Claude Code's environment, for "no key anywhere". */
const allValues = (env: Record<string, string | undefined>) => Object.values(env).join('\n');

describe('M3: Claude Code through the model gateway', () => {
  let gateway: ModelGateway;
  let base: string;
  const runtimeOf = (extra: Partial<LiteLLMRuntimeConfig>) =>
    defaultLiteLLMRuntime({ providers: [box(), cloud()], gateway, ...extra });

  before(async () => {
    gateway = new ModelGateway({ providers: () => [] });
    base = await gateway.start();
  });
  after(() => gateway.close());

  it("a provider's model: the gateway's address, no key, each role to any provider, unset roles the chat's model", async () => {
    const r = runtimeOf({
      claudeRoles: {
        opus: 'sink-cloud/big',
        sonnet: 'sink-cloud/qwen',
        // Claude Code isn't signed in: a role on its own model can't work, so it is the chat's model.
        haiku: 'sink-signin/haiku',
        // A model the provider no longer lists counts as unset.
        subagent: 'sink-cloud/gone',
      },
    });
    const started = await models.buildClaudeEnv(r, 'sink-box/qwen');
    const { env } = started;
    assert.equal(env.ANTHROPIC_BASE_URL, `${base}/gw/models/anthropic`);
    assert.equal(env.ANTHROPIC_API_KEY, undefined, 'the pass is added when the program starts');
    assert.equal(env.ANTHROPIC_AUTH_TOKEN, undefined);
    assert.ok(!allValues(env).includes('sk-box-real') && !allValues(env).includes('sk-cloud-real'));
    // Every provider's model goes by its picker name, which no other model has (review M3, finding 10): Cloud's qwen
    // is another model than the chat's (Box's qwen).
    assert.equal(env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'sink-cloud/big');
    assert.equal(env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'sink-cloud/qwen');
    assert.equal(env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'sink-box/qwen');
    assert.equal(env.CLAUDE_CODE_SUBAGENT_MODEL, 'sink-box/qwen');
    // The chat's provider's limits and Local models setting, as before.
    assert.equal(env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, '65536');
    assert.equal(env.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS, '1');
    assert.deepEqual(started.gateway, {
      door: gateway,
      grant: {
        label: 'Claude Code',
        anthropicRoutes: {
          'sink-box/qwen': { providerId: 'box', model: 'qwen', usedFor: ["this chat's model"] },
          'sink-cloud/big': { providerId: 'cloud', model: 'big', usedFor: ['the Opus role'] },
          'sink-cloud/qwen': { providerId: 'cloud', model: 'qwen', usedFor: ['the Sonnet role'] },
        },
        anthropicLogin: false,
      },
      passIn: 'key',
    });
  });

  it('each route says what it is used for, so an error can name the role', async () => {
    const claudeRoles = {
      opus: 'sink-box/qwen',
      haiku: 'sink-cloud/big',
      subagent: 'sink-cloud/big',
    };
    const uses = async (model: string, signIns?: LiteLLMRuntimeConfig['signIns']) => {
      const { gateway: g } = await models.buildClaudeEnv(
        runtimeOf({ claudeRoles, signIns }),
        model,
      );
      return Object.fromEntries(
        Object.entries(g?.grant.anthropicRoutes ?? {}).map(([name, r]) => [name, r.usedFor]),
      );
    };
    const big = ['the Haiku role', 'the Subagent role'];
    assert.deepEqual(await uses('sink-box/qwen'), {
      'sink-box/qwen': ["this chat's model", 'the Opus role'],
      'sink-cloud/big': big,
    });
    // A chat on Claude Code's own sign-in: only the roles go through Sink.
    assert.deepEqual(await uses('sink-signin/sonnet', ['claude']), {
      'sink-box/qwen': ['the Opus role'],
      'sink-cloud/big': big,
    });
  });

  it('starts Claude Code again for another role, never for another key or address', async () => {
    const one = await models.buildClaudeEnv(
      runtimeOf({ claudeRoles: { opus: 'sink-cloud/big' } }),
      'sink-box/qwen',
    );
    const otherKey = await models.buildClaudeEnv(
      defaultLiteLLMRuntime({
        providers: [box({ key: 'sk-new', address: 'http://127.0.0.1:4999' }), cloud()],
        gateway,
        claudeRoles: { opus: 'sink-cloud/big' },
      }),
      'sink-box/qwen',
    );
    assert.equal(otherKey.fingerprint, one.fingerprint);
    const otherRole = await models.buildClaudeEnv(
      runtimeOf({ claudeRoles: { opus: 'sink-box/small' } }),
      'sink-box/qwen',
    );
    assert.notEqual(otherRole.fingerprint, one.fingerprint);
  });

  it("a role on one of Claude Code's own models keeps its login: the pass goes in a header of Sink's own", async () => {
    const started = await models.buildClaudeEnv(
      runtimeOf({ signIns: ['claude'], claudeRoles: { opus: 'sink-signin/opus' } }),
      'sink-box/qwen',
    );
    assert.equal(started.env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'opus');
    assert.equal(started.env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'sink-box/qwen');
    assert.equal(started.gateway?.passIn, 'header');
    assert.equal(started.gateway?.grant.anthropicLogin, true);
    assert.equal(started.env.ANTHROPIC_API_KEY, undefined);
  });

  it("a provider's model named like a sign-in model never takes its place (review M3, finding 10)", async () => {
    // The reviewer's case: the chat's model and the sign-in Opus role have the same plain name.
    const r = defaultLiteLLMRuntime({
      providers: [box({ models: { anthropic: [{ name: 'opus' }] } })],
      gateway,
      signIns: ['claude'],
      claudeRoles: { opus: 'sink-signin/opus' },
    });
    const started = await models.buildClaudeEnv(r, 'sink-box/opus');
    const routes = started.gateway!.grant.anthropicRoutes!;
    assert.deepEqual(Object.keys(routes), ['sink-box/opus']);
    assert.equal(started.env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'opus', "Claude Code's own Opus");
    assert.equal(started.gateway!.grant.anthropicLogin, true);
    // So a request for "opus" is the sign-in's (it goes to Anthropic with the login), never the provider's.
    assert.equal(routes.opus, undefined);
  });

  it("Claude Code's own model: nothing goes through Sink unless a role is a provider's model", async () => {
    const plain = await models.buildClaudeEnv(
      runtimeOf({ signIns: ['claude'], claudeRoles: { haiku: 'sink-signin/haiku' } }),
      'sink-signin/opus',
    );
    assert.equal(plain.env.ANTHROPIC_BASE_URL, undefined);
    assert.equal(plain.gateway, undefined);
    assert.equal(plain.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'haiku');
    assert.equal(
      plain.env.ANTHROPIC_DEFAULT_OPUS_MODEL,
      undefined,
      "unset: Claude Code's own choice",
    );
    assert.equal(plain.env.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS, undefined);

    const mixed = await models.buildClaudeEnv(
      runtimeOf({
        signIns: ['claude'],
        claudeRoles: { sonnet: 'sink-cloud/big', haiku: 'sink-box/qwen' },
      }),
      'sink-signin/opus',
    );
    assert.equal(mixed.env.ANTHROPIC_BASE_URL, `${base}/gw/models/anthropic`);
    // Picker names: never mistaken for one of Claude Code's own model names.
    assert.equal(mixed.env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'sink-cloud/big');
    assert.equal(mixed.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'sink-box/qwen');
    assert.equal(mixed.env.ANTHROPIC_DEFAULT_OPUS_MODEL, undefined);
    assert.equal(mixed.env.ANTHROPIC_API_KEY, undefined, 'a key would replace the login');
    assert.equal(mixed.env.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS, undefined);
    assert.deepEqual(mixed.gateway, {
      door: gateway,
      grant: {
        label: 'Claude Code',
        anthropicRoutes: {
          'sink-cloud/big': { providerId: 'cloud', model: 'big', usedFor: ['the Sonnet role'] },
          'sink-box/qwen': { providerId: 'box', model: 'qwen', usedFor: ['the Haiku role'] },
        },
        anthropicLogin: true,
      },
      passIn: 'header',
    });
    assert.notEqual(mixed.fingerprint, plain.fingerprint);
  });

  it("a request as Claude Code sends it reaches each role's provider with that provider's key, and its login only Anthropic", async () => {
    const boxServer = await standIn();
    const cloudServer = await standIn();
    const anthropic = await standIn();
    const providers = [box({ address: boxServer.url }), cloud({ address: cloudServer.url })];
    const gw = new ModelGateway({ providers: () => providers, anthropicAddress: anthropic.url });
    try {
      const started: ClaudeEnv = await models.buildClaudeEnv(
        defaultLiteLLMRuntime({
          providers,
          gateway: gw,
          signIns: ['claude'],
          claudeRoles: { sonnet: 'sink-cloud/big', haiku: 'sink-box/qwen' },
        }),
        'sink-signin/opus',
      );
      const { pass, revoke } = gw.issue(started.gateway!.grant);
      const ask = (model: string) =>
        fetch(`${started.env.ANTHROPIC_BASE_URL}/v1/messages?beta=true`, {
          method: 'POST',
          headers: {
            [PASS_HEADER]: pass,
            authorization: 'Bearer sk-ant-oat01-own-login',
            'anthropic-beta': 'oauth-2025-04-20,claude-code-20250219',
          },
          body: JSON.stringify({ model, messages: [] }),
        });
      assert.equal((await ask(started.env.ANTHROPIC_DEFAULT_SONNET_MODEL!)).status, 200);
      assert.equal(cloudServer.seen.at(-1)!.headers['x-api-key'], 'sk-cloud-real');
      assert.equal(cloudServer.seen.at(-1)!.headers.authorization, undefined);
      assert.equal(cloudServer.seen.at(-1)!.headers['anthropic-beta'], 'claude-code-20250219');
      assert.equal(cloudServer.seen.at(-1)!.body.model, 'big');
      assert.equal((await ask(started.env.ANTHROPIC_DEFAULT_HAIKU_MODEL!)).status, 200);
      assert.equal(boxServer.seen.at(-1)!.headers['x-api-key'], 'sk-box-real');
      assert.equal(boxServer.seen.at(-1)!.body.model, 'qwen');
      // The chat's own model (and every role left to Claude Code) goes to Anthropic with the login.
      assert.equal((await ask('claude-opus-4-5')).status, 200);
      assert.equal(anthropic.seen.at(-1)!.headers.authorization, 'Bearer sk-ant-oat01-own-login');
      assert.equal(anthropic.seen.at(-1)!.headers['x-api-key'], undefined);
      revoke();
      assert.equal((await ask('claude-opus-4-5')).status, 401);
      for (const s of [...boxServer.seen, ...cloudServer.seen])
        assert.ok(!JSON.stringify(s.headers).includes('own-login'));
    } finally {
      await gw.close();
      await Promise.all([boxServer.close(), cloudServer.close(), anthropic.close()]);
    }
  });
});

describe('M3: the program and its pass', () => {
  it('a pass is made when Claude Code starts, works through the gateway, and ends with the program', async () => {
    const ws = createTestWorkspace();
    const provider = await standIn();
    const providers = [box({ address: provider.url })];
    // The gateway Sink's chats get, from Settings → Providers.
    const gateway = ws.litellm.gateway;
    const fake = writeFakeClaudeSdk(ws);
    const claude = createClaudeConnector({
      dataDir: ws.dataDir,
      harnessesDir: ws.harnessesDir,
      litellm: () => ws.litellm.getRuntimeConfig(),
      sdkEntryForTests: fakeClaudeSdkEntry(ws),
    } as Parameters<typeof createClaudeConnector>[0]);
    useTestProviders(ws, providers);
    const mgr = createTestSessionManager(ws, { claude });
    try {
      const project = await ws.store.createNewProject('gw');
      const now = new Date().toISOString();
      const session = ws.store.upsertSession({
        id: crypto.randomUUID(),
        projectId: project.id,
        harnessId: 'claude',
        title: 'Gateway',
        customLabel: null,
        model: 'sink-box/qwen',
        effort: null,
        approvalMode: 'auto',
        externalSessionId: null,
        activeTurnId: null,
        createdAt: now,
        updatedAt: now,
        lastActivityAt: now,
        signs: { working: false, needsAttention: false, failed: false, newMessages: false },
      } as unknown as Session);
      fake.script = [
        // Claude Code asks for the name Sink gave it: the chat's model by its picker name (review M3, finding 10).
        { ask_model: 'sink-box/qwen' },
        { type: 'result', subtype: 'success', is_error: false, result: 'ok', usage: {} },
      ];
      await mgr.sendTurn(session.id, { text: 'hello', attachments: [] });
      const until = Date.now() + 5000;
      while (ws.store.getSessionTurns(session.id)[0]?.status !== 'completed') {
        if (Date.now() > until) throw new Error('the turn never finished');
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.deepEqual(fake.answers, [{ status: 200, body: '{"type":"message","content":[]}' }]);
      const env = fake.envs.at(-1)!;
      assert.match(env.ANTHROPIC_API_KEY ?? '', /^sink-pass-/);
      assert.ok(!allValues(env).includes('sk-box-real'), 'no provider key in the environment');
      assert.equal(provider.seen.at(-1)!.headers['x-api-key'], 'sk-box-real');
      assert.equal(gateway.passCount, 1);
      // No provider key in anything Sink wrote for Claude Code either.
      const written = (dir: string): string[] =>
        fs.existsSync(dir)
          ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
              const p = path.join(dir, e.name);
              return e.isDirectory() ? written(p) : e.isFile() ? [fs.readFileSync(p, 'utf8')] : [];
            })
          : [];
      assert.ok(!written(ws.harnessesDir).some((t) => t.includes('sk-box-real')));
      await claude.closeAllProcesses();
      assert.equal(gateway.passCount, 0, 'the pass ends with the program');
      const late = await fetch(`${env.ANTHROPIC_BASE_URL}/v1/messages`, {
        method: 'POST',
        headers: { 'x-api-key': env.ANTHROPIC_API_KEY! },
        body: JSON.stringify({ model: 'sink-box/qwen' }),
      });
      assert.equal(late.status, 401);
    } finally {
      await claude.closeAllProcesses();
      await gateway.close();
      await provider.close();
      ws.cleanup();
    }
  });
});

describe("M3: Claude Code's one role list in Settings → Models", () => {
  it("saves each role as a picker name, an empty one as Claude Code's own choice", () => {
    const ws = createTestWorkspace();
    try {
      ws.store.updateSettings({
        litellm: { claudeOpusModel: 'sink-cloud/big', claudeHaikuModel: ' sink-signin/haiku ' },
      });
      let s = ws.store.getSettings().litellm;
      assert.equal(s.claudeOpusModel, 'sink-cloud/big');
      assert.equal(s.claudeHaikuModel, 'sink-signin/haiku');
      assert.equal(s.claudeSonnetModel, '');
      ws.store.updateSettings({ litellm: { claudeOpusModel: '' } });
      s = ws.store.getSettings().litellm;
      assert.equal(s.claudeOpusModel, '');
      assert.equal(s.claudeHaikuModel, 'sink-signin/haiku', 'other roles stay');
      assert.throws(
        () => ws.store.updateSettings({ litellm: { claudeSonnetModel: 42 } } as never),
        /Not a valid setting/,
      );
      assert.deepEqual(ws.litellm.getRuntimeConfig().claudeRoles, { haiku: 'sink-signin/haiku' });
    } finally {
      ws.cleanup();
    }
  });

  it("moves the roles saved per provider into the one list once, LiteLLM's first, and keeps the old ones", () => {
    const ws = createTestWorkspace();
    try {
      const a = ws.store.providers.add({
        name: 'Box',
        type: 'own',
        formats: ['anthropic'],
        address: 'http://127.0.0.1:4100',
      });
      const b = ws.store.providers.add({
        name: 'Other',
        type: 'own',
        formats: ['anthropic'],
        address: 'http://127.0.0.1:4200',
      });
      const file = path.join(ws.dataDir, 'settings.json');
      const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        litellm: Record<string, unknown>;
        providers: Array<Record<string, unknown>>;
      };
      for (const k of Object.keys(saved.litellm)) if (/^claude/.test(k)) delete saved.litellm[k];
      for (const p of saved.providers) {
        if (p.id === a.id) p.claudeRoles = { opus: 'small' };
        if (p.id === b.id) {
          p.claudeRoles = { opus: 'big', haiku: 'tiny' };
          p.oldLiteLLMPath = true;
        }
      }
      fs.writeFileSync(file, JSON.stringify(saved));
      const reread = new SinkStore(ws.config);
      const s = reread.getSettings();
      assert.equal(s.litellm.claudeOpusModel, `sink-${b.id}/big`);
      assert.equal(s.litellm.claudeHaikuModel, `sink-${b.id}/tiny`);
      assert.equal(s.litellm.claudeSonnetModel, '');
      assert.deepEqual(s.providers.find((p) => p.id === b.id)?.claudeRoles, {
        opus: 'big',
        haiku: 'tiny',
      });
      // Once the list is saved, the old roles never move again: a cleared role stays cleared.
      reread.updateSettings({ litellm: { claudeOpusModel: '' } });
      assert.equal(new SinkStore(ws.config).getSettings().litellm.claudeOpusModel, '');
    } finally {
      ws.cleanup();
    }
  });
});
