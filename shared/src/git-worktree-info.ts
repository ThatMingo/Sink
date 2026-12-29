/** One worktree of a repository, as the Git Panel and Settings → Storage show it. */
export interface GitWorktreeInfo {
  path: string;
  name: string;
  branch: string | null;
  head: string;
  isMain: boolean;
  madeBySink: boolean;
  baseBranch?: string;
  ownerProjectId?: string;
  ownerProjectName?: string;
  hasChanges: boolean;
  isMerged: boolean;
  /** Git could not look into the worktree: `hasChanges` says nothing then. */
  changesUnknown?: boolean;
  /** An agent works in a project of this repository, so maybe in this worktree: Sink can't know in which folder. */
  hasActiveWork?: boolean;
}
