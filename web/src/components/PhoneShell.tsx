import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  harnessInfo,
  listHarnessIds,
  type ApprovalResolution,
  type HarnessId,
  type SessionDraft,
  type Turn,
  hasChatSessions,
} from '@sink/shared';
import { askerOf } from '../lib/helper-links';
import { blankChatHarness, missingForChat } from '../lib/shown-harnesses';
import { HelperLinksProvider } from './HelperLinks';
import { parseLocalFileHref } from '../lib/code-editor-utils';
import { PhoneBackButton } from './PhoneBackButton';
import { PhoneFilesOverlay, type PhoneFileScreen } from './PhoneFiles';
import { PhoneReadOnlyView, PhoneViewsMenu, type PhoneView } from './PhoneReadOnlyViews';
import { buildPhoneProjectGroups } from '../lib/phone-layout';
import {
  draftTargetKey,
  prependToDraft,
  resolveDraftUpdate,
  type DraftTarget,
  type DraftUpdateInput,
} from '../state/draft-helpers';
import { api, ApiError } from '../state/api';
import {
  newPhoneMessageId,
  readPhoneDrafts,
  remainingPhoneDraft,
  type PendingPhoneSend,
  type PhoneDrafts,
} from '../state/phone-drafts';
import { usePhoneTranscript } from '../state/phone-transcript';
import { WhatsNewAfterUpdate, WhatsNewWindow } from './WhatsNewWindow';
import { usePhoneKeyboard } from '../lib/use-phone-keyboard';
import { useSink, type SendMessagePayload } from '../state/store';
import { resolveHarnessHex, SinkApprovalCard } from './ApprovalCard';
import { ChatPanel } from './ChatPanel';
import { PhoneProjectRows } from './PhoneProjectRows';
import { PhoneSettings } from './PhoneSettings';
import { StopWorkDialog, type StopWorkKind } from './StopWorkDialog';
import { usePhoneNotifications } from '../state/phone-notifications';
import '../styles/phone-step4.css';
import { ToastBanner } from './ToastBanner';
import { useAgentsBoxNotice } from '../lib/agents-box-notice';
import { usePackageQuestionNotice } from '../lib/package-question-notice';
import { settingAskNotice } from '../lib/setting-ask-notice';
import {
  SinkDialog,
  SinkEmptyState,
  SinkIconButton,
  SinkPopup,
  SinkSign,
  type SinkPopupEntry,
} from './primitives';

const EMPTY_DRAFT: SessionDraft = { text: '', attachments: [], updatedAt: '' };
const NO_TURNS: Turn[] = [];

type PhoneSelection =
  | { projectId: string; sessionId: string }
  | { projectId: string; sessionId: null; harnessId: HarnessId };

