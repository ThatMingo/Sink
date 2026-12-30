import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { ProviderCheck, Session } from '@sink/shared';
import { createCodexCapabilities } from '../src/connectors/codex/capabilities.js';
import type { CodexRuntime } from '../src/connectors/codex/runtime.js';
import { createPiConnector } from '../src/connectors/pi.js';
import type {
  ConnectorTurnEvent,
  HarnessConnector,
  HarnessProvider,
  HarnessSignIn,
  StartedHarnessSignIn,
} from '../src/connectors/types.js';
import { generateCommitMessageViaLiteLLM } from '../src/git-panel.js';
import { HarnessSignIns, signInWords } from '../src/harness-sign-ins.js';
import type { checkProviderListed } from '../src/provider-checks.js';
import { ProviderModels } from '../src/provider-models.js';
import { turnContext, withEnv } from './fake-harnesses.js';
import {
  byFormat,
  createMockConnector,
  createTestSessionManager,
  createTestWorkspace,
  defaultLiteLLMRuntime,
  type TestWorkspace,
} from './test-helpers.js';

// Review checkpoint B, findings 3, 5 and 16 (docs/WORK/REVIEW-B.md): a key Sink holds or a pasted sign-in code never
// shows, also when a program or server repeats it; errors say which provider answered. Each test failed on the code
// the review read (master cea63ac).

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await tick(10);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

const opened: Array<{ closeAllProcesses: () => Promise<void> }> = [];
after(async () => {
  for (const c of opened) await c.closeAllProcesses().catch(() => undefined);
});

async function withWorkspace(run: (ws: TestWorkspace) => Promise<void>): Promise<void> {
  const ws = createTestWorkspace();
  try {
    await run(ws);
  } finally {
    ws.cleanup();
  }
}

const KEY = 'box-secret-key-one';

const box = (over: Partial<HarnessProvider> = {}): HarnessProvider => ({
  id: 'box-1',
  name: 'Home box',
  type: 'own',
  address: 'http://10.0.0.5:8000',
  key: KEY,
  localModels: true,
  offline: false,
  answered: true,
  responsesApi: null,
  models: { openai: [{ name: 'llama' }] },
  ...over,
});

function chatSession(ws: TestWorkspace, projectId: string): Session {
  const now = new Date().toISOString();
  return ws.store.upsertSession({
    id: crypto.randomUUID(),
    projectId,
    harnessId: 'pi',
    title: 'Keys',
    customLabel: null,
    model: 'sink-box-1/llama',
    effort: null,
    approvalMode: 'auto',
    externalSessionId: null,
    activeTurnId: null,
    createdAt: now,
    updatedAt: now,
    lastActivityAt: now,
    signs: { working: false, needsAttention: false, failed: false, newMessages: false },
  } as unknown as Session);
}

/** A chat whose harness sends these events; returns the finished turn and everything the screens were sent. */
async function turnWith(ws: TestWorkspace, events: ConnectorTurnEvent[]) {
  ws.store.providers.add({
    name: 'Home box',
    type: 'own',
    formats: ['openai'],
    address: 'http://10.0.0.5:8000',
    key: KEY,
  });
  const pi = createMockConnector('pi', {
    async sendTurn(ctx) {
      for (const e of events) ctx.onEvent(e);
    },
  });
  const mgr = createTestSessionManager(ws, { pi });
  const project = await ws.store.createNewProject('b3');
  const s = chatSession(ws, project.id);
  await mgr.sendTurn(s.id, { text: 'hello', attachments: [] });
  const turn = () => ws.store.getSessionTurns(s.id)[0];
  await waitFor(() => ['failed', 'rate_limited'].includes(turn()?.status ?? ''), 'the turn');
  return { turn: turn(), sent: JSON.stringify(ws.events) };
}

