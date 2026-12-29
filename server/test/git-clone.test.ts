import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { cloneRepository, explainCloneFailure, type CloneRequest } from '../src/git-clone.js';
import { getGitStatus } from '../src/git-panel.js';
import { createTestWorkspace, waitFor, type TestWorkspace } from './test-helpers.js';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd }).toString();

describe('Clone a repository', () => {
  let ws: TestWorkspace;
  let server: http.Server;
  let base: string;
  /** The server answers only once this is settled; a promise that never is, is a connection that hangs. */
  let gate: Promise<void>;
  let asked: number;

  beforeEach(async () => {
    ws = createTestWorkspace();
    gate = Promise.resolve();
    asked = 0;
    const source = path.join(ws.rootDir, 'source');
    fs.mkdirSync(source);
    git(source, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(source, 'README.md'), 'hello\n');
    git(source, 'add', '.');
    git(source, 'commit', '-qm', 'first');
    // Git's plain way over the web: a bare repository's files, served as they are.
    const served = path.join(ws.rootDir, 'served');
    git(ws.rootDir, 'clone', '-q', '--bare', source, path.join(served, 'user', 'demo.git'));
    git(path.join(served, 'user', 'demo.git'), 'update-server-info');
    server = http.createServer(async (req, res) => {
      asked += 1;
      await gate;
      const file = path.join(served, new URL(req.url!, 'http://x').pathname);
      if (fs.existsSync(file) && fs.statSync(file).isFile()) res.end(fs.readFileSync(file));
      else res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    server.closeAllConnections();
    server.close();
    fs.rmSync(ws.rootDir, { recursive: true, force: true });
  });

  const clone = (over: Partial<CloneRequest> = {}) =>
    cloneRepository(ws.store, {
      url: `${base}/user/demo.git`,
      name: 'demo',
      githubToken: () => Promise.reject(new Error('not a GitHub address')),
      signal: new AbortController().signal,
      onProgress: () => undefined,
      ...over,
    });
  const inProjects = () => fs.readdirSync(ws.projectsDir).sort();

  it('makes a project with the files, linked to the address it came from', async () => {
    const before = inProjects();
    const project = await clone();
    assert.equal(project.name, 'demo');
    assert.equal(fs.readFileSync(path.join(project.path, 'README.md'), 'utf8'), 'hello\n');
    assert.deepEqual(inProjects(), [...before, 'demo'].sort());
    assert.equal(ws.store.listProjects()[0]!.id, project.id);
    const status = await getGitStatus(project.path);
    assert.equal(status.upstream, 'origin/main');
    assert.equal(status.remotes[0]!.fetchUrl, `${base}/user/demo.git`);
    // Sink's settings for this one run don't stay in the repository.
    assert.doesNotMatch(
      fs.readFileSync(path.join(project.path, '.git', 'config'), 'utf8'),
      /lowSpeed|hooksPath|insteadOf/i,
    );
  });

  it('leaves a folder that is already there alone', async () => {
    const mine = path.join(ws.projectsDir, 'demo');
    fs.mkdirSync(mine);
    fs.writeFileSync(path.join(mine, 'mine.txt'), 'mine');
    const before = inProjects();
    await assert.rejects(clone(), /already exists/);
    assert.equal(asked, 0);

    // One that appears while Git works.
    fs.renameSync(mine, path.join(ws.rootDir, 'aside'));
    let answer!: () => void;
    gate = new Promise((resolve) => (answer = resolve));
    const late = clone();
    await waitFor(() => asked > 0, 'Git to ask for the repository');
    fs.renameSync(path.join(ws.rootDir, 'aside'), mine);
    answer();
    await assert.rejects(late, /already exists/);
    assert.equal(fs.readFileSync(path.join(mine, 'mine.txt'), 'utf8'), 'mine');
    assert.deepEqual(inProjects(), before);
  });

  it('a clone that fails says why and leaves nothing behind', async () => {
    const before = inProjects();
    await assert.rejects(clone({ url: `${base}/user/nothing.git` }), /not found/);
    assert.deepEqual(inProjects(), before);
    assert.equal(ws.store.listProjects().length, 0);
  });

  it('Cancel stops Git and leaves nothing behind', async () => {
    const before = inProjects();
    gate = new Promise(() => undefined);
    const stop = new AbortController();
    const cloning = clone({ signal: stop.signal });
    await waitFor(() => asked > 0, 'Git to ask for the repository');
    stop.abort();
    await assert.rejects(cloning, /cancelled/);
    assert.deepEqual(inProjects(), before);
  });

  it('refuses what is no address of another computer, a key in the address, and names that leave the folder', async () => {
    for (const url of ['', '/etc', '../demo', 'file:///etc', 'ext::sh -c id', '--upload-pack=id'])
      await assert.rejects(clone({ url }), /Enter the address/, url);
    await assert.rejects(clone({ url: 'https://me:secret@example.com/a/b.git' }), /password/);
    for (const name of ['', '..', '.git', 'a/b', 'a\\b'])
      await assert.rejects(clone({ name }), /simple folder name/, name);
    assert.equal(asked, 0);
  });

  it('says what to do about a GitHub repository it may not see, never Sink’s short-lived address', () => {
    const url = 'https://github.com/user/private.git';
    const door = 'http://core:41234/' + 'a'.repeat(32) + '/0/';
    const refused = explainCloneFailure(
      `Cloning into 'x'...\nremote: Repository not found.\nfatal: repository '${door}' not found\n`,
      url,
      true,
      true,
    );
    assert.match(refused, /repository 'https:\/\/github\.com\/user\/private\.git' not found/);
    assert.match(refused, /your Sink app may use this repository/);
    assert.doesNotMatch(refused, /core:|aaaa/);
    assert.doesNotMatch(
      explainCloneFailure(
        "fatal: could not read Username for 'http://core:41234'",
        url,
        true,
        true,
      ),
      /core/,
    );
    assert.match(
      explainCloneFailure(
        "fatal: could not read Username for 'https://github.com'",
        url,
        true,
        false,
      ),
      /log in to GitHub in Settings/,
    );
    const other = "fatal: repository 'https://example.com/a.git/' not found";
    assert.equal(explainCloneFailure(other, 'https://example.com/a.git', false, false), other);
  });
});
