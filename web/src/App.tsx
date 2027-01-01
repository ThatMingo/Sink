import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CONTAINER_IDS,
  PANEL_REGISTRY,
  canRevealPanel,
  panelHasPlace,
  panelOffNote,
  revealPanel,
  SHORTCUT_COMMANDS,
  eventMatches,
  resolveShortcuts,
  shortcutFromEvent,
  updateContainerConfig,
  type ContainerId,
  type ShortcutCommandId,
  hasChatSessions,
} from '@sink/shared';
import { SinkProvider, useSink } from './state/store';
import { LoginScreen } from './components/LoginScreen';
import { ForkProvider } from './components/ForkChat';
import { HelperLinksProvider } from './components/HelperLinks';
import { DshPage } from './components/DshPage';
import { SettingsModal } from './components/SettingsModal';
import { StopWorkDialog, type StopWorkKind } from './components/StopWorkDialog';
import { ToastBanner } from './components/ToastBanner';
import { SinkDialog, SinkEmptyState, SoftBox } from './components/primitives';
import {
  EditLayoutProvider,
  type ProjectDialogAsk,
  useEditLayout,
} from './components/layout/EditLayoutContext';
import { ModuleFailureNotifier } from './components/layout/ModuleFailureNotifier';
import { EditLayoutPanel } from './components/layout/EditLayoutPanel';
import { ContainerButtons, ContainerRegion } from './components/layout/ContainerRegion';
import { TileTree } from './components/layout/TileTree';
import { FloatingsLayer } from './components/layout/FloatingsLayer';
import { useKeyboardApproval } from './components/layout/use-keyboard-approval';
import { PanelIconPopup } from './components/layout/PanelIconPopup';
import { PhoneShell } from './components/PhoneShell';
import { useAgentsBoxNotice } from './lib/agents-box-notice';
import { usePackageQuestionNotice } from './lib/package-question-notice';
import {
  CONTAINER_CONTROLS,
  MAIN_CONTROLS_ROOM,
  SIDEBAR_CONTROLS_ROOM,
  fitWorkspace,
} from './lib/layout-sizing';
import {
  NO_STRIP,
  dragArea,
  stripControls,
  topBarPlace,
  topRow,
  useTitleStrip,
} from './lib/title-strip';
import { useUpdateNotice } from './lib/update-notice';
import { WhatsNewAfterUpdate } from './components/WhatsNewWindow';
import { useUpdateStatus } from './state/updates';
import { settingAskNotice } from './lib/setting-ask-notice';
import { chatInList, withoutOlderVersions } from './lib/helper-rows';
import { works } from './lib/session-works';
import { isMacLike, showShortcut } from './lib/shortcut-labels';
import { quickOpenTopic } from './state/workspace-events';
import { QuickOpenDialog } from './components/QuickOpenDialog';
import { api } from './state/api';
import { reportTo, setErrorReporter } from './lib/report-error';

const AddPanelPopup = lazy(() =>
  import('./components/layout/AddPanelPopup').then((module) => ({ default: module.AddPanelPopup })),
);
const PanelOptionsMenu = lazy(() =>
  import('./components/layout/PanelOptionsMenu').then((module) => ({
    default: module.PanelOptionsMenu,
  })),
);

// Matched by key position: Option changes the character a key types on a Mac.
const CONTAINER_COMMANDS: Array<[ShortcutCommandId, ContainerId]> = [
  ['toggle-sidebar', 'sidebar'],
  ['toggle-right-bar', 'rightBar'],
  ['toggle-bottom-bar', 'bottomBar'],
];

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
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

interface WorkspaceShellProps {
  settingsOpen: boolean;
  settingsSection: string | undefined;
  stopWorkOpen: StopWorkKind | null;
  shortcutsOpen: boolean;
  setSettingsOpen: (v: boolean | ((prev: boolean) => boolean)) => void;
  setStopWorkOpen: (v: StopWorkKind | null) => void;
  setShortcutsOpen: (v: boolean) => void;
  onCopyText: (text: string, label: string) => void;
}

