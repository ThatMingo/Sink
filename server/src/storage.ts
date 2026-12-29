import fs from 'node:fs';
import path from 'node:path';
import type { HarnessId, Session, StorageItem, StorageReport } from '@sink/shared';
import { harnessInfo, harnessTraits } from '@sink/shared';
import { getGitStatus } from './git-panel.js';
import { deleteGitWorktree, type WorktreeMetadataStore } from './git-worktrees.js';
import { runGit } from './git.js';
import type { SessionManager } from './session-manager.js';
import { StoreError, type SinkStore } from './store.js';
import type { SinkConfig } from './config.js';
import { runSinkToolAsync } from './sink-tools.js';
import { workspaceHost } from './workspace/host.js';
import { lookAt } from './workspace/look.js';

/**
 * Settings → Storage (SETTINGS.md "Storage"): everything Sink keeps on disk, apart from its settings,
 * with each item's size and Delete. Sizes are worked out only when asked (while the section is shown),
 * never in the background. Harness data never shows: the harness owns it (HARNESSES.md).
 */

/** The npm packages each harness's Install puts into Sink's harness folder (see each connector). Claude Code's
 * SDK library is only there from older Installs (Sink now uses its own copy); it still counts until removed. */
const HARNESS_PACKAGES: Partial<Record<HarnessId, string[]>> = {
  claude: ['@anthropic-ai/claude-code', '@anthropic-ai/claude-agent-sdk'],
  codex: ['@openai/codex'],
  pi: ['@earendil-works/pi-coding-agent', '@tintinweb/pi-subagents', '@pi-kit/permissions'],
  dsh: ['@deepseek-ai/dsh'],
};

function fileBytes(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/** Bytes of a folder and everything in it. Links are not followed. */
async function folderBytes(dir: string): Promise<number> {
  try {
    if (!fs.existsSync(dir)) return 0;
    // `du` is much faster than walking big folders (worktrees, node_modules) in JavaScript.
    const stdout = await runSinkToolAsync('du', ['-sk', dir], {
      timeout: 60_000,
      maxBuffer: 1024 * 1024,
    });
    const kb = Number.parseInt(stdout.trim().split(/\s+/)[0] ?? '', 10);
    if (Number.isFinite(kb)) return kb * 1024;
  } catch {
    // fall back to walking
  }
  let total = 0;
  const walk = (p: string): void => {
    let st: fs.Stats;
    try {
      st = fs.lstatSync(p);
    } catch {
      return;
    }
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p)) walk(path.join(p, name));
    } else total += st.size;
  };
  walk(dir);
  return total;
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const sessionName = (s: Session): string => s.customLabel || s.title || 'Untitled session';

export interface StorageDeps {
  config: SinkConfig;
  store: SinkStore;
  sessionManager: SessionManager;
  worktreeStore: WorktreeMetadataStore;
}

interface Working {
  bySession: Map<string, string>;
  byProject: Map<string, string>;
  byHarness: Map<HarnessId, string>;
}

function workingSessions(deps: StorageDeps): Working {
  const summary = deps.sessionManager.getRunningWorkSummary();
  const bySession = new Map<string, string>();
  const byProject = new Map<string, string>();
  const byHarness = new Map<HarnessId, string>();
  for (const t of summary.activeTurns) {
    bySession.set(t.sessionId, t.sessionTitle);
    if (!byProject.has(t.projectId)) byProject.set(t.projectId, t.sessionTitle);
    if (!byHarness.has(t.harnessId)) byHarness.set(t.harnessId, t.sessionTitle);
  }
  return { bySession, byProject, byHarness };
}

const usedBy = (title: string): string =>
  `“${title}” is working and uses this. Delete it after the session finishes.`;

/** The harness still has a session when it named it and Sink can still read it there. */
const harnessHas = (s: Session): boolean => Boolean(s.externalSessionId) && !s.readOnly;

