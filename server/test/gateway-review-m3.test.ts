import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { redactSecrets as redactClaude } from '../src/connectors/claude/format.js';
import { claudeModelUsed } from '../src/connectors/claude/models.js';
import {
  type GatewayProvider,
  ModelGateway,
  PASS_HEADER,
  withModel,
} from '../src/model-gateway.js';
import { hidePasses, keyScrubber } from '../src/provider-keys.js';

// GPT's review of Stop and M3 (docs/WORK/REVIEW-M3.md), the gateway's findings: the gateway makes its yes or no for
// each call at the moment it sends it, from one exact identity (3, 10, 14, 15), and one rule for keys and passes holds
// everywhere (2, 13).

interface Seen {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: string;
}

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

const KEY = 'sk-local-0123456789abcdef';

describe('model gateway after review M3', () => {
  let provider: Awaited<ReturnType<typeof standIn>>;
  let anthropic: Awaited<ReturnType<typeof standIn>>;
  let providers: GatewayProvider[];
  let gw: ModelGateway;
  let base: string;

  before(async () => {
    provider = await standIn((req, res, body) => {
      const model = body ? (JSON.parse(body) as { model?: string }).model : undefined;
      if (model === 'echo') {
        // A provider that writes the key back: in headers, in its JSON (also escaped), split over pieces.
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'x-debug-key': KEY,
          'x-request-id': `req ${KEY}`,
          'x-ratelimit-remaining-requests': '99',
          'x-something-new': 'hello',
        });
        res.write(`data: {"note":"${KEY.slice(0, 9)}`);
        setTimeout(() => {
          res.write(`${KEY.slice(9)}"}\n\n`);
          res.end(`data: ${JSON.stringify({ again: KEY })}\n\n`);
        }, 20);
        return;
      }
      if (model === 'huge-error') {
        res.writeHead(500, { 'content-type': 'text/html' });
        return void res.end('x'.repeat(2 * 1024 * 1024));
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, model, url: req.url }));
    });
    anthropic = await standIn((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'x-anything': 'kept' });
      res.end(JSON.stringify({ from: 'anthropic', url: req.url }));
    });
    providers = [
      {
        id: 'local',
        name: 'Local',
        address: `${provider.url}/v1`,
        key: KEY,
        models: {
          openai: [{ name: 'qwen' }, { name: 'echo' }, { name: 'huge-error' }],
          anthropic: [{ name: 'opus' }, { name: 'claude-x' }],
          google: [{ name: 'models/gemini' }],
        },
      },
    ];
    gw = new ModelGateway({ providers: () => providers, anthropicAddress: anthropic.url });
    base = await gw.start();
  });

  after(async () => {
    await gw.close();
    await provider.close();
    await anthropic.close();
  });

  const pass = () => gw.issue({ label: 't', providers: 'all', formats: ['openai', 'google'] });

  it('14: checks the exact name it sends; only Google\'s format has "models/" names', async () => {
    const { pass: p, revoke } = pass();
    try {
      const openai = await fetch(`${base}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${p}` },
        body: JSON.stringify({ model: 'models/qwen' }),
      });
      assert.equal(openai.status, 404);
      const google = await fetch(`${base}/gw/p/local/google/models/gemini:generateContent`, {
        method: 'POST',
        headers: { 'x-goog-api-key': p },
        body: '{}',
      });
      assert.equal(google.status, 200);
    } finally {
      revoke();
    }
  });

  it("14: answers a model list itself, with Sink's list, without asking the provider", async () => {
    const { pass: p, revoke } = pass();
    const before = provider.seen.length;
    try {
      const openai = (await (
        await fetch(`${base}/gw/p/local/openai/models`, {
          headers: { authorization: `Bearer ${p}` },
        })
      ).json()) as { data: Array<{ id: string }> };
      assert.deepEqual(
        openai.data.map((m) => m.id),
        ['qwen', 'echo', 'huge-error'],
      );
      const google = (await (
        await fetch(`${base}/gw/p/local/google/models`, { headers: { 'x-goog-api-key': p } })
      ).json()) as { models: Array<{ name: string }> };
      assert.deepEqual(
        google.models.map((m) => m.name),
        ['models/gemini'],
      );
      assert.equal(provider.seen.length, before);
    } finally {
      revoke();
    }
  });

  it('2: only listed headers come back from a provider, none with the key, and the key never streams through', async () => {
    const { pass: p, revoke } = pass();
    try {
      const r = await fetch(`${base}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${p}` },
        body: JSON.stringify({ model: 'echo', stream: true }),
      });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('x-debug-key'), null);
      assert.equal(r.headers.get('x-something-new'), null, 'a header not on the list');
      assert.equal(r.headers.get('x-request-id'), null, 'a listed header that holds the key');
      assert.equal(r.headers.get('x-ratelimit-remaining-requests'), '99');
      const text = await r.text();
      assert.ok(!text.includes(KEY), text);
      assert.ok(!text.includes(KEY.slice(9)), 'not even the half that came in the next piece');
      assert.equal(text.match(/\[key removed\]/g)?.length, 2);
    } finally {
      revoke();
    }
  });

  it("2: Claude Code's own login gets Anthropic's answer as sent (its headers carry the plan's limits)", async () => {
    const { pass: p, revoke } = gw.issue({ label: 't', anthropicLogin: true, anthropicRoutes: {} });
    try {
      const r = await fetch(`${base}/gw/models/anthropic/v1/messages`, {
        method: 'POST',
        headers: { authorization: 'Bearer login-token', [PASS_HEADER]: p },
        body: JSON.stringify({ model: 'claude-opus' }),
      });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('x-anything'), 'kept');
    } finally {
      revoke();
    }
  });

  it('13: takes a pass only where its format puts a key, and never sends one on in an address', async () => {
    const { pass: p, revoke } = pass();
    const login = gw.issue({ label: 't', anthropicLogin: true, anthropicRoutes: {} });
    try {
      // `?key=` is Google's place, not OpenAI's.
      const openai = await fetch(`${base}/gw/p/local/openai/chat/completions?key=${p}`, {
        method: 'POST',
        body: JSON.stringify({ model: 'qwen' }),
      });
      assert.equal(openai.status, 401);
      // A pass in an address that also carries a working one is not sent on, on any path.
      const both = await fetch(`${base}/gw/p/local/openai/chat/completions?key=${p}&x=1`, {
        method: 'POST',
        headers: { authorization: `Bearer ${p}` },
        body: JSON.stringify({ model: 'qwen' }),
      });
      assert.equal(both.status, 200);
      assert.equal(provider.seen.at(-1)!.url, '/v1/chat/completions?x=1');
      const toAnthropic = await fetch(
        `${base}/gw/models/anthropic/v1/messages?key=${login.pass}&beta=true`,
        {
          method: 'POST',
          headers: { authorization: 'Bearer login-token', [PASS_HEADER]: login.pass },
          body: JSON.stringify({ model: 'claude-opus' }),
        },
      );
      assert.equal(toAnthropic.status, 200);
      assert.equal(anthropic.seen.at(-1)!.url, '/v1/messages?beta=true');
      for (const s of [...provider.seen, ...anthropic.seen])
        assert.ok(!JSON.stringify(s).includes('sink-pass-'), 'a pass reached a provider');
    } finally {
      revoke();
      login.revoke();
    }
  });

  it("sends a renamed model's request on byte for byte, but for the name (last check of M3, C4)", async () => {
    const { pass: p, revoke } = gw.issue({
      label: 't',
      anthropicRoutes: { 'sink-local/opus': { providerId: 'local', model: 'opus' } },
    });
    // As a harness could write it: a number JSON can't hold, spellings and spaces of its own, the name also elsewhere.
    const request = (model: string) =>
      `{ "max_tokens": 1.0,\n "tools":[{"name":"t","input_schema":{"model":"sink-local/opus","maximum":9007199254740993,"minimum":-1E400}}],` +
      `"messages":[{"role":"user","content":"\\u00e9 é 👋 \\"model\\":\\"sink-local/opus\\" \\\\"}], "model" : "${model}" , "thinking":{"type":"enabled"}, "stream":false}\n`;
    try {
      const r = await fetch(`${base}/gw/models/anthropic/v1/messages`, {
        method: 'POST',
        headers: { 'x-api-key': p, 'content-type': 'application/json' },
        body: request('sink-local/opus'),
      });
      assert.equal(r.status, 200);
      assert.equal(provider.seen.at(-1)!.body, request('opus'));
    } finally {
      revoke();
    }
  });

  it('15: reads only the start of a huge error page', async () => {
    const { pass: p, revoke } = pass();
    try {
      const r = await fetch(`${base}/gw/p/local/openai/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${p}` },
        body: JSON.stringify({ model: 'huge-error' }),
      });
      assert.equal(r.status, 500);
      const text = await r.text();
      assert.ok(text.length < 300 * 1024, `${text.length} characters`);
      assert.match(text, /cut by Sink/);
    } finally {
      revoke();
    }
  });

  it('15: stops reading an upload when its pass ends', async () => {
    const { pass: p, revoke } = pass();
    const before = provider.seen.length;
    const { port } = new URL(base);
    const result = await new Promise<string>((resolve) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/gw/p/local/openai/chat/completions',
          headers: { authorization: `Bearer ${p}`, 'content-type': 'application/json' },
        },
        (res) => resolve(`answered ${res.statusCode}`),
      );
      req.on('error', () => resolve('cut'));
      req.write('{"model":"qwen","pad":"');
      // The upload is slow; the program ends meanwhile.
      setTimeout(() => revoke(), 50);
      setTimeout(() => resolve('still reading'), 2000);
    });
    assert.notEqual(result, 'still reading');
    assert.equal(provider.seen.length, before);
  });
});

