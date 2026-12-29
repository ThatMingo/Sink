import type { GitWorktreeInfo } from '@sink/shared';

// What the Git Panel says about Merge and Delete on a worktree (`GIT.md`, "Worktrees").

/** Why Merge is grayed out, or undefined when it isn't. */
export function mergeWorktreeBlocked(
  wt: GitWorktreeInfo,
  /** The project's own folder has uncommitted changes. */
  hasUncommitted: boolean,
): string | undefined {
  if (wt.hasChanges) return 'Commit the worktree changes first.';
  if (wt.changesUnknown) return 'Git could not look into the worktree.';
  if (hasUncommitted) return 'Commit or stash uncommitted changes in this folder first.';
  if (!wt.branch) return 'Worktree has no branch to merge.';
  return undefined;
}

/** Why Delete is grayed out, or undefined when it isn't. */
export function deleteWorktreeBlocked(
  wt: GitWorktreeInfo,
  projectId: string | null | undefined,
): string | undefined {
  if (wt.ownerProjectId && wt.ownerProjectId !== projectId)
    return `Belongs to ${wt.ownerProjectName ?? 'another project'}.`;
  if (wt.hasActiveWork) return 'An agent is working in this repository, maybe in this worktree.';
  return undefined;
}

/** What the dialog says that Delete takes away. */
export function deleteWorktreeWords(wt: GitWorktreeInfo): string {
  if (wt.hasChanges)
    return 'Its folder and uncommitted changes will be deleted. Its branch stays unless already merged.';
  if (wt.changesUnknown)
    return 'Git could not look into it, so it may hold uncommitted changes. Its folder will be deleted with them. Its branch stays unless already merged.';
  if (wt.isMerged)
    return 'Its folder and merged branch will be deleted. Any sessions in it become read-only.';
  return 'Its folder will be deleted and its branch stays. Any sessions in it become read-only.';
}