describe('Review B 3: a provider key repeated by a program or a server', () => {
  it("a harness error that repeats a provider's key shows without it, in the chat and on the screens", () =>
    withWorkspace(async (ws) => {
      const { turn, sent } = await turnWith(ws, [
        { type: 'error', message: `Invalid key ${KEY} for http://10.0.0.5:8000`, fatal: true },
        { type: 'completed', status: 'failed', answerText: '' },
      ]);
      assert.equal(turn.error, 'Invalid key [key removed] for http://10.0.0.5:8000');
      assert.ok(!sent.includes(KEY));
      assert.ok(!ws.store.getRecentErrors().some((e) => e.message.includes(KEY)));
    }));

  it('a rate limit message that repeats a key shows without it', () =>
    withWorkspace(async (ws) => {
      const { turn, sent } = await turnWith(ws, [
        {
          type: 'rate_limit',
          rateLimit: { message: `Slow down, ${KEY}`, raw: { key: KEY, retry: 3 } },
        },
        { type: 'completed', status: 'failed', answerText: '' },
      ]);
      assert.equal(turn.rateLimit?.message, 'Slow down, [key removed]');
      assert.deepEqual(turn.rateLimit?.raw, { key: '[key removed]', retry: 3 });
      assert.ok(!sent.includes(KEY));
    }));

  it("Write message never proposes a reply that repeats the provider's key", async () => {
    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { content: `Add the readme (${KEY})` } }] }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const ws = createTestWorkspace();
    try {
      const repo = path.join(ws.rootDir, 'repo');
      fs.mkdirSync(repo);
      const git = (...args: string[]) => execFileSync('git', args, { cwd: repo });
      git('init', '-q');
      fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n');
      git('add', 'README.md');
      ws.litellm.useHarnessProviders(() => [box({ address: url })]);
      const message = await generateCommitMessageViaLiteLLM(repo, 'sink-box-1/llama', ws.litellm);
      assert.equal(message, 'Add the readme ([key removed])');
    } finally {
      await new Promise((r) => server.close(r));
      ws.cleanup();
    }
  });

  it("Pi's own error output loses every key it was given, also one cut across two pieces of output", () =>
    withWorkspace(async (ws) => {
      const bin = path.join(ws.rootDir, 'leaky-pi.mjs');
      fs.writeFileSync(
        bin,
        `#!/usr/bin/env node
import readline from 'node:readline';
if (process.argv.includes('--version')) { console.log('1.7.0'); process.exit(0); }
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  const ok = (data) => console.log(JSON.stringify({ type: 'response', id: msg.id, command: msg.type, success: true, data }));
  if (msg.type === 'get_state') ok({ sessionId: 'ext', sessionFile: '/tmp/ext.jsonl' });
  else if (msg.type === 'prompt') {
    ok();
    process.stderr.write('401 from server: key ${KEY.slice(0, 9)}');
    setTimeout(() => { process.stderr.write('${KEY.slice(9)} refused'); process.exit(1); }, 50);
  } else ok({});
});
`,
        { mode: 0o755 },
      );
      await withEnv({ SINK_PI_BIN: bin }, async () => {
        const pi: HarnessConnector = createPiConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
        });
        opened.push(pi);
        const project = await ws.store.createNewProject('b3-pi');
        const errors: string[] = [];
        await pi
          .sendTurn(
            turnContext(ws, project, {
              permissionModes: { piPermissions: 'allow' },
              model: 'sink-box-1/llama',
              litellm: defaultLiteLLMRuntime({ providers: [box()] }),
              onEvent: (e) => {
                if (e.type === 'error') errors.push(e.message);
              },
            }),
          )
          .catch((err: Error) => errors.push(err.message));
        await waitFor(() => errors.length > 0, 'the error');
        assert.match(errors[0], /401 from server: key \[key removed\] refused/);
        assert.ok(!errors.some((e) => e.includes(KEY.slice(0, 9))));
      });
    }));
});

/** A sign-in that waits for a pasted code and fails with the words the test gives. */
function pasteSignIn() {
  let finish!: (r: { ok: boolean; error?: string }) => void;
  const signIn: HarnessSignIn = {
    howTo: 'paste',
    read: async () => ({ signedIn: false }),
    async start() {
      const done = new Promise<{ ok: boolean; error?: string }>((r) => (finish = r));
      return {
        url: 'https://sign-in.example.test/',
        needsCode: true,
        expiresInMs: 60_000,
        done,
        sendCode: () => {},
        cancel: async () => finish({ ok: false }),
      } satisfies StartedHarnessSignIn;
    },
    async logOut() {},
  };
  return { signIn, fail: (error: string) => finish({ ok: false, error }) };
}

