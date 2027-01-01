import { useCallback, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { labelWithShortcut } from '../../lib/shortcut-labels';
import { ServerStatsPanel } from '../server-stats/ServerStatsPanel';
import {
  PANEL_REGISTRY,
  canRevealPanel,
  isPanelModuleEnabled,
  moduleTurnOnNote,
  panelOffNote,
  type ContainerId,
  type PanelId,
  type Session,
} from '@sink/shared';
import { useAgentPicture } from '../AgentPictureLink';
import { linkedProjectFile } from '../../lib/code-editor-utils';
import { showsWorking } from '../../lib/session-works';
import { api } from '../../state/api';
import { useSink } from '../../state/store';
import { revealInFiles } from '../../state/files-reveal';
import { imageFileToProjectIcon } from '../../lib/project-icon';
import {
  getGitChangedCount,
  gitChangedTopic,
  hasAnyUnsavedFiles,
  requestOpenFile,
  requestRevealFile,
  setGitChangedCount,
  subscribeGitChangedCount,
  subscribeUnsavedFiles,
} from '../../state/workspace-events';
import { AgentActivityPanel } from '../AgentActivityPanel';
import { ApprovalsPanel } from '../ApprovalsPanel';
import { ChangedFilesPanel } from '../ChangedFilesPanel';
import { ChatPanel } from '../ChatPanel';
import { CodeEditorPanel } from '../CodeEditorPanel';
import { Composer } from '../Composer';
import { FileExplorerPanel } from '../FileExplorerPanel';
import { GitPanel } from '../GitPanel';
import { PlanPanel } from '../PlanPanel';
import { PreviewPanel } from '../PreviewPanel';
import { ProjectsSessionsPanel } from '../Sidebar';
import { RunPanel } from '../RunPanel';
import { RunningProcessesPanel } from '../RunningProcessesPanel';
import { StepsPanel } from '../StepsPanel';
import { TerminalPanel } from '../TerminalPanel';
import { TestPanel } from '../TestPanel';
import { UsagePanel } from '../UsagePanel';
import { TransfersPanel } from '../TransfersPanel';
import { FilesPanel } from '../FilesPanel';
import {
  ensureTransfersLoaded,
  hasFailedTransfers,
  hasRunningTransfers,
  subscribeTransfers,
} from '../../state/transfers';
import {
  SinkEmptyState,
  SinkIcon,
  SinkSign,
  SinkIconButton,
  type SinkSignKind,
} from '../primitives';
import { BreadcrumbPanel } from './BreadcrumbPanel';
import { useKeyboardApproval } from './use-keyboard-approval';
import { useEditLayout } from './EditLayoutContext';
import { EditLayoutPanel } from './EditLayoutPanel';
import { PanelErrorBoundary } from './PanelErrorBoundary';
import { usePanelFailure } from '../../state/panel-failures';
import { ViewPanel } from './ViewPanel';
import { PANEL_PAD } from '../panelPadding';

export interface PanelSignMetrics {
  count?: number;
  tabSigns: SinkSignKind[];
  /** Primary badge kind for L (37x37) icon button overlay */
  iconKind: 'count' | 'approval' | 'working' | 'outside' | 'failed' | 'new' | 'unsaved' | null;
}

export interface PanelSignBadge extends PanelSignMetrics {
  /** Renders the top-right badge overlay matching PanelIcons-Dark.dc.html */
  renderIconBadge: (placeBg?: string) => ReactNode;
}

function copyTextFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => legacyExecCopy(text));
  }
  return Promise.resolve(legacyExecCopy(text));
}

