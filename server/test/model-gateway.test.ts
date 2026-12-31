import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { type GatewayProvider, ModelGateway, PASS_HEADER } from '../src/model-gateway.js';
import { CLOSED_PORT } from './free-port.js';

// M3a (docs/WORK/M3-PLAN.md): the model gateway on its own, against stand-in providers.

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

/** A stand-in provider that records what it is sent; `answer` decides what it says. */
async function standIn(
  answer: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void,
) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body });
      answer(req, res, body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    seen,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

const json = (res: http.ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};

/**
 * Sends a raw request line (so a target like "//" reaches the server unnormalized, as `fetch` would not) and resolves
 * with the HTTP status, or rejects if no answer comes within the timeout (a hang).
 */
function rawStatus(base: string, target: string, cookie?: string): Promise<number> {
  const { hostname, port } = new URL(base);
  return new Promise<number>((resolve, reject) => {
    const socket = net.connect(Number(port), hostname, () => {
      const head = cookie ? `Cookie: ${cookie}\r\n` : '';
      socket.write(
        `GET ${target} HTTP/1.1\r\nHost: ${hostname}\r\n${head}Connection: close\r\n\r\n`,
      );
    });
    let data = '';
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('no answer within 4s (the request hung)'));
    }, 4000);
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      data += chunk;
      const m = /^HTTP\/1\.\d (\d{3})/.exec(data);
      if (m) {
        clearTimeout(timer);
        socket.destroy();
        resolve(Number(m[1]));
      }
    });
    socket.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('model gateway', () => {
  let local: Awaited<ReturnType<typeof standIn>>;
  let cloud: Awaited<ReturnType<typeof standIn>>;
  let anthropic: Awaited<ReturnType<typeof standIn>>;
  let elsewhere: Awaited<ReturnType<typeof standIn>>;
  let providers: GatewayProvider[];
  let gw: ModelGateway;
  let base: string;
  /** Lets the streaming answer go on. */
  let releaseStream: () => void = () => {};

  before(async () => {
    elsewhere = await standIn((_req, res) => json(res, 200, { stolen: true }));
    const answer = (req: http.IncomingMessage, res: http.ServerResponse, body: string) => {
      const parsed = body ? (JSON.parse(body) as { stream?: boolean; model?: string }) : {};
      if (parsed.model === 'redirect-me') {
        res.writeHead(307, { location: `${elsewhere.url}/v1/messages` });
        return void res.end();
      }
      if (parsed.model === 'fail-me') {
        res.writeHead(401, {
          'content-type': 'application/json',
          'www-authenticate': 'Bearer',
          'set-cookie': 'a=b',
        });
        return void res.end(JSON.stringify({ error: `bad key ${'sk-local-123'}` }));
      }
      if (parsed.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: ping\ndata: {}\n\n');
        releaseStream = () => {
          res.write('event: message_stop\ndata: {}\n\n');
          res.end();
        };
        return;
      }
      json(res, 200, { ok: true, url: req.url });
    };
    local = await standIn(answer);
    cloud = await standIn(answer);
    anthropic = await standIn((req, res) => json(res, 200, { from: 'anthropic', url: req.url }));
    const models = {
      anthropic: [{ name: 'm' }, { name: 'qwen-coder' }, { name: 'redirect-me' }],
      openai: [{ name: 'qwen' }, { name: 'fail-me' }],
      google: [{ name: 'models/gemini' }],
    };
    providers = [
      { id: 'local', name: 'Local', address: `${local.url}/v1`, key: 'sk-local-123', models },
      { id: 'cloud', name: 'Cloud', address: cloud.url, key: 'sk-cloud-456', models },
      { id: 'nokey', name: 'No key', address: local.url, key: null, models },
    ];
    gw = new ModelGateway({ providers: () => providers, anthropicAddress: anthropic.url });
    base = await gw.start();
  });

  after(async () => {
    await gw.close();
    await Promise.all([local.close(), cloud.close(), anthropic.close(), elsewhere.close()]);
  });

  it('listens on this computer only', () => {
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('answers a malformed request path instead of hanging (audit 2026-12-24, finding 1)', async () => {
    // "GET //" makes `new URL(..., 'http://gateway')` throw. A walled agent reaches this with no pass, before the
    // pass check. The throw used to become an unhandled rejection and the request hung (requestTimeout = 0). It must
    // get a prompt answer now.
    assert.equal(await rawStatus(base, '//'), 400);
  });

  it('swaps the pass for the provider key, by provider address, in each format', async () => {
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: ['local', 'cloud'],
      formats: ['openai', 'anthropic', 'google'],
    });
    try {
      // OpenAI format: the pass as a bearer token, the key as a bearer token.
      const r1 = await fetch(`${base}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${pass}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'qwen' }),
      });
      assert.equal(r1.status, 200);
      const s1 = local.seen.at(-1)!;
      assert.equal(s1.url, '/v1/chat/completions');
      assert.equal(s1.headers.authorization, 'Bearer sk-local-123');
      assert.equal(JSON.parse(s1.body).model, 'qwen');
      // Anthropic format: the pass as x-api-key; the key as x-api-key; headers pass through.
      const r2 = await fetch(`${base}/gw/p/cloud/anthropic/v1/messages?beta=true`, {
        method: 'POST',
        headers: { 'x-api-key': pass, 'anthropic-beta': 'x-1', 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: 'm' }),
      });
      assert.equal(r2.status, 200);
      const s2 = cloud.seen.at(-1)!;
      assert.equal(s2.url, '/v1/messages?beta=true');
      assert.equal(s2.headers['x-api-key'], 'sk-cloud-456');
      assert.equal(s2.headers.authorization, undefined);
      assert.equal(s2.headers['anthropic-beta'], 'x-1');
      // Google format: the key in its header, never in the query.
      const r3 = await fetch(
        `${base}/gw/p/local/google/models/gemini:generateContent?key=${pass}&alt=sse`,
        { method: 'POST', headers: { 'x-goog-api-key': pass }, body: '{}' },
      );
      assert.equal(r3.status, 200);
      const s3 = local.seen.at(-1)!;
      assert.equal(s3.url, '/v1/models/gemini:generateContent?alt=sse');
      assert.equal(s3.headers['x-goog-api-key'], 'sk-local-123');
      // No pass ever reaches a provider.
      for (const s of [...local.seen, ...cloud.seen])
        assert.ok(!JSON.stringify(s).includes(pass), 'the pass reached a provider');
    } finally {
      revoke();
    }
  });

  it("takes Google's pass from the address too, and uses the key and address Settings has now", async () => {
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: 'all',
      formats: ['google', 'openai'],
    });
    const saved = providers;
    try {
      // Some Google clients send the key only as `?key=`: the pass works there, and never goes on.
      const r = await fetch(`${base}/gw/p/local/google/models/gemini:generateContent?key=${pass}`, {
        method: 'POST',
        body: '{}',
      });
      assert.equal(r.status, 200);
      assert.equal(local.seen.at(-1)!.url, '/v1/models/gemini:generateContent');
      assert.equal(local.seen.at(-1)!.headers['x-goog-api-key'], 'sk-local-123');
      // A new key and address in Settings count from the next call, for a pass made before.
      providers = saved.map((p) =>
        p.id === 'local' ? { ...p, address: `${cloud.url}/v1`, key: 'sk-new-789' } : p,
      );
      const before = cloud.seen.length;
      const again = await fetch(`${base}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${pass}` },
        body: JSON.stringify({ model: 'qwen' }),
      });
      assert.equal(again.status, 200);
      assert.equal(cloud.seen.length, before + 1);
      assert.equal(cloud.seen.at(-1)!.headers.authorization, 'Bearer sk-new-789');
    } finally {
      providers = saved;
      revoke();
    }
  });

  it('sends no key for a provider without one', async () => {
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: ['nokey'],
      formats: ['openai', 'anthropic', 'google'],
    });
    try {
      const r = await fetch(`${base}/gw/p/nokey/openai/models`, {
        headers: { authorization: `Bearer ${pass}` },
      });
      assert.equal(r.status, 200);
      assert.equal(local.seen.at(-1)!.headers.authorization, undefined);
    } finally {
      revoke();
    }
  });

  it('refuses a missing, unknown, ended pass, and a provider the pass does not allow', async () => {
    const before = local.seen.length + cloud.seen.length;
    const none = await fetch(`${base}/gw/p/local/openai/models`);
    assert.equal(none.status, 401);
    const made = await fetch(`${base}/gw/p/local/openai/models`, {
      headers: { authorization: 'Bearer sink-pass-made-up' },
    });
    assert.equal(made.status, 401);
    const realKey = await fetch(`${base}/gw/p/local/openai/models`, {
      headers: { authorization: 'Bearer sk-local-123' },
    });
    assert.equal(realKey.status, 401);
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: ['local'],
      formats: ['openai', 'anthropic', 'google'],
    });
    const other = await fetch(`${base}/gw/p/cloud/openai/models`, {
      headers: { authorization: `Bearer ${pass}` },
    });
    assert.equal(other.status, 403);
    revoke();
    revoke();
    const ended = await fetch(`${base}/gw/p/local/openai/models`, {
      headers: { authorization: `Bearer ${pass}` },
    });
    assert.equal(ended.status, 401);
    assert.equal(local.seen.length + cloud.seen.length, before, 'something reached a provider');
    // Every provider, in some formats only (a harness that switches providers at any time).
    const any = gw.issue({ label: 't', providers: 'all', formats: ['openai'] });
    const viaAll = await fetch(`${base}/gw/p/cloud/openai/models`, {
      headers: { authorization: `Bearer ${any.pass}` },
    });
    assert.equal(viaAll.status, 200);
    const otherFormat = await fetch(`${base}/gw/p/cloud/anthropic/v1/models`, {
      headers: { 'x-api-key': any.pass },
    });
    assert.equal(otherFormat.status, 403);
    any.revoke();
    const gone = gw.issue({
      label: 't',
      providers: ['removed'],
      formats: ['openai', 'anthropic', 'google'],
    });
    const r = await fetch(`${base}/gw/p/removed/openai/models`, {
      headers: { authorization: `Bearer ${gone.pass}` },
    });
    assert.equal(r.status, 404);
    gone.revoke();
  });

  it('streams the answer as it comes, and a revoked pass cuts a running answer', async () => {
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: ['local'],
      formats: ['openai', 'anthropic', 'google'],
    });
    const r = await fetch(`${base}/gw/p/local/anthropic/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': pass },
      body: JSON.stringify({ model: 'm', stream: true }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'text/event-stream');
    const reader = r.body!.getReader();
    const first = await reader.read();
    // The ping came before the provider finished.
    assert.match(Buffer.from(first.value!).toString(), /event: ping/);
    releaseStream();
    let rest = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      rest += Buffer.from(value).toString();
    }
    assert.match(rest, /message_stop/);

    const r2 = await fetch(`${base}/gw/p/local/anthropic/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': pass },
      body: JSON.stringify({ model: 'm', stream: true }),
    });
    const reader2 = r2.body!.getReader();
    await reader2.read();
    revoke();
    await assert.rejects(async () => {
      for (;;) {
        const { done } = await reader2.read();
        if (done) throw new Error('ended without error');
      }
    });
    releaseStream();
  });

  it('never follows a redirect, and sends nothing to the other address', async () => {
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: ['local'],
      formats: ['openai', 'anthropic', 'google'],
    });
    try {
      const r = await fetch(`${base}/gw/p/local/anthropic/v1/messages`, {
        method: 'POST',
        headers: { 'x-api-key': pass },
        body: JSON.stringify({ model: 'redirect-me' }),
      });
      assert.equal(r.status, 502);
      assert.match(await r.text(), /redirect/);
      assert.equal(elsewhere.seen.length, 0);
    } finally {
      revoke();
    }
  });

  it("gives the provider's error word for word, with the key hidden", async () => {
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: ['local'],
      formats: ['openai', 'anthropic', 'google'],
    });
    try {
      const r = await fetch(`${base}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${pass}` },
        body: JSON.stringify({ model: 'fail-me' }),
      });
      assert.equal(r.status, 401);
      // No cookies and no sign-in prompt come back (rule 7).
      assert.equal(r.headers.get('www-authenticate'), null);
      assert.equal(r.headers.get('set-cookie'), null);
      const text = await r.text();
      assert.match(text, /bad key \[key removed\]/);
      assert.ok(!text.includes('sk-local-123'));
    } finally {
      revoke();
    }
  });

  it('says plainly when a provider cannot be reached', async () => {
    const down = {
      id: 'down',
      name: 'Down',
      address: 'http://127.0.0.1:9',
      key: 'k-down-1',
      models: { openai: [{ name: 'qwen' }] },
    };
    providers.push(down);
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: ['down'],
      formats: ['openai', 'anthropic', 'google'],
    });
    try {
      const r = await fetch(`${base}/gw/p/down/openai/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${pass}` },
        body: JSON.stringify({ model: 'qwen' }),
      });
      assert.equal(r.status, 502);
      const said = await r.text();
      assert.match(said, /Sink could not reach Down: The computer refused the connection/);
      assert.doesNotMatch(said, /ECONNREFUSED/);
    } finally {
      revoke();
      providers.pop();
    }
  });

  it('a provider that is off: one clear answer that Claude Code takes as final, in each format, naming the role', async () => {
    const models = {
      openai: [{ name: 'qwen' }],
      anthropic: [{ name: 'qwen' }],
      google: [{ name: 'models/gemini' }],
    };
    const off = {
      id: 'off',
      name: 'PC',
      address: `http://127.0.0.1:${CLOSED_PORT}`,
      key: 'k-off-1',
      models,
      offline: true,
    };
    providers.push(off);
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: ['off'],
      formats: ['openai', 'anthropic', 'google'],
      anthropicRoutes: {
        'sink-off/qwen': { providerId: 'off', model: 'qwen', usedFor: ['the Haiku role'] },
      },
    });
    const ask = async (path: string, model: string) => {
      const r = await fetch(`${base}/gw/${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${pass}`, 'x-api-key': pass, 'x-goog-api-key': pass },
        body: JSON.stringify({ model }),
      });
      return { status: r.status, text: await r.text() };
    };
    try {
      for (const [path, model] of [
        ['p/off/openai/chat/completions', 'qwen'],
        ['p/off/openai/responses', 'qwen'],
        ['p/off/anthropic/v1/messages', 'qwen'],
        ['p/off/google/models/gemini:generateContent', 'gemini'],
        ['models/anthropic/v1/messages', 'sink-off/qwen'],
      ]) {
        const { status, text } = await ask(path, model);
        // Claude Code tries every other status again by itself, for minutes and without a word.
        assert.ok(status >= 400 && status < 500 && ![408, 409, 429].includes(status), `${status}`);
        assert.match(text, /PC is offline, so .+ can't answer/);
        assert.equal(/the Haiku role/.test(text), path.startsWith('models/'), text);
      }
      // Back on before Sink's next check: the call goes through.
      off.address = local.url;
      assert.equal((await ask('models/anthropic/v1/messages', 'sink-off/qwen')).status, 200);
    } finally {
      revoke();
      providers.pop();
    }
  });

  it('a server that is on but answers late is never called offline', async () => {
    const late = new ModelGateway({
      providers: () => [{ ...providers[0], offline: true }],
      fetchImpl: () =>
        Promise.reject(
          new TypeError('fetch failed', {
            cause: Object.assign(new Error('Headers Timeout Error'), {
              code: 'UND_ERR_HEADERS_TIMEOUT',
            }),
          }),
        ),
    });
    const address = await late.start();
    const { pass, revoke } = late.issue({ label: 't', providers: ['local'], formats: ['openai'] });
    try {
      const r = await fetch(`${address}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${pass}` },
        body: JSON.stringify({ model: 'qwen' }),
      });
      assert.equal(r.status, 502);
      assert.match(await r.text(), /Headers Timeout Error/);
    } finally {
      revoke();
      await late.close();
    }
  });

  it('passes only model calls, for models the provider offers, with only the allowed headers (architecture 6.1b)', async () => {
    const { pass, revoke } = gw.issue({
      label: 't',
      providers: ['local'],
      formats: ['openai', 'anthropic', 'google'],
    });
    const before = local.seen.length;
    try {
      const auth = { authorization: `Bearer ${pass}` };
      // Rule 2: LiteLLM's key making, files, a model call with the wrong method: refused, nothing sent.
      for (const [method, path] of [
        ['POST', '/openai/key/generate'],
        ['POST', '/openai/files'],
        ['GET', '/openai/chat/completions'],
        ['POST', '/anthropic/v1/messages/batches'],
        ['POST', '/openai/../../admin'],
        ['POST', '/google/models/gemini:tunedModels'],
      ] as const) {
        const r = await fetch(`${base}/gw/p/local${path}`, {
          method,
          // Each format's pass where that format puts its key.
          headers: path.startsWith('/google') ? { 'x-goog-api-key': pass } : auth,
          ...(method === 'POST' ? { body: JSON.stringify({ model: 'qwen' }) } : {}),
        });
        assert.ok([403, 404].includes(r.status), `${method} ${path}: ${r.status}`);
      }
      // Rule 3: a model the provider doesn't offer in Sink, and a call that names none.
      const other = await fetch(`${base}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ model: 'gpt-5-pro' }),
      });
      assert.equal(other.status, 404);
      assert.match(await other.text(), /offers no model gpt-5-pro/);
      const none = await fetch(`${base}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: auth,
        body: 'not json',
      });
      assert.equal(none.status, 400);
      assert.equal(local.seen.length, before, 'nothing refused reached the provider');
      // Rule 6: only the listed headers go on.
      const ok = await fetch(`${base}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: {
          ...auth,
          'content-type': 'application/json',
          'x-stainless-os': 'Linux',
          'openai-beta': 'responses=v1',
          cookie: 'sink=1',
          'x-forwarded-for': '10.0.0.1',
          'x-claude-code-session-id': 's1',
          originator: 'codex',
        },
        body: JSON.stringify({ model: 'qwen' }),
      });
      assert.equal(ok.status, 200);
      const h = local.seen.at(-1)!.headers;
      assert.equal(h['x-stainless-os'], 'Linux');
      assert.equal(h['openai-beta'], 'responses=v1');
      for (const gone of ['cookie', 'x-forwarded-for', 'x-claude-code-session-id', 'originator'])
        assert.equal(h[gone], undefined, gone);
    } finally {
      revoke();
    }
  });

  describe('Claude Code: models pick the provider', () => {
    const routes = {
      'qwen-coder': { providerId: 'local', model: 'qwen-coder' },
      'sink-cloud/qwen-coder': { providerId: 'cloud', model: 'qwen-coder' },
    };

    it('sends each model to its provider, under its own name, and refuses others without a login', async () => {
      const { pass, revoke } = gw.issue({ label: 't', anthropicRoutes: routes });
      try {
        const ask = (model: string) =>
          fetch(`${base}/gw/models/anthropic/v1/messages?beta=true`, {
            method: 'POST',
            headers: { 'x-api-key': pass, 'content-type': 'application/json' },
            body: JSON.stringify({ model, messages: [] }),
          });
        assert.equal((await ask('qwen-coder')).status, 200);
        assert.equal(local.seen.at(-1)!.headers['x-api-key'], 'sk-local-123');
        assert.equal(local.seen.at(-1)!.url, '/v1/messages?beta=true');
        assert.equal((await ask('sink-cloud/qwen-coder')).status, 200);
        assert.equal(cloud.seen.at(-1)!.headers['x-api-key'], 'sk-cloud-456');
        assert.equal(JSON.parse(cloud.seen.at(-1)!.body).model, 'qwen-coder');
        const before = anthropic.seen.length;
        const other = await ask('claude-opus-4-5');
        assert.equal(other.status, 404);
        assert.match(await other.text(), /not one of this chat's models/);
        assert.equal(anthropic.seen.length, before);
        const list = (await (
          await fetch(`${base}/gw/models/anthropic/v1/models`, { headers: { 'x-api-key': pass } })
        ).json()) as { data: Array<{ id: string }> };
        assert.deepEqual(
          list.data.map((m) => m.id),
          Object.keys(routes),
        );
      } finally {
        revoke();
      }
    });

    it("passes Claude Code's own login to Anthropic unchanged, and never to another provider", async () => {
      const { pass, revoke } = gw.issue({
        label: 't',
        anthropicRoutes: routes,
        anthropicLogin: true,
      });
      const login = 'Bearer sk-ant-oat01-login-token';
      try {
        const ask = (model: string) =>
          fetch(`${base}/gw/models/anthropic/v1/messages?beta=true`, {
            method: 'POST',
            headers: {
              [PASS_HEADER]: pass,
              authorization: login,
              'anthropic-beta': 'oauth-2025-04-20,context-1m',
              'x-claude-code-session-id': 's1',
            },
            body: JSON.stringify({ model, messages: [], thinking: { type: 'enabled' } }),
          });
        // A role on another provider: the login comes off, the provider's key goes on.
        assert.equal((await ask('qwen-coder')).status, 200);
        const toLocal = local.seen.at(-1)!;
        assert.equal(toLocal.headers.authorization, undefined);
        assert.equal(toLocal.headers['x-api-key'], 'sk-local-123');
        assert.equal(toLocal.headers[PASS_HEADER], undefined);
        // The login's own beta flag comes off with it; the others stay.
        assert.equal(toLocal.headers['anthropic-beta'], 'context-1m');
        // Claude Code's own choice: to Anthropic, exactly as sent, without the pass.
        const r = await ask('claude-opus-4-5');
        assert.equal(r.status, 200);
        assert.equal(((await r.json()) as { from: string }).from, 'anthropic');
        const toAnthropic = anthropic.seen.at(-1)!;
        assert.equal(toAnthropic.url, '/v1/messages?beta=true');
        assert.equal(toAnthropic.headers.authorization, login);
        assert.equal(toAnthropic.headers['anthropic-beta'], 'oauth-2025-04-20,context-1m');
        assert.equal(toAnthropic.headers['x-claude-code-session-id'], 's1');
        assert.equal(toAnthropic.headers[PASS_HEADER], undefined);
        assert.deepEqual(JSON.parse(toAnthropic.body).thinking, { type: 'enabled' });
        // Other paths too (token counts, the model list).
        await fetch(`${base}/gw/models/anthropic/v1/models`, {
          headers: { [PASS_HEADER]: pass, authorization: login },
        });
        assert.equal(anthropic.seen.at(-1)!.url, '/v1/models');
        // The login never went anywhere but Anthropic.
        for (const s of [...local.seen, ...cloud.seen, ...elsewhere.seen])
          assert.ok(!JSON.stringify(s.headers).includes('login-token'));
        // Without the pass, the login alone gets nowhere.
        const before = anthropic.seen.length;
        const bare = await fetch(`${base}/gw/models/anthropic/v1/messages`, {
          method: 'POST',
          headers: { authorization: login },
          body: JSON.stringify({ model: 'claude-opus-4-5' }),
        });
        assert.equal(bare.status, 401);
        assert.equal(anthropic.seen.length, before);
      } finally {
        revoke();
      }
    });
  });
});
