import path from 'node:path';
import {
  parseUnifiedDiff,
  type GitBranchInfo,
  type GitChangedFile,
  type GitCommitFile,
  type GitCommitFileViewResponse,
  type GitCommitSummary,
  type GitConflictFile,
  type GitMergeBanner,
  type GitRemoteInfo,
  type GitStashEntry,
  type GitStatusResponse,
  type GitWorktreeInfo,
} from '@sink/shared';
import { detectEncodingAndDecode } from './code-editor.js';
import { runGit } from './git.js';
import { ProjectFiles } from './project-files.js';
import { WorkspaceCallError } from './workspace/errors.js';
import { workspaceHost } from './workspace/host.js';
import { askModelForCommitMessage, type CommitModelTarget } from './commit-message-model.js';
import { modelsIn, providerOfModel } from './connectors/harness-providers.js';
import { googleBase, openAIBase } from './provider-checks.js';
import type { LiteLLMManager } from './litellm.js';
import type { WorktreeMetadataStore } from './git-worktrees.js';
import { StoreError, type SinkStore } from './store.js';

// ============================================================================
// URL Credential Safety (`GIT.md` lines 72–73)
// ============================================================================

const SECRET_QUERY_RE =
  /(?:[?&](?:token|access_token|private_token|password|apikey|api_key|key)=)|(?:gh[pousr]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,}|glpat-[A-Za-z0-9_-]{10,})/i;

/**
 * Returns true if the remote address embeds a password, token, or key.
 * Allows standard SSH user prefixes like `git@github.com:org/repo.git` or `ssh://git@host/repo`,
 * while rejecting `http(s)://user:pass@`, `http(s)://token@`, `ssh://user:pass@`, or token query params.
 */
export function hasEmbeddedCredentials(rawUrl: string): boolean {
  const url = rawUrl.trim();
  if (!url) return false;
  if (SECRET_QUERY_RE.test(url)) return true;

  // SCP-style SSH: user:pass@host:path (colon before @)
  if (!url.includes('://')) {
    const atIdx = url.indexOf('@');
    if (atIdx > 0) {
      const beforeAt = url.slice(0, atIdx);
      if (beforeAt.includes(':')) return true;
    }
    return false;
  }

  try {
    const parsed = new URL(url);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'http:' || proto === 'https:') {
      return Boolean(parsed.username || parsed.password);
    }
    if (proto === 'ssh:' || proto === 'git:' || proto === 'git+ssh:') {
      return Boolean(parsed.password);
    }
    return Boolean(parsed.password);
  } catch {
    return /^https?:\/\/[^/\s@]+@/i.test(url) || /^[a-z+]+:\/\/[^/\s:@]+:[^/\s@]+@/i.test(url);
  }
}

/**
 * Strips any embedded password, token, or username credentials from a remote URL
 * so Sink never displays credentials even for remotes added outside Sink (`GIT.md` line 73).
 */
export function sanitizeRemoteUrl(rawUrl: string): string {
  const url = rawUrl.trim();
  if (!url) return '';

  if (!url.includes('://')) {
    const atIdx = url.indexOf('@');
    if (atIdx > 0) {
      const beforeAt = url.slice(0, atIdx);
      const colonIdx = beforeAt.indexOf(':');
      if (colonIdx !== -1) {
        return `${beforeAt.slice(0, colonIdx)}@${url.slice(atIdx + 1)}`;
      }
    }
    return url;
  }

  try {
    const parsed = new URL(url);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'http:' || proto === 'https:') {
      parsed.username = '';
      parsed.password = '';
    } else if (parsed.password) {
      parsed.password = '';
    }
    for (const key of [
      'token',
      'access_token',
      'private_token',
      'password',
      'apikey',
      'api_key',
      'key',
    ]) {
      if (parsed.searchParams.has(key)) parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return url
      .replace(/^(https?:\/\/)[^/\s@]+@/i, '$1')
      .replace(/^([a-z+]+:\/\/[^/\s:@]+):[^/\s@]+@/i, '$1@');
  }
}

// ============================================================================
// Repository & Path Helpers
// ============================================================================

export interface RepoContext {
  repoRoot: string;
  gitDir: string;
  projectReal: string;
  projectPrefix: string; // posix relative path from repoRoot to projectReal ('' if equal)
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

/** Where paths really lead in the Workspace, links resolved, in one question; null for one it won't say. */
export async function workspaceRealPaths(paths: string[]): Promise<Array<string | null>> {
  if (paths.length === 0) return [];
  try {
    return await (await workspaceHost()).client.realpaths(paths.map((p) => path.resolve(p)));
  } catch {
    return paths.map(() => null);
  }
}

export async function resolveRepoContext(projectPath: string): Promise<RepoContext | null> {
  // Git runs in the Workspace, and fails for a folder that isn't there.
  const res = await runGit(projectPath, ['rev-parse', '--show-toplevel', '--absolute-git-dir']);
  if (!res.ok) return null;
  const lines = res.stdout.toString('utf8').trim().split(/\r?\n/);
  if (lines.length < 2 || !lines[0] || !lines[1]) return null;

  const [projectReal, repoRoot, gitDir] = await workspaceRealPaths([
    projectPath,
    lines[0],
    lines[1],
  ]);
  if (!projectReal || !repoRoot || !gitDir) return null;
  const rel = path.relative(repoRoot, projectReal);
  const projectPrefix = rel && !rel.startsWith('..') ? toPosix(rel) : '';

  return { repoRoot, gitDir, projectReal, projectPrefix };
}

function mapRepoPathToProject(
  ctx: RepoContext,
  repoPath: string,
): { path: string; repoPath: string; inProject: boolean } {
  const cleanRepo = repoPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!ctx.projectPrefix) {
    return { path: cleanRepo, repoPath: cleanRepo, inProject: true };
  }
  const prefixWithSlash = `${ctx.projectPrefix}/`;
  if (cleanRepo.startsWith(prefixWithSlash)) {
    return {
      path: cleanRepo.slice(prefixWithSlash.length),
      repoPath: cleanRepo,
      inProject: true,
    };
  }
  return { path: cleanRepo, repoPath: cleanRepo, inProject: false };
}

