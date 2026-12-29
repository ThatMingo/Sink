import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { setCommitter } from '../src/agents/committer.js';
import { buildAllowlistedHarnessEnv, buildTerminalEnv } from '../src/agents/env.js';
import { commitGitChanges, gitErrorMessage, stageGitFiles } from '../src/git-panel.js';
import { withEnv } from './fake-harnesses.js';
import { createTestWorkspace, type TestWorkspace } from './test-helpers.js';

// The big test (docs/WORK/BIG-TEST-PLAN.md, part F5, 2026-12-26): with a GitHub login, an agent's first `git commit`
// still failed, as Git knew no name.

const WHO = { name: 'Ada "Countess"\n\\ L', email: '7+ada@users.noreply.github.com' };
const NAME = 'Ada "Countess" \\ L';

/** A project with one new file, and a home folder without any Git settings. */
async function withProject(run: (ws: TestWorkspace, dir: string, home: string) => Promise<void>) {
  const ws = createTestWorkspace();
  const home = path.join(ws.rootDir, 'home');
  fs.mkdirSync(home);
  try {
    const { path: dir } = await ws.store.createNewProject('committer');
    execFileSync('git', ['init', '-q'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
    await withEnv({ HOME: home, XDG_CONFIG_HOME: home }, () => run(ws, dir, home));
  } finally {
    ws.cleanup();
  }
}
const git = (dir: string, env: NodeJS.ProcessEnv, ...args: string[]) =>
  execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim();
const author = (dir: string) => git(dir, process.env, 'log', '-1', '--format=%an <%ae>');

describe('Whose commits the agents’ box makes', () => {
  afterEach(() => setCommitter('', null));

  it('uses the GitHub account in the Git Panel, a harness and the Terminal', () =>
    withProject(async (ws, dir) => {
      await setCommitter(ws.dataDir, WHO);
      await stageGitFiles(dir, 'all');
      await commitGitChanges(dir, 'from the panel');
      assert.equal(author(dir), `${NAME} <${WHO.email}>`);
      for (const env of [buildAllowlistedHarnessEnv(), buildTerminalEnv()]) {
        git(dir, env, 'commit', '-q', '--allow-empty', '-m', 'x');
        assert.equal(author(dir), `${NAME} <${WHO.email}>`);
      }
    }));

  it('gives way to a name the user or an agent set, and writes in no settings file', () =>
    withProject(async (ws, dir, home) => {
      await setCommitter(ws.dataDir, WHO);
      const env = buildTerminalEnv();
      const inProject = fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8');
      git(dir, env, 'commit', '-q', '--allow-empty', '-m', 'x');
      assert.deepEqual(fs.readdirSync(home), []);
      assert.equal(fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8'), inProject);

      git(dir, env, 'config', '--global', 'user.name', 'Owner');
      git(dir, env, 'commit', '-q', '--allow-empty', '-m', 'x');
      assert.equal(author(dir), `Owner <${WHO.email}>`);
      git(dir, env, 'config', 'user.email', 'agent@example.com');
      git(dir, env, 'commit', '-q', '--allow-empty', '-m', 'x');
      assert.equal(author(dir), 'Owner <agent@example.com>');
    }));

  it('keeps the settings of the whole machine', () =>
    withProject(async (ws) => {
      await setCommitter(ws.dataDir, WHO);
      const file = buildTerminalEnv().GIT_CONFIG_SYSTEM!;
      const machine = execFileSync('git', ['var', 'GIT_CONFIG_SYSTEM'], { encoding: 'utf8' });
      const taken = ['config', '--file', file, 'include.path'];
      assert.equal(execFileSync('git', taken, { encoding: 'utf8' }), machine);
      await setCommitter(ws.dataDir, null);
      assert.equal(buildTerminalEnv().GIT_CONFIG_SYSTEM, undefined);
    }));

  it('says where to set a name when there is none', () => {
    const words =
      'Author identity unknown\n\n*** Please tell me who you are.\n\nRun\n\n  git config …';
    assert.match(gitErrorMessage(words, ''), /Log in to GitHub in Settings → General/);
    assert.equal(gitErrorMessage('fatal: other', ''), 'fatal: other');
  });
});
