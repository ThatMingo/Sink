import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import zlib from 'node:zlib';
import type { HarnessFormat } from '@sink/shared';
import { buildClaudeSubprocessEnv } from '../src/connectors/claude.js';
import { ModelGateway } from '../src/model-gateway.js';
import { patientFetch } from '../src/patient-fetch.js';

// A local model that is silent for a long time (the audit of 2026-12-27, fault 4). Node's own `fetch` gives up after 5
// minutes; so that no test has to wait that long, that limit is 300 ms here, for everything that still uses it.
const DISPATCHER = Symbol.for('undici.globalDispatcher.1');
const SILENT_MS = 1_500;
type Dispatcher = { dispatch: (opts: object, handler: object) => boolean };
type Global = Record<symbol, Dispatcher | undefined>;

type Answer = (res: http.ServerResponse, req: http.IncomingMessage) => void;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('a local model that is silent for a long time', () => {
  let answer: Answer = (res) => res.end();
  const model = http.createServer((req, res) => {
    req.resume();
    answer(res, req);
  });
  let address = '';
  let normal: Dispatcher | undefined;

  before(async () => {
    await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
    address = `http://127.0.0.1:${(model.address() as AddressInfo).port}`;
    await (await fetch(address)).text(); // makes Node set up its dispatcher
    normal = (globalThis as unknown as Global)[DISPATCHER];
    assert.ok(normal, 'Node keeps its fetch settings elsewhere now: this test must find them');
    const real = normal;
    const impatient = Object.create(real) as Dispatcher;
    impatient.dispatch = (opts, handler) =>
      real.dispatch({ ...opts, headersTimeout: 300, bodyTimeout: 300 }, handler);
    (globalThis as unknown as Global)[DISPATCHER] = impatient;
  });
  after(() => {
    (globalThis as unknown as Global)[DISPATCHER] = normal;
    model.closeAllConnections();
    model.close();
  });

  /** Asks through a gateway, as a harness without any time limit of its own. */
  async function ask(
    opts: { quietMs?: number; local?: boolean; face?: HarnessFormat; stream?: boolean } = {},
  ): Promise<{ status: number; text: string; type: string }> {
    const { face = 'openai', stream = true } = opts;
    const gateway = new ModelGateway({
      quietMs: opts.quietMs,
      providers: () => [
        {
          id: 'mine',
          name: 'My Mac',
          address,
          key: 'the-key-of-the-mac',
          localModels: opts.local ?? true,
          models: { openai: [{ name: 'qwen' }], anthropic: [{ name: 'qwen' }], google: [] },
        },
      ],
    });
    const { pass } = gateway.issue({ label: 'test', providers: 'all', formats: [face] });
    const base = `${await gateway.start()}/gw/p/mine/${face}`;
    try {
      return await new Promise((resolve, reject) => {
        const req = http.request(
          `${base}${face === 'openai' ? '/chat/completions' : '/v1/messages'}`,
          { method: 'POST', headers: { authorization: `Bearer ${pass}` } },
          (res) => {
            let text = '';
            const done = (more = '') =>
              resolve({
                status: res.statusCode ?? 0,
                text: text + more,
                type: res.headers['content-type'] ?? '',
              });
            res.setEncoding('utf8');
            res.on('data', (c: string) => (text += c));
            res.on('end', () => done());
            res.on('error', () => done('[cut off]'));
          },
        );
        req.on('error', reject);
        req.end(JSON.stringify({ model: 'qwen', stream }));
      });
    } finally {
      await gateway.close();
    }
  }
  const events = { 'content-type': 'text/event-stream' };

  it('is waited for: before its first word, between two, and without streaming', async () => {
    answer = (res) =>
      void setTimeout(() => res.writeHead(200, events).end('data: a\n\n'), SILENT_MS);
    assert.deepEqual(await ask(), { status: 200, text: 'data: a\n\n', type: 'text/event-stream' });
    answer = (res) => {
      res.writeHead(200, events).write('data: a\n\n');
      setTimeout(() => res.end('data: b\n\n'), SILENT_MS);
    };
    assert.equal((await ask()).text, 'data: a\n\ndata: b\n\n');
    answer = (res) => void setTimeout(() => res.end('{}'), SILENT_MS);
    assert.equal((await ask({ stream: false, quietMs: 200 })).text, '{}');
  });

  it('gives the harness a sign of life, only between two events', async () => {
    answer = async (res) => {
      await wait(SILENT_MS);
      res.writeHead(200, events).write('data: one\n\n');
      await wait(700);
      res.write('data: half');
      await wait(700);
      res.end(' an event\n\n');
    };
    const { status, text, type } = await ask({ quietMs: 300 });
    assert.equal(status, 200);
    assert.match(type, /^text\/event-stream/);
    const life = '(?:: the model is still working\n\n)+';
    assert.match(text, new RegExp(`^${life}data: one\n\n${life}data: half an event\n\n$`));
  });

  it('adds nothing for a cloud provider, nor to an answer that is not in events', async () => {
    answer = (res) => void setTimeout(() => res.writeHead(200, events).end('data: a\n\n'), 700);
    assert.equal((await ask({ quietMs: 200, local: false })).text, 'data: a\n\n');
    answer = (res) => {
      res.writeHead(200, { 'content-type': 'application/json' }).flushHeaders();
      setTimeout(() => res.end('{"a":1}'), 700);
    };
    assert.equal((await ask({ quietMs: 400 })).text, '{"a":1}');
  });

  it('that fails after a sign of life still gives its own error, without the key', async () => {
    for (const face of ['openai', 'anthropic'] as const) {
      for (const [body, said] of [
        ['{"error":{"message":"out of memory the-key-of-the-mac"}}', /out of memory/],
        ['{"detail":"no room"}', /no room/],
        ['<b>broken</b>', /broken/],
      ] as const) {
        answer = (res) => void setTimeout(() => res.writeHead(500).end(body), 500);
        const { status, text } = await ask({ face, quietMs: 200 });
        assert.equal(status, 200);
        assert.doesNotMatch(text, /the-key-of-the-mac/);
        const last = text.trimEnd().split('\n').at(-1)!;
        const event = JSON.parse(last.replace(/^data: /, '')) as {
          type: string;
          error: { message: string };
        };
        assert.equal(event.type === 'error' || body.startsWith('{"error"'), true);
        assert.match(event.error.message, said);
        assert.equal(/^event: error$/m.test(text), face === 'anthropic');
      }
      answer = (res) => void setTimeout(() => res.destroy(), 500);
      assert.match((await ask({ face, quietMs: 200 })).text, /could not reach My Mac/);
    }
  });

  it('a server that is off, or an answer that breaks off, is still seen at once', async () => {
    await assert.rejects(patientFetch('http://127.0.0.1:1/'), (err: Error) => {
      assert.equal((err.cause as NodeJS.ErrnoException).code, 'ECONNREFUSED');
      return true;
    });
    answer = (res) => {
      res.writeHead(200, events).write('data: a\n\n');
      setTimeout(() => res.destroy(), 100);
    };
    assert.equal((await ask()).text, 'data: a\n\n[cut off]');
  });

  it('is told to stop when the harness stops waiting', async () => {
    const gone = new Promise<void>((r) => (answer = (_, req) => void req.on('close', r)));
    const stop = new AbortController();
    const call = patientFetch(address, { signal: stop.signal });
    setTimeout(() => stop.abort(), 100);
    await assert.rejects(call);
    await gone;
  });

  it('a packed answer comes back unpacked, a redirect is never followed', async () => {
    for (const [kind, pack] of [
      ['gzip', zlib.gzipSync],
      ['deflate', zlib.deflateSync],
      ['br', zlib.brotliCompressSync],
    ] as const) {
      answer = (res) => void res.writeHead(200, { 'content-encoding': kind }).end(pack('hello ✓'));
      assert.equal(await (await patientFetch(address)).text(), 'hello ✓');
    }
    answer = (res) => void res.writeHead(307, { location: `${address}/other` }).end();
    assert.equal((await patientFetch(address)).status, 307);
  });
});

it('Claude Code gets time for a local model, also when only a role uses one', () => {
  const env = (params: object) => buildClaudeSubprocessEnv({ sourceEnv: {}, ...params });
  for (const local of [env({ localModels: true }), env({ localModels: false, slowModels: true })]) {
    assert.equal(local.CLAUDE_STREAM_IDLE_TIMEOUT_MS, '1800000');
    assert.equal(local.API_TIMEOUT_MS, '1800000');
    assert.equal(local.API_FORCE_IDLE_TIMEOUT, '0');
  }
  const cloud = env({ localModels: false });
  assert.equal(cloud.CLAUDE_STREAM_IDLE_TIMEOUT_MS, undefined);
  assert.equal(cloud.API_TIMEOUT_MS, undefined);
});
