import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  canRevealPanel,
  panelOffNote,
  moduleTurnOnNote,
  type GitBranchInfo,
  type GitChangedFile,
  type GitCommitFile,
  type GitCommitSummary,
  type GitRemoteInfo,
  type GitStashEntry,
  type GitStatusResponse,
  type GitWorktreeInfo,
  type Project,
  type Session,
  type SinkSettings,
} from '@sink/shared';
import { works } from '../lib/session-works';
import {
  deleteWorktreeBlocked,
  deleteWorktreeWords,
  mergeWorktreeBlocked,
} from '../lib/worktree-words';
import { type AwaitedMessage, useCommitMessage } from '../lib/commit-message';
import { useCommitModelProblem } from '../lib/commit-message-models';
import { api } from '../state/api';
import { reportLoadError } from '../lib/report-error';
import { githubApi } from '../state/github-api';
import { GitRemoteRows } from './GitRemoteRows';
import { useGitHubAccount } from '../lib/use-github-account';
import { useSink } from '../state/store';
import { gitChangedTopic, requestOpenFile, setGitChangedCount } from '../state/workspace-events';
import { GitSyncButtons } from './GitSyncButtons';
import { useEditLayout } from './layout/EditLayoutContext';
import {
  SinkButton,
  SinkDialog,
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkPanelHeader,
  SinkPopup,
  SinkPopupItem,
  SinkSign,
  SinkTabs,
  SinkTextField,
  SinkTooltip,
  SinkTreeRow,
  type SinkPopupEntry,
  SoftBox,
} from './primitives';
import { PANEL_PAD } from './panelPadding';
import { PanelScroll } from './PanelShell';

export interface GitPanelProps {
  project: Project | null;
  session: Session | null;
  settings: SinkSettings;
  onOpenProjectAction: () => void;
}

function splitNameAndFolder(relPath: string): { name: string; folder: string } {
  const idx = relPath.lastIndexOf('/');
  if (idx === -1) return { name: relPath, folder: '' };
  return { name: relPath.slice(idx + 1), folder: relPath.slice(0, idx) };
}

interface SectionHeadingProps {
  title: string;
  count?: number | string;
  open: boolean;
  onToggle: () => void;
  actions?: React.ReactNode;
}

function SectionHeading({ title, count, open, onToggle, actions }: SectionHeadingProps) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        height: 29,
        padding: '0 4px 0 8px',
        flexShrink: 0,
      }}
    >
      <button
        type="button"
        onClick={onToggle}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          background: 'transparent',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          color: 'inherit',
          minWidth: 0,
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            width: 10,
            transform: open ? 'none' : 'rotate(-90deg)',
            transition: 'transform 120ms ease',
          }}
        >
          <SinkIcon icon="chevD" size={10} color="var(--text-3)" />
        </span>
        <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-2)' }}>{title}</span>
        {count !== undefined && count !== '' ? (
          <span style={{ fontSize: 12, color: 'var(--text-3)' }}>{count}</span>
        ) : null}
      </button>
      <span style={{ flex: 1 }} />
      {actions ? <span style={{ display: 'inline-flex', gap: 2 }}>{actions}</span> : null}
    </div>
  );
}

