import path from 'node:path';
import { getWorktreesRoot } from './agents/paths.js';
import { SavedFile } from './data-files.js';
import {
  agentsWorkInRepository,
  gitErrorMessage,
  gitInProgress,
  resolveRepoContext,
  workspaceRealPaths,
} from './git-panel.js';
import { runGit } from './git.js';
import { StoreError } from './store.js';
import { workspaceHost } from './workspace/host.js';
import { lookAt } from './workspace/look.js';

// Worktrees (`GIT.md` "Worktrees"): the record Sink keeps of the ones it made, and the worktree actions. The
// worktrees are in the Workspace: Git works in them there, and Sink asks the Workspace where they are.

// ============================================================================
// Sink Worktree Metadata Store (remembers base branch & owner project)
// ============================================================================

export interface SinkWorktreeRecord {
  path: string;
  projectId: string;
  branch: string;
  baseBranch: string;
  createdAt: string;
}

export class WorktreeMetadataStore {
  private readonly file: SavedFile<SinkWorktreeRecord[]>;
  private readonly worktreesRoot: string;

  constructor(dataDir: string, onProblem?: (message: string) => void) {
    // What Sink remembers about its worktrees is Sink's own; the worktrees themselves are in the Workspace.
    this.file = new SavedFile<SinkWorktreeRecord[]>(
      path.join(dataDir, 'worktrees.json'),
      () => [],
      Array.isArray,
      onProblem,
    );
    this.worktreesRoot = getWorktreesRoot(dataDir);
  }

  getWorktreesRoot(): string {
    return this.worktreesRoot;
  }

  list(): SinkWorktreeRecord[] {
    return this.file
      .readOrEmpty()
      .filter((r) => Boolean(r && typeof r.path === 'string' && typeof r.projectId === 'string'));
  }

  /** Throws while the records can't be read: asked before Git makes a worktree Sink could not write down. */
  assertReadable(): void {
    this.file.read();
  }

  saveAll(records: SinkWorktreeRecord[]): void {
    this.file.save(records);
  }

  upsert(record: SinkWorktreeRecord): void {
    const all = this.file.read().filter((r) => r?.path !== record.path);
    all.push(record);
    this.saveAll(all);
  }

  removeByPath(wtPath: string): void {
    const next = this.file.read().filter((r) => r?.path !== wtPath);
    this.saveAll(next);
  }

  /** The record of a worktree, by where it is, links resolved (one question to the Workspace). */
  async findByPath(wtPath: string): Promise<SinkWorktreeRecord | undefined> {
    const records = this.list();
    const [real, ...reals] = await workspaceRealPaths([wtPath, ...records.map((r) => r.path)]);
    return records.find(
      (r, i) => r.path === wtPath || r.path === real || (reals[i] !== null && reals[i] === real),
    );
  }
}

// ============================================================================
// Worktree Actions (`GIT.md` lines 117–143)
// ============================================================================

export async function createGitWorktree(
  projectPath: string,
  projectId: string,
  name: string,
  worktreeStore: WorktreeMetadataStore,
): Promise<SinkWorktreeRecord> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const cleanName = name.trim().replace(/[^a-zA-Z0-9._/-]/g, '-');
  if (!cleanName || cleanName.includes('..') || cleanName.startsWith('/')) {
    throw new StoreError('Invalid worktree name', 400);
  }

  worktreeStore.assertReadable();
  const curBranchRes = await runGit(ctx.repoRoot, ['symbolic-ref', '--short', 'HEAD']);
  const baseBranch = curBranchRes.ok ? curBranchRes.stdout.toString('utf8').trim() : 'HEAD';

  const safeFolder = cleanName.replace(/\//g, '-');
  const targetDir = path.join(worktreeStore.getWorktreesRoot(), projectId, safeFolder);
  const { client } = await workspaceHost();
  try {
    await client.mkdir({ path: path.dirname(targetDir), recursive: true });
  } catch (err) {
    throw new StoreError(
      `Could not make the worktrees folder: ${err instanceof Error ? err.message : String(err)}`,
      500,
    );
  }
  if (await lookAt(targetDir).catch(() => null)) {
    throw new StoreError(`Worktree "${safeFolder}" already exists.`, 409);
  }

  const res = await runGit(ctx.repoRoot, ['worktree', 'add', '-b', cleanName, targetDir]);
  if (!res.ok) {
    throw new StoreError(gitErrorMessage(res.stderr, 'Could not create worktree'), 400);
  }

  const [real] = await workspaceRealPaths([targetDir]);
  const record: SinkWorktreeRecord = {
    path: real ?? targetDir,
    projectId,
    branch: cleanName,
    baseBranch,
    createdAt: new Date().toISOString(),
  };
  worktreeStore.upsert(record);
  return record;
}