const NO_COMMITTER =
  'Git needs a name and an email address for your commits. Log in to GitHub in Settings → General and Sink uses the ones of your account, or type these two lines in the Terminal, with your own: git config --global user.name "Your Name" and git config --global user.email "you@example.com"';

export function gitErrorMessage(stderr: string, fallback: string): string {
  const trimmed = stderr.trim();
  // Git's own words name a "global identity" and commands, without saying where to type them.
  if (/please tell me who you are/i.test(trimmed)) return NO_COMMITTER;
  return trimmed || fallback;
}

// ============================================================================
// Core Git Status & Operations
// ============================================================================

export async function initGitRepository(projectPath: string): Promise<void> {
  const res = await runGit(projectPath, ['init']);
  if (!res.ok) {
    throw new StoreError(gitErrorMessage(res.stderr, 'Could not initialize repository'), 400);
  }
}

/** What Git is in the middle of, from the marks it leaves in its own folder (one list asked of the Workspace). */
export interface GitInProgress {
  merge: boolean;
  rebase: boolean;
  cherryPick: boolean;
}

export async function gitInProgress(gitDir: string): Promise<GitInProgress> {
  let names: Set<string>;
  try {
    const { entries } = await (await workspaceHost()).client.list(gitDir);
    names = new Set(entries.map((e) => e.name));
  } catch {
    names = new Set();
  }
  return {
    merge: names.has('MERGE_HEAD'),
    rebase: names.has('rebase-merge') || names.has('rebase-apply') || names.has('REBASE_HEAD'),
    cherryPick: names.has('CHERRY_PICK_HEAD'),
  };
}