describe('one rule for keys and passes', () => {
  it('changes the one model name in any JSON, and nothing else (last check of M3, C4)', () => {
    const renamed = (text: string) => withModel(Buffer.from(text), 'new "é"').toString();
    const name = JSON.stringify('new "é"');
    assert.equal(renamed('{"model":"a"}'), `{"model":${name}}`);
    assert.equal(
      renamed(' {"a":[1,{"model":"a"}],"model":"a"}'),
      ` {"a":[1,{"model":"a"}],"model":${name}}`,
    );
    assert.equal(renamed('{"x":"model","model" :\t"a\\\\" }'), `{"x":"model","model" :\t${name} }`);
    // The name spelled with escapes, and twice: whichever one a server reads, it is the new one.
    assert.equal(
      renamed('{"mod\\u0065l":{"model":[1,2]},"é":",}","model":"a","b":{}}'),
      `{"mod\\u0065l":${name},"é":",}","model":${name},"b":{}}`,
    );
    assert.equal(
      renamed('{"messages":[],"note":"\\"model\\":"}'),
      '{"messages":[],"note":"\\"model\\":"}',
    );
  });

  it('2: removes the key in its JSON forms and across pieces of a stream', () => {
    const key = 'abc/def"ghi-0123456789';
    const s = keyScrubber(key);
    const escaped = JSON.stringify({ k: key }).replace(/\//g, '\\/');
    const out = [
      s.push(Buffer.from(escaped.slice(0, 12))),
      s.push(Buffer.from(escaped.slice(12))),
      s.end(),
    ]
      .map((b) => b.toString())
      .join('');
    assert.equal(out, '{"k":"[key removed]"}');
    // Ordinary text is untouched and not held back.
    const plain = keyScrubber(key);
    assert.equal(plain.push(Buffer.from('hello')).toString(), 'hello');
  });

  it('13: every pass is cleaned from logs, also in what Claude Code prints', () => {
    const p = `sink-pass-${'A'.repeat(43)}`;
    assert.equal(hidePasses(`x-sink-pass: ${p}`), 'x-sink-pass: [pass removed]');
    assert.ok(!redactClaude(`debug headers ${p}`, []).includes(p));
  });

  it("10: a reply named like Claude's own model, while a role is on the sign-in, is never guessed", () => {
    const proc = {
      modelPrefix: 'sink-box/',
      anthropicLogin: true,
      anthropicRoutes: { 'sink-box/claude-x': { providerId: 'box', model: 'claude-x' } },
    };
    // Asked by its picker name: exact.
    assert.equal(claudeModelUsed(proc, 'sink-box/claude-x'), 'sink-box/claude-x');
    // Answered as "claude-x": the provider or the sign-in could have said it.
    assert.equal(claudeModelUsed(proc, 'claude-x'), 'claude-x');
    // Without a role on the sign-in, only the provider could have.
    assert.equal(
      claudeModelUsed({ ...proc, anthropicLogin: false }, 'claude-x'),
      'sink-box/claude-x',
    );
  });
});
