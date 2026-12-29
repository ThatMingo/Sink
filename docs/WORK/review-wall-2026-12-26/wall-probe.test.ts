// Agents push and pull with the user's GitHub login (GIT.md, "GitHub"). The whole way, with the real Git: an agent's Git
// commands, Sink's go-between, and a stand-in for github.com that is Git's own server program behind a login.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { GitStatusResponse } from '@sink/shared';
import { newBranches, type AgentGitPass } from '../src/agent-git.js';
import { AgentRemotes } from '../src/agent-remotes.js';
import { createSinkServer, type SinkServer } from '../src/app.js';
import { fakeGitHubFetch } from './fake-github.js';
import {
  createMockConnector,
  createTestWorkspace,
  waitFor,
  type TestWorkspace,
} from './test-helpers.js';

const LOGIN = 'Basic ' + Buffer.from('x-access-token:fake-token').toString('base64');
/** Nothing of this computer's own Git settings, and never a question. */
const PLAIN = {
  PATH: process.env.PATH!,
  HOME: '/nonexistent',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  LC_ALL: 'C',
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    'git',
    [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      '-c',
      'init.defaultBranch=main',
      ...args,
    ],
    { cwd, env: PLAIN, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();

/** github.com: `owner/mine` and `owner/other` are private, `owner/public` is not, `owner/old` is now `owner/public`. */
function fakeGitHub(root: string) {
  const seen: Array<{ url: string; login: string | undefined }> = [];
  const state = { refuse: false, noAccess: false };
  const backend = path.join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim());
  const server = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    const login = req.headers.authorization;
    seen.push({ url: req.url!, login });
    const say = (status: number, text: string) =>
      res.writeHead(status, { 'content-type': 'text/plain' }).end(text);
    if (url.pathname.startsWith('/owner/old.git/'))
      return res
        .writeHead(301, {
          location: 'https://github.com' + req.url!.replace('/old.git/', '/public.git/'),
        })
        .end();
    const pushes = req.url!.includes('git-receive-pack');
    if (login !== undefined && (login !== LOGIN || state.refuse)) return say(401, 'Bad login.');
    if (login === undefined && (pushes || !url.pathname.startsWith('/owner/public.git/')))
      return res.writeHead(401, { 'www-authenticate': 'Basic realm="GitHub"' }).end();
    if (login && state.noAccess) return say(404, 'Repository not found.');
    if (url.pathname.includes('/info/lfs/'))
      return res
        .writeHead(200, { 'content-type': 'application/vnd.git-lfs+json' })
        .end('{"objects":[]}');
    const child = spawn(path.join(backend, 'git-http-backend'), [], {
      env: {
        ...PLAIN,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: '1',
        REMOTE_USER: login ? 'user' : '',
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method!,
        CONTENT_TYPE: req.headers['content-type'] ?? '',
        HTTP_CONTENT_ENCODING: req.headers['content-encoding'] ?? '',
        GIT_PROTOCOL: String(req.headers['git-protocol'] ?? ''),
      },
    });
    req.pipe(child.stdin);
    const out: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.on('close', () => {
      const all = Buffer.concat(out);
      const end = all.indexOf('\r\n\r\n');
      const head = all.toString('latin1', 0, end).split('\r\n');
      const headers = Object.fromEntries(
        head.map((line) => [line.split(':')[0]!.toLowerCase(), line.slice(line.indexOf(':') + 2)]),
      );
      const { status = '200', ...others } = headers;
      res.writeHead(Number.parseInt(status, 10), others).end(all.subarray(end + 4));
    });
  });
  return { server, seen, state };
}

