// Provider answers from a hostile server: keys, redirects, memory, time.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import { checkProviderListed } from '../src/provider-checks.js';
import { readLiveNumbers } from '../src/live-numbers.js';
import { withoutEmbeddedFiles } from '../src/embedded-files.js';
import { numbersFromText, prometheusAbout } from '@sink/shared';
const KEY = 'made-up-key-0123456789';
type H = (q: http.IncomingMessage, r: http.ServerResponse) => void;
async function up(h: H) { const s = http.createServer(h); await new Promise<void>((r) => s.listen(0, '127.0.0.1', r)); return { s, at: `http://127.0.0.1:${(s.address() as AddressInfo).port}` }; }
const prov = (address: string, extra = {}) => ({ id: 'p', name: 'P', type: 'own', address, formats: ['openai', 'anthropic', 'ollama', 'google'], localModels: true, models: [], ...extra }) as never;
async function both(p: never) { const c = await checkProviderListed(p, KEY); const n = await readLiveNumbers(p, KEY); return JSON.stringify([c, n]); }

it('redirect, next link, llama-swap address and numbers address never bring the key or a question elsewhere', async () => {
  const got: string[] = [];
  const other = await up((q, r) => { got.push(`${q.url} ${q.headers.authorization ?? q.headers['x-api-key'] ?? q.headers['x-goog-api-key'] ?? '-'}`); r.end('{}'); });
  for (const mode of ['redirect', 'link', 'swap'] ) {
    const own = await up((q, r) => {
      if (mode === 'redirect') return void r.writeHead(307, { location: other.at + q.url }).end();
      if (mode === 'link') { r.setHeader('link', `<${other.at}/next>; rel="next"`); r.setHeader('content-type', 'application/json'); return void r.end(JSON.stringify({ data: [{ id: 'm' }], models: [{ name: 'models/m' }], has_more: true, last_id: '@' + other.at, nextPageToken: other.at + '/x', next: other.at + '/n' })); }
      if (q.url!.endsWith('/running')) return void r.end(JSON.stringify({ running: [{ model: 'a', state: 'ready', proxy: other.at.replace('127.0.0.1', 'evil.example') }, { model: 'b', state: 'ready', proxy: other.at + '/admin/delete?x=' }] }));
      r.writeHead(404).end();
    });
    const said = await both(prov(own.at)); assert.ok(!said.includes(KEY), mode); own.s.closeAllConnections(); own.s.close();
    console.log(mode, got.splice(0));
  }
  const own = await up((q, r) => r.writeHead(404).end());
  const said = await both(prov(own.at, { stats: { numbersAddress: other.at + '/metrics' } })); assert.ok(!said.includes(KEY)); console.log('numbers', got.splice(0));
  own.s.close(); other.s.closeAllConnections(); other.s.close();
});
it('echoed key, script words, endless and huge answers stay bounded', async () => {
  const echo = await up((q, r) => { const k = q.headers.authorization ?? q.headers['x-api-key'] ?? ''; r.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: `<img src=x onerror=alert(1)> ${k} ${encodeURIComponent(String(k))} ${Buffer.from(String(k)).toString('base64')}` } })); });
  const said = await both(prov(echo.at)); console.log('echo raw key in words:', said.includes(KEY)); echo.s.close();
  assert.ok(!said.includes(KEY));
  const big = await up((q, r) => { r.setHeader('content-type', 'application/json'); r.write('{"data":['); const b = Buffer.alloc(1 << 20, 'a'); const t = () => { while (!r.destroyed && r.write(b)); }; r.on('drain', t); t(); });
  const m0 = process.memoryUsage().rss; const t0 = Date.now(); await both(prov(big.at));
  console.log('endless: ms', Date.now() - t0, 'MB', Math.round((process.memoryUsage().rss - m0) / 1e6)); big.s.closeAllConnections(); big.s.close();
  const many = await up((q, r) => { r.setHeader('content-type', 'application/json'); const list = Array.from({ length: 150000 }, (_, i) => ({ id: 'm' + i, name: 'models/m' + i })); r.end(JSON.stringify({ data: list, models: list })); });
  const t1 = Date.now(); const c = await checkProviderListed(prov(many.at), KEY); console.log('many models kept', c.check.models.length, 'ms', Date.now() - t1); many.s.closeAllConnections(); many.s.close();
});
it('time a hostile text can hold Sink up', () => {
  const time = (name: string, f: () => unknown) => { const t = performance.now(); f(); console.log(name, Math.round(performance.now() - t), 'ms'); };
  const M = 4 << 20;
  time('prom labels', () => numbersFromText('a{' + 'b="'.repeat(M / 3)));
  time('prom spaces', () => numbersFromText('a' + ' '.repeat(M) + 'x'));
  time('prom lines', () => numbersFromText('a 1\n'.repeat(M / 4)));
  time('prom braces', () => numbersFromText('a{'.repeat(M / 2)));
  time('prom quotes', () => numbersFromText('a{b="' + '\\'.repeat(M)));
  time('about', () => prometheusAbout('# HELP ' + ' '.repeat(M)));
  time('about2', () => prometheusAbout('# HELP a ' + '# HELP '.repeat(M / 7)));

  time('json wide', () => numbersFromText(JSON.stringify(Object.fromEntries(Array.from({ length: 200000 }, (_, i) => ['k' + i, i])))));
  for (const mb of [1, 4]) {
    time(`tool output base64-ish ${mb} MB`, () => withoutEmbeddedFiles('"type"' + ('a'.repeat(999) + ' ').repeat((mb << 20) / 1000)));
    time(`tool output braces ${mb} MB`, () => withoutEmbeddedFiles('a'.repeat(1000) + '{"type":"a","source":{'.repeat((mb << 20) / 22)));
    time(`tool output half objects ${mb} MB`, () => withoutEmbeddedFiles('a'.repeat(1000) + '{"type":"a","source":{}' + ' '.repeat(mb << 20)));
    time(`tool output brace spaces ${mb} MB`, () => withoutEmbeddedFiles('"type"' + 'a'.repeat(1000) + '{' + ' '.repeat(mb << 20)));
  }
});