/** The first bytes of a file in the Workspace, read only inside `within`. */
async function readStart(abs: string, within: string, bytes: number): Promise<Buffer> {
  const { client } = await workspaceHost();
  const file = await client.read(abs, {
    within,
    range: { start: 0, end: bytes - 1 },
    maxBytes: bytes,
  });
  const chunks: Buffer[] = [];
  for await (const chunk of file.body) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function detectMergeState(
  gitDir: string,
  hasConflicts: boolean,
): Promise<GitMergeBanner | null> {
  const state = await gitInProgress(gitDir);
  if (state.merge) {
    // Git's merge message: only its first line names the branch.
    const msg = (
      await readStart(path.join(gitDir, 'MERGE_MSG'), gitDir, 4096).catch(() => Buffer.alloc(0))
    ).toString('utf8');
    const m = /Merge branch '([^']+)'|Merge remote-tracking branch '([^']+)'/i.exec(msg);
    const target = m?.[1] || m?.[2] || '';
    return {
      kind: 'merge',
      label: target ? `Merging ${target}` : 'Merging',
    };
  }
  if (state.rebase) {
    return { kind: 'rebase', label: 'Rebasing' };
  }
  if (state.cherryPick) {
    return { kind: 'cherry-pick', label: 'Cherry-picking' };
  }
  if (hasConflicts) {
    return { kind: 'stash', label: 'Applying stash' };
  }
  return null;
}

async function classifyConflict(
  repoRoot: string,
  xy: string,
  repoPath: string,
): Promise<{ resolvableInEditor: boolean; reason?: string }> {
  const abs = path.join(repoRoot, repoPath);
  let kind: { type: string } | undefined;
  try {
    // Asked inside the repository only: a link out of it is refused, and isn't opened.
    const st = await (await workspaceHost()).client.stat(abs, { within: repoRoot });
    // A link that leads out of the repository (or nowhere) comes without what it leads to.
    kind = st.type === 'symlink' ? (st.target ?? { type: 'link out' }) : st;
  } catch (err) {
    if (!(err instanceof WorkspaceCallError) || err.kind !== 'not_found') {
      return {
        resolvableInEditor: false,
        reason: 'File cannot be opened in the editor. Resolve it in the Terminal Panel.',
      };
    }
  }
  if (!kind) {
    return {
      resolvableInEditor: false,
      reason: 'Deleted or renamed file. Resolve it in the Terminal Panel.',
    };
  }
  if (xy === 'DD' || xy === 'UD' || xy === 'DU') {
    return {
      resolvableInEditor: false,
      reason: 'Deleted in one side. Resolve it in the Terminal Panel.',
    };
  }
  if (kind.type === 'link out') {
    return {
      resolvableInEditor: false,
      reason: 'File cannot be opened in the editor. Resolve it in the Terminal Panel.',
    };
  }
  if (kind.type === 'directory') {
    return {
      resolvableInEditor: false,
      reason: 'Directory conflict. Resolve it in the Terminal Panel.',
    };
  }
  try {
    // The start of the file says whether it is text. Read inside the repository only: a link out isn't followed.
    if ((await readStart(abs, repoRoot, 8192)).includes(0)) {
      return {
        resolvableInEditor: false,
        reason: 'Binary file. Resolve it in the Terminal Panel.',
      };
    }
  } catch {
    return {
      resolvableInEditor: false,
      reason: 'File cannot be opened in the editor. Resolve it in the Terminal Panel.',
    };
  }
  return { resolvableInEditor: true };
}

function mapPorcelainMark(ch: string): 'M' | 'A' | 'D' {
  if (ch === 'A') return 'A';
  if (ch === 'D') return 'D';
  return 'M';
}

export async function getGitStatus(
  projectPath: string,
  opts: {
    includeWorktrees?: boolean;
    worktreeStore?: WorktreeMetadataStore;
    store?: SinkStore;
    /** The folders of the projects where agents work now (`agentsWorkInRepository`). */
    foldersAtWork?: string[];
    agentWorkingInFolder?: boolean;
  } = {},
): Promise<GitStatusResponse> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) {
    return {
      isRepo: false,
      branch: null,
      ahead: 0,
      behind: 0,
      merging: null,
      conflicts: [],
      staged: [],
      unstaged: [],
      changedCount: 0,
      stashes: [],
      remotes: [],
      branches: [],
      remoteBranches: [],
      agentWorkingInFolder: Boolean(opts.agentWorkingInFolder),
    };
  }

  const [statusRes, branchesRes, remoteBranchesRes, remotesRes, stashRes, wtListRes] =
    await Promise.all([
      runGit(ctx.repoRoot, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
      runGit(ctx.repoRoot, [
        'for-each-ref',
        '--format=%(HEAD)%00%(refname:short)%00%(upstream:short)',
        'refs/heads',
      ]),
      runGit(ctx.repoRoot, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes']),
      runGit(ctx.repoRoot, ['remote', '-v']),
      runGit(ctx.repoRoot, ['stash', 'list', '--format=%gd%x00%s%x00%cr']),
      runGit(ctx.repoRoot, ['worktree', 'list', '--porcelain']),
    ]);

  let branch: string | null = null;
  let detachedHead: string | null = null;
  let upstream: string | null = null;
  let ahead = 0;
  let behind = 0;

  const staged: GitChangedFile[] = [];
  const unstaged: GitChangedFile[] = [];
  const conflicts: Array<Promise<GitConflictFile>> = [];
  const uniqueChanged = new Set<string>();

  const tokens = statusRes.stdout.toString('utf8').split('\0');
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry) continue;

    if (entry.startsWith('# ')) {
      if (entry.startsWith('# branch.head ')) {
        const val = entry.slice('# branch.head '.length).trim();
        if (val === '(detached)') {
          branch = null;
        } else {
          branch = val;
        }
      } else if (entry.startsWith('# branch.oid ')) {
        const oid = entry.slice('# branch.oid '.length).trim();
        if (oid !== '(initial)') detachedHead = oid.slice(0, 7);
      } else if (entry.startsWith('# branch.upstream ')) {
        upstream = entry.slice('# branch.upstream '.length).trim() || null;
      } else if (entry.startsWith('# branch.ab ')) {
        const m = /\+(\d+)\s+-(\d+)/.exec(entry);
        if (m) {
          ahead = Number.parseInt(m[1], 10) || 0;
          behind = Number.parseInt(m[2], 10) || 0;
        }
      }
      continue;
    }

    if (entry.startsWith('1 ')) {
      // 1 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <path>
      const parts = entry.split(' ');
      const xy = parts[1] ?? '..';
      const repoPath = parts.slice(8).join(' ');
      const mapped = mapRepoPathToProject(ctx, repoPath);
      if (xy[0] && xy[0] !== '.') {
        staged.push({ ...mapped, mark: mapPorcelainMark(xy[0]) });
        uniqueChanged.add(repoPath);
      }
      if (xy[1] && xy[1] !== '.') {
        unstaged.push({ ...mapped, mark: mapPorcelainMark(xy[1]) });
        uniqueChanged.add(repoPath);
      }
      continue;
    }

    if (entry.startsWith('2 ')) {
      // 2 <XY> <sub> <mH> <mI> <mW> <hH> <hI> <X><score> <path>\0<origPath>
      const parts = entry.split(' ');
      const xy = parts[1] ?? '..';
      const repoPath = parts.slice(9).join(' ');
      const origPath = tokens[i + 1] ?? undefined;
      i += 1;
      const mapped = mapRepoPathToProject(ctx, repoPath);
      if (xy[0] && xy[0] !== '.') {
        staged.push({ ...mapped, mark: mapPorcelainMark(xy[0]), oldPath: origPath });
        uniqueChanged.add(repoPath);
      }
      if (xy[1] && xy[1] !== '.') {
        unstaged.push({ ...mapped, mark: mapPorcelainMark(xy[1]), oldPath: origPath });
        uniqueChanged.add(repoPath);
      }
      continue;
    }

    if (entry.startsWith('u ')) {
      // u <XY> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>
      const parts = entry.split(' ');
      const xy = parts[1] ?? 'UU';
      const repoPath = parts.slice(10).join(' ');
      const mapped = mapRepoPathToProject(ctx, repoPath);
      conflicts.push(
        classifyConflict(ctx.repoRoot, xy, repoPath).then((cls) => ({
          ...mapped,
          resolvableInEditor: cls.resolvableInEditor,
          ...(cls.reason ? { reason: cls.reason } : {}),
        })),
      );
      uniqueChanged.add(repoPath);
      continue;
    }

    if (entry.startsWith('? ')) {
      const repoPath = entry.slice(2);
      const mapped = mapRepoPathToProject(ctx, repoPath);
      unstaged.push({ ...mapped, mark: 'U' });
      uniqueChanged.add(repoPath);
    }
  }

  // Parse worktree porcelain output for branch checkout awareness (and full worktree list when requested)
  const rawWorktrees: Array<{ path: string; head: string; branch: string | null; bare?: boolean }> =
    [];
  let curWt: { path: string; head: string; branch: string | null; bare?: boolean } | null = null;
  for (const line of wtListRes.ok ? wtListRes.stdout.toString('utf8').split(/\r?\n/) : []) {
    if (line.startsWith('worktree ')) {
      if (curWt) rawWorktrees.push(curWt);
      curWt = { path: line.slice('worktree '.length).trim(), head: '', branch: null };
    } else if (curWt && line.startsWith('HEAD ')) {
      curWt.head = line.slice('HEAD '.length).trim();
    } else if (curWt && line.startsWith('branch refs/heads/')) {
      curWt.branch = line.slice('branch refs/heads/'.length).trim();
    } else if (curWt && line === 'bare') {
      curWt.bare = true;
    }
  }
  if (curWt) rawWorktrees.push(curWt);
  // Where each worktree really is, in one question.
  const wtReals = await workspaceRealPaths(rawWorktrees.map((wt) => wt.path));
  const realOf = (idx: number): string => wtReals[idx] ?? rawWorktrees[idx]!.path;

  // Map branches checked out in OTHER worktrees
  const branchToOtherWorktree = new Map<string, { path: string; name: string }>();
  for (const [idx, wt] of rawWorktrees.entries()) {
    if (!wt.branch) continue;
    const wtReal = realOf(idx);
    if (wtReal !== ctx.repoRoot) {
      branchToOtherWorktree.set(wt.branch, { path: wtReal, name: path.basename(wtReal) });
    }
  }

  // Parse local branches
  const branches: GitBranchInfo[] = [];
  for (const line of branchesRes.ok ? branchesRes.stdout.toString('utf8').split(/\r?\n/) : []) {
    if (!line) continue;
    const [headFlag, name, up] = line.split('\0');
    if (!name) continue;
    const otherWt = branchToOtherWorktree.get(name);
    branches.push({
      name,
      current: headFlag === '*',
      upstream: up || null,
      ...(otherWt ? { worktreePath: otherWt.path, worktreeName: otherWt.name } : {}),
    });
  }

  // Parse remote branches (skip symbolic HEAD pointers like origin/HEAD)
  const remoteBranches = (remoteBranchesRes.ok ? remoteBranchesRes.stdout.toString('utf8') : '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => Boolean(s) && !s.endsWith('/HEAD') && s.includes('/'));

  const remotes = parseRemotes(remotesRes.ok ? remotesRes.stdout.toString('utf8') : '');

  // Parse stashes
  const stashes: GitStashEntry[] = [];
  for (const line of stashRes.ok ? stashRes.stdout.toString('utf8').split(/\r?\n/) : []) {
    if (!line) continue;
    const [ref, message, relativeTime] = line.split('\0');
    if (!ref) continue;
    const idxMatch = /\{(\d+)\}/.exec(ref);
    stashes.push({
      ref,
      index: idxMatch ? Number.parseInt(idxMatch[1], 10) : stashes.length,
      message: message || ref,
      relativeTime: relativeTime || '',
    });
  }

  // Optionally populate full worktree info (`GIT.md` line 131)
  let worktrees: GitWorktreeInfo[] | undefined;
  if (opts.includeWorktrees) {
    const projects = opts.store ? opts.store.listProjects() : [];
    const agentsWork = await agentsWorkInRepository(projectPath, opts.foldersAtWork ?? []);
    const mergedRes = await runGit(ctx.repoRoot, [
      'for-each-ref',
      '--merged',
      'HEAD',
      '--format=%(refname:short)',
      'refs/heads',
    ]);
    const mergedBranches = new Set(
      (mergedRes.ok ? mergedRes.stdout.toString('utf8') : '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    );

    const wtEntries: GitWorktreeInfo[] = [];
    for (let idx = 0; idx < rawWorktrees.length; idx += 1) {
      const wt = rawWorktrees[idx];
      if (wt.bare) continue;
      const wtReal = realOf(idx);
      const isMain = idx === 0;
      const meta = await opts.worktreeStore?.findByPath(wtReal);
      const ownerProject = meta ? projects.find((p) => p.id === meta.projectId) : undefined;
      const wtStatus = await runGit(wtReal, ['status', '--porcelain']);
      const hasChanges = wtStatus.ok && wtStatus.stdout.toString('utf8').trim().length > 0;
      const isMerged = Boolean(wt.branch && mergedBranches.has(wt.branch));
      wtEntries.push({
        path: wtReal,
        name: path.basename(wtReal),
        branch: wt.branch,
        head: wt.head.slice(0, 7),
        isMain,
        madeBySink: Boolean(meta),
        baseBranch: meta?.baseBranch,
        ownerProjectId: ownerProject?.id ?? meta?.projectId,
        ownerProjectName: ownerProject?.name,
        hasChanges,
        ...(wtStatus.ok ? {} : { changesUnknown: true }),
        isMerged,
        hasActiveWork: agentsWork,
      });
    }
    worktrees = wtEntries;
  }

  const merging = await detectMergeState(ctx.gitDir, conflicts.length > 0);

  return {
    isRepo: true,
    repoRoot: ctx.repoRoot,
    branch,
    detachedHead: branch ? null : detachedHead,
    upstream,
    ahead,
    behind,
    merging,
    conflicts: await Promise.all(conflicts),
    staged,
    unstaged,
    changedCount: uniqueChanged.size,
    stashes,
    remotes,
    branches,
    remoteBranches,
    ...(worktrees ? { worktrees } : {}),
    agentWorkingInFolder: Boolean(opts.agentWorkingInFolder),
  };
}

export async function stageGitFiles(
  projectPath: string,
  repoPaths: string[] | 'all',
): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const args = repoPaths === 'all' ? ['add', '-A'] : ['add', '--', ...repoPaths];
  if (repoPaths !== 'all' && repoPaths.length === 0) return;
  const res = await runGit(ctx.repoRoot, args);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not stage files'), 400);
}

/**
 * Stages a file the user resolved in the Code Editor (`GIT.md`, "Merge conflicts"). The editor names it by its place
 * in the project, which can be a folder of the repository. Only a file Git has in conflict is staged: conflict marks
 * can also just stand in a text.
 */
export async function stageResolvedFile(projectPath: string, filePath: string): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const file = `:(literal)${path.posix.join(ctx.projectPrefix, toPosix(filePath))}`;
  const inConflict = await runGit(ctx.repoRoot, ['ls-files', '--unmerged', '-z', '--', file]);
  if (!inConflict.ok) {
    throw new StoreError(gitErrorMessage(inConflict.stderr, 'Could not stage files'), 400);
  }
  if (inConflict.stdout.length > 0) await stageGitFiles(projectPath, [file]);
}

