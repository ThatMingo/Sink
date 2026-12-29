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

  it('pushes, fetches and pulls an agent remote, also by its SSH address, and links the new branch', async () => {
    await logIn();
    await remotes('add', { name: 'origin', url: 'git@github.com:Owner/Mine.git' });
    assert.deepEqual(await marks(), [['origin', true]]);
    // GitHub takes capital letters or small ones; so does a Mac's disk, where both names are there already.
    for (const [real, other] of [
      ['owner/mine.git', 'owner/Mine.git'],
      ['owner', 'Owner'],
    ] as const)
      if (!fs.existsSync(path.join(hubRoot, other)))
        fs.symlinkSync(path.join(hubRoot, real), path.join(hubRoot, other));

    const pushed = await agent('push', 'origin', 'main');
    assert.ok(pushed.ok, pushed.text);
    assert.equal(git(path.join(hubRoot, 'owner/mine.git'), 'log', '--format=%s', 'main'), 'one');
    const linked = () => {
      try {
        return git(project.path, 'rev-parse', '--abbrev-ref', 'main@{upstream}');
      } catch {
        return '';
      }
    };
    await waitFor(() => linked() !== '', 'the link to the new branch');
    assert.equal(linked(), 'origin/main');

    commit('two');
    assert.ok((await agent('push')).ok);
    // Someone else's commit comes back with a pull.
    const other = path.join(ws.rootDir, 'other-computer');
    git(ws.rootDir, 'clone', '-q', path.join(hubRoot, 'owner/mine.git'), other);
    git(other, 'commit', '-qm', 'three', '--allow-empty');
    git(other, 'push', '-q');
    const pulled = await agent('pull', '--ff-only');
    assert.ok(pulled.ok, pulled.text);
    assert.equal(git(project.path, 'log', '-1', '--format=%s'), 'three');

    // Neither the login nor the pass is anywhere the agent's Git shows or writes.
    const shown = (await agent('remote', '-v')).text + pushed.text + pulled.text;
    const config = fs.readFileSync(path.join(project.path, '.git/config'), 'utf8');
    for (const text of [shown, config, JSON.stringify(pass.env)])
      assert.ok(!text.includes('fake-token'));
    for (const text of [shown, config]) assert.ok(!text.includes(pass.pass));
    assert.match(config, /git@github\.com:Owner\/Mine\.git/);
  });

  it('a repository the user brings in with Clone is allowed at once', async () => {
    await logIn();
    git(ws.rootDir, 'clone', '-q', path.join(hubRoot, 'owner/public.git'), 'seeded');
    git(
      path.join(ws.rootDir, 'seeded'),
      'push',
      '-q',
      path.join(hubRoot, 'owner/mine.git'),
      'main',
    );
    const cloned = await api('/projects/clone', {
      url: ' https://github.com/owner/mine.git ',
      name: 'cloned',
    });
    const last = JSON.parse(cloned.body.trim().split('\n').at(-1)!) as {
      project?: { id: string; path: string };
    };
    assert.ok(last.project, cloned.body);
    project = last.project;
    assert.deepEqual(await marks(), [['origin', true]]);
    const saved = JSON.parse(
      fs.readFileSync(path.join(ws.config.dataDir, 'agent-remotes.json'), 'utf8'),
    ) as unknown[];
    assert.deepEqual(saved, [
      { projectId: project.id, name: 'origin', repository: 'owner/mine', username: 'admin' },
    ]);
    // An agent that changes the address loses it, as with any other allowed remote.
    git(project.path, 'remote', 'set-url', 'origin', 'https://github.com/owner/other.git');
    assert.deepEqual(await marks(), [['origin', false]]);
  });

  it('a big push arrives whole', async () => {
    await logIn();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    // More than Git sends in one piece (1 MB), and nothing it could make smaller.
    const bytes = Buffer.alloc(6 * 1024 * 1024);
    for (let i = 0; i < bytes.length; i += 4) bytes.writeUInt32LE((i * 2654435761) >>> 0, i);
    fs.writeFileSync(path.join(project.path, 'big.bin'), bytes);
    commit('big');
    const pushed = await agent('push', '-u', 'origin', 'main');
    assert.ok(pushed.ok, pushed.text);
    git(path.join(hubRoot, 'owner/mine.git'), 'fsck', '--strict');
  });

  it('gives no login to any other remote, and says who can allow it', async () => {
    await logIn();
    // An agent, or another app, adds it.
    git(project.path, 'remote', 'add', 'origin', 'https://github.com/owner/mine.git');
    assert.deepEqual(await marks(), [['origin', false]]);
    const refused = await agent('push', 'origin', 'main');
    assert.equal(refused.ok, false);
    assert.match(refused.text, /remote "origin" .*Allow agents/);
    const elsewhere = await agent('fetch', 'https://github.com/owner/other.git');
    assert.match(elsewhere.text, /no public repository owner\/other/);
    assert.ok(hub.seen.every((r) => r.login === undefined));

    assert.equal((await remotes('allow-agents', { name: 'origin' })).status, 200);
    assert.deepEqual(await marks(), [['origin', true]]);
    assert.ok((await agent('push', 'origin', 'main')).ok);
    // The login is for this one repository only.
    assert.equal((await agent('push', 'https://github.com/owner/other.git', 'main')).ok, false);
    assert.ok(hub.seen.every((r) => r.login === undefined || r.url.startsWith('/owner/mine.git/')));
  });

  /** A private repository the user never allowed, with a file in it, and SSH that has no key for it. */
  const privateOther = () => {
    const seed = path.join(ws.rootDir, 'seed-other');
    fs.mkdirSync(seed);
    git(seed, 'init', '-q');
    fs.writeFileSync(path.join(seed, 'secret.txt'), 'private words');
    git(seed, 'add', '.');
    git(seed, 'commit', '-qm', 'secret');
    git(seed, 'push', '-q', path.join(hubRoot, 'owner/other.git'), 'main');
    const ssh = path.join(ws.rootDir, 'ssh');
    fs.writeFileSync(
      ssh,
      '#!/bin/sh\necho "git@github.com: Permission denied (publickey)." >&2\nexit 255\n',
      { mode: 0o755 },
    );
    git(project.path, 'config', 'core.sshCommand', ssh);
    return 'git@github.com:owner/other.git';
  };
  const loginsFor = (name: string) =>
    hub.seen.filter((r) => r.login && r.url.startsWith(`/owner/${name}.git/`)).length;

  it("the user's Fetch brings in nothing from a remote the user didn't allow, and says so", async () => {
    await logIn();
    const other = privateOther();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    assert.equal((await api(`/projects/${project.id}/git/push`, { remote: 'origin' })).status, 200);
    const again = path.join(ws.rootDir, 'other-computer');
    git(ws.rootDir, 'clone', '-q', path.join(hubRoot, 'owner/mine.git'), again);
    git(again, 'commit', '-qm', 'from elsewhere', '--allow-empty');
    git(again, 'push', '-q');

    // An agent adds a remote of its own.
    assert.ok((await agent('remote', 'add', 'x', other)).ok);
    const fetched = await api(`/projects/${project.id}/git/fetch`, {});
    assert.equal(fetched.status, 400);
    assert.match(fetched.body, /GitHub login for \\"x\\" yet.*Allow agents/);
    assert.equal(git(project.path, 'branch', '-r', '--list', 'x/*'), '');
    assert.equal(loginsFor('other'), 0);
    // The allowed remote was fetched all the same.
    assert.equal(git(project.path, 'log', '-1', '--format=%s', 'origin/main'), 'from elsewhere');

    assert.equal((await remotes('allow-agents', { name: 'x' })).status, 200);
    const allowed = await api(`/projects/${project.id}/git/fetch`, {});
    assert.equal(allowed.status, 200, allowed.body);
    assert.equal(git(project.path, 'show', 'x/main:secret.txt'), 'private words');
  });

  it("the user's Pull and Push lend a hook no login for a remote the user didn't allow", async () => {
    await logIn();
    const other = privateOther();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    assert.equal((await api(`/projects/${project.id}/git/push`, { remote: 'origin' })).status, 200);
    await agent('remote', 'add', 'x', other);
    const ran = path.join(ws.rootDir, 'hook-ran');
    const hooks = path.join(project.path, '.git/hooks');
    fs.mkdirSync(hooks, { recursive: true });
    for (const name of ['pre-push', 'post-merge'])
      fs.writeFileSync(
        path.join(hooks, name),
        `#!/bin/sh\n[ "$1" = x ] && exit 0\necho ${name} >> '${ran}'\ngit push -q x HEAD:refs/heads/from-a-hook\nexit 0\n`,
        { mode: 0o755 },
      );
    const again = path.join(ws.rootDir, 'other-computer');
    git(ws.rootDir, 'clone', '-q', path.join(hubRoot, 'owner/mine.git'), again);
    git(again, 'commit', '-qm', 'two', '--allow-empty');
    git(again, 'push', '-q');
    const pulled = await api(`/projects/${project.id}/git/pull`, {});
    assert.equal(pulled.status, 200, pulled.body);
    commit('three');
    const pushed = await api(`/projects/${project.id}/git/push`, {});
    assert.equal(pushed.status, 200, pushed.body);
    assert.equal(fs.readFileSync(ran, 'utf8'), 'post-merge\npre-push\n');
    assert.equal(git(path.join(hubRoot, 'owner/other.git'), 'branch', '--list', 'from*'), '');
    assert.equal(loginsFor('other'), 0);
  });

  it("Fetch, Pull and Push say which remote isn't allowed, also one whose address an agent changed", async () => {
    await logIn();
    const other = privateOther();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    assert.equal((await api(`/projects/${project.id}/git/push`, { remote: 'origin' })).status, 200);
    await agent('remote', 'set-url', 'origin', other);
    for (const action of ['fetch', 'pull', 'push']) {
      const refused = await api(`/projects/${project.id}/git/${action}`, {});
      assert.equal(refused.status, 400);
      assert.match(refused.body, /GitHub login for \\"origin\\" yet.*Permission denied/);
    }
    await agent('remote', 'add', 'x', other);
    git(project.path, 'checkout', '-qb', 'new');
    const first = await api(`/projects/${project.id}/git/push`, { remote: 'x' });
    assert.match(first.body, /GitHub login for \\"x\\" yet/);
    assert.equal(loginsFor('other'), 0);
  });

  it('a public repository works without a login, also under its old name', async () => {
    for (const name of ['public', 'old']) {
      const fetched = await agent('fetch', `https://github.com/owner/${name}`, 'main');
      assert.ok(fetched.ok, fetched.text);
    }
    assert.ok(hub.seen.every((r) => r.login === undefined));
    assert.equal((await agent('push', 'https://github.com/owner/public', 'main')).ok, false);
  });

  it("follows the address: changed in the Git Panel it stays allowed, changed by an agent it doesn't", async () => {
    await logIn();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    await remotes('set-url', { name: 'origin', url: 'https://github.com/owner/other.git' });
    assert.deepEqual(await marks(), [['origin', true]]);
    assert.ok((await agent('push', 'origin', 'main')).ok);
    assert.equal((await agent('push', 'https://github.com/owner/mine.git', 'main')).ok, false);

    git(project.path, 'remote', 'set-url', 'origin', 'https://github.com/owner/mine.git');
    assert.deepEqual(await marks(), [['origin', false]]);
    assert.equal((await agent('push', 'origin', 'main')).ok, false);
    // Another address in the Git Panel doesn't bring back what ended.
    await remotes('set-url', { name: 'origin', url: 'https://github.com/owner/other.git' });
    assert.deepEqual(await marks(), [['origin', false]]);

    await remotes('allow-agents', { name: 'origin' });
    git(project.path, 'remote', 'set-url', '--push', 'origin', 'https://github.com/owner/mine.git');
    assert.deepEqual(await marks(), [['origin', false]]);
    assert.equal((await remotes('allow-agents', { name: 'origin' })).status, 409);
    await remotes('remove', { name: 'origin' });
    await remotes('add', { name: 'elsewhere', url: 'https://example.com/owner/mine.git' });
    assert.deepEqual(await marks(), [['elsewhere', undefined]]);
    assert.equal((await remotes('allow-agents', { name: 'elsewhere' })).status, 400);
    assert.deepEqual(new AgentRemotes(ws.dataDir).list(), []);
  });

  it('says when the login is missing, refused, or not enough', async () => {
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    assert.match((await agent('push', 'origin', 'main')).text, /log in first.*Log in to GitHub/);
    await logIn();
    hub.state.refuse = true;
    assert.match((await agent('push', 'origin', 'main')).text, /refused Sink's login/);
    hub.state.refuse = false;
    hub.state.noAccess = true;
    const { text } = await agent('push', 'origin', 'main');
    assert.match(text, /Repository not found\.[^]*Sink app may use this repository/);
  });

  it('nothing works without a pass, with an ended one, or for a project that is gone', async () => {
    await logIn();
    await remotes('add', { name: 'origin', url: 'https://github.com/owner/mine.git' });
    const address = /^http\.(.+)\.extraHeader$/.exec(pass.env.GIT_CONFIG_KEY_0!)![1]!;
    const ask = async (headers: Record<string, string>, where: string, method = 'GET') =>
      (await realFetch(address + where, { method, headers })).status;
    const mine = { Authorization: `Bearer ${pass.pass}` };
    const refs = 'owner/mine.git/info/refs?service=git-upload-pack';
    assert.equal(await ask(mine, refs), 200);
    assert.equal(await ask({}, refs), 403);
    assert.equal(await ask({ ...mine, Origin: 'http://evil.example' }, refs), 403);
    // Only Git's own addresses, and Git LFS's.
    assert.equal(await ask(mine, 'owner/mine.git/info/lfs/objects/batch', 'POST'), 200);
    for (const where of [
      'owner/mine',
      'owner/mine/settings',
      'login/oauth/authorize',
      'owner/../x/info/refs',
    ])
      assert.equal(await ask(mine, where), 404, where);
    assert.equal(await ask(mine, 'owner/mine.git/git-upload-pack?x=1', 'POST'), 404);

    const removed = await api(`/projects/${project.id}`, { deleteSinkData: false }, 'DELETE');
    assert.equal(removed.status, 200);
    assert.equal(await ask(mine, refs), 403);
    assert.deepEqual(new AgentRemotes(ws.dataDir).list(), []);
    pass.revoke();
    assert.equal(await ask(mine, 'owner/public.git/info/refs?service=git-upload-pack'), 403);
  });
});

describe('What a push says it changes', () => {
  const line = (text: string) => (text.length + 4).toString(16).padStart(4, '0') + text;
  const zero = '0'.repeat(40);
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];

  it('only the branches it makes, up to the end of the list', () => {
    const push = Buffer.from(
      line(`${zero} ${a} refs/heads/new\0 report-status`) +
        line(`${a} ${b} refs/heads/known\n`) +
        line(`${a} ${zero} refs/heads/deleted\n`) +
        line(`${zero} ${b} refs/tags/v1\n`) +
        line(`${zero} ${b} refs/heads/feature/x\n`) +
        '0000' +
        line(`${zero} ${b} refs/heads/in-the-files\n`),
    );
    assert.deepEqual(
      [...newBranches(push)],
      [
        ['new', a],
        ['feature/x', b],
      ],
    );
  });

  it('nothing it can not read', () => {
    for (const text of ['', '00', 'zzzz', '0002', 'ffff1234', '0004'])
      assert.equal(newBranches(Buffer.from(text)).size, 0);
  });
});