export function GitPanel({ project, session, settings, onOpenProjectAction }: GitPanelProps) {
  const sink = useSink();
  const edit = useEditLayout();
  const projectId = project?.id ?? null;

  const [status, setStatus] = useState<GitStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [writingMessage, setWritingMessage] = useState(false);

  // Section collapse states (matching git.py: Conflicts/Staged/Changes open; lower sections closed)
  const [openSections, setOpenSections] = useState({
    conflicts: true,
    staged: true,
    changes: true,
    stashes: false,
    remotes: false,
    worktrees: false,
    history: false,
  });

  // Popups & menus
  const [branchPopupOpen, setBranchPopupOpen] = useState(false);
  const [branchFilter, setBranchFilter] = useState('');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  // History state
  const [commits, setCommits] = useState<GitCommitSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null);
  const [commitFilesByHash, setCommitFilesByHash] = useState<Record<string, GitCommitFile[]>>({});

  // Dialog states
  const [createBranchOpen, setCreateBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [mergeBranchOpen, setMergeBranchOpen] = useState(false);
  const [stashDialogOpen, setStashDialogOpen] = useState(false);
  const [stashNote, setStashNote] = useState('');
  const [pushRemotePickerOpen, setPushRemotePickerOpen] = useState(false);

  const [confirmDiscard, setConfirmDiscard] = useState<GitChangedFile | null>(null);
  const [confirmDropStash, setConfirmDropStash] = useState<GitStashEntry | null>(null);
  const [confirmAgentAction, setConfirmAgentAction] = useState<{
    title: string;
    body: string;
    okLabel: string;
    run: () => Promise<void>;
  } | null>(null);

  // Add / edit remote dialog
  const [remoteDialog, setRemoteDialog] = useState<{
    mode: 'add' | 'edit';
    tab: 'address' | 'github';
    name: string;
    url: string;
  } | null>(null);
  const [repositoryName, setRepositoryName] = useState('');
  const [privateRepository, setPrivateRepository] = useState(true);
  const addingRemote = remoteDialog?.mode === 'add';
  const githubAccount = useGitHubAccount(addingRemote);

  useEffect(() => {
    if (!addingRemote) return;
    setRepositoryName('');
    setPrivateRepository(true);
  }, [addingRemote]);

  const [confirmRemoveRemote, setConfirmRemoveRemote] = useState<GitRemoteInfo | null>(null);

  // Worktree dialogs
  const [createWorktreeOpen, setCreateWorktreeOpen] = useState(false);
  const [newWorktreeName, setNewWorktreeName] = useState('');
  const [mergeWorktreeAskTarget, setMergeWorktreeAskTarget] = useState<GitWorktreeInfo | null>(
    null,
  );
  const [postMergeDeleteWt, setPostMergeDeleteWt] = useState<{
    wt: GitWorktreeInfo;
    targetBranch: string;
  } | null>(null);
  const [confirmDeleteWt, setConfirmDeleteWt] = useState<GitWorktreeInfo | null>(null);

  const headerRef = useRef<HTMLDivElement | null>(null);
  const activeCommitMsgSessionTurnRef = useRef<AwaitedMessage | null>(null);

  const codeEditorEnabled = settings.modules.enabled['code-editor'] !== false;
  const canOpenInCodeEditor =
    codeEditorEnabled && canRevealPanel(edit.storedLayout, 'code-editor', settings.modules.enabled);
  const codeEditorDisabledReason = !codeEditorEnabled
    ? moduleTurnOnNote('code-editor')
    : panelOffNote(edit.storedLayout, 'code-editor');

  const { watchProjectGit, pushToast, connectedAgain } = sink;
  const { commitMessage, setCommitMessage, committed, startWriting } = useCommitMessage(pushToast);

  // An answer to an older question (also one about another project) never replaces a newer one.
  const statusAsked = useRef(0);
  const refreshStatus = useCallback(async () => {
    const asked = ++statusAsked.current;
    if (!projectId) {
      setStatus(null);
      return;
    }
    try {
      const next = await api.getGitStatus(projectId, { worktrees: true });
      if (asked !== statusAsked.current) return;
      setStatus(next);
      setGitChangedCount(projectId, next.isRepo ? next.changedCount : 0);
    } catch (err) {
      if (asked !== statusAsked.current) return;
      reportLoadError('Git status failed', err);
    }
  }, [projectId]);

  const refreshHistory = useCallback(async () => {
    if (!projectId) return;
    setHistoryLoading(true);
    try {
      const res = await api.getGitHistory(projectId, 50);
      setCommits(res.commits);
    } catch {
      // ignore if unborn repo
      setCommits([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [projectId]);

  // Initial load & live watching (`GIT.md` line 32)
  useEffect(() => {
    if (!projectId) {
      setStatus(null);
      setCommits([]);
      return;
    }
    setLoading(true);
    const unwatch = watchProjectGit(projectId);
    void refreshStatus().finally(() => setLoading(false));

    const unsub = gitChangedTopic.subscribe((ev) => {
      if (ev.projectId === projectId) {
        void refreshStatus();
        if (openSections.history) {
          void refreshHistory();
        }
      }
    });
    return () => {
      unsub();
      unwatch();
    };
  }, [projectId, watchProjectGit, refreshStatus, refreshHistory, openSections.history]);

  // Where agents work changes what is safe here (Delete on a worktree, the question before a pull or a merge).
  // `connectedAgain`: after a lost connection nobody says what changed meanwhile.
  const projectsAtWork = [...new Set(sink.sessions.filter(works).map((s) => s.projectId))].sort();
  const askAgain = `${projectsAtWork.join()} ${connectedAgain}`;
  const asked = useRef(askAgain);
  useEffect(() => {
    if (asked.current === askAgain) return;
    asked.current = askAgain;
    void refreshStatus();
  }, [askAgain, refreshStatus]);

  // Load history when History section expands
  useEffect(() => {
    if (openSections.history && status?.isRepo) {
      void refreshHistory();
    }
  }, [openSections.history, status?.isRepo, refreshHistory, connectedAgain]);

  // Watch active session reply when Write message used Active session
  useEffect(() => {
    const waiting = activeCommitMsgSessionTurnRef.current;
    if (!waiting) return;
    const turns = sink.turnsBySession[waiting.sessionId] ?? [];
    if (turns.length <= waiting.prevCount) return;
    const latest = turns[turns.length - 1];
    if (
      latest.status === 'completed' ||
      latest.status === 'failed' ||
      latest.status === 'interrupted' ||
      latest.status === 'rate_limited'
    ) {
      activeCommitMsgSessionTurnRef.current = null;
      setWritingMessage(false);
      if (latest.status === 'completed' && latest.answerText.trim()) {
        waiting.put(latest.answerText);
      }
    }
  }, [sink.turnsBySession]);

  // Close branch popup on outside click
  useEffect(() => {
    if (!branchPopupOpen) return;
    const onDown = (e: MouseEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setBranchPopupOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBranchPopupOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [branchPopupOpen]);

  const runAction = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      setBusyAction(label);
      try {
        await fn();
        await refreshStatus();
      } catch (err) {
        sink.pushToast({
          tone: 'error',
          title: label,
          body: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setBusyAction(null);
      }
    },
    [refreshStatus, sink],
  );

  const openChangedFile = useCallback(
    (file: { path: string; inProject: boolean }) => {
      if (!projectId || !canOpenInCodeEditor || !file.inProject) return;
      edit.revealPanelById('code-editor');
      requestOpenFile({
        projectId,
        path: file.path,
        highlightDiff: true,
        target: 'code-editor',
      });
    },
    [projectId, canOpenInCodeEditor, edit],
  );

  const openHistoryFile = useCallback(
    async (commit: GitCommitSummary, file: GitCommitFile) => {
      if (!projectId || !canOpenInCodeEditor) return;
      try {
        const view = await api.getGitCommitFileView(projectId, commit.hash, file.repoPath);
        if (view.binary) {
          sink.pushToast({ tone: 'info', title: 'Binary file cannot be viewed in Code Editor.' });
          return;
        }
        edit.revealPanelById('code-editor');
        requestOpenFile({
          projectId,
          path: file.path,
          highlightDiff: true,
          target: 'code-editor',
          readOnlyContent: {
            content: view.content ?? '',
            label: `${commit.shortHash}${view.deleted ? ' (deleted)' : ''}`,
            diff: view.diff ?? null,
          },
        });
      } catch (err) {
        sink.pushToast({
          tone: 'error',
          title: 'Could not open commit file',
          body: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [projectId, canOpenInCodeEditor, edit, sink],
  );

  const handleToggleCommit = useCallback(
    async (hash: string) => {
      if (!projectId) return;
      if (expandedCommit === hash) {
        setExpandedCommit(null);
        return;
      }
      setExpandedCommit(hash);
      if (!commitFilesByHash[hash]) {
        try {
          const res = await api.getGitCommitFiles(projectId, hash);
          setCommitFilesByHash((prev) => ({ ...prev, [hash]: res.files }));
        } catch {
          // ignore
        }
      }
    },
    [projectId, expandedCommit, commitFilesByHash],
  );

  // Branch switching (with agent-working guard per GIT.md line 49)
  const requestSwitchBranch = useCallback(
    (name: string, isRemote: boolean) => {
      if (!projectId) return;
      setBranchPopupOpen(false);
      const execute = async () => {
        await runAction('Switch branch', async () => {
          await api.switchGitBranch(projectId, name, isRemote);
        });
      };
      if (status?.agentWorkingInFolder) {
        setConfirmAgentAction({
          title: `Switch to ${name}?`,
          body: 'An agent is working in this folder. Switching changes the files it is working on.',
          okLabel: 'Switch',
          run: execute,
        });
      } else {
        void execute();
      }
    },
    [projectId, status?.agentWorkingInFolder, runAction],
  );

  const requestPull = useCallback(() => {
    if (!projectId) return;
    const execute = async () => {
      await runAction('Pull', async () => {
        const res = await api.pullGit(projectId);
        if (res.conflicted) {
          sink.pushToast({
            tone: 'warning',
            title: 'Pull ended with conflicts',
            body: 'Resolve the conflicted files below and commit to finish.',
          });
        }
      });
    };
    if (status?.agentWorkingInFolder) {
      setConfirmAgentAction({
        title: 'Pull changes?',
        body: 'An agent is working in this folder. Pulling changes the files it is working on.',
        okLabel: 'Pull',
        run: execute,
      });
    } else {
      void execute();
    }
  }, [projectId, status?.agentWorkingInFolder, runAction, sink]);

  const requestPush = useCallback(() => {
    if (!projectId || !status) return;
    if (!status.upstream && status.remotes.length > 1) {
      setPushRemotePickerOpen(true);
      return;
    }
    void runAction('Push', async () => {
      await api.pushGit(projectId, !status.upstream ? status.remotes[0]?.name : undefined);
      sink.pushToast({ tone: 'success', title: 'Pushed to remote' });
    });
  }, [projectId, status, runAction, sink]);

  const requestMergeBranch = useCallback(
    (branchName: string) => {
      if (!projectId) return;
      setMergeBranchOpen(false);
      const execute = async () => {
        await runAction(`Merge ${branchName}`, async () => {
          const res = await api.mergeGitBranch(projectId, branchName);
          if (res.conflicted) {
            sink.pushToast({
              tone: 'warning',
              title: `Merging ${branchName} ended with conflicts`,
              body: 'Resolve every conflict and commit to finish.',
            });
          }
        });
      };
      if (status?.agentWorkingInFolder) {
        setConfirmAgentAction({
          title: `Merge ${branchName}?`,
          body: 'An agent is working in this folder. Merging changes the files it is working on.',
          okLabel: 'Merge',
          run: execute,
        });
      } else {
        void execute();
      }
    },
    [projectId, status?.agentWorkingInFolder, runAction, sink],
  );

  // Write commit message (`GIT.md` lines 38–43)
  const commitMsgSource = settings.modules.git.commitMessageSource || 'active';
  const modelProblem = useCommitModelProblem(commitMsgSource, settings);
  const activeHarness = useMemo(
    () => (session ? (sink.harnesses.find((h) => h.id === session.harnessId) ?? null) : null),
    [session, sink.harnesses],
  );
  const activeSessionWorking = Boolean(
    session && (session.signs.working || Boolean(session.activeTurnId)),
  );
  const writeMsgDisabledReason = useMemo(() => {
    if (writingMessage) return 'Writing commit message…';
    if (!status?.isRepo) return 'Not a Git repository.';
    if (commitMsgSource === 'active') {
      if (!session)
        return 'Open a session first to write a commit message with the active session.';
      if (!activeHarness || activeHarness.connectionState !== 'connected') {
        return 'The active session’s harness isn’t connected.';
      }
      if (activeSessionWorking) return 'Wait until the active session finishes working.';
      return undefined;
    }
    if ((status.staged?.length ?? 0) === 0) return 'Stage at least one file first.';
    return modelProblem;
  }, [
    writingMessage,
    status?.isRepo,
    status?.staged?.length,
    commitMsgSource,
    session,
    activeHarness,
    activeSessionWorking,
    modelProblem,
  ]);

  const handleWriteMessage = useCallback(async () => {
    if (!projectId || writeMsgDisabledReason) return;
    const put = startWriting();
    if (commitMsgSource === 'active') {
      if (!session) return;
      setWritingMessage(true);
      const prevCount = (sink.turnsBySession[session.id] ?? []).length;
      activeCommitMsgSessionTurnRef.current = { sessionId: session.id, prevCount, put };
      try {
        await sink.sendMessage({
          target: { kind: 'session', id: session.id },
          text: 'Write a concise Git commit message for the current staged changes in this repository. Reply with only the commit message.',
          attachments: [],
        });
      } catch (err) {
        activeCommitMsgSessionTurnRef.current = null;
        setWritingMessage(false);
        sink.pushToast({
          tone: 'error',
          title: 'Write message failed',
          body: err instanceof Error ? err.message : undefined,
        });
      }
      return;
    }

    setWritingMessage(true);
    try {
      const res = await api.writeGitCommitMessage(projectId, commitMsgSource);
      put(res.message);
    } catch (err) {
      sink.pushToast({
        tone: 'error',
        title: 'Write message failed',
        body: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setWritingMessage(false);
    }
  }, [projectId, writeMsgDisabledReason, commitMsgSource, session, sink, startWriting]);

  const handleCommit = useCallback(async () => {
    if (!projectId || !commitMessage.trim()) return;
    await runAction('Commit', async () => {
      await api.commitGit(projectId, commitMessage.trim());
      committed(commitMessage);
      if (openSections.history) void refreshHistory();
    });
  }, [projectId, commitMessage, committed, runAction, openSections.history, refreshHistory]);

  // Filtered branch lists for Switch Branch popup
  const filteredLocalBranches = useMemo(() => {
    const q = branchFilter.trim().toLowerCase();
    const list = status?.branches ?? [];
    if (!q) return list;
    return list.filter((b) => b.name.toLowerCase().includes(q));
  }, [status?.branches, branchFilter]);

  const filteredRemoteBranches = useMemo(() => {
    const q = branchFilter.trim().toLowerCase();
    const list = status?.remoteBranches ?? [];
    if (!q) return list;
    return list.filter((b) => b.toLowerCase().includes(q));
  }, [status?.remoteBranches, branchFilter]);

  if (!project) {
    return (
      <div style={{ width: '100%', height: '100%', padding: PANEL_PAD, boxSizing: 'border-box' }}>
        <SinkEmptyState
          title="No project open"
          line="Open a project to inspect its Git repository."
          action="New project"
          onAction={onOpenProjectAction}
        />
      </div>
    );
  }

  if (loading && !status) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-3)',
          fontSize: 13,
        }}
      >
        Loading Git status…
      </div>
    );
  }

  // No repository state (`GIT.md` lines 17-20, `git.py` lines 90-92)
  if (!status || !status.isRepo) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          padding: PANEL_PAD,
          boxSizing: 'border-box',
          overflow: 'hidden',
        }}
      >
        <SinkPanelHeader title="Git" />
        <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
          <SinkEmptyState
            title="No Git repository"
            line="This project folder isn’t in a Git repository."
            action={busyAction ? 'Initializing…' : 'Initialize repository'}
            onAction={() => {
              if (!projectId) return;
              void runAction('Initialize repository', async () => {
                await api.initGitRepo(projectId);
              });
            }}
          />
        </div>
      </div>
    );
  }

  const hasConflicts = status.conflicts.length > 0;
  const hasUncommitted =
    status.staged.length > 0 || status.unstaged.length > 0 || status.conflicts.length > 0;

  const commitDisabledReason = hasConflicts
    ? 'Resolve every conflict to commit.'
    : status.staged.length === 0 && !status.merging
      ? 'Stage at least one file to commit.'
      : !commitMessage.trim()
        ? 'Type a commit message.'
        : undefined;

  const branchTitle = status.branch
    ? status.branch
    : status.detachedHead
      ? `HEAD (${status.detachedHead})`
      : 'HEAD';

  const nonMainWorktrees = (status.worktrees ?? []).filter((w) => !w.isMain);
  const showWorktreesSection = settings.modules.git.showWorktrees || nonMainWorktrees.length > 0;

  const moreEntries: SinkPopupEntry[] = [
    {
      id: 'stash',
      label: 'Stash changes',
      icon: 'stash',
      disabled: !hasUncommitted,
      onClick: () => {
        setMoreMenuOpen(false);
        setStashNote('');
        setStashDialogOpen(true);
      },
    },
    {
      id: 'merge',
      label: 'Merge branch…',
      icon: 'merge',
      disabled: status.branches.length <= 1,
      onClick: () => {
        setMoreMenuOpen(false);
        setMergeBranchOpen(true);
      },
    },
    {
      id: 'create-branch',
      label: 'Create branch…',
      icon: 'plus',
      onClick: () => {
        setMoreMenuOpen(false);
        setNewBranchName('');
        setCreateBranchOpen(true);
      },
    },
    ...(settings.modules.git.showWorktrees
      ? [
          {
            id: 'new-worktree',
            label: 'New worktree…',
            icon: 'folder' as const,
            onClick: () => {
              setMoreMenuOpen(false);
              setNewWorktreeName('');
              setCreateWorktreeOpen(true);
            },
          },
        ]
      : []),
    {
      id: 'refresh',
      label: 'Refresh',
      icon: 'retry',
      onClick: () => {
        setMoreMenuOpen(false);
        void refreshStatus();
      },
    },
  ];

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        padding: PANEL_PAD,
        boxSizing: 'border-box',
        overflow: 'hidden',
        minWidth: 0,
        minHeight: 0,
      }}
    >
      {/* Header + Switch Branch Popup */}
      <div ref={headerRef} style={{ position: 'relative', flexShrink: 0 }}>
        <SinkPanelHeader
          title={branchTitle}
          chevron
          onTitleClick={() => {
            setBranchFilter('');
            setBranchPopupOpen((v) => !v);
          }}
          trailing={
            <div
              style={{ display: 'inline-flex', alignItems: 'center', gap: 2, position: 'relative' }}
            >
              <GitSyncButtons
                status={status}
                busyAction={busyAction}
                onFetch={() => {
                  if (!projectId) return;
                  void runAction('Fetch', async () => {
                    await api.fetchGit(projectId);
                  });
                }}
                onPull={requestPull}
                onPush={requestPush}
              />
              <SinkIconButton
                icon="more"
                size="S"
                label="More Git actions"
                active={moreMenuOpen}
                onClick={() => setMoreMenuOpen((v) => !v)}
              />
              {moreMenuOpen ? (
                <div style={{ position: 'absolute', right: 0, top: 32, zIndex: 40 }}>
                  <SinkPopup
                    items={moreEntries}
                    width={210}
                    onClose={() => setMoreMenuOpen(false)}
                  />
                </div>
              ) : null}
            </div>
          }
        />

        {/* Switch Branch Popup (`git.py` lines 59–63) */}
        {branchPopupOpen ? (
          <SoftBox
            gap={2}
            padding={10}
            box={{
              position: 'absolute',
              left: 0,
              top: 40,
              zIndex: 45,
              width: 'min(320px, 100%)',
              maxHeight: 380,
              background: 'var(--surface-3)',
              borderRadius: 'var(--radius-26)',
              boxShadow: '0 8px 28px rgba(0,0,0,0.35)',
            }}
          >
            <div style={{ paddingBottom: 6 }}>
              <SinkTextField
                value={branchFilter}
                onChange={setBranchFilter}
                placeholder="Find branch"
                icon="search"
                surface="popup"
                autoFocus
              />
            </div>
            <SinkPopupItem
              label="Create branch…"
              icon="plus"
              onClick={() => {
                setBranchPopupOpen(false);
                setNewBranchName(branchFilter.trim());
                setCreateBranchOpen(true);
              }}
            />
            {filteredLocalBranches.length > 0 ? (
              <>
                <span
                  style={{
                    padding: '8px 10px 2px',
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--text-3)',
                  }}
                >
                  Branches
                </span>
                {filteredLocalBranches.map((b: GitBranchInfo) => {
                  const inWorktree = Boolean(b.worktreeName);
                  return (
                    <SinkPopupItem
                      key={b.name}
                      label={b.name}
                      icon="branch"
                      chosen={b.current}
                      disabled={inWorktree}
                      shortcut={inWorktree ? `worktree: ${b.worktreeName}` : undefined}
                      onClick={() => {
                        if (!b.current && !inWorktree) requestSwitchBranch(b.name, false);
                        else setBranchPopupOpen(false);
                      }}
                    />
                  );
                })}
              </>
            ) : null}
            {filteredRemoteBranches.length > 0 ? (
              <>
                <span
                  style={{
                    padding: '8px 10px 2px',
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--text-3)',
                  }}
                >
                  Remote branches
                </span>
                {filteredRemoteBranches.map((rb) => (
                  <SinkPopupItem
                    key={rb}
                    label={rb}
                    icon="branch"
                    onClick={() => requestSwitchBranch(rb, true)}
                  />
                ))}
              </>
            ) : null}
          </SoftBox>
        ) : null}
      </div>

      {/* Scrollable Body */}
      <PanelScroll gap={10}>
        {/* Merging / Conflict Banner (`git.py` lines 78–81) */}
        {status.merging ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: 12,
              background: 'var(--surface-3)',
              borderRadius: 'var(--radius-16)',
              flexShrink: 0,
            }}
          >
            <SinkIcon icon="merge" size={16} color="var(--warning)" />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-1)' }}>
                {status.merging.label}
              </span>
              <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
                {hasConflicts
                  ? `${status.conflicts.length} conflicted ${status.conflicts.length === 1 ? 'file' : 'files'}`
                  : 'All conflicts resolved — ready to commit'}
              </span>
            </div>
            <SinkButton
              kind="secondary"
              size="S"
              surface="popup"
              label="Abort"
              disabled={Boolean(busyAction)}
              onClick={() => {
                if (!projectId) return;
                void runAction('Abort', async () => {
                  await api.abortGit(projectId);
                });
              }}
            />
          </div>
        ) : null}

        {/* Commit Box (`git.py` lines 37–41) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flexShrink: 0 }}>
          <SinkTextField
            kind="area"
            rows={2}
            value={commitMessage}
            onChange={setCommitMessage}
            placeholder="Commit message"
            trailing={
              <SinkTooltip label={writeMsgDisabledReason ?? 'Write message'}>
                <SinkIconButton
                  icon={writingMessage ? 'spin' : 'sparkle'}
                  size="S"
                  label="Write message"
                  disabled={Boolean(writeMsgDisabledReason)}
                  onClick={() => void handleWriteMessage()}
                />
              </SinkTooltip>
            }
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !commitDisabledReason) {
                e.preventDefault();
                void handleCommit();
              }
            }}
          />
          <SinkTooltip label={commitDisabledReason}>
            <div style={{ width: '100%' }}>
              <SinkButton
                kind="main"
                size="M"
                full
                label={busyAction === 'Commit' ? 'Committing…' : 'Commit'}
                disabled={Boolean(commitDisabledReason) || Boolean(busyAction)}
                onClick={() => void handleCommit()}
              />
            </div>
          </SinkTooltip>
        </div>

        {/* Conflicts Section (`git.py` lines 86–88) */}
        {hasConflicts ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <SectionHeading
              title="Conflicts"
              count={status.conflicts.length}
              open={openSections.conflicts}
              onToggle={() => toggleSection('conflicts')}
            />
            {openSections.conflicts
              ? status.conflicts.map((cf) => {
                  const { name, folder } = splitNameAndFolder(cf.path);
                  const disabled = !canOpenInCodeEditor || !cf.resolvableInEditor || !cf.inProject;
                  const tooltip = !canOpenInCodeEditor
                    ? codeEditorDisabledReason
                    : !cf.resolvableInEditor
                      ? cf.reason
                      : undefined;
                  return (
                    <div key={cf.repoPath} style={{ display: 'flex', flexDirection: 'column' }}>
                      <SinkTooltip label={tooltip}>
                        <div style={{ opacity: !canOpenInCodeEditor ? 0.55 : 1 }}>
                          <SinkTreeRow
                            label={name}
                            detail={folder}
                            mark={<SinkSign kind="warning" />}
                            onClick={disabled ? undefined : () => openChangedFile(cf)}
                          />
                        </div>
                      </SinkTooltip>
                      {!cf.resolvableInEditor && cf.reason ? (
                        <div
                          style={{
                            padding: '0 10px 4px 32px',
                            fontSize: 12,
                            color: 'var(--text-3)',
                          }}
                        >
                          {cf.reason}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              : null}
          </div>
        ) : null}

        {/* Staged Section (`git.py` lines 45–46) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <SectionHeading
            title="Staged"
            count={status.staged.length}
            open={openSections.staged}
            onToggle={() => toggleSection('staged')}
            actions={
              status.staged.length > 0 ? (
                <SinkTooltip label="Unstage all">
                  <SinkIconButton
                    icon="minus"
                    size="S"
                    label="Unstage all"
                    disabled={Boolean(busyAction)}
                    onClick={() => {
                      if (!projectId) return;
                      void runAction('Unstage all', async () => {
                        await api.unstageGitFiles(projectId, { all: true });
                      });
                    }}
                  />
                </SinkTooltip>
              ) : null
            }
          />
          {openSections.staged
            ? status.staged.map((f) => {
                const { name, folder } = splitNameAndFolder(f.path);
                const canOpen = canOpenInCodeEditor && f.inProject && f.mark !== 'D';
                return (
                  <SinkTooltip
                    key={`staged:${f.repoPath}`}
                    label={!canOpenInCodeEditor ? codeEditorDisabledReason : undefined}
                  >
                    <div style={{ opacity: !canOpenInCodeEditor ? 0.55 : 1 }}>
                      <SinkTreeRow
                        label={name}
                        detail={folder}
                        mark={<SinkSign kind={f.mark} />}
                        onClick={canOpen ? () => openChangedFile(f) : undefined}
                        actions={[
                          {
                            icon: 'minus',
                            label: 'Unstage',
                            onClick: () => {
                              if (!projectId) return;
                              void runAction('Unstage', async () => {
                                await api.unstageGitFiles(projectId, { paths: [f.repoPath] });
                              });
                            },
                          },
                        ]}
                      />
                    </div>
                  </SinkTooltip>
                );
              })
            : null}
        </div>

        {/* Changes (Unstaged) Section (`git.py` lines 47–49) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <SectionHeading
            title="Changes"
            count={status.unstaged.length}
            open={openSections.changes}
            onToggle={() => toggleSection('changes')}
            actions={
              status.unstaged.length > 0 ? (
                <SinkTooltip label="Stage all">
                  <SinkIconButton
                    icon="plus"
                    size="S"
                    label="Stage all"
                    disabled={Boolean(busyAction)}
                    onClick={() => {
                      if (!projectId) return;
                      void runAction('Stage all', async () => {
                        await api.stageGitFiles(projectId, { all: true });
                      });
                    }}
                  />
                </SinkTooltip>
              ) : null
            }
          />
          {openSections.changes
            ? status.unstaged.map((f) => {
                const { name, folder } = splitNameAndFolder(f.path);
                const canOpen = canOpenInCodeEditor && f.inProject && f.mark !== 'D';
                return (
                  <SinkTooltip
                    key={`unstaged:${f.repoPath}`}
                    label={!canOpenInCodeEditor ? codeEditorDisabledReason : undefined}
                  >
                    <div style={{ opacity: !canOpenInCodeEditor ? 0.55 : 1 }}>
                      <SinkTreeRow
                        label={name}
                        detail={folder}
                        mark={<SinkSign kind={f.mark} />}
                        onClick={canOpen ? () => openChangedFile(f) : undefined}
                        actions={[
                          {
                            icon: 'undo',
                            label: 'Discard changes',
                            onClick: () => setConfirmDiscard(f),
                          },
                          {
                            icon: 'plus',
                            label: 'Stage',
                            onClick: () => {
                              if (!projectId) return;
                              void runAction('Stage', async () => {
                                await api.stageGitFiles(projectId, { paths: [f.repoPath] });
                              });
                            },
                          },
                        ]}
                      />
                    </div>
                  </SinkTooltip>
                );
              })
            : null}
        </div>

        {/* Stashes Section (`git.py` line 71) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <SectionHeading
            title="Stashes"
            count={status.stashes.length}
            open={openSections.stashes}
            onToggle={() => toggleSection('stashes')}
            actions={
              hasUncommitted ? (
                <SinkTooltip label="Stash changes">
                  <SinkIconButton
                    icon="plus"
                    size="S"
                    label="Stash changes"
                    onClick={() => {
                      setStashNote('');
                      setStashDialogOpen(true);
                    }}
                  />
                </SinkTooltip>
              ) : null
            }
          />
          {openSections.stashes
            ? status.stashes.map((st) => (
                <SinkTreeRow
                  key={st.ref}
                  icon="stash"
                  label={st.message}
                  detail={st.relativeTime}
                  actions={[
                    {
                      icon: 'arrowDown',
                      label: hasUncommitted
                        ? 'Commit or stash uncommitted changes first.'
                        : 'Apply stash',
                      disabled: hasUncommitted || Boolean(busyAction),
                      onClick: () => {
                        if (!projectId || hasUncommitted) return;
                        void runAction('Apply stash', async () => {
                          const res = await api.applyGitStash(projectId, st.ref);
                          if (res.conflicted) {
                            sink.pushToast({
                              tone: 'warning',
                              title: 'Stash apply ended with conflicts',
                              body: 'Resolve conflicts below; the stash stays in the list.',
                            });
                          }
                        });
                      },
                    },
                    {
                      icon: 'trash',
                      label: 'Delete stash',
                      onClick: () => setConfirmDropStash(st),
                    },
                  ]}
                />
              ))
            : null}
        </div>

        {/* Remotes Section (`git.py` line 72) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <SectionHeading
            title="Remotes"
            count={status.remotes.length}
            open={openSections.remotes}
            onToggle={() => toggleSection('remotes')}
            actions={
              <SinkTooltip label="Add remote">
                <SinkIconButton
                  icon="plus"
                  size="S"
                  label="Add remote"
                  onClick={() =>
                    setRemoteDialog({
                      mode: 'add',
                      tab: 'address',
                      name: status.remotes.length === 0 ? 'origin' : '',
                      url: '',
                    })
                  }
                />
              </SinkTooltip>
            }
          />
          {openSections.remotes ? (
            <GitRemoteRows
              remotes={status.remotes}
              onChange={(r) =>
                setRemoteDialog({ mode: 'edit', tab: 'address', name: r.name, url: r.url })
              }
              onRemove={setConfirmRemoveRemote}
              onAllowAgents={(r) => {
                if (!projectId) return;
                void runAction('Allow agents', async () => {
                  await githubApi.allowAgents(projectId, r.name);
                });
              }}
            />
          ) : null}
        </div>

        {/* Worktrees Section (`git.py` line 73, `GIT.md` lines 117–143) */}
        {showWorktreesSection ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <SectionHeading
              title="Worktrees"
              count={nonMainWorktrees.length}
              open={openSections.worktrees}
              onToggle={() => toggleSection('worktrees')}
              actions={
                settings.modules.git.showWorktrees ? (
                  <SinkTooltip label="New worktree">
                    <SinkIconButton
                      icon="plus"
                      size="S"
                      label="New worktree"
                      onClick={() => {
                        setNewWorktreeName('');
                        setCreateWorktreeOpen(true);
                      }}
                    />
                  </SinkTooltip>
                ) : null
              }
            />
            {openSections.worktrees
              ? nonMainWorktrees.map((wt) => {
                  const belongsToOther = Boolean(
                    wt.ownerProjectId && wt.ownerProjectId !== projectId,
                  );
                  const detail = belongsToOther
                    ? `Project: ${wt.ownerProjectName ?? wt.ownerProjectId}`
                    : wt.madeBySink && wt.baseBranch
                      ? `from ${wt.baseBranch}`
                      : 'Made outside Sink';

                  const mergeDisabledReason = mergeWorktreeBlocked(wt, hasUncommitted);
                  const deleteDisabledReason = deleteWorktreeBlocked(wt, projectId);

                  return (
                    <SinkTreeRow
                      key={wt.path}
                      icon="folder"
                      label={wt.branch || wt.name}
                      detail={detail}
                      actions={[
                        {
                          icon: 'merge',
                          label: mergeDisabledReason ?? 'Merge worktree',
                          disabled: Boolean(mergeDisabledReason) || Boolean(busyAction),
                          onClick: () => {
                            if (mergeDisabledReason || !projectId) return;
                            const baseExists = Boolean(
                              wt.madeBySink &&
                              wt.baseBranch &&
                              status.branches.some((b) => b.name === wt.baseBranch),
                            );
                            if (!baseExists) {
                              setMergeWorktreeAskTarget(wt);
                            } else {
                              void runAction('Merge worktree', async () => {
                                const res = await api.mergeGitWorktree(
                                  projectId,
                                  wt.path,
                                  wt.baseBranch,
                                );
                                if (res.conflicted) {
                                  sink.pushToast({
                                    tone: 'warning',
                                    title: `Merging ${wt.branch} ended with conflicts`,
                                  });
                                } else {
                                  setPostMergeDeleteWt({
                                    wt,
                                    targetBranch: res.targetBranch,
                                  });
                                }
                              });
                            }
                          },
                        },
                        {
                          icon: 'trash',
                          label: deleteDisabledReason ?? 'Delete worktree',
                          disabled: Boolean(deleteDisabledReason) || Boolean(busyAction),
                          onClick: () => {
                            if (!deleteDisabledReason) setConfirmDeleteWt(wt);
                          },
                        },
                      ]}
                    />
                  );
                })
              : null}
          </div>
        ) : null}

        {/* History Section (`git.py` lines 74–75, `GIT.md` lines 100–104) */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <SectionHeading
            title="History"
            open={openSections.history}
            onToggle={() => toggleSection('history')}
          />
          {openSections.history ? (
            historyLoading && commits.length === 0 ? (
              <div style={{ padding: '4px 12px', fontSize: 12, color: 'var(--text-3)' }}>
                Loading history…
              </div>
            ) : commits.length === 0 ? (
              <div style={{ padding: '4px 12px', fontSize: 12, color: 'var(--text-3)' }}>
                No commits yet.
              </div>
            ) : (
              commits.map((c) => {
                const isExpanded = expandedCommit === c.hash;
                const files = commitFilesByHash[c.hash] ?? [];
                return (
                  <div key={c.hash} style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <SinkTreeRow
                      icon="file"
                      label={c.subject}
                      detail={`${c.author} · ${c.relativeTime}`}
                      selected={isExpanded}
                      onClick={() => void handleToggleCommit(c.hash)}
                    />
                    {isExpanded
                      ? files.map((cf) => {
                          const { name, folder } = splitNameAndFolder(cf.path);
                          return (
                            <SinkTooltip
                              key={`${c.hash}:${cf.repoPath}`}
                              label={!canOpenInCodeEditor ? codeEditorDisabledReason : undefined}
                            >
                              <div style={{ opacity: !canOpenInCodeEditor ? 0.55 : 1 }}>
                                <SinkTreeRow
                                  depth={1}
                                  label={name}
                                  detail={folder}
                                  mark={<SinkSign kind={cf.mark} />}
                                  onClick={
                                    canOpenInCodeEditor
                                      ? () => void openHistoryFile(c, cf)
                                      : undefined
                                  }
                                />
                              </div>
                            </SinkTooltip>
                          );
                        })
                      : null}
                  </div>
                );
              })
            )
          ) : null}
        </div>
      </PanelScroll>

      {/* ---- Dialogs ---- */}

      {/* Discard File Confirmation (`GIT.md` line 50) */}
      <SinkDialog
        open={Boolean(confirmDiscard)}
        kind="delete"
        title={confirmDiscard ? `Discard changes to ${confirmDiscard.path}?` : ''}
        body={
          confirmDiscard?.mark === 'U'
            ? 'This new file will be permanently deleted. This can’t be undone.'
            : 'All uncommitted changes to this file since the last commit will be lost. This can’t be undone.'
        }
        okLabel="Discard"
        onCancel={() => setConfirmDiscard(null)}
        onConfirm={() => {
          const target = confirmDiscard;
          setConfirmDiscard(null);
          if (!projectId || !target) return;
          void runAction('Discard changes', async () => {
            await api.discardGitFile(projectId, target.repoPath, target.mark === 'U');
          });
        }}
      />

      {/* Delete Stash Confirmation (`GIT.md` line 57) */}
      <SinkDialog
        open={Boolean(confirmDropStash)}
        kind="delete"
        title="Delete stash?"
        body={confirmDropStash ? `Delete "${confirmDropStash.message}"? This can’t be undone.` : ''}
        okLabel="Delete"
        onCancel={() => setConfirmDropStash(null)}
        onConfirm={() => {
          const st = confirmDropStash;
          setConfirmDropStash(null);
          if (!projectId || !st) return;
          void runAction('Delete stash', async () => {
            await api.dropGitStash(projectId, st.ref);
          });
        }}
      />

      {/* Remove Remote Confirmation */}
      <SinkDialog
        open={Boolean(confirmRemoveRemote)}
        kind="delete"
        title={confirmRemoveRemote ? `Remove remote "${confirmRemoveRemote.name}"?` : ''}
        body="Removing a remote changes no files, no local branches, and no commits."
        okLabel="Remove"
        onCancel={() => setConfirmRemoveRemote(null)}
        onConfirm={() => {
          const r = confirmRemoveRemote;
          setConfirmRemoveRemote(null);
          if (!projectId || !r) return;
          void runAction('Remove remote', async () => {
            await api.removeGitRemote(projectId, r.name);
          });
        }}
      />

      {/* Agent Working Confirmation (`git.py` line 114) */}
      <SinkDialog
        open={Boolean(confirmAgentAction)}
        kind="confirm"
        title={confirmAgentAction?.title ?? ''}
        body={confirmAgentAction?.body ?? ''}
        okLabel={confirmAgentAction?.okLabel ?? 'Continue'}
        onCancel={() => setConfirmAgentAction(null)}
        onConfirm={() => {
          const act = confirmAgentAction;
          setConfirmAgentAction(null);
          if (act) void act.run();
        }}
      />

      {/* Create Branch Dialog */}
      <SinkDialog
        open={createBranchOpen}
        kind="confirm"
        title="Create branch"
        okLabel="Create"
        okDisabled={!newBranchName.trim()}
        onCancel={() => setCreateBranchOpen(false)}
        onConfirm={() => {
          const name = newBranchName.trim();
          setCreateBranchOpen(false);
          if (!projectId || !name) return;
          void runAction('Create branch', async () => {
            await api.createGitBranch(projectId, name);
          });
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Branch name</span>
          <SinkTextField
            value={newBranchName}
            onChange={setNewBranchName}
            placeholder="feature/my-change"
            surface="popup"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter' && newBranchName.trim()) {
                e.preventDefault();
                const name = newBranchName.trim();
                setCreateBranchOpen(false);
                if (projectId) {
                  void runAction('Create branch', async () => {
                    await api.createGitBranch(projectId, name);
                  });
                }
              }
            }}
          />
        </div>
      </SinkDialog>

      {/* Stash Changes Dialog */}
      <SinkDialog
        open={stashDialogOpen}
        kind="confirm"
        title="Stash changes"
        okLabel="Stash"
        onCancel={() => setStashDialogOpen(false)}
        onConfirm={() => {
          const note = stashNote.trim();
          setStashDialogOpen(false);
          if (!projectId) return;
          void runAction('Stash changes', async () => {
            await api.saveGitStash(projectId, note || undefined);
          });
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Message (optional)</span>
          <SinkTextField
            value={stashNote}
            onChange={setStashNote}
            placeholder="WIP"
            surface="popup"
            autoFocus
          />
        </div>
      </SinkDialog>

      {/* Merge Branch Picker Dialog */}
      <SinkDialog
        open={mergeBranchOpen}
        kind="confirm"
        title="Merge branch into current branch"
        okLabel="Close"
        onCancel={() => setMergeBranchOpen(false)}
        onConfirm={() => setMergeBranchOpen(false)}
      >
        <div
          className="sink-soft-edges"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            maxHeight: 240,
            overflowY: 'auto',
          }}
        >
          {status.branches
            .filter((b) => !b.current)
            .map((b) => (
              <SinkPopupItem
                key={b.name}
                label={b.name}
                icon="branch"
                onClick={() => requestMergeBranch(b.name)}
              />
            ))}
        </div>
      </SinkDialog>

      {/* Push Remote Picker Dialog (when no upstream and >1 remote, GIT.md line 76) */}
      <SinkDialog
        open={pushRemotePickerOpen}
        kind="confirm"
        title="Push branch to remote"
        body="Choose which remote to push this branch to:"
        okLabel="Close"
        onCancel={() => setPushRemotePickerOpen(false)}
        onConfirm={() => setPushRemotePickerOpen(false)}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {status.remotes.map((r) => (
            <SinkPopupItem
              key={r.name}
              label={r.name}
              icon="branch"
              onClick={() => {
                setPushRemotePickerOpen(false);
                if (!projectId) return;
                void runAction('Push', async () => {
                  await api.pushGit(projectId, r.name);
                  sink.pushToast({ tone: 'success', title: `Pushed to ${r.name}` });
                });
              }}
            />
          ))}
        </div>
      </SinkDialog>

      {/* Add / Edit Remote Dialog (`git.py` lines 110–113, `DECISIONS.md` line 145) */}
      <SinkDialog
        open={Boolean(remoteDialog)}
        kind="confirm"
        title={
          remoteDialog?.mode === 'edit' ? `Change address of ${remoteDialog.name}` : 'Add remote'
        }
        okLabel={
          remoteDialog?.mode === 'edit'
            ? 'Save'
            : remoteDialog?.tab === 'github'
              ? 'Create'
              : 'Add remote'
        }
        okDisabled={
          !remoteDialog ||
          Boolean(busyAction) ||
          !remoteDialog.name.trim() ||
          (remoteDialog.tab === 'github'
            ? !githubAccount || !repositoryName.trim()
            : !remoteDialog.url.trim())
        }
        onCancel={() => setRemoteDialog(null)}
        onConfirm={() => {
          const d = remoteDialog;
          if (!d || !projectId || busyAction) return;
          if (d.tab === 'github') {
            void runAction('Create on GitHub', async () => {
              await githubApi.createRemote(projectId, d.name, repositoryName, privateRepository);
              setRemoteDialog(null);
            });
            return;
          }
          setRemoteDialog(null);
          if (d.mode === 'edit') {
            void runAction('Change remote address', async () => {
              await api.setGitRemoteUrl(projectId, d.name, d.url);
            });
          } else {
            void runAction('Add remote', async () => {
              await api.addGitRemote(projectId, d.name, d.url);
            });
          }
        }}
      >
        {remoteDialog ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {remoteDialog.mode === 'add' ? (
              <div style={{ display: 'flex' }}>
                <SinkTabs
                  kind="view"
                  items={[
                    {
                      id: 'address',
                      label: 'Address',
                      text: 'Address',
                      selected: remoteDialog.tab === 'address',
                    },
                    {
                      id: 'github',
                      label: 'Create on GitHub',
                      text: 'Create on GitHub',
                      selected: remoteDialog.tab === 'github',
                      disabled: !githubAccount,
                    },
                  ]}
                  onSelect={(id) =>
                    setRemoteDialog((prev) =>
                      prev ? { ...prev, tab: id as 'address' | 'github' } : prev,
                    )
                  }
                />
              </div>
            ) : null}

            {remoteDialog.mode === 'add' ? (
              <SinkTextField
                label="Remote name"
                value={remoteDialog.name}
                onChange={(name) =>
                  setRemoteDialog((previous) => (previous ? { ...previous, name } : previous))
                }
                placeholder="origin"
                surface="popup"
              />
            ) : null}
            {remoteDialog.tab === 'github' ? (
              <>
                <SinkTextField
                  label="Repository name"
                  value={repositoryName}
                  onChange={setRepositoryName}
                  placeholder="Repository name"
                  surface="popup"
                />
                <SinkTabs
                  kind="view"
                  ariaLabel="Repository visibility"
                  items={[
                    {
                      id: 'private',
                      label: 'Private',
                      text: 'Private',
                      selected: privateRepository,
                    },
                    { id: 'public', label: 'Public', text: 'Public', selected: !privateRepository },
                  ]}
                  onSelect={(value) => setPrivateRepository(value === 'private')}
                />
              </>
            ) : (
              <>
                {remoteDialog.mode === 'add' && !githubAccount ? (
                  <span style={{ color: 'var(--text-3)', fontSize: 13 }}>
                    Log in to GitHub in Settings → General to create a repository.
                  </span>
                ) : null}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Address</span>
                  <SinkTextField
                    value={remoteDialog.url}
                    onChange={(v) => setRemoteDialog((prev) => (prev ? { ...prev, url: v } : prev))}
                    placeholder="https://github.com/user/repo.git"
                    mono
                    surface="popup"
                    autoFocus={remoteDialog.mode === 'edit'}
                  />
                </div>
              </>
            )}
          </div>
        ) : null}
      </SinkDialog>

      {/* Create Worktree Dialog */}
      <SinkDialog
        open={createWorktreeOpen}
        kind="confirm"
        title="New worktree"
        body={`Creates a worktree from ${status.branch ?? 'HEAD'} on a new branch with this name.`}
        okLabel="Create"
        okDisabled={!newWorktreeName.trim()}
        onCancel={() => setCreateWorktreeOpen(false)}
        onConfirm={() => {
          const name = newWorktreeName.trim();
          setCreateWorktreeOpen(false);
          if (!projectId || !name) return;
          void runAction('Create worktree', async () => {
            await api.createGitWorktree(projectId, name);
          });
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Worktree / branch name</span>
          <SinkTextField
            value={newWorktreeName}
            onChange={setNewWorktreeName}
            placeholder="fix-nav"
            surface="popup"
            autoFocus
          />
        </div>
      </SinkDialog>

      {/* Merge Worktree Target Branch Picker (outside/missing baseBranch) */}
      <SinkDialog
        open={Boolean(mergeWorktreeAskTarget)}
        kind="confirm"
        title={
          mergeWorktreeAskTarget
            ? `Merge ${mergeWorktreeAskTarget.branch ?? mergeWorktreeAskTarget.name} into…`
            : ''
        }
        okLabel="Close"
        onCancel={() => setMergeWorktreeAskTarget(null)}
        onConfirm={() => setMergeWorktreeAskTarget(null)}
      >
        <div
          className="sink-soft-edges"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            maxHeight: 220,
            overflowY: 'auto',
          }}
        >
          {status.branches
            .filter((b) => b.name !== mergeWorktreeAskTarget?.branch)
            .map((b) => (
              <SinkPopupItem
                key={b.name}
                label={b.name}
                icon="branch"
                onClick={() => {
                  const wt = mergeWorktreeAskTarget;
                  setMergeWorktreeAskTarget(null);
                  if (!projectId || !wt) return;
                  void runAction('Merge worktree', async () => {
                    const res = await api.mergeGitWorktree(projectId, wt.path, b.name);
                    if (res.conflicted) {
                      sink.pushToast({
                        tone: 'warning',
                        title: `Merging ${wt.branch} ended with conflicts`,
                      });
                    } else {
                      setPostMergeDeleteWt({ wt, targetBranch: res.targetBranch });
                    }
                  });
                }}
              />
            ))}
        </div>
      </SinkDialog>

      {/* Post-Merge Offer to Delete Worktree (`git.py` line 116) */}
      <SinkDialog
        open={Boolean(postMergeDeleteWt)}
        kind="confirm"
        title={
          postMergeDeleteWt
            ? `Merged ${postMergeDeleteWt.wt.branch ?? postMergeDeleteWt.wt.name} into ${postMergeDeleteWt.targetBranch}`
            : ''
        }
        body={
          postMergeDeleteWt
            ? `Delete the worktree ${postMergeDeleteWt.wt.name}? Nothing is lost because the work is merged.`
            : ''
        }
        cancelLabel="Keep"
        okLabel="Delete worktree"
        onCancel={() => setPostMergeDeleteWt(null)}
        onConfirm={() => {
          const item = postMergeDeleteWt;
          setPostMergeDeleteWt(null);
          if (!projectId || !item) return;
          void runAction('Delete worktree', async () => {
            await api.deleteGitWorktree(projectId, item.wt.path);
          });
        }}
      />

      {/* Delete Worktree Confirmation (`git.py` line 115, `GIT.md` line 140) */}
      <SinkDialog
        open={Boolean(confirmDeleteWt)}
        kind="delete"
        title={confirmDeleteWt ? `Delete the worktree ${confirmDeleteWt.name}?` : ''}
        body={confirmDeleteWt ? deleteWorktreeWords(confirmDeleteWt) : ''}
        okLabel="Delete"
        onCancel={() => setConfirmDeleteWt(null)}
        onConfirm={() => {
          const wt = confirmDeleteWt;
          setConfirmDeleteWt(null);
          if (!projectId || !wt) return;
          void runAction('Delete worktree', async () => {
            await api.deleteGitWorktree(projectId, wt.path);
          });
        }}
      />
    </div>
  );
}