/** The one Git folder that a repository and all its worktrees share, or null outside a repository. */
async function commonGitDir(folder: string): Promise<string | null> {
  const res = await runGit(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return res.ok ? res.stdout.toString('utf8').trim() || null : null;
}

/**
 * Whether an agent works in this repository, so maybe in one of its worktrees. Sink knows in which project an agent
 * works, not in which folder it is right now: agents make worktrees and go into them by themselves.
 */
export async function agentsWorkInRepository(
  projectPath: string,
  foldersAtWork: string[],
): Promise<boolean> {
  if (foldersAtWork.includes(projectPath)) return true;
  if (foldersAtWork.length === 0) return false;
  const here = await commonGitDir(projectPath);
  if (!here) return false;
  return (await Promise.all(foldersAtWork.map(commonGitDir))).includes(here);
}

export async function unstageGitFiles(
  projectPath: string,
  repoPaths: string[] | 'all',
): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  if (repoPaths !== 'all' && repoPaths.length === 0) return;

  // Check if HEAD exists (unborn branch uses `git rm --cached`)
  const hasHead = (await runGit(ctx.repoRoot, ['rev-parse', '--verify', 'HEAD'])).ok;
  let res;
  if (hasHead) {
    res = await runGit(
      ctx.repoRoot,
      repoPaths === 'all' ? ['reset', 'HEAD'] : ['reset', 'HEAD', '--', ...repoPaths],
    );
  } else {
    res = await runGit(
      ctx.repoRoot,
      repoPaths === 'all'
        ? ['rm', '-r', '--cached', '--', '.']
        : ['rm', '--cached', '--', ...repoPaths],
    );
  }
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not unstage files'), 400);
}