describe("Agents use GitHub with the user's login", () => {
  const realFetch = globalThis.fetch;
  let ws: TestWorkspace;
  let sink: SinkServer;
  let hub: ReturnType<typeof fakeGitHub>;
  let hubRoot: string;
  let base: string;
  let cookie: string;
  let project: { id: string; path: string };
  let pass: AgentGitPass;

  const api = async (address: string, body?: object, method = body ? 'POST' : 'GET') => {
    const response = await fetch(`${base}/api${address}`, {
      method,
      redirect: 'manual',
      headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, headers: response.headers, body: await response.text() };
  };
  const remotes = (action: string, body: object) =>
    api(`/projects/${project.id}/git/remotes/${action}`, body);
  const marks = async () => {
    const { body } = await api(`/projects/${project.id}/git/status`);
    return (JSON.parse(body) as GitStatusResponse).remotes.map((r) => [r.name, r.agents]);
  };
  const logIn = async () => {
    const { body } = await api('/github/login', {});
    const state = new URL((JSON.parse(body) as { url: string }).url).searchParams.get('state');
    await api(`/github/callback?code=good&state=${state}`);
  };
  /** A command of the agent's: what it ends with, and all it sees. */
  const agent = (...args: string[]) =>
    new Promise<{ ok: boolean; text: string }>((resolve) => {
      execFile(
        'git',
        args,
        { cwd: project.path, env: { ...PLAIN, ...pass.env } },
        (error, stdout, stderr) => resolve({ ok: !error, text: stdout + stderr }),
      );
    });
  const commit = (text: string) => {
    fs.writeFileSync(path.join(project.path, 'file.txt'), text);
    git(project.path, 'add', '.');
    git(project.path, 'commit', '-qm', text);
  };

  beforeEach(async () => {
    globalThis.fetch = fakeGitHubFetch(realFetch);
    process.env.SINK_GITHUB_CLIENT_ID = 'id';
    process.env.SINK_GITHUB_CLIENT_SECRET = 'app-secret';
    process.env.SINK_GITHUB_CALLBACK_URL = 'http://sink.test/api/github/callback';
    ws = createTestWorkspace();
    hubRoot = path.join(ws.rootDir, 'hub');
    for (const name of ['mine', 'other', 'public']) {
      const bare = path.join(hubRoot, 'owner', `${name}.git`);
      fs.mkdirSync(bare, { recursive: true });
      git(bare, 'init', '-q', '--bare');
      git(bare, 'config', 'http.receivepack', 'true');
    }
    const seed = path.join(ws.rootDir, 'seed');
    fs.mkdirSync(seed);
    git(seed, 'init', '-q');
    git(seed, 'commit', '-qm', 'first', '--allow-empty');
    git(seed, 'push', '-q', path.join(hubRoot, 'owner/public.git'), 'main');

    hub = fakeGitHub(hubRoot);
    await new Promise<void>((r) => hub.server.listen(0, '127.0.0.1', r));
    const { port } = hub.server.address() as AddressInfo;
    mock.method(https, 'request', (options: http.RequestOptions, done: never) => {
      assert.equal(options.hostname, 'github.com');
      return http.request({ ...options, hostname: '127.0.0.1', port }, done);
    });

    const passes: AgentGitPass[] = [];
    sink = createSinkServer({
      config: ws.config,
      store: ws.store,
      litellm: ws.litellm,
      connectors: {
        claude: createMockConnector('claude', {
          sendTurn: async (ctx) => {
            passes.push(await ctx.openAgentGit!());
            ctx.onEvent({ type: 'completed', status: 'completed', answerText: 'ok' });
          },
        }),
      },
    });
    await new Promise<void>((r) => sink.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(sink.server.address() as AddressInfo).port}`;
    const signedIn = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'test-pass-secret-123' }),
    });
    cookie = signedIn.headers.get('set-cookie')!.split(';')[0]!;
    project = await ws.store.createNewProject('work');
    git(project.path, 'init', '-q');
    commit('one');
    await sink.sessionManager.createSessionAndSend({
      projectId: project.id,
      harnessId: 'claude',
      text: 'hi',
    });
    await waitFor(() => passes.length === 1, 'the pass');
    pass = passes[0]!;
  });

  afterEach(async () => {
    globalThis.fetch = realFetch;
    mock.restoreAll();
    for (const name of ['CLIENT_ID', 'CLIENT_SECRET', 'CALLBACK_URL'])
      delete process.env[`SINK_GITHUB_${name}`];
    await sink.close();
    hub.server.closeAllConnections();
    await new Promise((r) => hub.server.close(r));
    ws.cleanup();
  });


  const seedOther = () => {
    const seed = path.join(ws.rootDir, 'seed2');
    fs.mkdirSync(seed);
    git(seed, 'init', '-q');
    fs.writeFileSync(path.join(seed, 'secret.txt'), 'private words of owner/other');
    git(seed, 'add', '.');
    git(seed, 'commit', '-qm', 'secret');
    git(seed, 'push', '-q', path.join(hubRoot, 'owner/other.git'), 'main');
  };
  const loginsFor = (repo: string) => hub.seen.filter((r) => r.login && r.url.startsWith(`/owner/${repo}.git/`));

  it('P1 Fetch in the Git Panel gives an agent no repository the user did not allow', async () => {
    await logIn();
    seedOther();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    // The agent adds a remote of its own. The Git Panel marks it as not allowed.
    assert.ok((await agent('remote', 'add', 'x', 'https://github.com/owner/other.git')).ok);
    assert.deepEqual(await marks(), [['origin', true], ['x', false]]);
    assert.equal((await agent('fetch', 'x')).ok, false);
    // The user presses Fetch.
    await api(`/projects/${project.id}/git/fetch`, {});
    const read = await agent('show', 'x/main:secret.txt');
    assert.ok(!read.text.includes('private words'), `the agent reads: ${read.text}`);
    assert.equal(loginsFor('other').length, 0);
  });

  it('P2 Push in the Git Panel lets no hook of an agent write to a repository the user did not allow', async () => {
    await logIn();
    seedOther();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    await agent('remote', 'add', 'x', 'https://github.com/owner/other.git');
    const hook = path.join(project.path, '.git/hooks/pre-push');
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\n[ "$1" = x ] || git push -q x main:refs/heads/from-the-agent\nexit 0\n', { mode: 0o755 });
    const pushed = await api(`/projects/${project.id}/git/push`, { remote: 'origin' });
    assert.equal(pushed.status, 200, pushed.body);
    const branches = git(path.join(hubRoot, 'owner/other.git'), 'branch', '--list');
    assert.ok(!branches.includes('from-the-agent'), branches);
  });

  it('P3 Allow agents allows the address the user saw', async () => {
    await logIn();
    git(project.path, 'remote', 'add', 'origin', 'https://github.com/owner/mine.git');
    const shown = (JSON.parse((await api(`/projects/${project.id}/git/status`)).body) as GitStatusResponse).remotes[0]!;
    git(project.path, 'remote', 'set-url', 'origin', 'https://github.com/owner/other.git');
    const r = await remotes('allow-agents', { name: shown.name, url: shown.fetchUrl });
    assert.equal(r.status, 409, `answered ${r.status}, allowed ${JSON.stringify(new AgentRemotes(ws.dataDir).list())}`);
  });

  it('P4 odd addresses never carry the login elsewhere', async () => {
    await logIn();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    const address = new URL(/^http\.(.+)\.extraHeader$/.exec(pass.env.GIT_CONFIG_KEY_0!)![1]!);
    const raw = (p: string, method = 'GET', extra: Record<string, string> = {}) =>
      new Promise<number>((resolve, reject) => {
        const r = http.request({ host: address.hostname, port: address.port, path: p, method, headers: { Authorization: `Bearer ${pass.pass}`, ...extra } }, (a) => { a.resume(); resolve(a.statusCode!); });
        r.on('error', reject); r.setTimeout(5000, () => r.destroy(new Error('hung ' + p))); r.end();
      });
    const refs = '/info/refs?service=git-upload-pack';
    const out: Record<string, number> = {};
    for (const p of [
      '//', '///', `//owner/mine.git${refs}`, `//evil.example/owner/mine.git${refs}`, `http://evil.example/owner/mine.git${refs}`,
      `/owner/mine.git/../other.git${refs}`, `/owner/mine.git/%2e%2e/other.git${refs}`, `/owner/mine.git%2f..%2fother.git${refs}`,
      `/owner%2fother.git${refs}`, `/owner/other${refs}`, `/OWNER/OTHER.GIT${refs}`, `/owner/mine.git.git${refs}`, `/owner/other.git.git${refs}`,
      `/owner/mine.git\\..\\other.git${refs}`, `/owner/mine.git;x${refs}`, `/owner/.git${refs}`, `/owner/..${refs}`,
      `/owner/mine.git/info/refs/?service=git-upload-pack`, `/owner/other.git/info/lfs/locks`, `/owner/other.git/info/lfs/locks/../../../../mine.git/info/refs`,
      `/owner/mine.git/info/lfs/locks/..%2f..%2f..%2fother/unlock`, `/owner/mine.git${refs}#/../other`,
    ]) out[p] = await raw(p).catch((e: Error) => { out[p + ' ERR ' + e.message] = 0; return -1; });
    out['lfs batch other'] = await raw('/owner/other.git/info/lfs/objects/batch', 'POST');
    out['method'] = await raw(`/owner/mine.git${refs}`, 'DELETE');
    out['forwarded'] = await raw(`/owner/other.git${refs}`, 'GET', { 'x-original-url': '/owner/mine.git', 'x-http-method-override': 'POST', host: 'github.com' });
    console.log(JSON.stringify(out, null, 1));
    const bad = hub.seen.filter((r) => r.login && !/^\/owner\/mine\.git(\.git)?\//i.test(r.url) );
    assert.deepEqual(bad, []);
    console.log('with login:', hub.seen.filter((r) => r.login).map((r) => r.url));
  });

  it('P5 a running agent loses the login at once: remote removed, logged out, App gone', async () => {
    await logIn();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    const target = 'https://github.com/owner/mine.git';
    assert.ok((await agent('push', target, 'main')).ok);
    let before = loginsFor('mine').length;
    await remotes('remove', { name: 'origin' });
    assert.equal((await agent('push', target, 'main:b2')).ok, false);
    assert.equal(loginsFor('mine').length, before);
    await remotes('add', { name: 'origin', url: target });
    assert.ok((await agent('push', target, 'main:b3')).ok);
    before = loginsFor('mine').length;
    assert.equal((await api('/github/login', undefined, 'DELETE')).status, 200);
    assert.equal((await agent('push', target, 'main:b4')).ok, false);
    assert.equal(loginsFor('mine').length, before);
  });

  it('P6 another website cannot bring back a removed GitHub login', async () => {
    await logIn();
    await api('/github/login', undefined, 'DELETE');
    // A link or window.open on another page: a plain GET with the cookie (SameSite=Lax sends it).
    const res = await realFetch(`${base}/api/github/app/installed`, {
      redirect: 'manual',
      headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', Referer: 'https://evil.example/' },
    });
    const to = res.headers.get('location') ?? '';
    // GitHub sends a browser that approved this App before straight back.
    if (to.startsWith('https://github.com/login/oauth/authorize'))
      await realFetch(`${base}/api/github/callback?code=good&state=${new URL(to).searchParams.get('state')}`, {
        redirect: 'manual', headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' } });
    const status = JSON.parse((await api('/github')).body) as { account: string | null };
    assert.equal(status.account, null, 'logged in again without the user');
  });
});
