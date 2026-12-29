import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { GitHubAppFile, GitHubService } from '../src/github.js';
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wall-'));
const stateOf = (u: string) => new URL(u).searchParams.get('state')!;
const APP = (n: string) => ({ client_id: 'c' + n, client_secret: 's' + n, slug: 'app-' + n, pem: 'PRIVATE' });
function make(d: string, answer: (url: string, body: string) => Promise<Response> | Response) {
  return new GitHubService(path.join(d, 'logins'), null, (async (u: string, i?: RequestInit) => answer(String(u), String(i?.body ?? ''))) as never, new GitHubAppFile(d));
}
it('B1 a second person cannot finish, reuse or replace a setup', async () => {
  const d = dir(); const g = make(d, (u) => Response.json(APP(/manifests\/(\w+)/.exec(u)?.[1] ?? 'x')));
  const a = stateOf(g.startApp('ann', 'https://sink.test').url);
  await assert.rejects(g.completeApp('bob', a, 'one')); assert.equal((await g.status('ann')).configured, false);
  const b = stateOf(g.startApp('bob', 'https://sink.test').url);
  await g.completeApp('ann', a, 'one');
  await assert.rejects(g.completeApp('ann', a, 'two')); await assert.rejects(g.completeApp('bob', b, 'two'));
  assert.equal((await g.status('ann')).appSlug, 'app-one'); assert.throws(() => g.startApp('bob', 'https://sink.test'));
  assert.ok(!fs.readFileSync(path.join(d, 'github-app.json'), 'utf8').includes('PRIVATE'));
  assert.equal(fs.statSync(path.join(d, 'github-app.json')).mode & 0o777, 0o600);
});
it('B2 two setups finishing at the same moment leave one App', async () => {
  const d = dir(); const g = make(d, async (u) => { await new Promise((r) => setTimeout(r, 30)); return Response.json(APP(/manifests\/(\w+)/.exec(u)![1]!)); });
  const [a, b] = ['ann', 'bob'].map((n) => stateOf(g.startApp(n, 'https://sink.test').url));
  const r = await Promise.allSettled([g.completeApp('ann', a!, 'one'), g.completeApp('bob', b!, 'two')]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
});
it('B3 a setup that breaks off leaves nothing and can start again', async () => {
  for (const bad of [() => new Response('no', { status: 500 }), () => Response.json({ client_id: 'c' }), () => Response.json({ ...APP('x'), slug: '../../evil' }), () => { throw new Error('cut'); }]) {
    const d = dir(); const g = make(d, bad as never);
    await assert.rejects(g.completeApp('ann', stateOf(g.startApp('ann', 'https://sink.test').url), 'c'));
    assert.deepEqual(fs.readdirSync(d), []); assert.equal((await g.status('ann')).configured, false); g.startApp('ann', 'https://sink.test');
  }
});
it('B4 a login under way ends with logout and with the App', async () => {
  const d = dir(); let slow = 0;
  const g = make(d, async (u) => { if (u.includes('manifests')) return Response.json(APP('one')); await new Promise((r) => setTimeout(r, slow)); return u.includes('access_token') ? Response.json({ access_token: 't' }) : Response.json({ login: 'ann' }); });
  await g.completeApp('ann', stateOf(g.startApp('ann', 'https://sink.test').url), 'one');
  slow = 40; const p = g.complete('ann', stateOf(g.start('ann')), 'c'); await new Promise((r) => setTimeout(r, 10)); await g.removeApp(); await assert.rejects(p);
  assert.equal(fs.existsSync(path.join(d, 'logins')), false);
});
it('B5 Log out while a login is being finished stays logged out', async () => {
  const d = dir(); let slow = 0;
  const g = make(d, async (u) => { if (u.includes('manifests')) return Response.json(APP('one')); await new Promise((r) => setTimeout(r, slow)); return u.includes('access_token') ? Response.json({ access_token: 't' }) : Response.json({ login: 'ann' }); });
  await g.completeApp('ann', stateOf(g.startApp('ann', 'https://sink.test').url), 'one');
  slow = 40; const p = g.complete('ann', stateOf(g.start('ann')), 'c').catch(() => {}); await new Promise((r) => setTimeout(r, 10)); await g.remove('ann'); await p;
  assert.equal((await g.status('ann')).account, null);
});
it('B6 Remove while Git renews an old login stays removed', async () => {
  let back = 0;
  for (let i = 0; i < 60; i++) {
    const d = dir(); let first = true;
    const g = make(d, async (u) => { if (u.includes('manifests')) return Response.json(APP('one')); if (!u.includes('access_token')) return Response.json({ login: 'ann' }); const e = first ? 1 : 28800; first = false; await new Promise((r) => setTimeout(r, 5)); return Response.json({ access_token: 't', refresh_token: 'r', expires_in: e }); });
    await g.completeApp('ann', stateOf(g.startApp('ann', 'https://sink.test').url), 'one');
    await g.complete('ann', stateOf(g.start('ann')), 'c');
    const t = g.tokenForGit('ann').catch(() => null); if (i % 3) await new Promise((r) => (i % 3 === 1 ? setImmediate(r) : process.nextTick(r)));
    await g.remove('ann'); await t; await new Promise((r) => setTimeout(r, 8));
    if ((await g.status('ann')).account) back++;
  }
  assert.equal(back, 0, `came back ${back} of 60 times`);
});