export function PhoneShell() {
  const sink = useSink();
  const pageRef = usePhoneKeyboard();
  const [settingsScreen, setSettingsScreen] = useState<'home' | 'appearance' | null>(() =>
    history.state?.sinkPhoneAppearance ? 'appearance' : null,
  );
  useEffect(() => {
    if (!history.state?.sinkPhoneAppearance) return;
    const { sinkPhoneAppearance: _appearance, ...state } = history.state;
    history.replaceState(state, '');
  }, []);
  const [fileScreens, setFileScreens] = useState<PhoneFileScreen[]>([]);
  const [readOnlyView, setReadOnlyView] = useState<PhoneView | null>(null);
  const fileScreen = fileScreens.at(-1);
  const openFileScreen = useCallback((screen: PhoneFileScreen) => {
    setFileScreens((screens) => [...screens, screen]);
  }, []);
  const backFromFiles = useCallback(() => setFileScreens((screens) => screens.slice(0, -1)), []);
  const notifications = usePhoneNotifications();
  const [linkedSession, setLinkedSession] = useState(() =>
    new URLSearchParams(location.search).get('phone-session'),
  );
  const preferences = sink.phonePreferences;
  const connectedHarnesses = useMemo(
    () =>
      listHarnessIds(sink.settings.harnesses.added).filter(
        (id) =>
          hasChatSessions(id) &&
          sink.harnesses.some(
            (harness) => harness.id === id && harness.connectionState === 'connected',
          ),
      ),
    [sink.harnesses, sink.settings.harnesses.added],
  );
  const phoneHarness = blankChatHarness(
    null,
    preferences.harnessId,
    sink.settings.harnesses.added,
    sink.harnesses,
  );
  const phoneMissing =
    connectedHarnesses.length > 0
      ? null
      : missingForChat(phoneHarness, sink.settings.harnesses.added, sink.harnesses);
  const defaultHarness =
    preferences.harnessId && connectedHarnesses.includes(preferences.harnessId)
      ? preferences.harnessId
      : connectedHarnesses[0];

  const [selection, setSelection] = useState<PhoneSelection | null>(null);
  const rowStorageKey = `sink:phone-project-rows:${sink.user?.username ?? ''}`;
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(rowStorageKey) ?? '{}') ?? {};
    } catch {
      return {};
    }
  });
  const toggleRow = (key: string, open: boolean) =>
    setExpandedProjects((rows) => ({
      ...rows,
      [key]: !open,
    }));
  useEffect(() => {
    try {
      localStorage.setItem(rowStorageKey, JSON.stringify(expandedProjects));
    } catch {
      // The tree is still usable when the browser can't store its open rows.
    }
  }, [expandedProjects, rowStorageKey]);
  const draftStorageKey = `sink:phone-drafts:${sink.user?.username ?? ''}`;
  const [phoneDrafts, setPhoneDrafts] = useState(() => readPhoneDrafts(draftStorageKey));
  const draftsRef = useRef(phoneDrafts);
  const storageWarningShown = useRef(false);
  const sendingTargets = useRef(new Set<string>());
  const {
    loadPhoneTranscript,
    markPhoneSessionRead,
    pushToast,
    resolveApproval,
    setPhoneNotificationView,
  } = sink;
  const sessionId = selection?.sessionId;
  const phoneProject = sink.projects.find((project) => project.id === selection?.projectId) ?? null;
  const phoneSession = sessionId
    ? (sink.sessions.find((session) => session.id === sessionId) ?? null)
    : null;
  const phoneTurns = sessionId ? (sink.turnsBySession[sessionId] ?? NO_TURNS) : NO_TURNS;
  const blankHarness =
    selection?.sessionId === null ? selection.harnessId : sink.activeBlankHarnessId;
  const blankModel = preferences.models[blankHarness] ?? undefined;
  const connected = sink.wsState === 'connected';
  const [stopWork, setStopWork] = useState<StopWorkKind | null>(null);
  const [whatsNew, setWhatsNew] = useState(false);
  const openWhatsNew = useCallback(() => setWhatsNew(true), []);
  const closeWhatsNew = useCallback(() => setWhatsNew(false), []);
  const boxNotice = useAgentsBoxNotice(sink.agentsBox, () => setStopWork('restart'));
  const packageNotice = usePackageQuestionNotice(sink.packageQuestions, sink.answerPackageQuestion);
  const settingNotice = settingAskNotice(sink);

  const outsideActivity =
    phoneSession?.createdOutsideSink || phoneSession?.signs.workingOutside
      ? phoneSession.lastActivityAt
      : undefined;
  const phoneTranscript = usePhoneTranscript(
    sessionId,
    connected,
    sink.connectedAgain,
    outsideActivity,
    loadPhoneTranscript,
  );
  const handleResolveApproval = useCallback(
    async (approvalId: string, answer: ApprovalResolution) => {
      try {
        await resolveApproval(approvalId, answer);
      } catch (error) {
        if (!(error instanceof ApiError) || ![404, 409].includes(error.status)) throw error;
        pushToast({ tone: 'info', title: 'This approval has already closed.' });
        throw new Error('This approval has already closed.', { cause: error });
      }
    },
    [pushToast, resolveApproval],
  );

  const handleRead = useCallback(
    (readSessionId: string, lastReadTurnId: string) => {
      if (connected) markPhoneSessionRead(readSessionId, lastReadTurnId);
    },
    [connected, markPhoneSessionRead],
  );

  const updatePhoneDrafts = useCallback(
    (change: (current: PhoneDrafts) => PhoneDrafts) => {
      const next = change(draftsRef.current);
      draftsRef.current = next;
      setPhoneDrafts(next);
      try {
        localStorage.setItem(draftStorageKey, JSON.stringify(next));
      } catch {
        if (!storageWarningShown.current) {
          storageWarningShown.current = true;
          pushToast({ tone: 'error', title: 'This phone could not save drafts for reload.' });
        }
      }
    },
    [draftStorageKey, pushToast],
  );

  // Auto-expand first project (or any project with a waiting approval) on initial load
  useEffect(() => {
    setExpandedProjects((prev) => {
      if (Object.keys(prev).length > 0 || sink.projects.length === 0) return prev;
      const next: Record<string, boolean> = {};
      const firstId = sink.projects[0]?.id;
      if (firstId) next[firstId] = true;
      for (const a of sink.pendingApprovals) {
        const sess = sink.sessions.find((s) => s.id === a.sessionId);
        if (sess) next[sess.projectId] = true;
      }
      return next;
    });
  }, [sink.projects, sink.pendingApprovals, sink.sessions]);

  const projectGroups = useMemo(
    () => buildPhoneProjectGroups(sink.projects, sink.sessions),
    [sink.projects, sink.sessions],
  );

  const pendingApprovals = useMemo(
    () => sink.pendingApprovals.filter((a) => a.status === 'pending'),
    [sink.pendingApprovals],
  );

  const isDisconnected = sink.wsState === 'disconnected' || sink.wsState === 'reconnecting';

  const phoneDraftTarget: DraftTarget | null = sessionId
    ? { kind: 'session', id: sessionId }
    : selection
      ? { kind: 'project', id: selection.projectId }
      : null;
  const phoneDraftKey = phoneDraftTarget ? draftTargetKey(phoneDraftTarget) : '';
  const phoneDraft = phoneDrafts[phoneDraftKey]?.draft ?? EMPTY_DRAFT;

  const handlePhoneDraftChange = useCallback(
    (target: DraftTarget, input: DraftUpdateInput) => {
      const key = draftTargetKey(target);
      updatePhoneDrafts((current) => ({
        ...current,
        [key]: {
          ...current[key],
          draft: {
            ...resolveDraftUpdate(current[key]?.draft ?? EMPTY_DRAFT, input),
            updatedAt: new Date().toISOString(),
          },
        },
      }));
    },
    [updatePhoneDrafts],
  );

  const handlePhoneSend = useCallback(
    async (payload: SendMessagePayload) => {
      const key = draftTargetKey(payload.target);
      if (sendingTargets.current.has(key)) return;
      sendingTargets.current.add(key);
      try {
        const current = draftsRef.current[key];
        const request = {
          phoneMessageId: newPhoneMessageId(),
          text: payload.text,
          attachments: payload.attachments,
          model: payload.model,
          effort: payload.effort,
          approvalMode: payload.approvalMode,
          permissionModes: payload.permissionModes,
          extraControlValues: payload.extraControls,
        };
        const mode =
          payload.queue || phoneSession?.activeTurnId || phoneSession?.signs.working
            ? 'queue'
            : 'send';
        const pending: PendingPhoneSend =
          current?.pending ??
          (payload.target.kind === 'project'
            ? {
                kind: 'new-session',
                request: {
                  ...request,
                  projectId: payload.target.id,
                  harnessId: blankHarness,
                },
              }
            : { kind: 'message', sessionId: payload.target.id, request: { ...request, mode } });
        updatePhoneDrafts((drafts) => ({
          ...drafts,
          [key]: { draft: drafts[key]?.draft ?? EMPTY_DRAFT, pending },
        }));

        const result =
          pending.kind === 'new-session'
            ? await api.createSession(pending.request)
            : await api.sendTurn(pending.sessionId, pending.request);
        const accepted = result?.session;
        if (!accepted) throw new Error('Sink did not confirm the message.');
        updatePhoneDrafts((drafts) => {
          const remaining = remainingPhoneDraft(drafts[key]?.draft ?? EMPTY_DRAFT, pending.request);
          const next = { ...drafts };
          delete next[key];
          if (remaining.text || remaining.attachments.length > 0) {
            const destination = draftTargetKey({ kind: 'session', id: accepted.id });
            next[destination] = {
              ...next[destination],
              draft: prependToDraft(next[destination]?.draft ?? EMPTY_DRAFT, remaining),
            };
          }
          return next;
        });
        if (pending.kind === 'new-session') {
          setSelection((open) =>
            open === selection ? { projectId: accepted.projectId, sessionId: accepted.id } : open,
          );
        }
      } catch (error) {
        if (error instanceof ApiError && [400, 404, 409, 412, 413].includes(error.status)) {
          updatePhoneDrafts((drafts) => ({
            ...drafts,
            [key]: { draft: drafts[key]?.draft ?? EMPTY_DRAFT },
          }));
          throw error;
        }
        throw new Error('Sink did not confirm the message. Tap Retry send to check it.', {
          cause: error,
        });
      } finally {
        sendingTargets.current.delete(key);
      }
    },
    [blankHarness, phoneSession, selection, updatePhoneDrafts],
  );

  const handleOpenSession = useCallback((projectId: string, sessionId: string) => {
    setSettingsScreen(null);
    setReadOnlyView(null);
    setSelection({ projectId, sessionId });
  }, []);

  useEffect(() => {
    if (!linkedSession || sink.bootstrapping || !connected) return;
    const session = sink.sessions.find((entry) => entry.id === linkedSession);
    if (session) handleOpenSession(session.projectId, session.id);
    else pushToast({ tone: 'info', title: 'This session is no longer available.' });
    const url = new URL(location.href);
    url.searchParams.delete('phone-session');
    history.replaceState(history.state, '', url);
    setLinkedSession(null);
  }, [connected, handleOpenSession, linkedSession, pushToast, sink.bootstrapping, sink.sessions]);

  const { clearClosedApprovals } = notifications;
  useEffect(() => {
    if (connected && !sink.bootstrapping) {
      void clearClosedApprovals(new Set(pendingApprovals.map((approval) => approval.id)));
    }
  }, [clearClosedApprovals, connected, pendingApprovals, sink.bootstrapping]);

  useLayoutEffect(() => {
    setPhoneNotificationView({
      sessionId: phoneSession?.id ?? null,
      openSession: handleOpenSession,
      alerts: notifications.enabled ? notifications.alerts : null,
    });
    return () => setPhoneNotificationView(null);
  }, [
    handleOpenSession,
    phoneSession?.id,
    setPhoneNotificationView,
    notifications.enabled,
    notifications.alerts,
  ]);

  const handleStop = useCallback(async () => {
    const turn = phoneTurns.findLast((t) => !t.completedAt || t.agents?.length);
    if (!sessionId || !turn) {
      pushToast({ tone: 'info', title: 'That turn has already ended.' });
      return;
    }
    await sink.sayIfFails(
      'Could not stop the turn',
      api.interruptSession(sessionId, turn.id).then(() => {}),
    );
  }, [phoneTurns, pushToast, sessionId, sink]);

  // "+" on a project: choose one of the connected harnesses (PHONE-REMOTE.md). dsh has its own page, not the phone's.
  const [harnessPicker, setHarnessPicker] = useState<{ projectId: string; top: number } | null>(
    null,
  );
  const handleNewSessionInProject = useCallback((projectId: string, anchor: HTMLElement | null) => {
    const rect = anchor?.getBoundingClientRect();
    setHarnessPicker({ projectId, top: rect ? rect.bottom + 4 : 80 });
  }, []);
  const handleStartSession = useCallback((projectId: string, harnessId: HarnessId) => {
    setHarnessPicker(null);
    setSelection({ projectId, sessionId: null, harnessId });
  }, []);
  const pickerEntries = useMemo((): SinkPopupEntry[] => {
    if (!harnessPicker) return [];
    const connected = defaultHarness
      ? [defaultHarness, ...connectedHarnesses.filter((id) => id !== defaultHarness)]
      : [];
    const entries: SinkPopupEntry[] = [{ type: 'title', label: 'New session with…' }];
    if (connected.length === 0) {
      entries.push({
        id: 'none',
        label: 'No harness is connected',
        second: 'Connect one in Settings on a computer',
        disabled: true,
      });
    }
    for (const id of connected) {
      const meta = harnessInfo(id, sink.settings.harnesses.added);
      entries.push({
        id,
        sign: 'badge',
        signText: meta.badge,
        harness: resolveHarnessHex(id, sink.settings.harnesses.colors),
        label: meta.displayName,
        second: id === preferences.harnessId ? 'Default' : undefined,
        onClick: () => handleStartSession(harnessPicker.projectId, id),
      });
    }
    return entries;
  }, [
    connectedHarnesses,
    defaultHarness,
    handleStartSession,
    harnessPicker,
    preferences.harnessId,
    sink.settings.harnesses,
  ]);

  // New project: a new folder in the Sink projects folder, the same as the Mac's New project.
  const [newProject, setNewProject] = useState<{
    name: string;
    error: string | null;
    busy: boolean;
  } | null>(null);
  const handleCreateProject = useCallback(async () => {
    if (!newProject) return;
    const name = newProject.name.trim();
    if (!name) return setNewProject({ ...newProject, error: 'Enter a folder name.' });
    if (/[/\\]|\.\./.test(name))
      return setNewProject({ ...newProject, error: 'Use a simple folder name without slashes.' });
    setNewProject({ ...newProject, busy: true, error: null });
    try {
      const project = await sink.createProject(name);
      setNewProject(null);
      setExpandedProjects((prev) => ({ ...prev, [project.id]: true }));
    } catch (err) {
      setNewProject({
        name,
        busy: false,
        error: err instanceof Error ? err.message : 'Unable to create project.',
      });
    }
  }, [newProject, sink]);

  const handleUpdateSessionPrefs = useCallback(
    async (patch: {
      model?: string;
      effort?: string;
      approvalMode?: 'ask' | 'auto';
      extraControls?: Record<string, string | boolean>;
    }) => {
      if (!sessionId) return;
      await sink.updateSession(sessionId, {
        ...(patch.model !== undefined ? { model: patch.model } : {}),
        ...(patch.effort !== undefined ? { effort: patch.effort } : {}),
        ...(patch.approvalMode !== undefined ? { approvalMode: patch.approvalMode } : {}),
        ...(patch.extraControls !== undefined ? { extraControlValues: patch.extraControls } : {}),
      });
    },
    [sessionId, sink],
  );

  const handleChatFile = useCallback(
    (href: string) => {
      if (!phoneProject) return;
      const parsed = parseLocalFileHref(href, phoneProject.path);
      let path = parsed?.path;
      if (!href.startsWith('file://')) {
        try {
          if (path) path = decodeURIComponent(path);
          else path = parseLocalFileHref(decodeURIComponent(href), phoneProject.path)?.path;
        } catch {
          // Keep a literal percent sign.
        }
      }
      if (
        !path ||
        path.split(/[\\/]/).includes('..') ||
        /^[\\/]/.test(path) ||
        path.includes('\0')
      ) {
        pushToast({
          tone: 'error',
          title: 'This file is outside the project or the link is invalid.',
        });
        return;
      }
      openFileScreen({ kind: 'preview', project: phoneProject, path });
    },
    [phoneProject, openFileScreen, pushToast],
  );

  const activeHarnessId = phoneSession?.harnessId ?? blankHarness;
  const phoneAsker = askerOf(phoneSession, sink.sessions);
  const activeHarnessMeta = harnessInfo(activeHarnessId, sink.settings.harnesses.added);
  const activeHarnessHex = resolveHarnessHex(activeHarnessId, sink.settings.harnesses.colors);

  const page = (
    <div
      ref={pageRef}
      className="sink-phone-viewport sink-phone-page"
      data-theme={sink.theme}
      style={{ '--phone-text-size': preferences.textSize + 'px' } as CSSProperties}
    >
      {settingsScreen ? (
        <PhoneSettings
          connectedHarnesses={connectedHarnesses}
          notifications={notifications}
          initialScreen={settingsScreen}
          back={() => setSettingsScreen(null)}
          onStopWork={setStopWork}
          onWhatsNew={openWhatsNew}
        />
      ) : !selection || !phoneProject ? (
        <div className="sink-phone-home">
          <header className="sink-phone-title-bar sink-phone-home-header" data-sticky>
            <h1>Sink</h1>
            <SinkIconButton
              icon="download"
              size="B"
              label="Transfers"
              onClick={() => openFileScreen({ kind: 'transfers' })}
            />
            <SinkIconButton
              icon="gear"
              size="B"
              label="Phone Settings"
              onClick={() => setSettingsScreen('home')}
            />
          </header>

          <div className="sink-phone-home-content">
            <PhoneConnection state={sink.wsState} />

            {/* Waiting Approvals first (`phonepage.py` lines 76–77) */}
            {pendingApprovals.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="sink-phone-home-section-title">
                  Waiting for you · {pendingApprovals.length}
                </span>
                {pendingApprovals.map((appr) => {
                  const sess = sink.sessions.find((s) => s.id === appr.sessionId);
                  const proj = sess
                    ? sink.projects.find((p) => p.id === sess.projectId)
                    : undefined;
                  const hHex = resolveHarnessHex(appr.harnessId, sink.settings.harnesses.colors);
                  return (
                    <SinkApprovalCard
                      key={appr.id}
                      approval={appr}
                      place="panel"
                      buttonMinSize="B"
                      harnessColor={hHex}
                      projectName={proj?.name}
                      sessionName={sess?.customLabel || sess?.title}
                      isKeyboardTarget={false}
                      onClickSession={
                        sess ? () => handleOpenSession(sess.projectId, sess.id) : undefined
                      }
                      onResolve={handleResolveApproval}
                    />
                  );
                })}
              </div>
            ) : null}

            {/* A phone can't set a harness up, so it says so before a project is made. */}
            {phoneMissing && !isDisconnected ? (
              <SinkEmptyState
                title={phoneMissing.title}
                line={phoneMissing.phoneLine}
                style={{ flex: 'none' }}
              />
            ) : null}

            {/* Projects & Sessions list (`phonepage.py` lines 58–68, 78) */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                marginTop: 4,
                opacity: isDisconnected ? 0.55 : 1,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0 0 0 4px',
                }}
              >
                <h2 className="sink-phone-home-section-title">Projects</h2>
                {!isDisconnected ? (
                  <SinkIconButton
                    icon="plus"
                    size="M"
                    minSize="B"
                    label="New project"
                    onClick={() => setNewProject({ name: '', error: null, busy: false })}
                  />
                ) : null}
              </div>

              {projectGroups.length === 0 ? (
                <SinkEmptyState title="No projects" line="Tap + to make a new project." />
              ) : (
                projectGroups.map((group) => (
                  <PhoneProjectRows
                    key={group.project.id}
                    group={group}
                    expanded={expandedProjects}
                    onToggle={toggleRow}
                    onOpenSession={handleOpenSession}
                    onNewSession={handleNewSessionInProject}
                    onStartSession={handleStartSession}
                    onOpenFiles={() =>
                      openFileScreen({ kind: 'files', project: group.project, path: '' })
                    }
                    canStart={connected && !group.project.missing}
                  />
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        <ChatPanel
          key={sessionId ?? `blank-${phoneProject.id}`}
          phoneTranscript={phoneTranscript}
          phoneConnection={<PhoneConnection state={sink.wsState} />}
          phoneHeader={(onSearch) => (
            <>
              {phoneAsker ? (
                <PhoneBackButton
                  label="Back to the chat that asked"
                  onClick={() => handleOpenSession(phoneAsker.projectId, phoneAsker.id)}
                />
              ) : (
                <PhoneBackButton onClick={() => setSelection(null)} />
              )}
              <div className="sink-phone-session-identity">
                <SinkSign
                  kind="badge"
                  size="m"
                  text={activeHarnessMeta.badge}
                  harness={activeHarnessHex}
                />
                <div className="sink-phone-session-label">
                  <span className="sink-phone-session-title">
                    {phoneSession ? phoneSession.customLabel || phoneSession.title : 'New session'}
                  </span>
                  <span className="sink-phone-session-project">
                    {phoneAsker
                      ? `Asked by ${phoneAsker.customLabel || phoneAsker.title}`
                      : phoneProject.name}
                  </span>
                </div>
              </div>
              <div className="sink-phone-session-actions">
                {!phoneProject.missing && (
                  <SinkIconButton
                    icon="folder"
                    size="B"
                    label="Project files"
                    onClick={() =>
                      openFileScreen({ kind: 'files', project: phoneProject, path: '' })
                    }
                  />
                )}
                <PhoneViewsMenu
                  hasSession={Boolean(phoneSession)}
                  onOpen={setReadOnlyView}
                  onSearch={onSearch}
                />
              </div>
            </>
          )}
          project={phoneProject}
          session={phoneSession}
          turns={!sessionId || phoneTranscript.ready ? phoneTurns : NO_TURNS}
          harnesses={sink.harnesses}
          capabilities={sink.capabilities}
          settings={sink.settings}
          pendingApprovals={sink.pendingApprovals}
          draft={phoneDraft}
          draftTarget={phoneDraftTarget}
          phoneSendPending={Boolean(phoneDrafts[phoneDraftKey]?.pending)}
          onPhoneSessionRead={handleRead}
          queue={phoneSession?.queuedMessages ?? []}
          stepsPanelVisible={false}
          hideFilesChanged={true}
          approvalsPanelVisible={false}
          composerDetached={false}
          activeBlankHarnessId={blankHarness}
          phoneDefaultModel={blankModel}
          onSelectBlankHarness={(harnessId) => {
            if (hasChatSessions(harnessId)) {
              setSelection((open) => (open?.sessionId === null ? { ...open, harnessId } : open));
            }
          }}
          onSend={handlePhoneSend}
          onInterrupt={handleStop}
          onSteerQueued={sink.steerQueuedMessage}
          onQueueRemove={sink.removeQueuedMessage}
          onQueueEdit={sink.editQueuedMessage}
          onDraftChange={handlePhoneDraftChange}
          onUploadAttachment={sink.uploadAttachment}
          onUploadPastedText={sink.uploadPastedText}
          onResolveApproval={handleResolveApproval}
          onUpdateSessionPrefs={handleUpdateSessionPrefs}
          onJumpToSteps={() => {}}
          onOpenLocalHref={handleChatFile}
          onOpenProjectAction={() => setSelection(null)}
          onOpenSettings={() => {}}
          searchProjectFiles={(query) => api.searchProjectFiles(phoneProject.id, query)}
        />
      )}

      {fileScreen && (
        <PhoneFilesOverlay screen={fileScreen} onOpen={openFileScreen} onBack={backFromFiles} />
      )}
      {readOnlyView && phoneProject && (
        <PhoneReadOnlyView
          view={readOnlyView}
          project={phoneProject}
          session={phoneSession}
          turns={phoneTurns}
          transcript={phoneTranscript}
          onBack={() => setReadOnlyView(null)}
        />
      )}

      {harnessPicker ? (
        <div
          style={{
            position: 'fixed',
            zIndex: 400,
            right: 'calc(12px + env(safe-area-inset-right, 0px))',
            top: Math.min(harnessPicker.top, window.innerHeight - 260),
          }}
        >
          <SinkPopup
            width="min(320px, calc(100vw - 24px - env(safe-area-inset-right, 0px)))"
            maxHeight="min(248px, calc(100dvh - 24px))"
            ariaLabel="Choose harness for new session"
            onClose={() => setHarnessPicker(null)}
            items={pickerEntries}
          />
        </div>
      ) : null}

      <SinkDialog
        open={newProject !== null}
        kind="field"
        buttonMinSize="B"
        title="New project"
        className="sink-phone-new-project"
        confirmFirst
        body="Creates a new folder inside your Sink projects directory and opens it."
        field={{
          value: newProject?.name ?? '',
          onChange: (v) =>
            setNewProject((prev) => (prev ? { ...prev, name: v, error: null } : prev)),
          placeholder: 'my-project',
          label: 'Project folder name',
          error: newProject?.error ?? undefined,
          autoFocus: true,
        }}
        okLabel={newProject?.busy ? 'Creating…' : 'Create project'}
        okDisabled={!newProject || newProject.busy || !newProject.name.trim()}
        onCancel={() => setNewProject(null)}
        onConfirm={() => void handleCreateProject()}
      />

      <WhatsNewAfterUpdate phone />
      {whatsNew ? <WhatsNewWindow phone onClose={closeWhatsNew} /> : null}

      <StopWorkDialog
        open={stopWork}
        buttonMinSize="B"
        boxSilent={sink.agentsBox?.state === 'no_answer'}
        harnesses={sink.settings.harnesses}
        onClose={() => setStopWork(null)}
        onConfirmStopAll={sink.stopAllWork}
        onConfirmRestart={api.restartWorkspace}
      />

      <ToastBanner
        buttonMinSize="B"
        toasts={boxNotice.withNotice(
          packageNotice.withNotice(
            settingNotice.withNotice(
              sink.toasts.filter((toast) => !sessionId || toast.sessionId !== sessionId),
            ),
          ),
        )}
        onDismiss={(id) =>
          boxNotice.dismiss(id) ||
          packageNotice.dismiss(id) ||
          settingNotice.dismiss(id) ||
          sink.dismissToast(id)
        }
      />
    </div>
  );
  return (
    <HelperLinksProvider
      sessions={sink.sessions}
      turns={sink.turnsBySession}
      harnesses={sink.harnesses}
      open={handleOpenSession}
    >
      {page}
    </HelperLinksProvider>
  );
}

function PhoneConnection({ state }: { state: ReturnType<typeof useSink>['wsState'] }) {
  if (state === 'connected') return null;
  return (
    <div className="sink-phone-connection" role="status">
      <SinkSign kind="warning" />
      {state === 'connecting' ? 'Connecting to Sink…' : 'Can’t reach Sink. Reconnecting…'}
    </div>
  );
}
