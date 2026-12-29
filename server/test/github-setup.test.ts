import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createSinkServer, type SinkServer } from '../src/app.js';
import { FAKE_GITHUB_APP, fakeGitHubFetch } from './fake-github.js';
import { createMockConnector, createTestWorkspace, type TestWorkspace } from './test-helpers.js';

describe('Set up GitHub', () => {
  const realFetch = globalThis.fetch;
  let ws: TestWorkspace;
  let sink: SinkServer;
  let base: string;

  beforeEach(async () => {
    globalThis.fetch = fakeGitHubFetch(realFetch);
    ws = createTestWorkspace({ users: { admin: 'test-pass-secret-123', other: 'other-pass-123' } });
    sink = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors: {
        claude: createMockConnector('claude'),
        codex: createMockConnector('codex'),
        pi: createMockConnector('pi'),
      },
    });
    await new Promise<void>((r) => sink.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    await sink.close();
    ws.cleanup();
  });

  const signIn = async (username: string, password: string) => {
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const Cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    return (address: string, method = 'GET', headers: Record<string, string> = { Origin: base }) =>
      fetch(`${base}/api/github${address}`, {
        method,
        redirect: 'manual',
        headers: { Cookie, ...headers },
      });
  };
  const form = async (response: Response) => {
    assert.equal(response.status, 200);
    const { url, manifest } = (await response.json()) as { url: string; manifest: string };
    return { state: new URL(url).searchParams.get('state')!, url, manifest: JSON.parse(manifest) };
  };
  const sentTo = (response: Response) => {
    assert.equal(response.status, 303);
    return response.headers.get('location')!;
  };

  it('goes from the button to a working login, and keeps no private key', async () => {
    const api = await signIn('admin', 'test-pass-secret-123');
    const { state, url, manifest } = await form(await api('/app', 'POST'));
    assert.ok(url.startsWith('https://github.com/settings/apps/new?state='));
    assert.deepEqual(manifest.callback_urls, [`${base}/api/github/callback`]);
    assert.equal(manifest.redirect_url, `${base}/api/github/app/created`);
    assert.equal(manifest.setup_url, `${base}/api/github/app/installed`);
    assert.equal(manifest.hook_attributes.active, false);
    assert.equal(manifest.public, false);
    assert.ok(manifest.name.length <= 34);
    // The same three as docs/DEPLOY.md, "GitHub login".
    assert.deepEqual(manifest.default_permissions, {
      contents: 'write',
      repository_creation: 'write',
      workflows: 'write',
    });

    const installed = sentTo(await api(`/app/created?code=good-code&state=${state}`));
    assert.equal(installed, 'https://github.com/apps/sink-fake/installations/new');
    const login = new URL(sentTo(await api('/app/installed?installation_id=1')));
    assert.equal(login.origin + login.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(login.searchParams.get('client_id'), FAKE_GITHUB_APP.client_id);
    const loginState = login.searchParams.get('state')!;
    assert.equal(sentTo(await api(`/callback?code=x&state=${loginState}`)), '/#github-connected');

    const status = await (await api('')).text();
    assert.deepEqual(JSON.parse(status), {
      configured: true,
      account: 'fake-user',
      app: 'saved',
      appSlug: 'sink-fake',
    });
    const saved = fs.readFileSync(path.join(ws.dataDir, 'github-app.json'), 'utf8');
    assert.ok(saved.includes(FAKE_GITHUB_APP.client_secret) && !saved.includes('PRIVATE KEY'));

    // Another App is never put in its place without removing it first.
    assert.equal((await api('/app', 'POST')).status, 409);
    assert.deepEqual(await (await api('/app', 'DELETE')).json(), {
      configured: false,
      account: null,
      app: null,
    });
  });

  it('takes an answer once, only for the person who began, and keeps nothing after a failure', async () => {
    const api = await signIn('admin', 'test-pass-secret-123');
    const other = await signIn('other', 'other-pass-123');
    const failed = '/#github-setup-failed';
    const first = await form(await api('/app', 'POST'));
    assert.equal(sentTo(await other(`/app/created?code=good-code&state=${first.state}`)), failed);
    assert.equal(sentTo(await api('/app/created?code=good-code&state=made-up')), failed);
    assert.equal(sentTo(await api('/app/created')), failed);
    assert.equal(sentTo(await api('/app/installed')), failed);
    assert.equal(sentTo(await api(`/app/created?code=bad&state=${first.state}`)), failed);
    assert.equal(sentTo(await api(`/app/created?code=good-code&state=${first.state}`)), failed);
    assert.equal(fs.existsSync(path.join(ws.dataDir, 'github-app.json')), false);

    // Two people at once: the first to finish wins, and the second doesn't replace it.
    const mine = await form(await api('/app', 'POST'));
    const theirs = await form(await other('/app', 'POST'));
    sentTo(await other(`/app/created?code=good-code&state=${theirs.state}`));
    assert.equal(sentTo(await api(`/app/created?code=good-code&state=${mine.state}`)), failed);
  });

  it('only begins from Sink itself', async () => {
    const api = await signIn('admin', 'test-pass-secret-123');
    assert.equal((await api('/app', 'POST', {})).status, 400);
    assert.equal((await api('/app', 'POST', { Origin: 'https://evil.example' })).status, 403);
    const signedOut = await fetch(`${base}/api/github/app`, {
      method: 'POST',
      headers: { Origin: base },
    });
    assert.equal(signedOut.status, 401);
  });
});