describe('Review B 5: sign-in failures', () => {
  it("a failed sign-in keeps the harness's words, without the pasted code", () =>
    withWorkspace(async (ws) => {
      const s = new HarnessSignIns(ws.dataDir, () => {});
      const fake = pasteSignIn();
      await s.start('claude', fake.signIn, ws.dataDir);
      s.sendCode('claude', 'pasted-code-abc123XYZ#state');
      fake.fail('OAuth error: invalid code pasted-code-abc123XYZ#state');
      await waitFor(() => s.status('claude', fake.signIn).pending === undefined, 'the end');
      assert.equal(
        s.status('claude', fake.signIn).message,
        'OAuth error: invalid code [key removed]',
      );
    }));

  it('anything that looks like a login token is removed, the words stay', () => {
    assert.equal(
      signInWords('Token exchange failed for sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'),
      'Token exchange failed for [removed]',
    );
    assert.equal(
      signInWords('Authorization: Bearer abcdefghijk refused'),
      'Authorization: Bearer [removed] refused',
    );
    assert.equal(signInWords('Request timed out.'), 'Request timed out.');
  });
});

describe('Review B 16: errors say which provider answered', () => {
  it("Pi's model error names the provider", () =>
    withWorkspace(async (ws) => {
      const bin = path.join(ws.rootDir, 'refusing-pi.mjs');
      fs.writeFileSync(
        bin,
        `#!/usr/bin/env node
import readline from 'node:readline';
if (process.argv.includes('--version')) { console.log('1.7.0'); process.exit(0); }
const out = (o) => console.log(JSON.stringify(o));
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const msg = JSON.parse(line);
  const ok = (data) => out({ type: 'response', id: msg.id, command: msg.type, success: true, data });
  if (msg.type === 'get_state') ok({ sessionId: 'ext', sessionFile: '/tmp/ext.jsonl' });
  else if (msg.type === 'prompt') {
    ok();
    out({ type: 'agent_start' });
    out({ type: 'message_end', message: { role: 'assistant', provider: 'sink-box-1', model: 'llama', content: [], stopReason: 'error', errorMessage: 'Invalid key' } });
    out({ type: 'agent_end' });
    out({ type: 'agent_settled' });
  } else ok({});
});
`,
        { mode: 0o755 },
      );
      await withEnv({ SINK_PI_BIN: bin }, async () => {
        const pi = createPiConnector({
          dataDir: ws.dataDir,
          harnessesDir: ws.harnessesDir,
          litellm: () => defaultLiteLLMRuntime(),
        });
        opened.push(pi);
        const project = await ws.store.createNewProject('b16');
        const errors: string[] = [];
        await pi.sendTurn(
          turnContext(ws, project, {
            permissionModes: { piPermissions: 'allow' },
            model: 'sink-box-1/llama',
            litellm: defaultLiteLLMRuntime({ providers: [box()] }),
            onEvent: (e) => {
              if (e.type === 'error') errors.push(e.message);
            },
          }),
        );
        assert.deepEqual(errors, ['Home box: Invalid key']);
      });
    }));

  it("Codex's picker says what the provider answered when it had no Responses API", async () => {
    const dir = fs.mkdtempSync(path.join(createTestWorkspace().rootDir, 'pm-'));
    const saved = {
      id: 'box-1',
      name: 'Home box',
      type: 'own' as const,
      formats: ['openai' as const],
      address: 'http://10.0.0.5:8000',
      localModels: true,
    };
    const check: typeof checkProviderListed = async (provider) => ({
      check: {
        providerId: provider.id,
        status: 'online',
        answers: [
          {
            what: 'Responses API (Codex)',
            address: 'http://10.0.0.5:8000/v1/responses',
            result: 'refused',
            detail: '404 Not Found: no such route',
          },
        ],
        models: [{ id: 'llama', format: 'openai' }],
        checkedAt: new Date().toISOString(),
      } satisfies ProviderCheck,
      listed: byFormat([{ id: 'llama', format: 'openai' }]),
    });
    const service = new ProviderModels({
      dataDir: dir,
      providers: () => [saved],
      keyFor: () => 'k',
      check,
    });
    await service.check(saved);
    const codex = {
      cachedCodexModels: [],
      cachedSkills: [],
      sandboxStarts: null,
    } as unknown as CodexRuntime;
    const caps = createCodexCapabilities(codex).buildCapabilitiesSnapshot(
      defaultLiteLLMRuntime({ providers: service.harnessProviders() }),
    );
    assert.equal(
      caps.models.find((m) => m.id === 'sink-box-1/llama')?.description,
      "Home box didn't offer the Responses API that Codex needs: 404 Not Found: no such route",
    );
  });
});
