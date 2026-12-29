import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { Provider } from '@sink/shared';
import { readLiveNumbers } from '../src/live-numbers.js';

// LOCAL-MODELS.md "Local model servers"; going public, step 12: Server Stats reads only standard addresses, the same
// for every server: the numbers address (Prometheus text or JSON, `/metrics` when none is typed) and Ollama's /api/ps.

const KEY = 'sk-live-numbers-0123456789';

interface Answer {
  status: number;
  body: string;
  type?: string;
}

/** A stand-in server: `routes` maps a path to an answer; it remembers what it was asked and with which key. */
async function standIn(routes: Record<string, (auth: string | null) => Answer>) {
  const seen: Array<{ url: string; auth: string | null }> = [];
  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization ?? null;
    seen.push({ url: req.url ?? '', auth });
    const route = routes[req.url ?? ''];
    const answer = route ? route(auth) : { status: 404, body: '404 page not found' };
    res.writeHead(answer.status, { 'content-type': answer.type ?? 'text/plain' });
    res.end(answer.body);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, seen, close: () => server.close() };
}

const json = (body: unknown, status = 200): Answer => ({
  status,
  body: JSON.stringify(body),
  type: 'application/json',
});

const provider = (address: string, stats: Provider['stats'] = {}) => ({
  id: 'box',
  name: 'Box',
  address,
  stats,
});

const METRICS = [
  '# HELP llamacpp:prompt_tokens_total Prompt tokens.',
  '# TYPE llamacpp:prompt_tokens_total counter',
  'llamacpp:prompt_tokens_total 4096',
  'llamacpp:requests_processing 1',
  'requests{model="qwen"} 2',
  'requests{model="llama"} 3',
].join('\n');

const PS = {
  models: [
    { name: 'qwen3:8b', size: 6_000_000_000, size_vram: 5_000_000_000, context_length: 8192 },
  ],
};