function WorkspaceShell({
  settingsOpen,
  settingsSection,
  stopWorkOpen,
  shortcutsOpen,
  setSettingsOpen,
  setStopWorkOpen,
  setShortcutsOpen,
  onCopyText,
}: WorkspaceShellProps) {
  const sink = useSink();
  const edit = useEditLayout();

  const shellRef = useRef<HTMLDivElement | null>(null);
  const mainAreaRef = useRef<HTMLDivElement | null>(null);

  const [resetLayoutOpen, setResetLayoutOpen] = useState(false);
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  useEffect(() => {
    const resize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  const controlsCount = edit.layout.hideContainerToggleButtons
    ? 0
    : CONTAINER_IDS.filter((id) => {
        const container = edit.layout.containers[id];
        return (
          container.enabled &&
          container.canHide &&
          (!container.autoHide || edit.isContainerShown(id))
        );
      }).length;
  const framePadding = 6;
  const sidebarShown = edit.isContainerShown('sidebar');
  const topBarShown = edit.isContainerShown('topBar');
  const rightBarShown = edit.isContainerShown('rightBar');
  const bottomBarShown = edit.isContainerShown('bottomBar');
  // Sink installed as an app can fill the window's title strip itself (title-strip.ts); elsewhere there is none.
  const strip = useTitleStrip();
  // Its top row looks the same in every window. Without a strip and with the Top Bar Off, there is none.
  const rowStrip = strip ?? (topBarShown ? NO_STRIP : null);
  const row = useMemo(
    () => (rowStrip ? topRow(rowStrip, controlsCount, framePadding) : null),
    [rowStrip, controlsCount],
  );
  const controlHost = !controlsCount || row ? null : sidebarShown ? 'sidebar' : 'main';
  const geometry = useMemo(() => {
    const popup = edit.openIconPopup;
    const meta = popup && PANEL_REGISTRY[popup.panelId];
    return fitWorkspace(
      edit.layout,
      {
        width: Math.max(0, viewport.width - framePadding * 2),
        height: Math.max(0, viewport.height - framePadding * 2),
      },
      edit.isContainerShown,
      { host: controlHost, row },
      {
        width:
          meta && (popup.hostSide === 'left' || popup.hostSide === 'right')
            ? meta.minWidth + 12
            : 0,
        height:
          meta && (popup.hostSide === 'top' || popup.hostSide === 'bottom')
            ? meta.minHeight + 12
            : 0,
      },
      edit.isEditMode,
      {
        left: sidebarShown ? framePadding : 0,
        right: rightBarShown ? framePadding : 0,
        sidePadding: 28,
      },
    );
  }, [
    edit.layout,
    viewport,
    row,
    edit.isContainerShown,
    controlHost,
    edit.openIconPopup,
    edit.isEditMode,
    sidebarShown,
    rightBarShown,
  ]);
  const topBarAt =
    rowStrip && topBarShown ? topBarPlace(rowStrip, geometry.sizes.topBar, framePadding) : null;
  const mainRoom = controlHost === 'main' ? MAIN_CONTROLS_ROOM : 0;
  const centerInsets = {
    left: sidebarShown ? framePadding : 0,
    right: rightBarShown ? framePadding : 0,
    top: mainRoom ? framePadding : 0,
    bottom: bottomBarShown ? framePadding : 0,
  };
  const barNow = (id: ContainerId) => ({
    shown: edit.isContainerShown(id),
    autoHide: edit.layout.containers[id].enabled && edit.layout.containers[id].autoHide,
  });
  const windowDrag = strip
    ? dragArea(strip, {
        sidebar: barNow('sidebar'),
        rightBar: barNow('rightBar'),
      })
    : null;

  // Ordered flat list of visible sessions for Alt+ArrowUp/Down navigation
  const orderedSessions = useMemo(() => {
    const sortedProjects = [...sink.projects].sort((a, b) => a.order - b.order);
    const list: Array<{ projectId: string; sessionId: string }> = [];
    for (const p of sortedProjects) {
      const pSessions = withoutOlderVersions(sink.sessions)
        .filter((s) => s.projectId === p.id)
        .sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
        });
      for (const s of pSessions) {
        list.push({ projectId: p.id, sessionId: s.id });
      }
    }
    return list;
  }, [sink.projects, sink.sessions]);

  // The shortcuts dialog lists every command that has a shortcut, as Settings → Keyboard has them now.
  const shortcutRows = useMemo(() => {
    const current = resolveShortcuts(sink.settings?.keyboard?.shortcuts);
    return SHORTCUT_COMMANDS.filter((c) => current[c.id].length > 0).map((c) => ({
      id: c.id,
      label: c.menu === 'Code Editor' ? `${c.label} (Code Editor)` : c.label,
      keys: current[c.id].map(showShortcut).join(' / '),
    }));
  }, [sink.settings?.keyboard?.shortcuts]);

  const keyboardTarget = useKeyboardApproval();

  // Global web-safe keyboard shortcuts
  useEffect(() => {
    if (sink.authState !== 'authenticated') return;

    const keys = resolveShortcuts(sink.settings?.keyboard?.shortcuts);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const modalOpen = settingsOpen || stopWorkOpen !== null || shortcutsOpen;
      const is = (id: ShortcutCommandId) => eventMatches(e, keys[id]);

      if (is('settings')) {
        e.preventDefault();
        setSettingsOpen((v) => !v);
        return;
      }

      if (modalOpen) return;

      if (is('keyboard-shortcuts')) {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      if (is('stop-all-work')) {
        e.preventDefault();
        setStopWorkOpen('stop');
        return;
      }

      // Show or hide a Container
      for (const [commandId, containerId] of CONTAINER_COMMANDS) {
        if (!is(commandId)) continue;
        const container = edit.layout.containers[containerId];
        if (container && container.enabled && container.canHide) {
          e.preventDefault();
          const shown = edit.isContainerShown(containerId);
          if (container.autoHide) {
            edit.reportAutoRevealed(containerId, !shown);
          } else {
            edit.commitLiveLayout((prev) =>
              updateContainerConfig(prev, containerId, { visible: !shown }),
            );
          }
        }
        return;
      }

      if (is('edit-layout')) {
        e.preventDefault();
        if (edit.isEditMode) {
          edit.exitEditMode();
        } else {
          edit.enterEditMode();
        }
        return;
      }

      if (is('approve') || is('deny')) {
        const target = keyboardTarget;
        if (!target) return;
        const wantShortcut = is('approve') ? 'approve' : 'deny';
        const option =
          target.options.find((o) => o.shortcut === wantShortcut) ??
          target.options.find((o) => o.role === wantShortcut);
        if (option) {
          e.preventDefault();
          sink
            .resolveApproval(target.id, {
              approvalId: target.id,
              optionId: option.id,
            })
            .catch(reportTo('Could not answer the request'));
        }
        return;
      }

      if (is('stop')) {
        const working = Boolean(
          sink.activeSession && (works(sink.activeSession) || sink.activeSession.activeTurnId),
        );
        // A plain Escape also closes popups and leaves text boxes, so it only stops a turn when nothing else wants it.
        if (shortcutFromEvent(e) === 'Escape') {
          if (isEditableTarget(e.target)) return;
          if (edit.dragItem || edit.addPanelOpen || edit.optionsMenu || edit.openIconPopup) return;
          const hasOpenPopup = Boolean(
            document.querySelector('[role="menu"], [role="listbox"], [role="dialog"]'),
          );
          if (hasOpenPopup) return;
        }
        if (working) {
          e.preventDefault();
          sink.interruptActiveSession().catch(reportTo('Could not stop the agent'));
        }
        return;
      }

      // On a Mac, Ctrl+P in a text box moves the cursor up a line; only ⌘P opens the list there.
      if (is('quick-open') && !(isMacLike() && e.ctrlKey && isEditableTarget(e.target))) {
        if (!sink.activeProject || !sink.settings.modules.enabled['code-editor']) return;
        e.preventDefault();
        quickOpenTopic.emit();
        return;
      }

      // The Code Editor answers it for its own file; with no Panel in use it is the Chat's (APP-BASICS.md). On a Mac,
      // Ctrl+F in a text box moves the cursor.
      if (is('find') && !(isMacLike() && e.ctrlKey && isEditableTarget(e.target))) {
        const at = e.target instanceof Element ? e.target : null;
        const inChat = Boolean(at?.closest('[aria-label="Chat"], [aria-label="Composer"]'));
        const elsewhere = isEditableTarget(at) || Boolean(at?.closest('[data-sink-file-tree]'));
        if ((elsewhere && !inChat) || document.querySelector('[role="dialog"]')) return;
        if (!document.querySelector('[data-sink-transcript]')) return;
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('sink:open-find'));
        return;
      }

      if (is('new-session')) {
        if (sink.activeProject) {
          e.preventDefault();
          sink.startBlankChat(sink.activeProject.id);
        }
        return;
      }

      if (is('go-to-composer')) {
        e.preventDefault();
        const el =
          document.querySelector<HTMLTextAreaElement>('[data-sink-composer-input="true"]') ??
          document.querySelector<HTMLTextAreaElement>('textarea[aria-label*="Message"], textarea');
        if (el) {
          el.focus();
        } else {
          const target =
            panelHasPlace(edit.layout, 'composer') && canRevealPanel(edit.layout, 'composer')
              ? 'composer'
              : 'chat';
          if (!canRevealPanel(edit.layout, target)) {
            sink.pushToast({ tone: 'info', title: panelOffNote(edit.layout, target) });
            return;
          }
          edit.revealPanelById(target);
          requestAnimationFrame(() => {
            const nextEl = document.querySelector<HTMLTextAreaElement>(
              '[data-sink-composer-input="true"]',
            );
            nextEl?.focus();
          });
        }
        return;
      }

      if (is('next-session') || is('previous-session')) {
        if (orderedSessions.length === 0) return;
        e.preventDefault();
        const idx = sink.activeSession
          ? orderedSessions.findIndex(
              (s) => s.sessionId === chatInList(sink.sessions, sink.activeSession!.id),
            )
          : -1;
        const delta = is('next-session') ? 1 : -1;
        const nextIdx =
          idx === -1
            ? delta > 0
              ? 0
              : orderedSessions.length - 1
            : (idx + delta + orderedSessions.length) % orderedSessions.length;
        const next = orderedSessions[nextIdx];
        if (next) {
          sink.selectSession(next.projectId, next.sessionId);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    sink,
    edit,
    settingsOpen,
    stopWorkOpen,
    shortcutsOpen,
    orderedSessions,
    keyboardTarget,
    setSettingsOpen,
    setStopWorkOpen,
    setShortcutsOpen,
  ]);

  const boxNotice = useAgentsBoxNotice(sink.agentsBox, () => setStopWorkOpen('restart'));
  const packageNotice = usePackageQuestionNotice(sink.packageQuestions, sink.answerPackageQuestion);
  const settingNotice = settingAskNotice(sink);
  const updateNotice = useUpdateNotice(
    useUpdateStatus(sink.settings?.general.newVersions),
    onCopyText,
  );

  return (
    <div style={{ width: '100%', height: '100%', overflow: geometry.fits ? 'hidden' : 'auto' }}>
      <div
        ref={shellRef}
        className="sink-workspace"
        data-edit-mode={edit.isEditMode ? 'true' : undefined}
        style={{
          width: geometry.width + framePadding * 2,
          height: geometry.height + framePadding * 2,
          padding: framePadding,
        }}
      >
        {windowDrag ? (
          <div aria-hidden="true" className="sink-window-drag" style={windowDrag} />
        ) : null}
        <ContainerButtons
          at={rowStrip ? stripControls(rowStrip) : undefined}
          // In a very narrow Sidebar the buttons scroll sideways instead of covering what is next to it.
          maxWidth={
            controlHost === 'sidebar'
              ? framePadding + geometry.sizes.sidebar - CONTAINER_CONTROLS.left
              : undefined
          }
        />
        {row ? (
          topBarAt ? (
            <div style={{ marginTop: topBarAt.top - framePadding, flexShrink: 0 }}>
              <ContainerRegion
                containerId="topBar"
                size={geometry.sizes.topBar}
                maxSize={geometry.limits.topBar}
                insetRight={row.right}
                controlsRoom={row.left}
              />
            </div>
          ) : (
            <div aria-hidden="true" style={{ height: row.under, flexShrink: 0 }} />
          )
        ) : null}

        <div className="sink-workspace-body" style={{ marginTop: topBarAt?.under }}>
          <ContainerRegion
            containerId="sidebar"
            size={geometry.sizes.sidebar}
            maxSize={geometry.limits.sidebar}
            controlsRoom={controlHost === 'sidebar' ? SIDEBAR_CONTROLS_ROOM : 0}
          />

          <div className="sink-workspace-center">
            {mainRoom ? (
              <div aria-hidden="true" style={{ height: mainRoom, flexShrink: 0 }} />
            ) : null}
            <div
              ref={mainAreaRef}
              style={{ flex: 1, minHeight: 0, minWidth: 0, position: 'relative', display: 'flex' }}
            >
              <TileTree insets={centerInsets} />
            </div>
            <ContainerRegion
              containerId="bottomBar"
              size={geometry.sizes.bottomBar}
              maxSize={geometry.limits.bottomBar}
              insetLeft={centerInsets.left}
              insetRight={centerInsets.right}
            />
          </div>

          <ContainerRegion
            containerId="rightBar"
            size={geometry.sizes.rightBar}
            maxSize={geometry.limits.rightBar}
          />
        </div>

        {!geometry.fits ? (
          <div
            role="status"
            style={{
              position: 'fixed',
              bottom: 12,
              left: 12,
              zIndex: 195,
              background: 'var(--surface-4)',
              borderRadius: 'var(--radius-10)',
              padding: '8px 12px',
            }}
          >
            This layout doesn’t fit.{' '}
            <button
              type="button"
              disabled={edit.isEditMode}
              onClick={() => setResetLayoutOpen(true)}
            >
              Reset Layout
            </button>
            {edit.isEditMode ? ' Save or Exit first.' : null}
          </div>
        ) : null}
        <SinkDialog
          open={resetLayoutOpen}
          kind="confirm"
          danger
          title="Reset layout to defaults?"
          body="Containers, Tiles, tabs and Floatings will return to the default layout."
          okLabel="Reset Layout"
          onCancel={() => setResetLayoutOpen(false)}
          onConfirm={() => {
            if (edit.isEditMode) return;
            setResetLayoutOpen(false);
            void sink.sayIfFails(
              'Could not reset layout',
              sink.resetLayout().then(() => {}),
            );
          }}
        />

        {/* Workspace Floating Windows & Layout Overlays */}
        <FloatingsLayer shellRef={shellRef} />
        <PanelIconPopup mainAreaRef={mainAreaRef} />
        {edit.isEditMode && edit.addPanelOpen ? (
          <Suspense fallback={null}>
            <AddPanelPopup />
          </Suspense>
        ) : null}
        {/* Add Panel, Save and Exit stay reachable when their Panel isn't in the window */}
        {edit.isEditMode && !edit.invariants.isPanelInShownPlace('edit-layout') ? (
          <div
            style={{
              position: 'fixed',
              top: 10,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 390,
            }}
          >
            <EditLayoutPanel />
          </div>
        ) : null}
        {edit.isEditMode && edit.optionsMenu ? (
          <Suspense fallback={null}>
            <PanelOptionsMenu />
          </Suspense>
        ) : null}

        {/* Modals & Notifications */}
        <SettingsModal
          open={settingsOpen}
          initialSection={settingsSection}
          settings={sink.settings}
          harnesses={sink.harnesses}
          notificationSupport={sink.notificationSupport}
          onClose={() => setSettingsOpen(false)}
          onUpdateSettings={sink.updateSettings}
          onResetSettings={sink.resetSettings}
          onRefreshHarnesses={sink.refreshHarnesses}
          onUpdateHarness={sink.updateHarness}
          onCloseHarnessProcess={(pid) =>
            sink.sayIfFails('Could not close the harness', sink.closeHarnessProcess(pid))
          }
          onRequestNotificationPermission={sink.requestNotificationPermission}
          onCopyText={onCopyText}
        />

        <QuickOpenDialog />

        <StopWorkDialog
          open={stopWorkOpen}
          boxSilent={sink.agentsBox?.state === 'no_answer'}
          harnesses={sink.settings.harnesses}
          onClose={() => setStopWorkOpen(null)}
          onConfirmStopAll={sink.stopAllWork}
          onConfirmRestart={api.restartWorkspace}
        />

        <SinkDialog
          open={shortcutsOpen}
          kind="confirm"
          width={420}
          title="Keyboard shortcuts"
          hideCancel
          okLabel="Done"
          onCancel={() => setShortcutsOpen(false)}
          onConfirm={() => setShortcutsOpen(false)}
        >
          <SoftBox
            gap={6}
            padding="10px 12px"
            box={{
              background: 'var(--surface-4)',
              borderRadius: 'var(--radius-12)',
              maxHeight: '60vh',
            }}
          >
            {shortcutRows.map((row) => (
              <div
                key={row.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  minHeight: 26,
                }}
              >
                <span style={{ fontSize: 13, color: 'var(--text-2)' }}>{row.label}</span>
                <kbd
                  style={{
                    fontFamily: 'var(--font-mono)',
                    fontSize: 11,
                    fontWeight: 600,
                    color: 'var(--text-1)',
                    background: 'var(--surface-5)',
                    padding: '3px 8px',
                    borderRadius: 'var(--radius-6)',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {row.keys}
                </kbd>
              </div>
            ))}
          </SoftBox>
          <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 8 }}>
            Change them in Settings → Keyboard.
          </div>
        </SinkDialog>

        <ToastBanner
          toasts={boxNotice.withNotice(
            packageNotice.withNotice(
              settingNotice.withNotice(updateNotice.withNotice(sink.toasts)),
            ),
          )}
          onDismiss={(id) =>
            boxNotice.dismiss(id) ||
            packageNotice.dismiss(id) ||
            settingNotice.dismiss(id) ||
            updateNotice.dismiss(id) ||
            sink.dismissToast(id)
          }
        />
        <ModuleFailureNotifier />
        <WhatsNewAfterUpdate />
      </div>
    </div>
  );
}

/** Where Sink opens after GitHub sent the browser back, with what went wrong, if anything. */
const GITHUB_RETURNS: Record<string, string | null> = {
  '#github-connected': null,
  '#github-login-failed': 'GitHub login did not complete',
  '#github-setup-failed': 'GitHub setup did not complete',
};

function SinkAppShell() {
  const sink = useSink();
  const { isPhone } = sink;
  const githubCallback = window.location.hash in GITHUB_RETURNS;
  const [settingsOpen, setSettingsOpen] = useState(githubCallback);
  const [settingsSection, setSettingsSection] = useState<string | undefined>(
    githubCallback ? 'general' : undefined,
  );
  const { pushToast } = sink;
  useEffect(() => {
    const hash = window.location.hash;
    if (!(hash in GITHUB_RETURNS)) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    const failure = GITHUB_RETURNS[hash];
    if (failure) pushToast({ tone: 'error', title: failure });
  }, [pushToast]);
  // Audit finding 19: failures reported from anywhere in the screen code (desktop and phone) show as error toasts.
  useEffect(() => setErrorReporter(pushToast), [pushToast]);
  const [stopWorkOpen, setStopWorkOpen] = useState<StopWorkKind | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [projectDialogAsk, setProjectDialogAsk] = useState<ProjectDialogAsk>({
    kind: 'new',
    count: 0,
  });

  const handleOpenSettings = useCallback((section?: string) => {
    setSettingsSection(section);
    setSettingsOpen(true);
  }, []);

  const askProjectDialog = (kind: ProjectDialogAsk['kind']) => {
    if (!canRevealPanel(sink.layout, 'projects-sessions')) {
      sink.pushToast({ tone: 'info', title: panelOffNote(sink.layout, 'projects-sessions') });
      return;
    }
    sink.updateLayout((prev) => revealPanel(prev, 'projects-sessions'));
    setProjectDialogAsk((prev) => ({ kind, count: prev.count + 1 }));
  };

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

  const signedIn = sink.authState === 'authenticated';
  if (signedIn && sink.workspaceLoad.state === 'failed') {
    return (
      <div
        role="alert"
        className={isPhone ? 'sink-viewport sink-phone-viewport' : 'sink-viewport'}
        style={{ background: 'var(--surface-0)', display: 'flex' }}
      >
        <SinkEmptyState
          title="Your projects did not load"
          line={sink.workspaceLoad.message}
          action="Try again"
          actionMinSize={isPhone ? 'B' : undefined}
          onAction={sink.loadWorkspace}
        />
      </div>
    );
  }

  // One screen until the first list has arrived: no Panel can then say "No projects" when that isn't known yet.
  if (sink.authState === 'loading' || (signedIn && sink.workspaceLoad.state === 'loading')) {
    return (
      <div
        className={isPhone ? 'sink-viewport sink-phone-viewport' : 'sink-viewport'}
        style={{
          background: 'var(--surface-0)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-3)',
          fontSize: 14,
        }}
      >
        Loading Sink…
      </div>
    );
  }

  if (sink.authState === 'unauthenticated') {
    return <LoginScreen isPhone={isPhone} onLogin={sink.login} />;
  }

  if (new URLSearchParams(window.location.search).get('dsh') === '1' && !settingsOpen) {
    return (
      <main style={{ display: 'flex', height: '100%', width: '100%' }} aria-label="dsh">
        <DshPage
          status={sink.harnesses.find((harness) => !hasChatSessions(harness.id))}
          visible
          onOpenSettings={handleOpenSettings}
        />
      </main>
    );
  }

  if (isPhone) {
    return <PhoneShell />;
  }

  return (
    <HelperLinksProvider
      sessions={sink.sessions}
      turns={sink.turnsBySession}
      harnesses={sink.harnesses}
      open={sink.selectSession}
    >
      <ForkProvider open={sink.selectSession}>
        <EditLayoutProvider
          openSettings={handleOpenSettings}
          openStopWork={(restart) => setStopWorkOpen(restart ?? 'stop')}
          openShortcuts={() => setShortcutsOpen(true)}
          openNewProject={() => askProjectDialog('new')}
          openExistingFolder={() => askProjectDialog('folder')}
          projectDialogAsk={projectDialogAsk}
          onCopyText={handleCopyText}
        >
          <WorkspaceShell
            settingsOpen={settingsOpen}
            settingsSection={settingsSection}
            stopWorkOpen={stopWorkOpen}
            shortcutsOpen={shortcutsOpen}
            setSettingsOpen={setSettingsOpen}
            setStopWorkOpen={setStopWorkOpen}
            setShortcutsOpen={setShortcutsOpen}
            onCopyText={handleCopyText}
          />
        </EditLayoutProvider>
      </ForkProvider>
    </HelperLinksProvider>
  );
}

export function App() {
  return (
    <SinkProvider>
      <SinkAppShell />
    </SinkProvider>
  );
}

export default App;