export async function commitGitChanges(projectPath: string, message: string): Promise<string> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const trimmed = message.trim();
  if (!trimmed) throw new StoreError('Commit message is required', 400);

  // Run with hooks: true because Commit is an explicit user action (`server/src/git.ts`)
  const res = await runGit(ctx.repoRoot, ['commit', '-m', trimmed], {
    hooks: true,
    timeoutMs: 60_000,
  });
  if (!res.ok) {
    throw new StoreError(
      gitErrorMessage(res.stderr || res.stdout.toString('utf8'), 'Commit failed'),
      400,
    );
  }
  return res.stdout.toString('utf8').trim();
}

export async function discardGitFile(
  projectPath: string,
  repoPath: string,
  isUntracked: boolean,
): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  if (!repoPath || repoPath.includes('..') || path.isAbsolute(repoPath)) {
    throw new StoreError('Invalid file path', 400);
  }

  if (isUntracked) {
    // Deleted by the Workspace, inside the repository only: a folder on the way that is a link out is refused.
    const files = await ProjectFiles.open(ctx.repoRoot);
    const file = files.path(repoPath);
    if (await files.stat(file)) await files.delete(file);
    return;
  }

  const res = await runGit(ctx.repoRoot, ['checkout', '--', repoPath]);
  if (!res.ok) {
    throw new StoreError(gitErrorMessage(res.stderr, 'Could not discard changes'), 400);
  }
}

export async function createGitBranch(projectPath: string, name: string): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const clean = name.trim();
  if (!clean) throw new StoreError('Branch name is required', 400);
  const res = await runGit(ctx.repoRoot, ['checkout', '-b', clean]);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not create branch'), 400);
}

