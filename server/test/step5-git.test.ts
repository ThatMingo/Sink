import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  abortGitOperation,
  addGitRemote,
  applyGitStash,
  commitGitChanges,
  createGitBranch,
  discardGitFile,
  dropGitStash,
  getGitCommitFiles,
  getGitCommitFileView,
  getGitHistory,
  getGitStatus,
  hasEmbeddedCredentials,
  initGitRepository,
  mergeGitBranch,
  removeGitRemote,
  sanitizeRemoteUrl,
  saveGitStash,
  setGitRemoteUrl,
  stageGitFiles,
  stageResolvedFile,
  switchGitBranch,
  unstageGitFiles,
} from '../src/git-panel.js';
import { GitWatchManager } from '../src/git-watch.js';
import {
  createGitWorktree,
  deleteGitWorktree,
  mergeGitWorktree,
  WorktreeMetadataStore,
} from '../src/git-worktrees.js';
import { runGit } from '../src/git.js';
import { StoreError } from '../src/store.js';
import { createTestWorkspace } from './test-helpers.js';

async function configureGitAuthor(dir: string): Promise<void> {
  await runGit(dir, ['config', 'user.name', 'Test User']);
  await runGit(dir, ['config', 'user.email', 'test@example.com']);
}

describe('Step 5: Git server', () => {
  it('rejects embedded credentials in remote URLs and sanitizes externally added ones', () => {
    assert.equal(hasEmbeddedCredentials('https://user:secret@github.com/org/repo.git'), true);
    assert.equal(
      hasEmbeddedCredentials('https://ghp_1234567890abcdef@github.com/org/repo.git'),
      true,
    );
    assert.equal(hasEmbeddedCredentials('https://github.com/org/repo.git?token=abc'), true);
    assert.equal(hasEmbeddedCredentials('ssh://git:pass@example.com/repo.git'), true);

    assert.equal(hasEmbeddedCredentials('https://github.com/org/repo.git'), false);
    assert.equal(hasEmbeddedCredentials('git@github.com:org/repo.git'), false);
    assert.equal(hasEmbeddedCredentials('ssh://git@github.com/org/repo.git'), false);

    assert.equal(
      sanitizeRemoteUrl('https://user:secret@github.com/org/repo.git'),
      'https://github.com/org/repo.git',
    );
    assert.equal(
      sanitizeRemoteUrl('https://github.com/org/repo.git?token=abc&keep=1'),
      'https://github.com/org/repo.git?keep=1',
    );
    assert.equal(sanitizeRemoteUrl('git@github.com:org/repo.git'), 'git@github.com:org/repo.git');
  });

  it('handles init, status, stage, unstage, commit, discard, history, and subfolder repos', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'git-demo');
    const subDir = path.join(projectDir, 'packages', 'app');
    fs.mkdirSync(subDir, { recursive: true });
    try {
      const noRepo = await getGitStatus(projectDir);
      assert.equal(noRepo.isRepo, false);

      await initGitRepository(projectDir);
      await configureGitAuthor(projectDir);

      fs.writeFileSync(path.join(subDir, 'index.ts'), 'export const a = 1;\n', 'utf8');
      const st1 = await getGitStatus(projectDir);
      assert.equal(st1.isRepo, true);
      assert.equal(st1.unstaged.length, 1);
      assert.equal(st1.unstaged[0].mark, 'U');
      assert.equal(st1.changedCount, 1);

      // Repo starting in parent folder works from subfolder too (GIT.md line 9)
      const subStatus = await getGitStatus(subDir);
      assert.equal(subStatus.isRepo, true);
      assert.equal(subStatus.unstaged[0].path, 'index.ts');
      assert.equal(subStatus.unstaged[0].inProject, true);

      await stageGitFiles(projectDir, ['packages/app/index.ts']);
      let st2 = await getGitStatus(projectDir);
      assert.equal(st2.staged.length, 1);
      assert.equal(st2.staged[0].mark, 'A');
      assert.equal(st2.unstaged.length, 0);

      await unstageGitFiles(projectDir, ['packages/app/index.ts']);
      st2 = await getGitStatus(projectDir);
      assert.equal(st2.staged.length, 0);
      assert.equal(st2.unstaged.length, 1);

      await stageGitFiles(projectDir, 'all');
      await commitGitChanges(projectDir, 'Initial commit');

      // Modify and discard
      fs.writeFileSync(path.join(subDir, 'index.ts'), 'export const a = 2;\n', 'utf8');
      const st3 = await getGitStatus(projectDir);
      assert.equal(st3.unstaged[0].mark, 'M');
      await discardGitFile(projectDir, 'packages/app/index.ts', false);
      assert.equal(fs.readFileSync(path.join(subDir, 'index.ts'), 'utf8'), 'export const a = 1;\n');

      // Untracked discard deletes file
      fs.writeFileSync(path.join(projectDir, 'temp.txt'), 'bye', 'utf8');
      await discardGitFile(projectDir, 'temp.txt', true);
      assert.equal(fs.existsSync(path.join(projectDir, 'temp.txt')), false);

      // History + read-only commit file view
      const commits = await getGitHistory(projectDir);
      assert.equal(commits.length, 1);
      assert.equal(commits[0].subject, 'Initial commit');
      const files = await getGitCommitFiles(projectDir, commits[0].hash);
      assert.equal(files.length, 1);
      assert.equal(files[0].repoPath, 'packages/app/index.ts');
      const view = await getGitCommitFileView(projectDir, commits[0].hash, 'packages/app/index.ts');
      assert.equal(view.binary, false);
      assert.equal(view.content, 'export const a = 1;\n');
    } finally {
      ws.cleanup();
    }
  });

  it('handles branches, stashes, remotes, merge conflicts (text & binary), and abort', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'git-merge');
    fs.mkdirSync(projectDir, { recursive: true });
    try {
      await initGitRepository(projectDir);
      await configureGitAuthor(projectDir);
      fs.writeFileSync(path.join(projectDir, 'note.txt'), 'base\n', 'utf8');
      fs.writeFileSync(path.join(projectDir, 'img.bin'), Buffer.from([0x00, 0x01, 0x02]));
      await stageGitFiles(projectDir, 'all');
      await commitGitChanges(projectDir, 'base');

      const mainBranch = (await getGitStatus(projectDir)).branch!;

      // Remotes: add, duplicate rejected, credential rejected, sanitized display of external remote
      await assert.rejects(() =>
        addGitRemote(projectDir, 'origin', 'https://u:p@example.com/r.git'),
      );
      await addGitRemote(projectDir, 'origin', 'https://example.com/r.git');
      await assert.rejects(() => addGitRemote(projectDir, 'origin', 'https://example.com/r2.git'));
      await setGitRemoteUrl(projectDir, 'origin', 'https://example.com/r2.git');

      // Externally added remote with credentials must be displayed sanitized
      await runGit(projectDir, ['remote', 'add', 'ext', 'https://tok:sec@example.com/ext.git']);
      let st = await getGitStatus(projectDir);
      const extRemote = st.remotes.find((r) => r.name === 'ext');
      assert.equal(extRemote?.url, 'https://example.com/ext.git');
      await removeGitRemote(projectDir, 'ext');

      // Stash save, apply, drop
      fs.writeFileSync(path.join(projectDir, 'note.txt'), 'wip\n', 'utf8');
      await saveGitStash(projectDir, 'my wip');
      st = await getGitStatus(projectDir);
      assert.equal(st.stashes.length, 1);
      assert.equal(st.unstaged.length, 0);
      await applyGitStash(projectDir, 'stash@{0}');
      assert.equal(fs.readFileSync(path.join(projectDir, 'note.txt'), 'utf8'), 'wip\n');
      await dropGitStash(projectDir, 'stash@{0}');
      await discardGitFile(projectDir, 'note.txt', false);

      // Branch + conflicting text & binary merge
      await createGitBranch(projectDir, 'feature');
      fs.writeFileSync(path.join(projectDir, 'note.txt'), 'from feature\n', 'utf8');
      fs.writeFileSync(path.join(projectDir, 'img.bin'), Buffer.from([0x00, 0x99, 0x88]));
      await stageGitFiles(projectDir, 'all');
      await commitGitChanges(projectDir, 'feature change');

      await switchGitBranch(projectDir, mainBranch);
      fs.writeFileSync(path.join(projectDir, 'note.txt'), 'from main\n', 'utf8');
      fs.writeFileSync(path.join(projectDir, 'img.bin'), Buffer.from([0x00, 0x11, 0x22]));
      await stageGitFiles(projectDir, 'all');
      await commitGitChanges(projectDir, 'main change');

      const mergeRes = await mergeGitBranch(projectDir, 'feature');
      assert.equal(mergeRes.conflicted, true);

      st = await getGitStatus(projectDir);
      assert.ok(st.merging);
      assert.equal(st.merging?.kind, 'merge');
      const textConflict = st.conflicts.find((c) => c.path === 'note.txt');
      const binConflict = st.conflicts.find((c) => c.path === 'img.bin');
      assert.equal(textConflict?.resolvableInEditor, true);
      assert.equal(binConflict?.resolvableInEditor, false);
      assert.ok(binConflict?.reason?.includes('Terminal Panel'));
      // The merge banner names the branch, from Git's merge message.
      assert.equal(st.merging?.label, 'Merging feature');

      // Abort restores clean state
      await abortGitOperation(projectDir);
      st = await getGitStatus(projectDir);
      assert.equal(st.merging, null);
      assert.equal(st.conflicts.length, 0);
    } finally {
      ws.cleanup();
    }
  });

  it('a file resolved in the Code Editor is staged where it is, also in a project inside a repository', async () => {
    const ws = createTestWorkspace();
    const repo = path.join(ws.projectsDir, 'big');
    const project = path.join(repo, 'app');
    const write = (file: string, text: string) => fs.writeFileSync(path.join(repo, file), text);
    try {
      fs.mkdirSync(project, { recursive: true });
      await initGitRepository(repo);
      await configureGitAuthor(repo);
      // The same names in the project and at the top of the repository.
      const files = ['a.txt', 'app/a.txt', 'app/n*.txt', 'app/notes.txt'];
      const commit = async (text: string) => {
        for (const f of files) write(f, text);
        await stageGitFiles(repo, 'all');
        await commitGitChanges(repo, text);
      };
      await commit('start\n');
      const main = (await getGitStatus(repo)).branch!;
      await runGit(repo, ['switch', '-c', 'side']);
      await commit('theirs\n');
      await runGit(repo, ['switch', main]);
      await commit('mine\n');
      await runGit(repo, ['merge', 'side']);
      const left = async () => (await getGitStatus(repo)).conflicts.map((c) => c.repoPath).sort();
      assert.deepEqual(await left(), files);

      write('app/a.txt', 'both\n');
      await stageResolvedFile(project, 'a.txt');
      assert.deepEqual(await left(), ['a.txt', 'app/n*.txt', 'app/notes.txt']);
      // A name is a name, never a pattern.
      write('app/n*.txt', 'both\n');
      await stageResolvedFile(project, 'n*.txt');
      assert.deepEqual(await left(), ['a.txt', 'app/notes.txt']);

      // A file that only has conflict marks in its text isn't in conflict: saving it stages nothing.
      write('app/new.txt', 'a text about conflicts\n');
      await stageResolvedFile(project, 'new.txt');
      const status = await getGitStatus(repo);
      assert.ok(status.unstaged.some((c) => c.repoPath === 'app/new.txt'));
      assert.ok(!status.staged.some((c) => c.repoPath === 'app/new.txt'));
    } finally {
      ws.cleanup();
    }
  });

  it('creates, lists, merges, and deletes worktrees cleanly and tracks watcher lifecycle', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'git-wt');
    fs.mkdirSync(projectDir, { recursive: true });
    const wtStore = new WorktreeMetadataStore(ws.dataDir);
    const watchEvents: string[] = [];
    const watchMgr = new GitWatchManager({
      resolveProjectPath: (pid) => (pid === 'p1' ? projectDir : null),
      onGitChanged: (pid) => watchEvents.push(pid),
    });

    try {
      await initGitRepository(projectDir);
      await configureGitAuthor(projectDir);
      fs.writeFileSync(path.join(projectDir, 'a.txt'), 'one\n', 'utf8');
      await stageGitFiles(projectDir, 'all');
      await commitGitChanges(projectDir, 'init');

      const rec = await createGitWorktree(projectDir, 'p1', 'wt-feat', wtStore);
      assert.ok(fs.existsSync(rec.path));

      // Make a commit inside the worktree
      fs.writeFileSync(path.join(rec.path, 'b.txt'), 'two\n', 'utf8');
      await runGit(rec.path, ['add', 'b.txt']);
      await runGit(rec.path, ['commit', '-m', 'add b']);

      const st = await getGitStatus(projectDir, {
        includeWorktrees: true,
        worktreeStore: wtStore,
      });
      const wtBranch = st.branches.find((b) => b.name === 'wt-feat');
      assert.ok(wtBranch?.worktreeName);
      const wtEntry = st.worktrees?.find((w) => w.branch === 'wt-feat');
      assert.equal(wtEntry?.madeBySink, true);
      assert.equal(wtEntry?.hasChanges, false);

      // Merge worktree back into base branch
      const mergeRes = await mergeGitWorktree(projectDir, rec.path, undefined, wtStore);
      assert.equal(mergeRes.conflicted, false);
      assert.equal(fs.existsSync(path.join(projectDir, 'b.txt')), true);

      // Delete merged worktree also deletes its branch (`GIT.md` line 139)
      // Not while an agent works in the repository, wherever it works in it: the main folder, a worktree, a subfolder.
      const elsewhere = path.join(ws.projectsDir, 'another');
      fs.mkdirSync(path.join(projectDir, 'sub'));
      fs.mkdirSync(elsewhere);
      const seen = async (at: string[]) =>
        (
          await getGitStatus(projectDir, {
            includeWorktrees: true,
            worktreeStore: wtStore,
            foldersAtWork: at,
          })
        ).worktrees?.find((w) => w.branch === 'wt-feat')?.hasActiveWork;
      for (const at of [projectDir, rec.path, path.join(projectDir, 'sub')]) {
        await assert.rejects(
          deleteGitWorktree(projectDir, rec.path, wtStore, () => [elsewhere, at]),
          (err: unknown) => err instanceof StoreError && err.statusCode === 409,
        );
        assert.equal(await seen([at]), true);
      }
      assert.equal(fs.existsSync(rec.path), true);
      assert.equal(await seen([elsewhere]), false);

      const delRes = await deleteGitWorktree(projectDir, rec.path, wtStore, () => [elsewhere]);
      assert.equal(delRes.branchDeleted, true);
      assert.equal(fs.existsSync(rec.path), false);

      // Watcher lifecycle: a new branch is told (the watch starts a moment after it's asked, so branches are made
      // until one is).
      watchMgr.setClientWatch('c1', 'p1');
      assert.equal(watchMgr.getActiveWatcherCount(), 1);
      // (Changes are told 200 ms after the last one, so the wait between branches is longer than that.)
      for (let n = 0; !watchEvents.includes('p1'); n += 1) {
        assert.ok(n < 20, 'the Git watch never told a change');
        await runGit(projectDir, ['branch', `watched-${n}`]);
        await new Promise((r) => setTimeout(r, 300));
      }
      watchMgr.removeClient('c1');
      assert.equal(watchMgr.getActiveWatcherCount(), 0);
    } finally {
      watchMgr.closeAll();
      ws.cleanup();
    }
  });

  it('works through the Workspace: worktrees where they are set, nothing out of the repository', async () => {
    const ws = createTestWorkspace();
    const projectDir = path.join(ws.projectsDir, 'git-ws');
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sink-git-outside-'));
    const worktrees = path.join(ws.projectsDir, '..', 'agent-worktrees');
    const before = process.env.SINK_WORKTREES_DIR;
    process.env.SINK_WORKTREES_DIR = worktrees;
    try {
      fs.mkdirSync(projectDir, { recursive: true });
      await initGitRepository(projectDir);
      await configureGitAuthor(projectDir);
      fs.writeFileSync(path.join(projectDir, 'a.txt'), 'one\n');
      await stageGitFiles(projectDir, 'all');
      await commitGitChanges(projectDir, 'init');

      // Worktrees go where SINK_WORKTREES_DIR says (the Docker image: the agents' side, not Sink's data folder).
      const wtStore = new WorktreeMetadataStore(ws.dataDir);
      const rec = await createGitWorktree(projectDir, 'p1', 'wt-here', wtStore);
      assert.equal(rec.path, path.join(fs.realpathSync(worktrees), 'p1', 'wt-here'));
      assert.equal((await wtStore.findByPath(rec.path))?.branch, 'wt-here');
      await assert.rejects(
        createGitWorktree(projectDir, 'p1', 'wt-here', wtStore),
        /already exists/,
      );
      // A worktree Git can't look into: never taken for one without changes.
      fs.renameSync(path.join(rec.path, '.git'), path.join(rec.path, 'git-away'));
      const broken = await getGitStatus(projectDir, {
        includeWorktrees: true,
        worktreeStore: wtStore,
      });
      const wt = broken.worktrees?.find((w) => w.branch === 'wt-here');
      assert.equal(wt?.changesUnknown, true);
      await assert.rejects(mergeGitWorktree(projectDir, rec.path, undefined, wtStore));
      fs.renameSync(path.join(rec.path, 'git-away'), path.join(rec.path, '.git'));

      await deleteGitWorktree(projectDir, rec.path, wtStore, () => []);
      await assert.rejects(
        mergeGitWorktree(projectDir, rec.path, undefined, wtStore),
        /Worktree folder not found/,
      );

      // Discarding a new file never deletes through a folder that leads out of the repository.
      fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
      fs.symlinkSync(outside, path.join(projectDir, 'out'));
      await assert.rejects(discardGitFile(projectDir, 'out/keep.txt', true));
      assert.equal(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8'), 'keep');
      // A new file that has gone already: nothing to do.
      await discardGitFile(projectDir, 'never-there.txt', true);

      // A conflict in a file that is a link out of the repository can't be opened in the Code Editor.
      const main = (await runGit(projectDir, ['symbolic-ref', '--short', 'HEAD'])).stdout
        .toString()
        .trim();
      fs.rmSync(path.join(projectDir, 'out'));
      await createGitBranch(projectDir, 'side');
      fs.writeFileSync(path.join(outside, 'target.txt'), 'outside text\n');
      fs.symlinkSync(path.join(outside, 'target.txt'), path.join(projectDir, 'linked.txt'));
      await stageGitFiles(projectDir, 'all');
      await commitGitChanges(projectDir, 'side link');
      await switchGitBranch(projectDir, main);
      fs.writeFileSync(path.join(projectDir, 'linked.txt'), 'a plain file\n');
      await stageGitFiles(projectDir, 'all');
      await commitGitChanges(projectDir, 'main file');
      assert.equal((await mergeGitBranch(projectDir, 'side')).conflicted, true);
      const st = await getGitStatus(projectDir);
      const linked = st.conflicts.find((c) => c.path === 'linked.txt');
      assert.ok(linked, JSON.stringify(st.conflicts));
      // Git leaves the side's link in place: Sink won't read through it.
      assert.ok(fs.lstatSync(path.join(projectDir, 'linked.txt')).isSymbolicLink());
      assert.equal(linked.resolvableInEditor, false);
      assert.match(linked.reason ?? '', /cannot be opened in the editor/);
      await abortGitOperation(projectDir);
    } finally {
      if (before === undefined) delete process.env.SINK_WORKTREES_DIR;
      else process.env.SINK_WORKTREES_DIR = before;
      fs.rmSync(outside, { recursive: true, force: true });
      fs.rmSync(worktrees, { recursive: true, force: true });
      ws.cleanup();
    }
  });
});