function legacyExecCopy(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function computePanelSignMetrics(
  panelId: PanelId,
  ctx: {
    pendingApprovalsCount: number;
    activeSessionWorking: boolean;
    sessions: Session[];
    hasUnsavedFiles?: boolean;
    gitChangedCount?: number;
    /** The Panel failed and is Unavailable (MODULES.md "Failures"). */
    failed?: boolean;
    transfersRunning?: boolean;
    transfersFailed?: boolean;
  },
): PanelSignMetrics {
  const meta = PANEL_REGISTRY[panelId];
  // A Panel that isn't there yet has nothing to sign. It didn't fail.
  if (!meta?.available) {
    return { tabSigns: [], iconKind: null };
  }
  // LAYOUT.md: any Panel that is Unavailable shows the failed sign.
  if (ctx.failed) {
    return { tabSigns: ['failed'], iconKind: 'failed' };
  }

  if (panelId === 'code-editor') {
    if (ctx.hasUnsavedFiles) {
      return { tabSigns: ['unsaved'], iconKind: 'unsaved' };
    }
    return { tabSigns: [], iconKind: null };
  }

  if (panelId === 'git') {
    if (ctx.gitChangedCount && ctx.gitChangedCount > 0) {
      return {
        count: ctx.gitChangedCount,
        tabSigns: [],
        iconKind: 'count',
      };
    }
    return { tabSigns: [], iconKind: null };
  }

  if (panelId === 'approvals') {
    if (ctx.pendingApprovalsCount > 0) {
      return {
        count: ctx.pendingApprovalsCount,
        tabSigns: [],
        iconKind: 'count',
      };
    }
    return { tabSigns: [], iconKind: null };
  }

  if (panelId === 'transfers') {
    // SINK-WEB.md "Transfers": working while anything moves; failed while a failed row is listed.
    const tabSigns: SinkSignKind[] = [];
    if (ctx.transfersRunning) tabSigns.push('working');
    if (ctx.transfersFailed) tabSigns.push('failed');
    const primary = tabSigns[0] ?? null;
    return { tabSigns, iconKind: primary === 'working' || primary === 'failed' ? primary : null };
  }

  if (panelId === 'steps') {
    if (ctx.activeSessionWorking) {
      return { tabSigns: ['working'], iconKind: 'working' };
    }
    return { tabSigns: [], iconKind: null };
  }

  if (panelId === 'projects-sessions') {
    const tabSigns: SinkSignKind[] = [];
    if (ctx.sessions.some((s) => s.signs.approval)) tabSigns.push('approval');
    if (ctx.sessions.some(showsWorking)) tabSigns.push('working');
    if (ctx.sessions.some((s) => s.signs.workingOutside)) tabSigns.push('outside');
    if (ctx.sessions.some((s) => s.signs.failed)) tabSigns.push('failed');
    if (ctx.sessions.some((s) => s.signs.newMessages)) tabSigns.push('new');
    if (ctx.sessions.some((s) => s.readOnly || s.signs.readOnly)) tabSigns.push('lock');

    const primary = tabSigns[0] ?? null;
    const iconKind =
      primary === 'approval' ||
      primary === 'working' ||
      primary === 'outside' ||
      primary === 'failed' ||
      primary === 'new'
        ? primary
        : null;
    return { tabSigns, iconKind };
  }

  return { tabSigns: [], iconKind: null };
}

export function renderSignOverlayBadge(
  metrics: PanelSignMetrics,
  placeBg = 'var(--surface-2)',
): ReactNode {
  if (metrics.tabSigns.length > 1) {
    return (
      <span
        style={{
          position: 'absolute',
          top: 0,
          right: -3,
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          maxWidth: 29,
          gap: 1,
          pointerEvents: 'none',
          background: placeBg,
        }}
      >
        {metrics.tabSigns.map((sign) => (
          <SinkSign key={sign} kind={sign} />
        ))}
      </span>
    );
  }
  if (!metrics.iconKind) return null;

  if (metrics.iconKind === 'count' && metrics.count && metrics.count > 0) {
    return (
      <span
        style={{
          position: 'absolute',
          left: 21,
          top: 4,
          display: 'inline-flex',
          pointerEvents: 'none',
        }}
      >
        <span
          aria-label={`${metrics.count} waiting`}
          style={{
            minWidth: 14,
            height: 14,
            boxSizing: 'border-box',
            padding: '0 3px',
            borderRadius: 999,
            background: 'var(--accent)',
            color: 'var(--on-accent)',
            fontSize: 11,
            fontWeight: 700,
            lineHeight: '14px',
            textAlign: 'center',
            boxShadow: `0 0 0 2px ${placeBg}`,
          }}
        >
          {metrics.count}
        </span>
      </span>
    );
  }

  if (metrics.iconKind === 'working' || metrics.iconKind === 'outside') {
    return (
      <span
        style={{
          position: 'absolute',
          left: 21,
          top: 4,
          display: 'inline-flex',
          pointerEvents: 'none',
        }}
      >
        <span
          role="img"
          aria-label={metrics.iconKind === 'outside' ? 'Working outside Sink' : 'Working'}
          style={{
            width: 14,
            height: 14,
            borderRadius: '50%',
            background: placeBg,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <SinkIcon icon="spin" size={12} color="var(--text-3)" spin />
        </span>
      </span>
    );
  }

  const dotColor =
    metrics.iconKind === 'approval'
      ? 'var(--warning)'
      : metrics.iconKind === 'failed'
        ? 'var(--failed)'
        : 'var(--accent)';
  const dotLabel =
    metrics.iconKind === 'approval'
      ? 'Waiting approval'
      : metrics.iconKind === 'failed'
        ? 'Failed'
        : metrics.iconKind === 'unsaved'
          ? 'Unsaved changes'
          : 'New messages';

  return (
    <span
      style={{
        position: 'absolute',
        left: 24,
        top: 7,
        display: 'inline-flex',
        pointerEvents: 'none',
      }}
    >
      <span
        role="img"
        aria-label={dotLabel}
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: dotColor,
          boxShadow: `0 0 0 2px ${placeBg}`,
        }}
      />
    </span>
  );
}

/**
 * Returns reactive tab signs, counts, and icon-button overlay badge renderer for any PanelId.
 */
export function usePanelSignBadge(panelId: PanelId, watchGitSign = true): PanelSignBadge {
  const sink = useSink();
  const activeProjectId = sink.activeProject?.id ?? null;
  const hasUnsavedFiles = useSyncExternalStore(
    subscribeUnsavedFiles,
    hasAnyUnsavedFiles,
    hasAnyUnsavedFiles,
  );
  const gitChangedCount = useSyncExternalStore(
    subscribeGitChangedCount,
    () => getGitChangedCount(activeProjectId),
    () => 0,
  );

  const { watchProjectGit, connectedAgain } = sink;
  const gitEnabled = sink.settings.modules.enabled.git !== false;
  // GIT.md: keep the sign current when Git's icon or background tab is visible.
  useEffect(() => {
    if (panelId !== 'git' || !activeProjectId || !gitEnabled || !watchGitSign) return;
    let cancelled = false;
    const fetchCount = () => {
      void api
        .getGitStatus(activeProjectId)
        .then((res) => {
          if (!cancelled) setGitChangedCount(activeProjectId, res.isRepo ? res.changedCount : 0);
        })
        // Only the number on the Git icon, checked again soon: the Git Panel itself shows Git errors.
        .catch(() => {});
    };
    const unwatch = watchProjectGit(activeProjectId);
    fetchCount();
    const unsub = gitChangedTopic.subscribe((ev) => {
      if (ev.projectId === activeProjectId) fetchCount();
    });
    return () => {
      cancelled = true;
      unsub();
      unwatch();
    };
  }, [panelId, activeProjectId, gitEnabled, watchGitSign, watchProjectGit, connectedAgain]);

  const pendingApprovalsCount = useMemo(
    () => sink.pendingApprovals.filter((a) => a.status === 'pending').length,
    [sink.pendingApprovals],
  );
  const activeSessionWorking = Boolean(
    sink.activeSession &&
    !sink.activeSession.signs.approval &&
    (sink.activeSession.signs.working || sink.activeSession.activeTurnId),
  );

  const failed = usePanelFailure(panelId).failure !== null;
  const transfersRunning = useSyncExternalStore(
    subscribeTransfers,
    hasRunningTransfers,
    () => false,
  );
  const transfersFailed = useSyncExternalStore(subscribeTransfers, hasFailedTransfers, () => false);
  useEffect(() => {
    // The sign needs to know about a download still running after a reload.
    if (panelId === 'transfers') ensureTransfersLoaded();
  }, [panelId]);
  const metrics = useMemo(
    () =>
      computePanelSignMetrics(panelId, {
        pendingApprovalsCount,
        activeSessionWorking,
        sessions: sink.sessions,
        hasUnsavedFiles,
        gitChangedCount,
        failed,
        transfersRunning: panelId === 'transfers' && transfersRunning,
        transfersFailed: panelId === 'transfers' && transfersFailed,
      }),
    [
      failed,
      transfersRunning,
      transfersFailed,
      panelId,
      pendingApprovalsCount,
      activeSessionWorking,
      sink.sessions,
      hasUnsavedFiles,
      gitChangedCount,
    ],
  );

  const renderIconBadge = useCallback(
    (placeBg?: string) => renderSignOverlayBadge(metrics, placeBg),
    [metrics],
  );

  return useMemo(
    () => ({
      ...metrics,
      renderIconBadge,
    }),
    [metrics, renderIconBadge],
  );
}

export interface PanelContentProps {
  panelId: PanelId;
  inContainer?: ContainerId;
  inPopup?: boolean;
}

/** Browser tests make a Panel fail while sessionStorage['sink-test-fail-panel'] is '<panelId>'. */
function failForTest(panelId: PanelId): void {
  let wanted: string | null;
  try {
    wanted = window.sessionStorage.getItem('sink-test-fail-panel');
  } catch {
    return;
  }
  if (wanted !== panelId) return;
  throw new Error(`Test failure in the ${panelId} Panel`);
}

/** A Panel's content. A Panel that fails shows the error and Restart instead, and nothing else stops (MODULES.md). */
export function PanelContent(props: PanelContentProps) {
  return (
    <PanelErrorBoundary panelId={props.panelId}>
      <PanelContentInner {...props} />
    </PanelErrorBoundary>
  );
}

function PanelContentInner({ panelId, inContainer, inPopup = false }: PanelContentProps) {
  failForTest(panelId);
  const sink = useSink();
  const edit = useEditLayout();
  const keyboardTarget = useKeyboardApproval();

  const handleCopyText = useCallback(
    (text: string, label: string) => {
      void copyTextFallback(text).then((ok) => {
        sink.pushToast({
          tone: ok ? 'success' : 'error',
          title: ok ? `Copied ${label}` : `Unable to copy ${label}`,
        });
      });
    },
    [sink],
  );

  const handleUpdateSessionPrefs = useCallback(
    async (patch: {
      model?: string;
      effort?: string;
      approvalMode?: 'ask' | 'auto';
      extraControls?: Record<string, string | boolean>;
    }) => {
      if (!sink.activeSession) return;
      await sink.updateSession(sink.activeSession.id, {
        ...(patch.model !== undefined ? { model: patch.model } : {}),
        ...(patch.effort !== undefined ? { effort: patch.effort } : {}),
        ...(patch.approvalMode !== undefined ? { approvalMode: patch.approvalMode } : {}),
        ...(patch.extraControls !== undefined ? { extraControlValues: patch.extraControls } : {}),
      });
    },
    [sink],
  );

  const codeEditorEnabled = sink.settings.modules.enabled['code-editor'] !== false;
  const canOpenCodeEditor =
    codeEditorEnabled &&
    canRevealPanel(edit.storedLayout, 'code-editor', sink.settings.modules.enabled);
  const codeEditorDisabledReason = !codeEditorEnabled
    ? moduleTurnOnNote('code-editor')
    : !canOpenCodeEditor
      ? panelOffNote(edit.storedLayout, 'code-editor')
      : undefined;

  const fileExplorerEnabled = sink.settings.modules.enabled['file-explorer'] !== false;
  const canOpenFileExplorer =
    fileExplorerEnabled &&
    canRevealPanel(edit.storedLayout, 'file-explorer', sink.settings.modules.enabled);

  const handleOpenCodeFile = useCallback(
    (filePath: string, opts?: { line?: number; highlightDiff?: boolean }) => {
      if (!sink.activeProject || !canOpenCodeEditor) return;
      edit.revealPanelById('code-editor');
      requestOpenFile({
        projectId: sink.activeProject.id,
        path: filePath,
        line: opts?.line,
        highlightDiff: opts?.highlightDiff,
        target: 'code-editor',
      });
    },
    [sink.activeProject, canOpenCodeEditor, edit],
  );

  const agentPicture = useAgentPicture(sink.activeTurns);
  const openAgentPicture = agentPicture.open;
  const handleOpenLocalHref = useCallback(
    (href: string) => {
      if (!sink.activeProject || !canOpenCodeEditor) return;
      const parsed = linkedProjectFile(href, sink.activeProject.path);
      if (!parsed) {
        openAgentPicture(href);
        return;
      }
      edit.revealPanelById('code-editor');
      requestOpenFile({
        projectId: sink.activeProject.id,
        path: parsed.path,
        line: parsed.line,
        column: parsed.column,
        target: 'code-editor',
      });
    },
    [sink.activeProject, canOpenCodeEditor, edit, openAgentPicture],
  );

  const handleRevealInExplorer = useCallback(
    (filePath: string) => {
      if (!sink.activeProject || !canOpenFileExplorer) return;
      edit.revealPanelById('file-explorer');
      requestRevealFile({
        projectId: sink.activeProject.id,
        path: filePath,
      });
    },
    [sink.activeProject, canOpenFileExplorer, edit],
  );

  if (panelId === 'projects-sessions') {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          minWidth: 0,
          minHeight: 0,
          padding: PANEL_PAD,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <ProjectsSessionsPanel
          projects={sink.projects}
          sessions={sink.sessions}
          harnesses={sink.harnesses}
          settings={sink.settings}
          layout={edit.layout}
          projectDialogAsk={edit.projectDialogAsk}
          inPopup={inPopup}
          onSelectSession={sink.selectSession}
          onStartBlankChat={sink.startBlankChat}
          onOpenSettings={edit.openSettings}
          activeDshProjectId={sink.activeDshProjectId}
          onRemoveDshFromProject={sink.removeDshFromProject}
          onToggleProjectExpanded={(projectId) =>
            edit.commitLiveLayout((prev) => {
              const exists = prev.expandedProjectIds.includes(projectId);
              return {
                ...prev,
                expandedProjectIds: exists
                  ? prev.expandedProjectIds.filter((id) => id !== projectId)
                  : [...prev.expandedProjectIds, projectId],
              };
            })
          }
          onToggleHarnessGroupExpanded={(key) =>
            edit.commitLiveLayout((prev) => {
              const exists = prev.expandedHarnessGroups.includes(key);
              return {
                ...prev,
                expandedHarnessGroups: exists
                  ? prev.expandedHarnessGroups.filter((k) => k !== key)
                  : [...prev.expandedHarnessGroups, key],
              };
            })
          }
          onCreateProject={sink.createProject}
          onOpenFolder={sink.openFolder}
          onReorderProjects={sink.reorderProjects}
          onRemoveProject={(pid, deleteSinkData) =>
            sink.sayIfFails(
              'Could not remove the project',
              sink.removeProject(pid, deleteSinkData),
              true,
            )
          }
          onRenameSession={async (sid, label) => {
            const work = sink.updateSession(sid, { customLabel: label }).then(() => {});
            await sink.sayIfFails('Could not rename', work, true);
          }}
          onTogglePinSession={async (sid, pinned) => {
            const work = sink.updateSession(sid, { pinned }).then(() => {});
            await sink.sayIfFails(pinned ? 'Could not pin' : 'Could not unpin', work);
          }}
          onExportSession={(sid) => sink.sayIfFails('Could not export', sink.exportSession(sid))}
          onCloseHarnessProcess={(pid) =>
            sink.sayIfFails('Could not close the harness', sink.closeHarnessProcess(pid))
          }
          onDeleteSession={(sid, also) =>
            sink.sayIfFails('Could not delete', sink.deleteSession(sid, also), true)
          }
          onCopyText={edit.onCopyText ?? handleCopyText}
          onSetProjectIcon={(projectId, file) => {
            const work = (async () => {
              await sink.setProjectIcon(
                projectId,
                file ? await imageFileToProjectIcon(file) : null,
              );
            })();
            void sink.sayIfFails(
              file ? 'Could not change the icon' : 'Could not remove the icon',
              work,
            );
          }}
          onRevealProject={(project) => {
            revealInFiles(project.path);
            edit.revealPanelById('files');
          }}
          revealDisabledReason={
            canRevealPanel(edit.layout, 'files', sink.settings.modules.enabled)
              ? null
              : isPanelModuleEnabled('files', sink.settings.modules.enabled)
                ? panelOffNote(edit.layout, 'files')
                : moduleTurnOnNote('file-explorer')
          }
        />
      </div>
    );
  }

  if (panelId === 'chat') {
    return (
      <>
        <ChatPanel
          project={sink.activeProject}
          session={sink.activeSession}
          loading={sink.loadingSession}
          turns={sink.activeTurns}
          harnesses={sink.harnesses}
          capabilities={sink.capabilities}
          settings={sink.settings}
          pendingApprovals={sink.pendingApprovals}
          draft={sink.activeDraft}
          draftTarget={sink.activeDraftTarget}
          queue={sink.activeQueue}
          stepsPanelVisible={edit.invariants.collapseStepsInChat}
          hideFilesChanged={edit.invariants.hideFilesChangedInChat}
          approvalsPanelVisible={edit.invariants.hideInlineApprovalsInChat}
          composerDetached={edit.invariants.hideInlineComposerInChat}
          activeBlankHarnessId={sink.activeBlankHarnessId}
          onDshOpened={sink.rememberDshProject}
          onSelectBlankHarness={sink.setActiveBlankHarnessId}
          onSend={sink.sendMessage}
          onInterrupt={sink.interruptActiveSession}
          onSteerQueued={sink.steerQueuedMessage}
          onQueueRemove={sink.removeQueuedMessage}
          onQueueEdit={sink.editQueuedMessage}
          onDraftChange={sink.updateDraft}
          onUploadAttachment={sink.uploadAttachment}
          onUploadPastedText={sink.uploadPastedText}
          onResolveApproval={sink.resolveApproval}
          onUpdateSessionPrefs={handleUpdateSessionPrefs}
          onJumpToSteps={edit.onJumpToSteps}
          onOpenProjectAction={edit.openNewProject}
          onOpenSettings={edit.openSettings}
          searchProjectFiles={sink.searchProjectFiles}
          keyboardApprovalId={keyboardTarget?.id ?? null}
          onOpenFile={canOpenCodeEditor ? handleOpenCodeFile : undefined}
          onOpenLocalHref={canOpenCodeEditor ? handleOpenLocalHref : undefined}
          localFileDisabledReason={codeEditorDisabledReason}
        />
        {agentPicture.preview}
      </>
    );
  }

  if (panelId === 'composer') {
    return (
      <Composer
        detached
        project={sink.activeProject}
        session={sink.activeSession}
        turns={sink.activeTurns}
        harnesses={sink.harnesses}
        capabilities={sink.capabilities}
        settings={sink.settings}
        pendingApprovals={sink.pendingApprovals}
        draft={sink.activeDraft}
        draftTarget={sink.activeDraftTarget}
        queue={sink.activeQueue}
        approvalsPanelVisible={edit.invariants.hideInlineApprovalsInChat}
        activeBlankHarnessId={sink.activeBlankHarnessId}
        keyboardApprovalId={keyboardTarget?.id ?? null}
        onSend={sink.sendMessage}
        onInterrupt={sink.interruptActiveSession}
        onSteerQueued={sink.steerQueuedMessage}
        onQueueRemove={sink.removeQueuedMessage}
        onQueueEdit={sink.editQueuedMessage}
        onDraftChange={sink.updateDraft}
        onUploadAttachment={sink.uploadAttachment}
        onUploadPastedText={sink.uploadPastedText}
        onResolveApproval={sink.resolveApproval}
        onUpdateSessionPrefs={handleUpdateSessionPrefs}
        onOpenSettings={edit.openSettings}
        searchProjectFiles={sink.searchProjectFiles}
      />
    );
  }

  if (panelId === 'approvals') {
    return (
      <ApprovalsPanel
        approvals={sink.pendingApprovals}
        projects={sink.projects}
        sessions={sink.sessions}
        harnesses={sink.harnesses}
        keyboardApprovalId={keyboardTarget?.id ?? null}
        onResolve={sink.resolveApproval}
        onSelectSession={sink.selectSession}
        settings={sink.settings}
      />
    );
  }

  if (panelId === 'steps') {
    return (
      <StepsPanel
        session={sink.activeSession}
        turns={sink.activeTurns}
        harnesses={sink.harnesses}
        settings={sink.settings}
        jumpTarget={edit.stepsJumpTarget}
      />
    );
  }

  if (panelId === 'plan') {
    return (
      <PlanPanel session={sink.activeSession} turns={sink.activeTurns} settings={sink.settings} />
    );
  }

  if (panelId === 'agent-activity') {
    return (
      <AgentActivityPanel
        sessions={sink.sessions}
        projects={sink.projects}
        approvals={sink.pendingApprovals}
        turnsBySession={sink.turnsBySession}
        harnesses={sink.harnesses}
        settings={sink.settings}
        onSelectSession={sink.selectSession}
      />
    );
  }

  if (panelId === 'changed-files') {
    return (
      <ChangedFilesPanel
        session={sink.activeSession}
        turns={sink.activeTurns}
        settings={sink.settings}
        onOpenFile={
          canOpenCodeEditor
            ? (filePath) => handleOpenCodeFile(filePath, { highlightDiff: true })
            : undefined
        }
        onReveal={canOpenFileExplorer ? handleRevealInExplorer : undefined}
      />
    );
  }

  if (panelId === 'code-editor') {
    return (
      <CodeEditorPanel
        project={sink.activeProject}
        settings={sink.settings}
        onUpdateSettings={sink.updateSettings}
        onOpenProjectAction={edit.openNewProject}
      />
    );
  }

  if (panelId === 'git') {
    return (
      <GitPanel
        project={sink.activeProject}
        session={sink.activeSession}
        settings={sink.settings}
        onOpenProjectAction={edit.openNewProject}
      />
    );
  }

  if (panelId === 'terminal') {
    return <TerminalPanel project={sink.activeProject} settings={sink.settings} />;
  }

  if (panelId === 'run') {
    return (
      <RunPanel
        project={sink.activeProject}
        settings={sink.settings}
        onOpenProjectAction={edit.openNewProject}
      />
    );
  }

  if (panelId === 'test') {
    return (
      <TestPanel
        project={sink.activeProject}
        settings={sink.settings}
        onOpenProjectAction={edit.openNewProject}
      />
    );
  }

  if (panelId === 'running-processes') {
    return <RunningProcessesPanel settings={sink.settings} />;
  }

  if (panelId === 'server-stats') {
    return <ServerStatsPanel settings={sink.settings} />;
  }

  if (panelId === 'preview') {
    return (
      <PreviewPanel
        project={sink.activeProject}
        settings={sink.settings}
        onUpdateSettings={sink.updateSettings}
      />
    );
  }

  if (panelId === 'usage') {
    return <UsagePanel settings={sink.settings} />;
  }

  if (panelId === 'transfers') {
    return <TransfersPanel />;
  }

  if (panelId === 'files') {
    return <FilesPanel />;
  }

  if (panelId === 'file-explorer') {
    return (
      <FileExplorerPanel
        project={sink.activeProject}
        session={sink.activeSession}
        turns={sink.activeTurns}
        settings={sink.settings}
        onOpenProjectAction={edit.openNewProject}
        onCopyText={edit.onCopyText ?? handleCopyText}
      />
    );
  }

  if (panelId === 'breadcrumb') {
    return <BreadcrumbPanel inContainer={inContainer} inPopup={inPopup} />;
  }

  if (panelId === 'view') {
    return <ViewPanel inContainer={inContainer} inPopup={inPopup} />;
  }

  if (panelId === 'edit-layout') {
    return <EditLayoutPanel />;
  }

  if (panelId === 'settings') {
    return (
      <SinkIconButton
        icon="gear"
        size="L"
        iconSize={20}
        tone="normal"
        label={labelWithShortcut('Settings', sink.settings, 'settings')}
        onClick={() => edit.openSettings()}
      />
    );
  }

  // Every Panel is built now; a Panel id this release doesn't know still gets a plain message.
  const meta = PANEL_REGISTRY[panelId as PanelId] as { label?: string } | undefined;
  return (
    <div style={{ width: '100%', height: '100%', padding: PANEL_PAD }}>
      <SinkEmptyState
        title={meta?.label ?? String(panelId)}
        line="This panel is not available in this release."
      />
    </div>
  );
}