/** Bytes of a folder in the Workspace (worktrees): the Workspace's `du`, links not followed. 0 when it can't say. */
async function workspaceFolderBytes(dir: string): Promise<number> {
  try {
    return await (await workspaceHost()).client.du(dir, { timeoutMs: 90_000 });
  } catch {
    return 0;
  }
}

async function repoMainFolder(worktreePath: string): Promise<string | null> {
  if (!(await lookAt(worktreePath).catch(() => null))) return null;
  const res = await runGit(worktreePath, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]);
  if (!res.ok) return null;
  const common = res.stdout.toString('utf8').trim();
  return common ? path.dirname(common) : null;
}

export async function buildStorageReport(deps: StorageDeps): Promise<StorageReport> {
  const { config, store, worktreeStore } = deps;
  const working = workingSessions(deps);
  const items: StorageItem[] = [];
  await store.refreshProjectFolders();
  const projects = store.listProjects();
  const projectIds = new Set(projects.map((p) => p.id));

  for (const project of projects) {
    const group = project.name;
    const sessions = store.listSessions(project.id);
    const busy = working.byProject.get(project.id);

    // Session copies, with the attachments their messages carry.
    let copyBytes = 0;
    const counted = new Set<string>();
    for (const s of sessions) {
      copyBytes += fileBytes(store.sessionCopyPath(s.id));
      for (const id of store.sessionCopyAttachmentIds(s.id)) {
        if (counted.has(id)) continue;
        counted.add(id);
        copyBytes += store.attachmentBytes(id);
      }
    }
    const kept = sessions.filter(harnessHas);
    const leaving = sessions.filter((s) => !harnessHas(s));
    if (copyBytes > 0) {
      const lose: string[] = [];
      if (kept.length)
        lose.push(
          `${plural(kept.length, 'session')} the harness still has: nothing is lost, Sink makes a new session copy from the harness.`,
        );
      if (leaving.length)
        lose.push(
          `${plural(leaving.length, 'session')} the harness no longer has leave the Project–Sessions tree: ${leaving.map(sessionName).join(', ')}.`,
        );
      items.push({
        id: `session-copies:${project.id}`,
        kind: 'session-copies',
        group,
        label: 'Session copies',
        detail: plural(sessions.length, 'session'),
        sizeBytes: copyBytes,
        deleteBlockedReason: busy ? usedBy(busy) : undefined,
        loses: lose,
      });
    }

    let branchBytes = 0;
    for (const s of sessions) branchBytes += await folderBytes(store.branchRecordsDir(s.id));
    if (branchBytes > 0) {
      items.push({
        id: `branch-records:${project.id}`,
        kind: 'branch-records',
        group,
        label: 'Branch records',
        detail: 'With the file copies Undo turn uses',
        sizeBytes: branchBytes,
        deleteBlockedReason: busy ? usedBy(busy) : undefined,
        loses: ['Turns that ran before can no longer be undone.'],
      });
    }

    const { sessions: withDrafts, blankDraft } = store.projectDraftsAndQueues(project.id);
    let draftBytes = 0;
    let drafts = 0;
    let queued = 0;
    const draftAttachments = new Set<string>();
    for (const s of withDrafts) {
      draftBytes += Buffer.byteLength(JSON.stringify({ d: s.draft, q: s.queuedMessages }));
      if (s.draft.text || s.draft.attachments.length) drafts += 1;
      queued += s.queuedMessages.length;
      for (const a of s.draft.attachments) draftAttachments.add(a.id);
      for (const q of s.queuedMessages)
        for (const a of q.attachments ?? []) draftAttachments.add(a.id);
    }
    if (blankDraft) {
      drafts += 1;
      draftBytes += Buffer.byteLength(JSON.stringify(blankDraft));
      for (const a of blankDraft.attachments) draftAttachments.add(a.id);
    }
    for (const id of draftAttachments) draftBytes += store.attachmentBytes(id);
    if (drafts + queued > 0) {
      const queuedBusy = withDrafts.find(
        (s) => s.queuedMessages.length > 0 && working.bySession.has(s.id),
      );
      items.push({
        id: `drafts:${project.id}`,
        kind: 'drafts',
        group,
        label: 'Composer drafts and queued messages',
        detail: [
          drafts ? plural(drafts, 'draft') : '',
          queued ? plural(queued, 'queued message') : '',
        ]
          .filter(Boolean)
          .join(', '),
        sizeBytes: draftBytes,
        deleteBlockedReason: queuedBusy ? usedBy(sessionName(queuedBusy)) : undefined,
        loses: [
          `The text typed but not sent, with its attachments, and the queued messages of ${project.name}.`,
        ],
      });
    }
  }

  // Worktrees: the ones Sink made and the ones made outside Sink, each under the project it belongs to.
  const seen = new Set<string>();
  for (const project of projects) {
    if (project.missing) continue;
    let status;
    try {
      status = await getGitStatus(project.path, {
        includeWorktrees: true,
        worktreeStore,
        store,
        foldersAtWork: deps.sessionManager.foldersAtWork(),
        agentWorkingInFolder: deps.sessionManager.hasActiveWorkInProject(project.id),
      });
    } catch {
      continue;
    }
    for (const wt of status.worktrees ?? []) {
      if (wt.isMain || seen.has(wt.path)) continue;
      if (
        wt.ownerProjectId &&
        wt.ownerProjectId !== project.id &&
        projectIds.has(wt.ownerProjectId)
      )
        continue;
      seen.add(wt.path);
      const sessions = store
        .listSessions(project.id)
        .filter((s) => s.worktreeBranch && wt.branch && s.worktreeBranch === wt.branch);
      const busySession = sessions.find((s) => working.bySession.has(s.id));
      const lose: string[] = [
        'The worktree’s folder. Its branch stays, unless the branch is merged.',
      ];
      if (wt.hasChanges) lose.push('The worktree’s uncommitted changes.');
      if (wt.changesUnknown)
        lose.push('Uncommitted changes, if there are any: Git could not look into the worktree.');
      if (sessions.length)
        lose.push(
          `These sessions become read-only sessions: ${sessions.map(sessionName).join(', ')}.`,
        );
      items.push({
        id: `worktree:${project.id}:${wt.path}`,
        kind: 'worktree',
        group: project.name,
        label: `Worktree ${wt.name}`,
        detail: wt.branch ? `Branch ${wt.branch}` : undefined,
        madeOutsideSink: !wt.madeBySink,
        sizeBytes: await workspaceFolderBytes(wt.path),
        deleteBlockedReason: busySession
          ? usedBy(sessionName(busySession))
          : wt.hasActiveWork
            ? 'A session is working in this project. Delete it after the session finishes.'
            : undefined,
        loses: lose,
      });
    }
  }

  // Worktrees that Sink made for a removed project, until they're deleted.
  for (const record of worktreeStore.list()) {
    if (projectIds.has(record.projectId) || seen.has(record.path)) continue;
    seen.add(record.path);
    items.push({
      id: `worktree:removed:${record.path}`,
      kind: 'worktree',
      group: 'Removed projects',
      label: `Worktree ${path.basename(record.path)}`,
      detail: `Made for a removed project · ${record.branch}`,
      sizeBytes: await workspaceFolderBytes(record.path),
      loses: [
        'The worktree’s folder and any uncommitted changes in it. Its branch stays, unless the branch is merged.',
      ],
    });
  }

  // The kept data of each removed project, as one item.
  for (const kept of store.listKeptProjectData()) {
    let bytes = 0;
    for (const s of kept.sessions) {
      bytes += fileBytes(store.sessionCopyPath(s.id));
      bytes += await folderBytes(store.branchRecordsDir(s.id));
    }
    if (kept.draft) bytes += Buffer.byteLength(JSON.stringify(kept.draft));
    items.push({
      id: `kept-project:${kept.path}`,
      kind: 'kept-project',
      group: 'Removed projects',
      label: path.basename(kept.path) || kept.path,
      detail: `Kept data · ${plural(kept.sessions.length, 'session')}${kept.draft ? ', a draft' : ''}`,
      sizeBytes: bytes,
      loses: [
        'Everything Sink kept for this folder when the project was removed. Adding the folder again no longer brings it back.',
      ],
    });
  }

  // Harnesses: the lists each last reported, and the harnesses Sink installed.
  const added = store.getSettings().harnesses.added;
  for (const id of store.capabilityHarnessIds()) {
    const bytes = store.capabilitiesBytes(id);
    if (!bytes) continue;
    const name = harnessInfo(id, added).displayName;
    items.push({
      id: `harness-lists:${id}`,
      kind: 'harness-lists',
      group: 'Harnesses',
      label: `${name}: lists for the Chat`,
      detail: 'Models, effort levels and commands it last reported',
      sizeBytes: bytes,
      loses: [
        `Until ${name} reports them again, the model picker, effort picker and command list are empty for ${name}.`,
      ],
    });
  }
  // The harness folder is in the Workspace: looked at and measured there.
  const modules = path.join(config.harnessesDir, 'node_modules');
  const { client } = await workspaceHost();
  for (const [id, packages] of Object.entries(HARNESS_PACKAGES) as Array<[HarnessId, string[]]>) {
    const dirs: string[] = [];
    for (const p of packages) {
      const dir = path.join(modules, ...p.split('/'));
      if ((await lookAt(dir, config.harnessesDir).catch(() => null))?.type === 'directory')
        dirs.push(dir);
    }
    // Codex's program comes in a second package for this computer (e.g. @openai/codex-linux-x64).
    const platformPrefix = harnessTraits(id).platformPackagePrefix;
    const [scope, namePrefix] = platformPrefix?.split('/') ?? [];
    if (scope && namePrefix) {
      const inScope = await client
        .list(path.join(modules, scope), { within: config.harnessesDir })
        .catch(() => ({ entries: [] }));
      for (const entry of inScope.entries) {
        if (entry.name.startsWith(namePrefix) && entry.type === 'directory')
          dirs.push(path.join(modules, scope, entry.name));
      }
    }
    if (!dirs.length) continue;
    let bytes = 0;
    for (const d of dirs) bytes += await workspaceFolderBytes(d);
    const name = harnessInfo(id, added).displayName;
    const busy = working.byHarness.get(id);
    items.push({
      id: `harness:${id}`,
      kind: 'harness',
      group: 'Harnesses',
      label: name,
      detail: 'Installed by Sink',
      sizeBytes: bytes,
      deleteBlockedReason: busy ? usedBy(busy) : undefined,
      loses: [`${name}'s program. Its sessions and its own files stay; Install brings it back.`],
    });
  }

  // Anything else Sink keeps on disk.
  const { ids: unused, problem } = store.unusedAttachments();
  if (problem) {
    items.push({
      id: 'other:attachments',
      kind: 'other',
      group: 'Other',
      label: 'Unused attachments',
      sizeBytes: 0,
      deleteBlockedReason: `${problem}, so it doesn't know which attachments are still in use.`,
      loses: [],
    });
  } else if (unused.length) {
    items.push({
      id: 'other:attachments',
      kind: 'other',
      group: 'Other',
      label: 'Unused attachments',
      detail: `${plural(unused.length, 'file')} that no message, draft or session copy has used for a week`,
      sizeBytes: unused.reduce((n, id) => n + store.attachmentBytes(id), 0),
      loses: [
        'Nothing that shows anywhere in Sink. Only a draft on a phone that is older than a week could still have one.',
      ],
    });
  }
  const layoutBytes = store.layoutFiles().reduce((n, f) => n + fileBytes(f), 0);
  if (layoutBytes) {
    items.push({
      id: 'other:layout',
      kind: 'other',
      group: 'Other',
      label: 'Saved layout',
      sizeBytes: layoutBytes,
      deleteBlockedReason: 'Use Reset Layout in Settings → Layout.',
      loses: [],
    });
  }
  const listBytes = [
    'projects.json',
    'sessions.json',
    'project-commands.json',
    'worktrees.json',
  ].reduce((n, f) => n + fileBytes(path.join(config.dataDir, f)), 0);
  if (listBytes) {
    items.push({
      id: 'other:lists',
      kind: 'other',
      group: 'Other',
      label: 'Projects, sessions and saved Run and Test commands',
      detail: 'The lists Sink keeps of them',
      sizeBytes: listBytes,
      deleteBlockedReason:
        'Remove projects in the Project–Sessions Panel, and commands in the Run and Test Panels.',
      loses: [],
    });
  }

  return {
    items,
    totalBytes: items.reduce((n, i) => n + i.sizeBytes, 0),
    measuredAt: new Date().toISOString(),
  };
}

