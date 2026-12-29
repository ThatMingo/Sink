import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GitHubAppFile, GitHubService, githubRepository } from '../src/github.js';
import { githubGitRemotes, withGitHubTransport } from '../src/github-git.js';

test('GitHub sign-in is user-bound, single-use, and stored without a plaintext token', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sink-github-test-'));
  const config = {
    clientId: 'test-client',
    clientSecret: 'test-secret',
    callbackUrl: 'http://localhost:3001/api/github/callback',
  };
  const expectedRequests = new Map([
    ['https://github.com/login/oauth/access_token', { access_token: 'fixture-token' }],
    ['https://api.github.com/user', { login: 'example-user' }],
    [
      'https://api.github.com/user/repos',
      { clone_url: 'https://github.com/example-user/new-repo.git' },
    ],
  ]);
  let verifier: string | null = null;
  let repoBody: unknown;
  const request: typeof fetch = async (input, init) => {
    const url = input.toString();
    assert.ok(expectedRequests.has(url), url);
    if (url.endsWith('access_token'))
      verifier = (init?.body as URLSearchParams).get('code_verifier');
    if (url.endsWith('/user/repos')) {
      assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer fixture-token');
      repoBody = JSON.parse(init?.body as string);
    }
    return Response.json(expectedRequests.get(url));
  };

  try {
    const service = new GitHubService(root, config, request);
    assert.deepEqual(await service.status('one'), {
      configured: true,
      account: null,
      app: 'server',
    });
    const authorization = new URL(service.start('one'));
    assert.equal(authorization.hostname, 'github.com');
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');

    const state = authorization.searchParams.get('state')!;
    await assert.rejects(service.complete('two', state, 'code'), /belongs to another/);
    await service.complete('one', state, 'code');
    assert.ok(verifier);
    await assert.rejects(service.complete('one', state, 'code'), /expired/);
    assert.equal(await service.tokenForGit('two'), null);

    const files = await fs.readdir(root);
    assert.equal(files.length, 1);
    const bytes = await fs.readFile(path.join(root, files[0]));
    assert.equal(bytes.includes('fixture-token'), false);

    const restarted = new GitHubService(root, config, request);
    assert.equal((await restarted.status('one')).account, 'example-user');
    assert.equal(
      await restarted.createRepository('one', 'new-repo', true),
      'https://github.com/example-user/new-repo.git',
    );
    assert.deepEqual(repoBody, { name: 'new-repo', private: true, auto_init: false });
    await restarted.remove('one');
    assert.equal((await restarted.status('one')).account, null);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

/** GitHub's side for the tests below. `beforeToken` runs while Sink waits for a login or its renewal. */
function gitHubSide(root: string) {
  const side = {
    tokens: 0,
    expiresIn: undefined as number | undefined,
    beforeToken: async () => undefined as void,
    reports: [] as string[],
    profile: {} as { id?: number; name?: string | null },
    service: (server: ConstructorParameters<typeof GitHubService>[1] = null) =>
      new GitHubService(
        path.join(root, 'github-logins'),
        server,
        async (input) => {
          if (input.toString().endsWith('/user'))
            return Response.json({ login: 'example-user', ...side.profile });
          await side.beforeToken();
          side.tokens += 1;
          return Response.json({
            access_token: 'fixture-token-' + side.tokens,
            refresh_token: 'fixture-refresh',
            expires_in: side.expiresIn,
          });
        },
        new GitHubAppFile(root, (message) => side.reports.push(message)),
      ),
    logIn: async (service: GitHubService, user: string) => {
      const state = new URL(service.start(user)).searchParams.get('state')!;
      await service.complete(user, state, 'code');
    },
  };
  return side;
}

const savedApp = (name: string) => ({
  clientId: 'id-' + name,
  clientSecret: 'secret-' + name,
  callbackUrl: 'http://192.0.2.7:3088/api/github/callback',
  slug: 'sink-' + name,
});

test('Sink keeps a GitHub App itself: used at once, after a restart, and gone with its logins', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sink-github-app-'));
  try {
    const side = gitHubSide(root);
    const service = side.service();
    const nothing = { configured: false, account: null, app: null };
    assert.deepEqual(await service.status('one'), nothing);
    assert.throws(() => service.start('one'), /Set up/);

    await service.saveApp(savedApp('first'));
    assert.equal(new URL(service.start('one')).searchParams.get('client_id'), 'id-first');
    await side.logIn(service, 'one');
    const file = path.join(root, 'github-app.json');
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    const connected = {
      configured: true,
      account: 'example-user',
      app: 'saved',
      appSlug: 'sink-first',
    };
    assert.deepEqual(await side.service().status('one'), connected);

    // The server's own settings win, and the saved App can't be changed under them.
    const fromServer = side.service({ ...savedApp('server') });
    assert.equal((await fromServer.status('one')).app, 'server');
    assert.equal(new URL(fromServer.start('one')).searchParams.get('client_id'), 'id-server');
    await assert.rejects(fromServer.saveApp(savedApp('second')), /server's settings/);
    await assert.rejects(fromServer.removeApp(), /server's settings/);
    assert.deepEqual(await side.service().status('one'), connected);

    await service.removeApp();
    assert.deepEqual(await service.status('one'), nothing);
    assert.deepEqual(await side.service().status('one'), nothing);
    assert.deepEqual(await fs.readdir(root), []);
    assert.deepEqual(side.reports, []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('A GitHub App that is not whole is neither kept nor used, and its secret is never reported', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sink-github-app-'));
  try {
    const side = gitHubSide(root);
    const service = side.service();
    for (const wrong of [
      { clientSecret: ' ' },
      { slug: '../other' },
      { callbackUrl: 'http://192.0.2.7:3088/elsewhere' },
      { callbackUrl: 'http://name:pass@192.0.2.7/api/github/callback' },
    ])
      await assert.rejects(service.saveApp({ ...savedApp('a'), ...wrong }), /complete App/);
    assert.deepEqual(await fs.readdir(root), []);

    for (const text of ['{"clientSecret":"secret-x"', 'null', '{"clientSecret":"secret-x"}']) {
      await fs.writeFile(path.join(root, 'github-app.json'), text);
      assert.equal((await side.service().status('one')).app, null);
    }
    assert.equal(side.reports.length, 3);
    assert.ok(
      side.reports.every((message) => /damaged/.test(message) && !/secret-x/.test(message)),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('Commits are from the one GitHub login there is, with the address GitHub gives for it', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sink-github-app-'));
  try {
    const side = gitHubSide(root);
    const service = side.service();
    let told = 0;
    service.onLogins = () => (told += 1);
    const users = ['one', 'two'];
    assert.equal(await service.committer(users), null, 'no App');
    await service.saveApp(savedApp('first'));
    assert.equal(await service.committer(users), null, 'no login');

    // A login from before Sink kept the account's number: asked once, then kept.
    await side.logIn(service, 'one');
    assert.equal(await service.committer(users), null, 'GitHub named no number');
    const email = '42+example-user@users.noreply.github.com';
    side.profile = { id: 42, name: null };
    assert.deepEqual(await service.committer(users), { name: 'example-user', email });
    side.profile = {};
    assert.deepEqual(await side.service().committer(users), { name: 'example-user', email });

    // It stays through a renewal, and the name on the profile is used when there is one.
    side.profile = { id: 42, name: ' Example User ' };
    side.expiresIn = 1;
    await side.logIn(service, 'one');
    await service.tokenForGit('one');
    side.profile = {};
    assert.deepEqual(await service.committer(users), { name: 'Example User', email });

    // Two people's logins: nobody's commits get the other's name.
    side.profile = { id: 43 };
    await side.logIn(service, 'two');
    assert.equal(await service.committer(users), null);
    await service.remove('two');
    assert.deepEqual(await service.committer(users), { name: 'Example User', email });
    assert.equal(told, 5, 'told of the App, three logins and one logout');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('A login or renewal still under way never outlives the GitHub App it began with', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'sink-github-app-'));
  try {
    const side = gitHubSide(root);
    const service = side.service();
    await service.saveApp(savedApp('first'));
    side.beforeToken = () => service.saveApp(savedApp('second'));
    await assert.rejects(side.logIn(service, 'one'), /App changed/);
    assert.equal((await service.status('one')).account, null);

    // Already run out, so the next use renews it.
    side.beforeToken = async () => undefined;
    side.expiresIn = 1;
    await side.logIn(service, 'one');
    side.beforeToken = () => service.removeApp();
    await assert.rejects(service.tokenForGit('one'), /App changed/);
    assert.deepEqual(await fs.readdir(root), []);

    // A login begun with the first App can't be finished with the second.
    side.beforeToken = async () => undefined;
    await service.saveApp(savedApp('third'));
    const state = new URL(service.start('one')).searchParams.get('state')!;
    await service.saveApp(savedApp('fourth'));
    await assert.rejects(service.complete('one', state, 'code'), /expired/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('GitHub credential transport grants only the declared remotes and never puts the token in Git configuration', async () => {
  assert.equal(githubRepository('git@github.com:Owner/Some-Repo.git'), 'owner/some-repo');
  assert.equal(githubRepository('https://github.com.evil.example/owner/repo'), null);
  assert.equal(githubRepository('https://secret@github.com/owner/repo'), null);
  const remote = 'git@github.com:Owner/Some-Repo.git';
  const remotes = githubGitRemotes([remote, remote, 'https://other.example/owner/repo']);
  assert.equal(remotes.length, 1);
  await withGitHubTransport(remotes, 'fixture-credential', async (env) => {
    assert.equal(env.GIT_CONFIG_COUNT, '1');
    assert.equal(env.GIT_CONFIG_VALUE_0, remote);
    assert.equal(JSON.stringify(env).includes('fixture-credential'), false);
    const rewrite = env.GIT_CONFIG_KEY_0.slice(4, -'.insteadOf'.length);
    assert.equal(
      (await fetch(new URL('../1/info/refs?service=git-upload-pack', rewrite))).status,
      404,
    );
    assert.equal(
      (await fetch(new URL('another-repo/info/refs?service=git-upload-pack', rewrite))).status,
      404,
    );
  });
});