describe('Server Stats live numbers from standard addresses', () => {
  let metrics: Awaited<ReturnType<typeof standIn>>;
  let ollama: Awaited<ReturnType<typeof standIn>>;
  let jsonBox: Awaited<ReturnType<typeof standIn>>;
  let locked: Awaited<ReturnType<typeof standIn>>;
  let words: Awaited<ReturnType<typeof standIn>>;

  before(async () => {
    metrics = await standIn({ '/metrics': () => ({ status: 200, body: METRICS }) });
    ollama = await standIn({ '/api/ps': () => json(PS) });
    jsonBox = await standIn({
      '/stats': () => json({ gpu: { used: 0.5 }, model: 'qwen', key_echo: KEY }),
      '/v1/models': () => json({ data: [] }),
    });
    locked = await standIn({
      '/metrics': (auth) =>
        auth === `Bearer ${KEY}` ? { status: 200, body: 'up 1' } : json({ error: 'no' }, 401),
      '/api/ps': (auth) => (auth === `Bearer ${KEY}` ? json(PS) : json({ error: 'no' }, 401)),
    });
    words = await standIn({
      '/metrics': () => ({ status: 200, body: '<html>Hello</html>' }),
    });
  });
  after(() => {
    for (const s of [metrics, ollama, jsonBox, locked, words]) s.close();
  });

  it('reads Prometheus text from /metrics when no numbers address is typed', async () => {
    const r = await readLiveNumbers(provider(metrics.url), null);
    assert.equal(r.state, 'running');
    assert.equal(r.fields?.['llamacpp:prompt_tokens_total'], 4096);
    assert.equal(r.fields?.requests, 5, 'a labelled name also gives its sum');
    assert.equal(r.fields?.['requests{model="qwen"}'], 2);
    assert.equal(r.notice, undefined, 'no /api/ps is no problem');
  });

  it('asks for the standard text first, and gives the descriptions only when asked', async () => {
    // Like Basalt: the same address answers its own JSON to whoever prefers JSON.
    const accepts: string[] = [];
    const both = http.createServer((req, res) => {
      const accept = String(req.headers.accept);
      if (req.url === '/metrics') accepts.push(accept);
      const text = req.url === '/metrics' && accept.startsWith('text/plain');
      res.end(
        text ? METRICS.replace('Prompt tokens.', `Prompt tokens. ${KEY}`) : '{"history":[1]}',
      );
    });
    await new Promise<void>((r) => both.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(both.address() as AddressInfo).port}`;
    try {
      const plain = await readLiveNumbers(provider(url), null);
      assert.equal(plain.fields?.['llamacpp:requests_processing'], 1);
      assert.equal(plain.fields?.['history.0'], undefined);
      assert.equal(plain.about, undefined);
      const told = await readLiveNumbers(provider(url), null, { about: true });
      assert.match(told.about?.['llamacpp:prompt_tokens_total'] ?? '', /^Prompt tokens\./);
      const keyed = await readLiveNumbers(provider(url), KEY, { about: true });
      assert.ok(!JSON.stringify(keyed).includes(KEY), 'a description holding the key is left out');
      assert.ok(accepts.every((a) => /^text\/plain/.test(a) && a.includes('application/json')));
    } finally {
      both.close();
    }
  });

  it('follows the model llama-swap has loaded, each at its own port, without going through llama-swap', async () => {
    const model = (name: string, speed: number) =>
      standIn({
        '/metrics': () => ({
          status: 200,
          body: `# HELP strata:live_tok_s Decode rate.\nstrata:live_tok_s{model_name="${name}"} ${speed}`,
        }),
      });
    const a = await model('a', 40);
    const b = await model('b', 70);
    const entry = (name: string, url: string, state = 'ready') => ({
      model: name,
      state,
      cmd: 'secret-command --api-key x',
      proxy: url.replace('127.0.0.1', 'localhost'),
    });
    let running: unknown[] = [entry('a', a.url)];
    let computer: Answer = { status: 200, body: 'llamaswap_memory_used_bytes 5' };
    const swap = await standIn({
      '/metrics': () => computer,
      '/running': () => json({ running }),
    });
    const read = (stats: Provider['stats'] = {}) =>
      readLiveNumbers(provider(`${swap.url}/v1`, stats), KEY, { about: true });
    try {
      const first = await read();
      assert.equal(first.fields?.['strata:live_tok_s'], 40);
      assert.equal(first.fields?.loaded_model, 'a');
      assert.equal(first.fields?.llamaswap_memory_used_bytes, 5, "the computer's numbers stay");
      assert.equal(first.about?.['strata:live_tok_s'], 'Decode rate.');
      assert.equal(first.notice, undefined);
      assert.ok(!JSON.stringify(first).includes('secret-command'), 'start commands stay out');

      running = [entry('b', b.url)];
      const second = await read();
      assert.equal(second.fields?.['strata:live_tok_s'], 70, 'another model, another port');
      assert.equal(second.fields?.loaded_model, 'b');

      // Its own numbers switched off: the model's still come.
      computer = { status: 503, body: '# performance monitor not available' };
      const off = await read();
      assert.equal(off.fields?.['strata:live_tok_s'], 70);
      assert.equal(off.notice, undefined);

      // Nothing loaded, or still loading: no model is asked.
      const asked = a.seen.length + b.seen.length;
      running = [];
      const none = await read();
      assert.equal(none.state, 'running');
      assert.equal(none.fields?.loaded_model, 'None loaded');
      running = [entry('a', a.url, 'starting')];
      assert.equal((await read()).fields?.loaded_model, 'a (not ready)');
      // Another computer is never asked, and an address the user typed is the only one.
      running = [{ model: 'c', state: 'ready', proxy: 'http://169.254.169.254:80' }];
      assert.match((await read()).notice ?? '', /not on this server's computer/);
      running = [entry('a', a.url)];
      await read({ numbersAddress: `${swap.url}/metrics` });
      assert.equal(a.seen.length + b.seen.length, asked);

      // A model that answers only its own computer: Sink says what to change.
      a.close();
      const closed = await read();
      assert.equal(closed.fields?.loaded_model, 'a');
      assert.match(closed.notice ?? '', /No numbers from a: .*--host 0\.0\.0\.0/);

      // A model that wants a key: its own words end where Sink's begin.
      const locked = await standIn({
        '/metrics': () => json({ error: { message: 'missing or wrong API key' } }, 401),
      });
      running = [entry('c', locked.url)];
      const refusal = (await read()).notice ?? '';
      locked.close();
      assert.match(refusal, /missing or wrong API key\. It wants a key: set Numbers key on/);
      assert.ok(locked.seen.every((s) => s.auth === null));

      const paths = [...a.seen, ...b.seen];
      assert.ok(paths.length > 0 && paths.every((s) => s.auth === null), 'no key to another port');
      assert.ok(
        swap.seen.every((s) => ['/metrics', '/running', '/api/ps'].includes(s.url)),
        'nothing that could load a model or keep it loaded',
      );
    } finally {
      for (const s of [a, b, swap]) s.close();
    }
  });

  it('also reads what Strata gives only in JSON at the same address, with the same key', async () => {
    let detail: Answer = json({
      live: { state: 'reading', prompt_read: 3500, prompt_total: 16000, generated: 0 },
      history: { gpu_util: [1, 2, 3] },
    });
    const asked: Array<{ url?: string; auth?: string; json: boolean }> = [];
    const strata = http.createServer((req, res) => {
      const wantsJson = !String(req.headers.accept).includes('text/plain');
      asked.push({ url: req.url, auth: req.headers.authorization, json: wantsJson });
      const answer =
        req.url !== '/metrics'
          ? { status: 404, body: '' }
          : wantsJson
            ? detail
            : { status: 200, body: 'strata:live_tok_s 41' };
      res.writeHead(answer.status);
      res.end(answer.body);
    });
    await new Promise<void>((r) => strata.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(strata.address() as AddressInfo).port}`;
    const swap = await standIn({
      '/metrics': () => ({ status: 200, body: 'llamaswap_memory_used_bytes 5' }),
      '/running': () => json({ running: [{ model: 'a', state: 'ready', proxy: url }] }),
    });
    try {
      // Alone, and as the model llama-swap has loaded, with the key the user chose for the numbers.
      for (const read of [
        () => readLiveNumbers(provider(url), KEY),
        () => readLiveNumbers(provider(swap.url), null, { numbersKey: KEY }),
      ]) {
        const { fields } = await read();
        assert.equal(fields?.['strata:live_tok_s'], 41);
        assert.equal(fields?.['live.state'], 'reading');
        assert.equal(fields?.['live.prompt_read'], 3500);
        assert.equal(fields?.['live.prompt_total'], 16000);
        assert.ok(!Object.keys(fields ?? {}).some((f) => f.startsWith('history')), 'only its part');
      }
      assert.equal(asked.filter((a) => a.json && a.url === '/metrics').length, 2);
      assert.ok(asked.every((a) => a.auth === `Bearer ${KEY}`));
      // An answer Sink can't use changes nothing about the other numbers.
      for (const bad of [json({ error: 'no' }, 500), json({ live: 3 }), json(null)]) {
        detail = bad;
        const r = await readLiveNumbers(provider(url), KEY);
        assert.equal(r.state, 'running');
        assert.equal(r.fields?.['strata:live_tok_s'], 41);
        assert.equal(r.notice, undefined);
      }
    } finally {
      strata.close();
      swap.close();
    }
  });

  it('sends a chosen Numbers key to another port of the same computer, and nowhere else', async () => {
    const OWN = 'sk-only-for-the-numbers-42';
    let redirect = false;
    const elsewhere = await standIn({
      '/metrics': () => ({ status: 200, body: 'up 1' }),
    });
    const model = http.createServer((req, res) => {
      if (redirect) {
        res.writeHead(302, { location: `${elsewhere.url}/metrics` });
        return res.end();
      }
      const auth = req.headers.authorization;
      const ok = auth === `Bearer ${KEY}` || auth === `Bearer ${OWN}`;
      res.writeHead(ok ? 200 : 401);
      res.end(ok ? `speed{echo="${auth}"} 1\nspeed{model="a"} 40` : `no: ${auth}`);
    });
    await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
    const modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}`;
    let proxy = modelUrl.replace('127.0.0.1', 'localhost');
    const swap = await standIn({
      '/metrics': () => ({ status: 200, body: 'llamaswap_memory_used_bytes 5' }),
      '/running': () => json({ running: [{ model: 'a', state: 'ready', proxy }] }),
    });
    const read = (numbersKey: string | null, stats: Provider['stats'] = {}) =>
      readLiveNumbers(provider(swap.url, stats), KEY, { numbersKey });
    try {
      // The model llama-swap loaded, and a typed address at another port: the same rule.
      for (const stats of [{}, { numbersAddress: `${modelUrl}/metrics` }]) {
        assert.match(JSON.stringify(await read(null, stats)), /set Numbers key on/);
        for (const key of [KEY, OWN]) {
          const r = await read(key, stats);
          assert.equal(r.fields?.['speed{model="a"}'], 40);
          assert.ok(!JSON.stringify(r).includes(key), 'a key in the answer never shows');
        }
        const wrong = JSON.stringify(await read('sk-wrong-numbers-key-000', stats));
        assert.match(wrong, /Check Numbers key on/);
        assert.ok(!wrong.includes('sk-wrong'), 'a refused key in the answer never shows');
      }
      assert.equal((await read(null)).startsModels, true, 'the card offers the choice');
      // The server's own address still gets only its own key.
      await read(OWN);
      assert.ok(swap.seen.every((s) => s.auth !== `Bearer ${OWN}`));

      // Never along a redirect.
      redirect = true;
      await read(OWN);
      await read(OWN, { numbersAddress: `${modelUrl}/metrics` });
      assert.equal(elsewhere.seen.length, 0);

      // Never to another computer, nor the other way (http or https).
      const sent: Array<{ url: string; auth: string | undefined }> = [];
      const fetchImpl = (async (url: string, init: { headers: Record<string, string> }) => {
        sent.push({ url, auth: init.headers.authorization });
        const body = url.endsWith('/running')
          ? JSON.stringify({ running: [{ model: 'a', state: 'ready', proxy }] })
          : url.startsWith('https://box.lan/metrics')
            ? 'llamaswap_memory_used_bytes 5'
            : 'no';
        return new Response(body, { status: body === 'no' ? 401 : 200 });
      }) as unknown as NonNullable<Parameters<typeof readLiveNumbers>[2]>['fetchImpl'];
      const far = async (stats: Provider['stats'] = {}) =>
        JSON.stringify(
          await readLiveNumbers(provider('https://box.lan', stats), KEY, {
            numbersKey: OWN,
            fetchImpl,
          }),
        );
      proxy = 'http://localhost:9000';
      assert.match(await far(), /only to the server's own computer/);
      await far({ numbersAddress: 'https://other.lan/metrics' });
      await far({ numbersAddress: 'http://box.lan:9000/metrics' });
      assert.ok(sent.some((s) => s.url === 'http://box.lan:9000/metrics'));
      assert.ok(sent.some((s) => s.url === 'https://other.lan/metrics'));
      assert.ok(sent.every((s) => s.auth !== `Bearer ${OWN}`));
      await far({ numbersAddress: 'https://box.lan:9443/metrics' });
      assert.equal(sent.find((s) => s.url.includes(':9443'))?.auth, `Bearer ${OWN}`);
    } finally {
      for (const s of [swap, elsewhere, model]) s.close();
    }
  });

  it('asks for a list of started models only where there can be one', async () => {
    const vllm = await standIn({
      '/metrics': () => ({ status: 200, body: 'vllm:num_requests_running 1' }),
    });
    try {
      await readLiveNumbers(provider(vllm.url), null);
      assert.ok(!vllm.seen.some((s) => s.url === '/running'));
    } finally {
      vllm.close();
    }
  });

  it("finds a known server's numbers at its own address, and only that server's", async () => {
    const omlx = await standIn({
      '/api/status': (auth) =>
        auth === `Bearer ${KEY}`
          ? json({ avg_generation_tps: 38.2, active_requests: 1 })
          : json({ error: 'no' }, 401),
    });
    const other = await standIn({ '/api/status': () => json({ temperature: 21 }) });
    try {
      const found = await readLiveNumbers(provider(`${omlx.url}/v1`), KEY);
      assert.equal(found.state, 'running');
      assert.equal(found.fields?.avg_generation_tps, 38.2);
      assert.equal(found.notice, undefined);
      assert.equal((await readLiveNumbers(provider(omlx.url), null)).state, 'key_refused');
      const stranger = await readLiveNumbers(provider(other.url), null);
      assert.equal(stranger.state, 'not_supported', "another server's /api/status isn't used");
      assert.match(stranger.message ?? '', /\/metrics isn't offered/);
      // An address the user typed is the only one asked.
      other.seen.length = 0;
      await readLiveNumbers(provider(other.url, { numbersAddress: `${other.url}/mine` }), null);
      assert.ok(!other.seen.some((s) => s.url === '/api/status'));
    } finally {
      omlx.close();
      other.close();
    }
  });

  it("reads Ollama's loaded models under ps., with no word about the missing /metrics", async () => {
    const r = await readLiveNumbers(provider(`${ollama.url}/v1`), null);
    assert.equal(r.state, 'running');
    assert.equal(r.fields?.['ps.models.0.name'], 'qwen3:8b');
    assert.equal(r.fields?.['ps.models.0.size_vram'], 5_000_000_000);
    assert.equal(r.fields?.['ps.models.0.context_length'], 8192);
    assert.equal(r.notice, undefined);
    assert.ok(
      ollama.seen.some((s) => s.url === '/api/ps'),
      '/api/ps after the address, without /v1',
    );
  });

  it('reads a typed JSON numbers address by path, and never shows the key', async () => {
    const r = await readLiveNumbers(
      provider(jsonBox.url, { numbersAddress: `${jsonBox.url}/stats` }),
      KEY,
    );
    assert.equal(r.state, 'running');
    assert.equal(r.fields?.['gpu.used'], 0.5);
    assert.equal(r.fields?.model, 'qwen');
    assert.ok(!JSON.stringify(r).includes(KEY), 'a field holding the key is cleaned');
    assert.ok(
      jsonBox.seen.every((s) => s.auth === `Bearer ${KEY}`),
      'own address gets the key',
    );
  });

  it("sends the key only to the server's own computer and port", async () => {
    const r = await readLiveNumbers(
      provider(ollama.url, { numbersAddress: `${metrics.url}/metrics` }),
      KEY,
    );
    assert.equal(r.state, 'running');
    assert.equal(r.fields?.['llamacpp:requests_processing'], 1);
    assert.equal(r.fields?.['ps.models.0.name'], 'qwen3:8b');
    assert.ok(
      metrics.seen.every((s) => s.auth === null),
      'another port gets no key',
    );
    assert.ok(ollama.seen.some((s) => s.auth === `Bearer ${KEY}`));
  });

  it('says when the key is refused or missing', async () => {
    assert.equal((await readLiveNumbers(provider(locked.url), KEY)).state, 'running');
    const wrong = await readLiveNumbers(provider(locked.url), 'sk-wrong-key-00000000');
    assert.equal(wrong.state, 'key_refused');
    assert.match(wrong.message ?? '', /refuses the key/);
    const none = await readLiveNumbers(provider(locked.url), null);
    assert.equal(none.state, 'key_refused');
    assert.match(none.message ?? '', /needs a key/);
  });

  it('tells apart a server that is off and one that answers without numbers', async () => {
    const off = net.createServer();
    await new Promise<void>((r) => off.listen(0, '127.0.0.1', r));
    const port = (off.address() as AddressInfo).port;
    await new Promise<void>((r) => off.close(() => r()));
    const down = await readLiveNumbers(provider(`http://127.0.0.1:${port}`), null, {
      timeoutMs: 1500,
    });
    assert.equal(down.state, 'not_running');
    assert.match(down.message ?? '', /isn't running/);

    const html = await readLiveNumbers(provider(words.url), null);
    assert.equal(html.state, 'not_supported');
    assert.match(html.message ?? '', /no numbers Sink can read/);

    const nothing = await readLiveNumbers(provider(jsonBox.url), null);
    assert.equal(nothing.state, 'not_supported');
    assert.match(nothing.message ?? '', /\/metrics isn't offered \(404\)/);
  });

  it('names a numbers address that gives nothing while /api/ps works', async () => {
    const r = await readLiveNumbers(
      provider(ollama.url, { numbersAddress: `${words.url}/metrics` }),
      null,
    );
    assert.equal(r.state, 'running');
    assert.match(r.notice ?? '', /Some numbers are missing\. .*no numbers Sink can read/);
  });
});