export async function switchGitBranch(
  projectPath: string,
  name: string,
  isRemote = false,
): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const clean = name.trim();
  if (!clean) throw new StoreError('Branch name is required', 400);

  if (isRemote) {
    // Strip remote prefix (e.g. origin/feat -> feat)
    const slash = clean.indexOf('/');
    const localName = slash > 0 ? clean.slice(slash + 1) : clean;
    const existsLocal = (
      await runGit(ctx.repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${localName}`])
    ).ok;
    const res = existsLocal
      ? await runGit(ctx.repoRoot, ['checkout', localName])
      : await runGit(ctx.repoRoot, ['checkout', '-b', localName, '--track', clean]);
    if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not switch branch'), 400);
    return;
  }

  const res = await runGit(ctx.repoRoot, ['checkout', clean]);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not switch branch'), 400);
}

export async function fetchGit(projectPath: string, env?: Record<string, string>): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const res = await runGit(ctx.repoRoot, ['fetch', '--all', '--prune'], { timeoutMs: 60_000, env });
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Fetch failed'), 400);
}

export async function pullGit(
  projectPath: string,
  env?: Record<string, string>,
): Promise<{ conflicted: boolean; output: string }> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const res = await runGit(ctx.repoRoot, ['pull'], { hooks: true, timeoutMs: 60_000, env });
  if (!res.ok) {
    const out = `${res.stdout.toString('utf8')}\n${res.stderr}`;
    if ((await gitInProgress(ctx.gitDir)).merge || /CONFLICT/i.test(out)) {
      return { conflicted: true, output: out.trim() };
    }
    throw new StoreError(
      gitErrorMessage(res.stderr || res.stdout.toString('utf8'), 'Pull failed'),
      400,
    );
  }
  return { conflicted: false, output: res.stdout.toString('utf8').trim() };
}

export async function pushGit(
  projectPath: string,
  remoteName?: string,
  env?: Record<string, string>,
): Promise<string> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);

  const branchRes = await runGit(ctx.repoRoot, ['symbolic-ref', '--short', 'HEAD']);
  if (!branchRes.ok) {
    throw new StoreError('Cannot push from a detached HEAD', 400);
  }
  const branch = branchRes.stdout.toString('utf8').trim();
  const upRes = await runGit(ctx.repoRoot, ['rev-parse', '--abbrev-ref', `${branch}@{upstream}`]);

  let args: string[];
  if (upRes.ok) {
    args = ['push'];
  } else {
    const remRes = await runGit(ctx.repoRoot, ['remote']);
    const remotes = (remRes.ok ? remRes.stdout.toString('utf8') : '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (remotes.length === 0) {
      throw new StoreError('Add a remote first.', 400);
    }
    const chosen = remoteName?.trim() || (remotes.length === 1 ? remotes[0] : '');
    if (!chosen) {
      throw new StoreError('Choose a remote to push to.', 400);
    }
    args = ['push', '-u', chosen, branch];
  }

  const res = await runGit(ctx.repoRoot, args, { hooks: true, timeoutMs: 60_000, env });
  if (!res.ok) {
    throw new StoreError(
      gitErrorMessage(res.stderr || res.stdout.toString('utf8'), 'Push failed'),
      400,
    );
  }
  return (res.stdout.toString('utf8') || res.stderr).trim();
}

export async function mergeGitBranch(
  projectPath: string,
  branch: string,
): Promise<{ conflicted: boolean; output: string }> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const clean = branch.trim();
  if (!clean) throw new StoreError('Branch name is required', 400);

  const res = await runGit(ctx.repoRoot, ['merge', clean], { hooks: true, timeoutMs: 60_000 });
  if (!res.ok) {
    const out = `${res.stdout.toString('utf8')}\n${res.stderr}`;
    if ((await gitInProgress(ctx.gitDir)).merge || /CONFLICT/i.test(out)) {
      return { conflicted: true, output: out.trim() };
    }
    throw new StoreError(
      gitErrorMessage(res.stderr || res.stdout.toString('utf8'), 'Merge failed'),
      400,
    );
  }
  return { conflicted: false, output: res.stdout.toString('utf8').trim() };
}

export async function abortGitOperation(projectPath: string): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);

  const state = await gitInProgress(ctx.gitDir);
  if (state.merge) {
    const res = await runGit(ctx.repoRoot, ['merge', '--abort']);
    if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not abort merge'), 400);
    return;
  }
  if (state.rebase) {
    const res = await runGit(ctx.repoRoot, ['rebase', '--abort']);
    if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not abort rebase'), 400);
    return;
  }
  if (state.cherryPick) {
    const res = await runGit(ctx.repoRoot, ['cherry-pick', '--abort']);
    if (!res.ok)
      throw new StoreError(gitErrorMessage(res.stderr, 'Could not abort cherry-pick'), 400);
    return;
  }
  // Stash apply conflicts (`GIT.md` line 115): reset merge leaves stash in the list
  const res = await runGit(ctx.repoRoot, ['reset', '--merge']);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not abort operation'), 400);
}

export async function saveGitStash(projectPath: string, message?: string): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const args = ['stash', 'push', '--include-untracked'];
  if (message?.trim()) args.push('-m', message.trim());
  const res = await runGit(ctx.repoRoot, args);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not stash changes'), 400);
}

export async function applyGitStash(
  projectPath: string,
  ref: string,
): Promise<{ conflicted: boolean }> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const res = await runGit(ctx.repoRoot, ['stash', 'apply', ref]);
  if (!res.ok) {
    const out = `${res.stdout.toString('utf8')}\n${res.stderr}`;
    if (/CONFLICT/i.test(out)) return { conflicted: true };
    throw new StoreError(gitErrorMessage(res.stderr, 'Could not apply stash'), 400);
  }
  return { conflicted: false };
}

export async function dropGitStash(projectPath: string, ref: string): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const res = await runGit(ctx.repoRoot, ['stash', 'drop', ref]);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not delete stash'), 400);
}

/** Reads `git remote -v`, and ALWAYS sanitizes the addresses (`GIT.md`, "Remotes"). */
function parseRemotes(text: string): GitRemoteInfo[] {
  const remoteMap = new Map<string, GitRemoteInfo>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim());
    if (!m) continue;
    const [, name, rawUrl, kind] = m;
    const safeUrl = sanitizeRemoteUrl(rawUrl);
    const existing = remoteMap.get(name) ?? {
      name,
      url: safeUrl,
      fetchUrl: safeUrl,
      pushUrl: safeUrl,
    };
    if (kind === 'fetch') {
      existing.fetchUrl = safeUrl;
      existing.url = safeUrl;
    } else {
      existing.pushUrl = safeUrl;
    }
    remoteMap.set(name, existing);
  }
  return [...remoteMap.values()];
}

/** The remotes a project's repository has now; none without a repository. */
export async function listGitRemotes(projectPath: string): Promise<GitRemoteInfo[]> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) return [];
  const res = await runGit(ctx.repoRoot, ['remote', '-v']);
  return res.ok ? parseRemotes(res.stdout.toString('utf8')) : [];
}

/**
 * Links a branch an agent just pushed for the first time to its new remote branch, as the first Push in the Git Panel
 * does. Only a local branch with the same name that has what was pushed, and that isn't linked yet.
 */
export async function linkPushedBranch(
  projectPath: string,
  remote: string,
  branch: string,
  commit: string,
): Promise<boolean> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) return false;
  const local = await runGit(ctx.repoRoot, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
  if (!local.ok || local.stdout.toString('utf8').trim() !== commit) return false;
  const linked = await runGit(ctx.repoRoot, ['config', '--get', `branch.${branch}.merge`]);
  if (linked.ok) return false;
  for (const [key, value] of [
    ['remote', remote],
    ['merge', `refs/heads/${branch}`],
  ]) {
    const res = await runGit(ctx.repoRoot, ['config', `branch.${branch}.${key}`, value!]);
    if (!res.ok) return false;
  }
  return true;
}

export async function addGitRemote(projectPath: string, name: string, url: string): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const cleanName = name.trim();
  const cleanUrl = url.trim();
  if (!cleanName || !cleanUrl) {
    throw new StoreError('Remote name and address are required.', 400);
  }
  if (hasEmbeddedCredentials(cleanUrl)) {
    throw new StoreError(
      'Remote address cannot contain a password, token, or key. Use your server Git login instead.',
      400,
    );
  }
  const existing = await runGit(ctx.repoRoot, ['remote']);
  const names = (existing.ok ? existing.stdout.toString('utf8') : '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (names.includes(cleanName)) {
    throw new StoreError(`A remote named "${cleanName}" already exists.`, 409);
  }
  const res = await runGit(ctx.repoRoot, ['remote', 'add', cleanName, cleanUrl]);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not add remote'), 400);
}

export async function setGitRemoteUrl(
  projectPath: string,
  name: string,
  url: string,
): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const cleanName = name.trim();
  const cleanUrl = url.trim();
  if (!cleanName || !cleanUrl) {
    throw new StoreError('Remote name and address are required.', 400);
  }
  if (hasEmbeddedCredentials(cleanUrl)) {
    throw new StoreError(
      'Remote address cannot contain a password, token, or key. Use your server Git login instead.',
      400,
    );
  }
  const res = await runGit(ctx.repoRoot, ['remote', 'set-url', cleanName, cleanUrl]);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not update remote'), 400);
}

export async function removeGitRemote(projectPath: string, name: string): Promise<void> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const cleanName = name.trim();
  if (!cleanName) throw new StoreError('Remote name is required.', 400);
  const res = await runGit(ctx.repoRoot, ['remote', 'remove', cleanName]);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not remove remote'), 400);
}

// ============================================================================
// History (Read-Only) (`GIT.md` lines 100–104)
// ============================================================================

export async function getGitHistory(projectPath: string, limit = 50): Promise<GitCommitSummary[]> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) return [];
  const n = Math.min(200, Math.max(1, Math.floor(limit)));
  const res = await runGit(ctx.repoRoot, [
    'log',
    `-n`,
    String(n),
    '--format=%H%x00%h%x00%s%x00%an%x00%cr%x00%at%x1e',
  ]);
  if (!res.ok) return [];
  const commits: GitCommitSummary[] = [];
  for (const chunk of res.stdout.toString('utf8').split('\x1e')) {
    const trimmed = chunk.replace(/^\r?\n/, '');
    if (!trimmed) continue;
    const [hash, shortHash, subject, author, relativeTime, atStr] = trimmed.split('\0');
    if (!hash) continue;
    commits.push({
      hash,
      shortHash: shortHash || hash.slice(0, 7),
      subject: subject || '(no message)',
      author: author || '',
      relativeTime: relativeTime || '',
      timestamp: (Number.parseInt(atStr ?? '0', 10) || 0) * 1000,
    });
  }
  return commits;
}

export async function getGitCommitFiles(
  projectPath: string,
  hash: string,
): Promise<GitCommitFile[]> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  if (!/^[0-9a-f]{4,40}$/i.test(hash.trim())) {
    throw new StoreError('Invalid commit hash', 400);
  }
  const res = await runGit(ctx.repoRoot, [
    'diff-tree',
    '--no-commit-id',
    '--name-status',
    '-r',
    '-z',
    '--root',
    hash.trim(),
  ]);
  if (!res.ok) throw new StoreError(gitErrorMessage(res.stderr, 'Could not inspect commit'), 400);

  const tokens = res.stdout.toString('utf8').split('\0');
  const files: GitCommitFile[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const status = tokens[i];
    if (!status) continue;
    const code = status[0];
    let repoPath: string;
    if (code === 'R' || code === 'C') {
      // status \0 oldPath \0 newPath
      repoPath = tokens[i + 2] ?? '';
      i += 2;
    } else {
      repoPath = tokens[i + 1] ?? '';
      i += 1;
    }
    if (!repoPath) continue;
    const mapped = mapRepoPathToProject(ctx, repoPath);
    files.push({
      ...mapped,
      mark: code === 'A' ? 'A' : code === 'D' ? 'D' : 'M',
    });
  }
  return files;
}

export async function getGitCommitFileView(
  projectPath: string,
  hash: string,
  repoPath: string,
): Promise<GitCommitFileViewResponse> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);
  const cleanHash = hash.trim();
  if (!/^[0-9a-f]{4,40}$/i.test(cleanHash)) {
    throw new StoreError('Invalid commit hash', 400);
  }

  const diffRes = await runGit(ctx.repoRoot, [
    'show',
    '--format=',
    '--no-ext-diff',
    '--unified=3',
    cleanHash,
    '--',
    repoPath,
  ]);
  const diffText = diffRes.ok ? diffRes.stdout.toString('utf8') : '';
  let diff: import('@sink/shared').FileDiff | null = null;
  if (diffText.trim()) {
    const parsed = parseUnifiedDiff(diffText);
    if (parsed.lines.length > 0) {
      diff = {
        path: repoPath,
        status: 'modified',
        additions: parsed.additions,
        deletions: parsed.deletions,
        unifiedDiff: diffText,
        lines: parsed.lines,
      };
    }
  }

  const showRes = await runGit(ctx.repoRoot, ['show', `${cleanHash}:${repoPath}`]);
  if (!showRes.ok) {
    // Deleted in this commit — show parent version if available
    const parentRes = await runGit(ctx.repoRoot, ['show', `${cleanHash}^:${repoPath}`]);
    if (!parentRes.ok) {
      return { hash: cleanHash, path: repoPath, binary: false, deleted: true, diff };
    }
    const decoded = detectEncodingAndDecode(parentRes.stdout);
    if (decoded.binary) {
      return { hash: cleanHash, path: repoPath, binary: true, deleted: true, diff };
    }
    return {
      hash: cleanHash,
      path: repoPath,
      binary: false,
      deleted: true,
      content: decoded.text ?? '',
      diff,
    };
  }

  const decoded = detectEncodingAndDecode(showRes.stdout);
  if (decoded.binary) {
    return { hash: cleanHash, path: repoPath, binary: true, deleted: false, diff };
  }
  return {
    hash: cleanHash,
    path: repoPath,
    binary: false,
    deleted: false,
    content: decoded.text ?? '',
    diff,
  };
}

// ============================================================================
// Write Commit Message via LiteLLM or a provider (`GIT.md` "Actions"; going public, step 7e)
// ============================================================================

const MAX_COMMIT_DIFF_CHARS = 120_000;

export async function generateCommitMessageViaLiteLLM(
  projectPath: string,
  modelId: string,
  litellm: LiteLLMManager,
): Promise<string> {
  const ctx = await resolveRepoContext(projectPath);
  if (!ctx) throw new StoreError('Not a Git repository', 400);

  const diffRes = await runGit(ctx.repoRoot, ['diff', '--cached', '--no-ext-diff']);
  if (!diffRes.ok) {
    throw new StoreError(gitErrorMessage(diffRes.stderr, 'Could not read staged changes'), 400);
  }
  const diff = diffRes.stdout.toString('utf8').trim();
  if (!diff) {
    throw new StoreError('Stage at least one file first.', 400);
  }

  const runtime = litellm.getRuntimeConfig();
  let target: CommitModelTarget & { model: string; contextWindow?: number };
  const found = providerOfModel(runtime, ['openai', 'google'], modelId);
  if (found) {
    // A model of an OpenAI-compatible or Google-format provider in Settings → Providers, named like the harnesses name
    // it.
    if (found === 'gone') {
      throw new StoreError(
        'The provider of this model is no longer in Settings → Providers. Choose another in the Git Module options.',
        400,
      );
    }
    if (found.provider.offline) throw new StoreError(`${found.provider.name} is offline.`, 503);
    const google = found.provider.models.google !== undefined;
    target = {
      // The Gemini API's address holds its version; a model's answer is asked at `models/<model>:generateContent`.
      chatUrl: google
        ? `${googleBase(found.provider.address)}/models/${encodeURIComponent(found.model)}:generateContent`
        : `${openAIBase(found.provider.address)}/chat/completions`,
      apiKey: found.provider.key ?? '',
      format: google ? 'google' : 'openai',
      model: found.model,
      contextWindow: modelsIn(found.provider, ['openai', 'google']).find(
        (m) => m.name === found.model,
      )?.contextWindow,
    };
  } else {
    // A plain name was LiteLLM's own before step 10b; LiteLLM's models are now its provider's.
    throw new StoreError(
      'Choose the model again in the Git Module options: LiteLLM’s models are now in its provider’s group.',
      400,
    );
  }

  const maxChars = target.contextWindow
    ? Math.min(MAX_COMMIT_DIFF_CHARS, Math.max(8_000, Math.floor(target.contextWindow * 2.5)))
    : MAX_COMMIT_DIFF_CHARS;

  if (diff.length > maxChars) {
    throw new StoreError(
      'The staged changes are too large for this model to write a commit message.',
      413,
    );
  }

  return askModelForCommitMessage(target, target.model, diff);
}
