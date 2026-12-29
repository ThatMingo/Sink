import path from 'node:path';
import { gitIgnored, runGit } from './git.js';
import { resolveRepoContext } from './git-panel.js';
import { workspaceHost } from './workspace/host.js';
import type { WatchConnection } from './workspace/live.js';

// ============================================================================
// Live Git Repository Watcher (`GIT.md` lines 11 & 32)
// ============================================================================

/** A burst of changes is told once, this long after the last one… */
const QUIET_MS = 200;
/** …and while they never stop (a build, an install) at least this often. */
const LONGEST_WAIT_MS = 2000;

interface ProjectWatch {
  watches: WatchConnection[];
  timer: NodeJS.Timeout | null;
  /** When the oldest change that wasn't told yet came. */
  since: number | null;
  /** Names in the repository that changed; '' is "something, not known what". */
  names: Set<string>;
  closed: boolean;
}

/**
 * Tells the screens when a project's repository changed, while a Git Panel or the File Explorer shows it: every folder
 * of the repository (also those above the project folder, as Git shows them too), Git's own folder and its branches are
 * watched in the Workspace. Changes in files that Git ignores (`node_modules`, build results) are not told. After a
 * lost connection the Workspace can't say what changed, so the screens are told to look again.
 */
export class GitWatchManager {
  private readonly clientWatches = new Map<string, string>(); // clientId -> projectId
  private readonly projectWatchers = new Map<string, ProjectWatch>();
  private readonly resolveProjectPath: (projectId: string) => string | null;
  private readonly onGitChanged: (projectId: string) => void;

  constructor(opts: {
    resolveProjectPath: (projectId: string) => string | null;
    onGitChanged: (projectId: string) => void;
  }) {
    this.resolveProjectPath = opts.resolveProjectPath;
    this.onGitChanged = opts.onGitChanged;
  }

  setClientWatch(clientId: string, projectId: string | null): void {
    if (!projectId) {
      this.clientWatches.delete(clientId);
    } else {
      this.clientWatches.set(clientId, projectId);
    }
    void this.reconcile();
  }

  removeClient(clientId: string): void {
    if (this.clientWatches.delete(clientId)) {
      void this.reconcile();
    }
  }

  private close(record: ProjectWatch): void {
    record.closed = true;
    if (record.timer) clearTimeout(record.timer);
    for (const w of record.watches) w.close();
  }

  private async reconcile(): Promise<void> {
    const desired = new Set(this.clientWatches.values());

    for (const [pid, record] of this.projectWatchers.entries()) {
      if (!desired.has(pid)) {
        this.close(record);
        this.projectWatchers.delete(pid);
      }
    }

    for (const pid of desired) {
      if (this.projectWatchers.has(pid)) continue;
      const projectPath = this.resolveProjectPath(pid);
      if (!projectPath) continue;
      // Taken now, so a second reconcile while this one waits doesn't start the same watches again.
      const record: ProjectWatch = {
        watches: [],
        timer: null,
        since: null,
        names: new Set(),
        closed: false,
      };
      this.projectWatchers.set(pid, record);

      let client;
      let ctx;
      try {
        [{ client }, ctx] = await Promise.all([workspaceHost(), resolveRepoContext(projectPath)]);
      } catch {
        if (this.projectWatchers.get(pid) === record) this.projectWatchers.delete(pid);
        continue;
      }
      // A worktree's branches are in the folder of the repository it belongs to.
      const common = ctx
        ? await runGit(projectPath, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
        : null;
      const commonDir = common?.ok ? common.stdout.toString('utf8').trim() : (ctx?.gitDir ?? '');
      if (record.closed) continue;

      const root = ctx?.repoRoot ?? path.resolve(projectPath);
      const tell = async () => {
        record.timer = null;
        record.since = null;
        const names = [...record.names];
        record.names.clear();
        if (!names.includes('')) {
          const ignored = await gitIgnored(root, names);
          if (names.every((name) => ignored.has(name))) return;
        }
        if (!record.closed) this.onGitChanged(pid);
      };
      const changed = (names: string[]) => {
        if (record.closed || names.length === 0) return;
        for (const name of names) record.names.add(name);
        const now = Date.now();
        record.since ??= now;
        if (record.timer) clearTimeout(record.timer);
        const wait = Math.min(QUIET_MS, Math.max(0, record.since + LONGEST_WAIT_MS - now));
        record.timer = setTimeout(() => void tell(), wait);
      };
      const inGit = () => changed(['']);
      // A folder that isn't there (a repository with no branch yet) is simply not watched, as before.
      record.watches.push(
        client.watch(root, {
          recursive: true,
          // Git's own folder has its own watches below: most of what changes in there says nothing new.
          onChanges: (names) => changed(names.filter((name) => !/(^|\/)\.git(\/|$)/.test(name))),
        }),
      );
      if (ctx) {
        for (const folder of new Set([ctx.gitDir, commonDir])) {
          record.watches.push(client.watch(folder, { onChanges: inGit }));
        }
        record.watches.push(
          client.watch(path.join(commonDir, 'refs'), { recursive: true, onChanges: inGit }),
        );
      }
    }
  }

  getActiveWatcherCount(): number {
    return this.projectWatchers.size;
  }

  closeAll(): void {
    for (const record of this.projectWatchers.values()) this.close(record);
    this.projectWatchers.clear();
    this.clientWatches.clear();
  }
}