export interface StorageDeleteResult {
  /** Sessions whose stored copy changed, for the browsers to update. */
  updatedSessions: Session[];
  removedSessionIds: string[];
  harnessesChanged: boolean;
  /** Not all of it could be deleted: what stayed, and why. The rest is gone. */
  problem?: string;
}

/** Does the same for each one, also after one failed, and says how many are left. */
function forEachChat(result: StorageDeleteResult, all: Session[], act: (s: Session) => void) {
  const problems: string[] = [];
  for (const session of all) {
    try {
      act(session);
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (problems.length)
    result.problem = `${problems.length} of ${plural(all.length, 'session')} could not be deleted. ${problems[0]}`;
}

/** Deletes one item of Settings → Storage. Refused while a working session uses it. */
export async function deleteStorageItem(
  deps: StorageDeps,
  itemId: string,
): Promise<StorageDeleteResult> {
  const { store, worktreeStore, sessionManager } = deps;
  const report = await buildStorageReport(deps);
  const item = report.items.find((i) => i.id === itemId);
  if (!item) throw new StoreError('That item is no longer there. Refresh Settings → Storage.', 404);
  if (item.deleteBlockedReason) throw new StoreError(item.deleteBlockedReason, 409);
  const result: StorageDeleteResult = {
    updatedSessions: [],
    removedSessionIds: [],
    harnessesChanged: false,
  };
  const [, ...rest] = itemId.split(':');
  const arg = rest.join(':');

  switch (item.kind) {
    case 'session-copies': {
      forEachChat(result, store.listSessions(arg), (s) => {
        const keep = harnessHas(s);
        store.deleteSessionCopy(s.id, keep);
        if (!keep) result.removedSessionIds.push(s.id);
      });
      break;
    }
    case 'branch-records':
      forEachChat(result, store.listSessions(arg), (s) => store.deleteBranchRecords(s.id));
      break;
    case 'drafts':
      result.updatedSessions = store.clearProjectDraftsAndQueues(arg);
      break;
    case 'kept-project':
      store.deleteKeptProjectData(arg);
      break;
    case 'worktree': {
      const [owner, ...p] = arg.split(':');
      const wtPath = p.join(':');
      const project = owner === 'removed' ? null : store.getProject(owner);
      const repo = project?.path ?? (await repoMainFolder(wtPath));
      if (repo) {
        await deleteGitWorktree(repo, wtPath, worktreeStore, () => sessionManager.foldersAtWork());
      } else {
        // The folder is already gone: only Sink's record of it is left.
        worktreeStore.removeByPath(wtPath);
      }
      break;
    }
    case 'harness-lists':
      store.clearCapabilities(arg as HarnessId);
      result.harnessesChanged = true;
      break;
    case 'harness': {
      const res = await sessionManager.uninstallHarness(arg as HarnessId);
      if (!res.ok)
        throw new StoreError(res.error || res.message || 'Could not delete the harness', 500);
      result.harnessesChanged = true;
      break;
    }
    case 'other':
      if (item.id === 'other:attachments') store.deleteUnusedAttachments();
      break;
  }
  return result;
}
