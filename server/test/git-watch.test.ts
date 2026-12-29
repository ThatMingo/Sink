import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { runGit } from '../src/git.js';
import { GitWatchManager } from '../src/git-watch.js';
import { createTestWorkspace } from './test-helpers.js';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Git shows what an agent or the Terminal changes by itself (GIT.md, Basics; owner's finding 3, 2026-12-27).
describe('Watching a repository', () => {
  let ws: ReturnType<typeof createTestWorkspace>;
  let repo: string;
  let project: string;
  let told: number;
  let watch: GitWatchManager;

  const git = async (cwd: string, ...args: string[]) => {
    const res = await runGit(cwd, args);
    assert.ok(res.ok, res.stderr);
  };
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  /** True when `change` is told; it waits until earlier changes were told. */
  const tells = async (change: () => unknown, waitMs = 3000) => {
    await pause(500);
    told = 0;
    await change();
    for (let waited = 0; waited < waitMs && !told; waited += 50) await pause(50);
    return told > 0;
  };

  const start = async (folder: string) => {
    watch = new GitWatchManager({
      resolveProjectPath: () => folder,
      onGitChanged: () => {
        told += 1;
      },
    });
    watch.setClientWatch('screen', 'project');
    // The watch starts a moment after it's asked.
    for (let n = 0; !told; n += 1) {
      assert.ok(n < 40, 'the watch never started');
      write(path.join(folder, 'start.txt'), String(n));
      await pause(300);
    }
  };

  beforeEach(async () => {
    ws = createTestWorkspace();
    repo = path.join(ws.projectsDir, 'watched');
    project = path.join(repo, 'packages', 'app');
    told = 0;
    write(path.join(repo, '.gitignore'), 'node_modules/\n');
    write(path.join(project, 'src', 'deep', 'a.txt'), 'one\n');
    write(path.join(repo, 'node_modules', 'x', 'index.js'), '1\n');
    await git(ws.projectsDir, 'init', '-q', '-b', 'main', repo);
    await git(repo, 'config', 'user.name', 'Test');
    await git(repo, 'config', 'user.email', 'test@example.com');
    await git(repo, 'add', '-A');
    await git(repo, 'commit', '-qm', 'first');
  });
  afterEach(() => {
    watch.closeAll();
    ws.cleanup();
  });

  it('tells changes in every folder, also above the project, and not in ignored ones', async () => {
    await start(project);
    const deep = path.join(project, 'src', 'deep', 'a.txt');
    assert.ok(await tells(() => write(deep, 'two\n')), 'a file two folders down');
    assert.ok(await tells(() => write(path.join(project, 'new', 'b.txt'), 'b')), 'a new folder');
    assert.ok(await tells(() => write(path.join(repo, 'docs', 'c.txt'), 'c')), 'above the project');
    assert.equal(
      await tells(() => write(path.join(repo, 'node_modules', 'x', 'index.js'), '2\n'), 900),
      false,
      'a file Git ignores',
    );
    // While changes never stop, they are told all the same.
    await pause(500);
    told = 0;
    for (let n = 0; n < 30; n += 1) {
      write(deep, `busy ${n}\n`);
      await pause(100);
    }
    assert.ok(told >= 1, 'told while a build keeps writing');
  });

  it('tells commits, branches in folders and what a fetch brought, in a worktree too', async () => {
    const tree = path.join(ws.projectsDir, 'tree');
    await git(repo, 'worktree', 'add', '-q', '-b', 'feature/one', tree);
    await start(tree);
    await git(tree, 'add', '-A');
    assert.ok(await tells(() => git(tree, 'commit', '-qm', 'second')), 'a commit');
    assert.ok(await tells(() => git(repo, 'branch', 'feature/two')), 'a branch with a folder');
    assert.ok(
      await tells(() => git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD')),
      'a remote branch',
    );
    // Looking changes nothing, so it must not tell a change (Sink would look again and again).
    assert.equal(await tells(() => git(tree, 'status'), 900), false, 'git status');
  });
});