export async function mergeGitWorktree(
  projectPath: string,
  worktreePath: string,
  targetBranch: string | undefined,
  worktreeStore: WorktreeMetadataStore,
): Promise<{ conflicted: boolean; targetBranch: string; branch: string }> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);

  const [wtReal] = await workspaceRealPaths([worktreePath]);
  if (!wtReal || (await lookAt(wtReal).catch(() => null))?.type !== 'directory') {
    throw new StoreError('Worktree folder not found', 404);
  }

  // Verify worktree is clean (`GIT.md` line 137)
  const wtStatus = await runGit(wtReal, ['status', '--porcelain']);
  if (!wtStatus.ok) {
    throw new StoreError(
      gitErrorMessage(
        wtStatus.stderr,
        'Git could not look into the worktree, so it was not merged',
      ),
      400,
    );
  }
  if (wtStatus.stdout.toString('utf8').trim().length > 0) {
    throw new StoreError('Commit the worktree changes first.', 400);
  }

  const wtBranchRes = await runGit(wtReal, ['symbolic-ref', '--short', 'HEAD']);
  const wtBranch = wtBranchRes.ok ? wtBranchRes.stdout.toString('utf8').trim() : '';
  if (!wtBranch) {
    throw new StoreError('Worktree is in a detached HEAD state and has no branch to merge.', 400);
  }

  const meta = await worktreeStore.findByPath(wtReal);
  const chosenTarget = targetBranch?.trim() || meta?.baseBranch;
  if (!chosenTarget) {
    throw new StoreError('Choose a target branch to merge into.', 400);
  }

  // Ensure target branch exists
  const targetExists = (
    await runGit(ctx.repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${chosenTarget}`])
  ).ok;
  if (!targetExists) {
    throw new StoreError(`Branch "${chosenTarget}" does not exist.`, 400);
  }

  // Ensure main repo is clean (`GIT.md` line 135)
  const mainStatus = await runGit(ctx.repoRoot, ['status', '--porcelain']);
  if (!mainStatus.ok) {
    throw new StoreError(
      gitErrorMessage(mainStatus.stderr, 'Git could not look into the main folder'),
      400,
    );
  }
  if (mainStatus.stdout.toString('utf8').trim().length > 0) {
    throw new StoreError('Commit or stash uncommitted changes in the main folder first.', 400);
  }

  const curBranchRes = await runGit(ctx.repoRoot, ['symbolic-ref', '--short', 'HEAD']);
  const curBranch = curBranchRes.ok ? curBranchRes.stdout.toString('utf8').trim() : '';
  if (curBranch !== chosenTarget) {
    const sw = await runGit(ctx.repoRoot, ['checkout', chosenTarget]);
    if (!sw.ok)
      throw new StoreError(gitErrorMessage(sw.stderr, 'Could not switch to target branch'), 400);
  }

  const mergeRes = await runGit(ctx.repoRoot, ['merge', wtBranch], {
    hooks: true,
    timeoutMs: 60_000,
  });
  if (!mergeRes.ok) {
    const out = `${mergeRes.stdout.toString('utf8')}\n${mergeRes.stderr}`;
    if ((await gitInProgress(ctx.gitDir)).merge || /CONFLICT/i.test(out)) {
      return { conflicted: true, targetBranch: chosenTarget, branch: wtBranch };
    }
    throw new StoreError(gitErrorMessage(mergeRes.stderr, 'Merge failed'), 400);
  }

  return { conflicted: false, targetBranch: chosenTarget, branch: wtBranch };
}

export async function deleteGitWorktree(
  projectPath: string,
  worktreePath: string,
  worktreeStore: WorktreeMetadataStore,
  /** The folders of the projects where agents work now, asked right before the folder goes. */
  foldersAtWork: () => string[],
): Promise<{ branchDeleted: boolean; branch: string | null }> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);

  // A worktree folder that has gone can still be removed from Git's list.
  const wtReal = (await workspaceRealPaths([worktreePath]))[0] ?? worktreePath;
  if (wtReal === ctx.repoRoot) {
    throw new StoreError('Cannot delete the main repository folder.', 400);
  }

  const wtBranchRes = (await lookAt(wtReal).catch(() => null))
    ? await runGit(wtReal, ['symbolic-ref', '--short', 'HEAD'])
    : { ok: false, stdout: Buffer.alloc(0), stderr: '', code: 1 };
  const wtBranch = wtBranchRes.ok ? wtBranchRes.stdout.toString('utf8').trim() : null;

  const mergedRes = await runGit(ctx.repoRoot, [
    'for-each-ref',
    '--merged',
    'HEAD',
    '--format=%(refname:short)',
    'refs/heads',
  ]);
  const merged = new Set(
    (mergedRes.ok ? mergedRes.stdout.toString('utf8') : '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const wasMerged = Boolean(wtBranch && merged.has(wtBranch));

  worktreeStore.assertReadable();
  if (await agentsWorkInRepository(projectPath, foldersAtWork())) {
    throw new StoreError(
      'An agent is working in this repository, maybe in this worktree. Delete it when the agent has finished.',
      409,
    );
  }
  const rmRes = await runGit(ctx.repoRoot, ['worktree', 'remove', '--force', wtReal]);
  if (!rmRes.ok) {
    throw new StoreError(gitErrorMessage(rmRes.stderr, 'Could not delete worktree'), 400);
  }

  worktreeStore.removeByPath(wtReal);

  let branchDeleted = false;
  if (wtBranch && wasMerged) {
    const brRes = await runGit(ctx.repoRoot, ['branch', '-d', wtBranch]);
    branchDeleted = brRes.ok;
  }

  return { branchDeleted, branch: wtBranch };
}
