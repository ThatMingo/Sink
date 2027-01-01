import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  type AlsoDelete,
  harnessColor,
  listHarnessIds,
  DEFAULT_SETTINGS,
  unknownCapabilities,
  HARNESS_IDS,
  computeLayoutInvariants,
  createDefaultLayoutState,
  migrateLayoutState,
  canRevealPanel,
  panelOffNote,
  revealPanel,
  type ApprovalMode,
  type ApprovalRequest,
  type ApprovalResolution,
  type Attachment,
  type AuthUser,
  type AgentsBoxStatus,
  type BootstrapResponse,
  type HarnessCapabilitiesCache,
  type HarnessId,
  type HarnessStatus,
  type HarnessUpdateResponse,
  type LayoutState,
  type PackageQuestion,
  type SettingAsks,
  type PanelId,
  type PhoneTranscriptPage,
  type Project,
  type QueuedMessage,
  type ServerEvent,
  type Session,
  type SessionDraft,
  type SinkSettings,
  type Turn,
  type UpdateSessionRequest,
  type UpdateSettingsRequest,
  type SinkTheme,
  hasChatSessions,
  ENDED_ALERT_TITLE,
  endedAlert,
  type PhoneAlerts,
} from '@sink/shared';
import {
  applyChatFontSize,
  applyCorners,
  applyHarnessVars,
  applyReducedMotion,
  applyTheme,
  ThemeModeContext,
  type ThemeMode,
} from '../lib/theme';
import { getPhoneTheme, subscribeToPhoneTheme } from '../lib/phone-layout';
import { blankChatHarness } from '../lib/shown-harnesses';
import { usePhonePreferences, type PhonePreferences } from './phone-preferences';
import { applyLoadedTheme, applyWindowColor } from '../lib/loaded-theme';
import {
  applyMediaPrefs,
  MORE_CONTRAST_QUERY,
  REDUCED_TRANSPARENCY_QUERY,
  subscribeMedia,
} from '../lib/media-prefs';
import { getSystemTheme, subscribeToSystemTheme } from '../lib/system-theme';
import type { ToastItem, ToastTone } from '../components/ToastBanner';
import { LayoutSync, type Updater } from './layout-sync';
import { LiveSettings } from './live-settings';
import {
  ApiError,
  api,
  refusedByServer,
  setUnauthorizedHandler,
  type ProjectFileSearchItem,
} from './api';
import {
  DraftController,
  mergeIncomingSession,
  mergeIncomingSessionList,
  draftTargetKey,
  type DraftTarget,
  type DraftUpdateInput,
} from './draft-helpers';
import { newPhoneMessageId } from './phone-drafts';
import { applyTurnDelta, upsertStepInTurns, appendStepOutputDelta } from './turn-deltas';
import { forgetAnswersExcept } from './approval-answers';
import { SettingsContext } from './settings-context';
import { useLiveTurns } from './use-live-turns';
import { mergeTranscriptTurns, mergeTurnInList } from './turn-merge';
import {
  hasAnyUnsavedFiles,
  fsChangedTopic,
  gitChangedTopic,
  openFileChangedTopic,
  runOutputTopic,
  runUpdatedTopic,
  terminalExitedTopic,
  terminalOutputTopic,
  terminalReplayTopic,
  terminalResizedTopic,
  terminalShellsTopic,
  testOutputTopic,
  testUpdatedTopic,
} from './workspace-events';
import { SinkWsClient, type WsConnectionState } from './ws';
import { SharedWatch } from './shared-watch';
import { detectNotificationSupport } from '../lib/notification-support';
import { focusMessageBox } from '../lib/message-box-focus';
import { reportLoadError, reportTo } from '../lib/report-error';
import { sessionFileName } from '../lib/session-file-name';
import {
  canShareFiles,
  downloadsReplaceSink,
  fileToShare,
  shareFile,
} from '../lib/home-screen-save';

export type AuthState = 'loading' | 'authenticated' | 'unauthenticated';

/** Whether the projects, sessions and layout have arrived. Until then nothing may say there are none. */
export type WorkspaceLoad = { state: 'loading' | 'ready' } | { state: 'failed'; message: string };

const EMPTY_DRAFT: SessionDraft = {
  text: '',
  attachments: [],
  updatedAt: '',
};

/** Until a harness's capabilities are known, it has no controls (HARNESSES.md). */
const EMPTY_CAPABILITIES = Object.fromEntries(
  HARNESS_IDS.map((id) => [id, unknownCapabilities(id)]),
) as Record<HarnessId, HarnessCapabilitiesCache>;

const NO_SETTING_ASKS: SettingAsks = { questions: [], undo: null };
export interface SendMessagePayload {
  /** The chat the message was written in; it is sent there even if another chat is open by now. */
  target: DraftTarget;
  text: string;
  attachments: Attachment[];
  model?: string;
  effort?: string;
  approvalMode?: ApprovalMode;
  permissionModes?: Record<string, string>;
  extraControls?: Record<string, string | boolean>;
  /**
   * The Composer offered **Queue**: the message waits in the queue (also outside a turn, while a limit holds: CHAT.md
   * "Agent reply"). A chat that started working meanwhile queues it anyway.
   */
  queue?: boolean;
}

interface PhoneNotificationView {
  /** What this phone wants to hear; null while its notifications are off. */
  alerts: PhoneAlerts | null;
  sessionId: string | null;
  openSession: (projectId: string, sessionId: string) => void;
}

export interface SinkContextValue {
  isPhone: boolean;
  phonePreferences: PhonePreferences;
  updatePhonePreferences: (patch: Partial<PhonePreferences>) => void;
  logOut: () => Promise<void>;
  /** The appearance showing now (light or dark), after System is worked out. */
  theme: ThemeMode;
  /** The themes the user loaded, and the loaded theme showing now (null: the built-in Default). */
  themes: SinkTheme[];
  activeTheme: SinkTheme | null;
  authState: AuthState;
  user: AuthUser | null;
  wsState: WsConnectionState;
  /**
   * How often the connection, or the agents' box, came back after it was lost. What happened meanwhile (the Terminal's output, changed
   * files, Run, Test) isn't sent again, so an effect that loads what it shows depends on this and loads it anew.
   */
  connectedAgain: number;
  bootstrapping: boolean;
  workspaceLoad: WorkspaceLoad;
  /** Tries again after `workspaceLoad` failed. */
  loadWorkspace: () => void;
  projects: Project[];
  sessions: Session[];
  harnesses: HarnessStatus[];
  capabilities: Record<HarnessId, HarnessCapabilitiesCache>;
  /** How the agents' box is; null where agents have no box of their own. */
  agentsBox: AgentsBoxStatus | null;
  /** Programs asked for outside a chat that wait for an answer. */
  packageQuestions: PackageQuestion[];
  answerPackageQuestion: (id: string, allow: boolean) => void;
  /** Changes of Sink's look asked for outside a chat, and the last allowed one while it can be undone. */
  settingAsks: SettingAsks;
  answerSettingQuestion: (id: string, allow: boolean | null) => void;
  undoSettingChange: (id: string, undo: boolean) => void;
  settings: SinkSettings;
  layout: LayoutState;
  pendingApprovals: ApprovalRequest[];
  activeProject: Project | null;
  activeSession: Session | null;
  activeTurns: Turn[];
  turnsBySession: Record<string, Turn[]>;
  activeDraft: SessionDraft;
  activeQueue: QueuedMessage[];
  activeBlankHarnessId: HarnessId;
  activeHarnessColor: string;
  loadingSession: boolean;
  toasts: ToastItem[];
  notificationSupport: 'granted' | 'denied' | 'default' | 'unsupported';

  // Actions
  login: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  resyncBootstrap: () => Promise<void>;
  loadSessionTranscript: (sessionId: string) => Promise<Turn[]>;
  loadPhoneTranscript: (
    sessionId: string,
    range: { before?: string; refresh?: boolean },
  ) => Promise<Pick<PhoneTranscriptPage, 'olderBefore' | 'earlierPlan'>>;
  markPhoneSessionRead: (sessionId: string, lastReadTurnId: string) => void;
  setPhoneNotificationView: (view: PhoneNotificationView | null) => void;
  setActiveBlankHarnessId: (h: HarnessId) => void;
  selectProject: (projectId: string | null) => void;
  selectSession: (projectId: string, sessionId: string) => void;
  startBlankChat: (projectId: string, harnessId?: HarnessId) => void;
  activeDshProjectId: string | null;
  rememberDshProject: () => void;
  removeDshFromProject: (projectId: string) => void;
  createProject: (name: string, parentPath?: string) => Promise<Project>;
  openFolder: (relativePath: string) => Promise<Project>;
  reorderProjects: (projectIds: string[]) => Promise<void>;
  /** Change Icon (PROJECTS-SESSIONS.md); null takes the project's own icon away. Throws when the server refuses. */
  setProjectIcon: (projectId: string, icon: string | null) => Promise<void>;
  removeProject: (projectId: string, deleteSinkData: boolean) => Promise<void>;
  sendMessage: (payload: SendMessagePayload) => Promise<void>;
  interruptActiveSession: () => Promise<void>;
  steerQueuedMessage: (sessionId: string, itemId: string) => Promise<void>;
  removeQueuedMessage: (sessionId: string, itemId: string) => Promise<void>;
  editQueuedMessage: (sessionId: string, itemId: string, text: string) => Promise<void>;
  activeDraftTarget: DraftTarget | null;
  /** Drafts the server could not save so far, by draftTargetKey, and why. */
  unsavedDrafts: Record<string, string>;
  updateDraft: (target: DraftTarget, input: DraftUpdateInput) => void;
  uploadAttachment: (file: File) => Promise<Attachment>;
  uploadPastedText: (text: string) => Promise<Attachment>;
  resolveApproval: (approvalId: string, resolution: ApprovalResolution) => Promise<void>;
  updateSession: (sessionId: string, patch: UpdateSessionRequest) => Promise<Session>;
  deleteSession: (sessionId: string, also: AlsoDelete) => Promise<void>;
  exportSession: (sessionId: string) => Promise<void>;
  refreshHarnesses: (checkUpdates?: boolean) => Promise<void>;
  addHarness: (name: string, command: string) => Promise<void>;
  removeHarness: (harnessId: HarnessId) => Promise<void>;
  installHarness: (harnessId: HarnessId) => Promise<HarnessUpdateResponse>;
  uninstallHarness: (harnessId: HarnessId) => Promise<HarnessUpdateResponse>;
  updateHarness: (harnessId: HarnessId, confirmed?: boolean) => Promise<HarnessUpdateResponse>;
  closeHarnessProcess: (processId: string) => Promise<void>;
  updateSettings: (patch: UpdateSettingsRequest) => Promise<SinkSettings>;
  resetSettings: () => Promise<SinkSettings>;
  updateLayout: (patch: Partial<LayoutState> | ((prev: LayoutState) => LayoutState)) => void;
  /** Edit Layout mode takes over what this window changes at once. Returns how to stop. */
  followLayoutChanges: (listener: (updater: Updater) => void) => () => void;
  replaceLayout: (nextLayout: LayoutState, editBase?: LayoutState) => Promise<LayoutState>;
  resetLayout: () => Promise<LayoutState>;
  stopAllWork: () => Promise<void>;
  searchProjectFiles: (q: string) => Promise<ProjectFileSearchItem[]>;
  /** Asks for news of a project's files, of some files, or of its Git state. Each returns how to stop. */
  watchProjectFs: (projectId: string) => () => void;
  watchProjectFiles: (projectId: string, paths: string[]) => () => void;
  watchProjectGit: (projectId: string) => () => void;
  sendTerminalEvent: (
    event:
      | { type: 'terminal_attach'; shellId: string }
      | { type: 'terminal_detach'; shellId: string }
      | { type: 'terminal_input'; shellId: string; data: string }
      | { type: 'terminal_resize'; shellId: string; cols: number; rows: number },
  ) => void;
  requestNotificationPermission: () => Promise<void>;
  /** Tells the user when something they asked for fails. */
  sayIfFails: (title: string, work: Promise<void>, rethrow?: boolean) => Promise<void>;
  pushToast: (toast: Omit<ToastItem, 'id' | 'createdAt'>) => string;
  dismissToast: (id: string) => void;
  /** MODULES.md "Failures": a notification for a Module that failed out of view (honours Notify when a Module fails). */
  notifyModuleFailed: (moduleLabel: string, message: string) => void;
}

const SinkContext = createContext<SinkContextValue | null>(null);

/** The same status keeps its identity, so a notice that was dismissed stays dismissed. */
function sameBox(prev: AgentsBoxStatus | null, next: AgentsBoxStatus | null) {
  return prev && next && prev.state === next.state && prev.message === next.message ? prev : next;
}

export function SinkProvider({ children }: { children: ReactNode }) {
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [wsState, setWsState] = useState<WsConnectionState>('disconnected');
  const [connectedAgain, setConnectedAgain] = useState(0);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [workspaceLoad, setWorkspaceLoad] = useState<WorkspaceLoad>({ state: 'loading' });

  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [harnesses, setHarnesses] = useState<HarnessStatus[]>([]);
  const [capabilities, setCapabilities] =
    useState<Record<HarnessId, HarnessCapabilitiesCache>>(EMPTY_CAPABILITIES);
  const [agentsBox, setAgentsBox] = useState<AgentsBoxStatus | null>(null);
  const agentsBoxAwayRef = useRef(false);
  const [packageQuestions, setPackageQuestions] = useState<PackageQuestion[]>([]);
  const [settingAsks, setSettingAsks] = useState<SettingAsks>(NO_SETTING_ASKS);
  const [settings, setSettings] = useState<SinkSettings>(DEFAULT_SETTINGS);
  const [liveSettings] = useState(() => new LiveSettings(setSettings));
  const phoneTheme = useSyncExternalStore(subscribeToPhoneTheme, getPhoneTheme);
  const isPhone = phoneTheme !== null;
  const firstConnectedPhoneHarness = isPhone
    ? listHarnessIds(settings.harnesses.added).find(
        (id) =>
          hasChatSessions(id) &&
          harnesses.some((harness) => harness.id === id && harness.connectionState === 'connected'),
      )
    : undefined;
  const { preferences: phonePreferences, update: updatePhonePreferences } = usePhonePreferences(
    isPhone ? user?.username : undefined,
    firstConnectedPhoneHarness,
  );
  const systemTheme = useSyncExternalStore(subscribeToSystemTheme, getSystemTheme);
  const theme: ThemeMode = phoneTheme
    ? phonePreferences.appearance === 'system'
      ? phoneTheme
      : phonePreferences.appearance
    : settings.appearance.theme === 'system'
      ? systemTheme
      : settings.appearance.theme;
  const [themes, setThemes] = useState<SinkTheme[]>([]);
  const activeTheme = useMemo(() => {
    const wanted =
      theme === 'light' ? settings.appearance.lightTheme : settings.appearance.darkTheme;
    return themes.find((t) => t.kind === theme && t.name === wanted) ?? null;
  }, [themes, theme, settings.appearance.lightTheme, settings.appearance.darkTheme]);
  const [layout, setLayout] = useState<LayoutState>(() => createDefaultLayoutState());
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalRequest[]>([]);
  const [turnsBySession, setTurnsBySession, turnLoads] = useLiveTurns();
  const [loadingSessionIds, setLoadingSessionIds] = useState<Record<string, boolean>>({});
  const [blankDrafts, setBlankDrafts] = useState<Record<string, SessionDraft>>({});
  const [blankHarnessId, setActiveBlankHarnessIdState] = useState<HarnessId>('pi');
  const [dshProject, setDshProject] = useState<string | null>(null);
  const activeDshProjectId =
    !layout.activeSessionId &&
    dshProject === layout.activeProjectId &&
    projects.some((project) => project.id === dshProject)
      ? dshProject
      : null;
  const activeBlankHarnessId = activeDshProjectId ? 'dsh' : blankHarnessId;
  const [userPickedBlankHarness, setUserPickedBlankHarness] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [notificationSupport, setNotificationSupport] = useState<
    'granted' | 'denied' | 'default' | 'unsupported'
  >(detectNotificationSupport);

  const wsRef = useRef<SinkWsClient | null>(null);
  const openNotificationsRef = useRef<Map<string, Notification>>(new Map());
  const recentlyCreatedSessionIdRef = useRef<string | null>(null);
  const settingsRef = useRef<SinkSettings>(settings);
  const layoutRef = useRef<LayoutState>(layout);
  const sessionsRef = useRef<Session[]>(sessions);
  const projectsRef = useRef<Project[]>(projects);
  const turnsBySessionRef = useRef<Record<string, Turn[]>>(turnsBySession);
  const authStateRef = useRef<AuthState>(authState);
  const isPhoneRef = useRef(isPhone);
  const phoneNotificationViewRef = useRef<PhoneNotificationView | null>(null);
  const lastUsernameRef = useRef<string | null>(null);
  const layoutSaveFailedRef = useRef<(err: unknown) => void>(() => {});

  settingsRef.current = settings;
  layoutRef.current = layout;
  sessionsRef.current = sessions;
  projectsRef.current = projects;
  turnsBySessionRef.current = turnsBySession;
  authStateRef.current = authState;
  isPhoneRef.current = isPhone;

  const [unsavedDrafts, setUnsavedDrafts] = useState<Record<string, string>>({});
  const [drafts] = useState(
    () =>
      new DraftController({
        persist: (target, draft) => {
          if (authStateRef.current !== 'authenticated') {
            return Promise.reject(new Error('Signed out'));
          }
          const body = { text: draft.text, attachments: draft.attachments };
          return target.kind === 'session'
            ? api.saveSessionDraft(target.id, body)
            : api.saveProjectDraft(target.id, body);
        },
        onChange: (target, draft) => {
          if (target.kind === 'session') {
            setSessions((prev) => prev.map((s) => (s.id === target.id ? { ...s, draft } : s)));
          } else {
            setBlankDrafts((prev) => ({ ...prev, [target.id]: draft }));
          }
        },
        isGone: (err) => err instanceof ApiError && err.status === 404,
        onSaveTrouble: (target, err) =>
          setUnsavedDrafts((prev) => {
            const { [draftTargetKey(target)]: _, ...rest } = prev;
            if (!err || authStateRef.current !== 'authenticated') return rest;
            const why = err instanceof Error ? err.message : 'The server did not answer.';
            return { ...rest, [draftTargetKey(target)]: why };
          }),
      }),
  );

  const [layoutSync] = useState(
    () =>
      new LayoutSync(
        {
          save: (next, opts) => {
            if (authStateRef.current !== 'authenticated') {
              return Promise.reject(new Error('Signed out'));
            }
            return api.saveLayout(next, opts);
          },
          reset: async () => migrateLayoutState((await api.resetLayout()).layout).layout,
          onChange: (next) => {
            layoutRef.current = next;
            setLayout(next);
          },
          onSaveFailed: (err) => layoutSaveFailedRef.current(err),
        },
        layoutRef.current,
      ),
  );

  // Closing or reloading the page saves what was just typed.
  useEffect(() => {
    const flush = () => {
      layoutSync.flushOnClose();
      drafts.flush((target, draft) =>
        api.saveDraftOnLeave(target, { text: draft.text, attachments: draft.attachments }),
      );
    };
    // What Sink could not save is lost with the page: the browser asks first.
    const askFirst = (e: BeforeUnloadEvent) => {
      if (drafts.hasFailedSaves() || hasAnyUnsavedFiles()) e.preventDefault();
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', askFirst);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', askFirst);
    };
  }, [drafts, layoutSync]);

  const upsertSessionLocally = useCallback(
    (incoming: Session, position: 'start' | 'end' = 'start') => {
      setSessions((prev) => {
        const existing = prev.find((s) => s.id === incoming.id);
        const merged = mergeIncomingSession(existing, incoming, drafts);
        if (existing) return prev.map((s) => (s.id === incoming.id ? merged : s));
        return position === 'start' ? [merged, ...prev] : [...prev, merged];
      });
    },
    [drafts],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastItem, 'id' | 'createdAt'>): string => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const entry: ToastItem = { ...toast, id, createdAt: Date.now() };
    setToasts((prev) => [...prev.slice(-4), entry]);
    if (toast.tone !== 'approval' && !toast.stay) {
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5500);
    }
    return id;
  }, []);

  const closeBrowserNotification = useCallback((key: string) => {
    const notif = openNotificationsRef.current.get(key);
    if (notif) {
      try {
        notif.close();
      } catch {
        // Ignore
      }
      openNotificationsRef.current.delete(key);
    }
  }, []);

  const closeAllBrowserNotifications = useCallback(() => {
    for (const notif of openNotificationsRef.current.values()) {
      try {
        notif.close();
      } catch {
        // Ignore
      }
    }
    openNotificationsRef.current.clear();
  }, []);

  layoutSaveFailedRef.current = (err) => {
    pushToast({
      tone: 'error',
      title: 'Could not save layout',
      body: `${err instanceof Error ? err.message : 'The server did not answer.'} Your changes are kept, and Sink tries again.`,
    });
  };

  const layoutListenerRef = useRef<((updater: Updater) => void) | null>(null);
  const followLayoutChanges = useCallback((listener: (updater: Updater) => void) => {
    layoutListenerRef.current = listener;
    return () => {
      if (layoutListenerRef.current === listener) layoutListenerRef.current = null;
    };
  }, []);

  const updateLayout = useCallback(
    (patch: Partial<LayoutState> | Updater) => {
      if (isPhoneRef.current) return;
      const updater: Updater =
        typeof patch === 'function' ? patch : (prev) => ({ ...prev, ...patch });
      layoutSync.update(updater);
      layoutListenerRef.current?.(updater);
    },
    [layoutSync],
  );

  const replaceLayout = useCallback(
    (nextLayout: LayoutState, editBase?: LayoutState): Promise<LayoutState> =>
      layoutSync.replace(nextLayout, editBase),
    [layoutSync],
  );

  const resetLayout = useCallback((): Promise<LayoutState> => layoutSync.reset(), [layoutSync]);

  const showSession = useCallback(
    (projectId: string, sessionId: string) => {
      setDshProject(null);
      updateLayout((prev) => {
        const expandedProjectIds = prev.expandedProjectIds.includes(projectId)
          ? prev.expandedProjectIds
          : [...prev.expandedProjectIds, projectId];
        // A session opens in the Chat, so the Chat is shown.
        return revealPanel(
          {
            ...prev,
            activeProjectId: projectId,
            activeSessionId: sessionId,
            expandedProjectIds,
          },
          'chat',
        );
      });
      if (!canRevealPanel(layoutRef.current, 'chat')) {
        pushToast({ tone: 'info', title: panelOffNote(layoutRef.current, 'chat') });
      }
    },
    [pushToast, updateLayout],
  );

  const selectSession = useCallback(
    (projectId: string, sessionId: string) => {
      showSession(projectId, sessionId);
      focusMessageBox();
    },
    [showSession],
  );

  const setPhoneNotificationView = useCallback((view: PhoneNotificationView | null) => {
    phoneNotificationViewRef.current = view;
    if (view?.sessionId) {
      setToasts((prev) =>
        prev.some((toast) => toast.sessionId === view.sessionId)
          ? prev.filter((toast) => toast.sessionId !== view.sessionId)
          : prev,
      );
    }
  }, []);

  const fireBrowserOrToastNotification = useCallback(
    (opts: {
      key: string;
      title: string;
      body: string;
      tone: ToastTone;
      projectId?: string;
      sessionId?: string;
      approvalId?: string;
      forceToastIfVisible?: boolean;
      /** Stays until the user clears it (no auto-close). */
      stay?: boolean;
    }) => {
      const phone = isPhoneRef.current;
      if (
        phone &&
        (document.hidden || opts.sessionId === phoneNotificationViewRef.current?.sessionId)
      )
        return;
      const body =
        phone && opts.body.length > 200 ? opts.body.slice(0, 200).trimEnd() + '…' : opts.body;
      const openSession =
        opts.projectId && opts.sessionId
          ? () => {
              const open = isPhoneRef.current
                ? phoneNotificationViewRef.current?.openSession
                : selectSession;
              open?.(opts.projectId!, opts.sessionId!);
            }
          : undefined;

      const canNative =
        !phone &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        window.isSecureContext !== false &&
        Notification.permission === 'granted';

      const shouldUseNative = canNative && document.hidden;

      if (shouldUseNative) {
        try {
          closeBrowserNotification(opts.key);
          const notif = new Notification(opts.title, {
            body,
            tag: opts.key,
            requireInteraction: opts.stay === true,
          });
          notif.onclick = () => {
            window.focus();
            openSession?.();
            notif.close();
            openNotificationsRef.current.delete(opts.key);
          };
          notif.onclose = () => {
            openNotificationsRef.current.delete(opts.key);
          };
          openNotificationsRef.current.set(opts.key, notif);
          return;
        } catch {
          // Fall through to in-tab toast
        }
      }

      // In-tab toast fallback (HTTP WireGuard, blocked Notification API, or visible tab alert)
      if (!canNative || opts.forceToastIfVisible || document.hidden) {
        pushToast({
          tone: opts.tone,
          title: opts.title,
          body,
          stay: opts.stay,
          approvalId: opts.approvalId,
          sessionId: phone ? opts.sessionId : undefined,
          actionLabel: openSession ? 'Open session' : undefined,
          onAction: openSession,
        });
      }
    },
    [closeBrowserNotification, pushToast, selectSession],
  );

  const notifyModuleFailed = useCallback(
    (moduleLabel: string, message: string) => {
      if (!settingsRef.current.notifications.moduleFailed) return;
      fireBrowserOrToastNotification({
        key: `module-failed:${moduleLabel}`,
        title: `${moduleLabel} failed`,
        body: message
          ? `${message.trim().replace(/[.!?]?$/, '.')} Open its Panel and click Restart.`
          : 'Open its Panel and click Restart.',
        tone: 'error',
        forceToastIfVisible: true,
        stay: true,
      });
    },
    [fireBrowserOrToastNotification],
  );

  const applyBootstrapData = useCallback(
    (data: BootstrapResponse) => {
      if (lastUsernameRef.current !== null && lastUsernameRef.current !== data.user.username) {
        drafts.reset();
        layoutSync.clear(createDefaultLayoutState());
      }
      const newSignIn = lastUsernameRef.current !== data.user.username;
      lastUsernameRef.current = data.user.username;
      setUser(data.user);
      setProjects(data.projects ?? []);
      setSessions((prev) => mergeIncomingSessionList(prev, data.sessions ?? [], drafts));
      for (const turn of data.activeTurns ?? []) {
        setTurnsBySession((prev) => ({
          ...prev,
          [turn.sessionId]: mergeTurnInList(prev[turn.sessionId] ?? [], turn, false),
        }));
      }
      setHarnesses(data.harnesses ?? []);
      setCapabilities({
        ...EMPTY_CAPABILITIES,
        ...(data.capabilities ?? {}),
      });
      setAgentsBox((prev) => sameBox(prev, data.agentsBox ?? null));
      setPackageQuestions(data.packageQuestions ?? []);
      setSettingAsks(data.settingAsks ?? NO_SETTING_ASKS);
      agentsBoxAwayRef.current = (data.agentsBox?.state ?? 'ready') !== 'ready';
      setSettings(data.settings ?? DEFAULT_SETTINGS);
      setThemes(data.themes ?? []);
      setPendingApprovals(
        (data.pendingApprovals ?? [])
          .filter((a) => a.status === 'pending')
          .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
      );
      const nextBlankDrafts: Record<string, SessionDraft> = {};
      for (const project of data.projects ?? []) {
        nextBlankDrafts[project.id] = drafts.applyServer(
          { kind: 'project', id: project.id },
          data.blankDrafts?.[project.id] ?? EMPTY_DRAFT,
        );
      }
      setBlankDrafts(nextBlankDrafts);

      const migrated = migrateLayoutState(data.layout);
      const incomingLayout: LayoutState = migrated.layout;
      // Ensure activeProjectId points to an existing project if one exists
      if (
        incomingLayout.activeProjectId &&
        !(data.projects ?? []).some((p) => p.id === incomingLayout.activeProjectId)
      ) {
        incomingLayout.activeProjectId = data.projects?.[0]?.id ?? null;
        incomingLayout.activeSessionId = null;
      } else if (!incomingLayout.activeProjectId && (data.projects?.length ?? 0) > 0) {
        incomingLayout.activeProjectId = data.projects[0].id;
      }
      if (
        incomingLayout.activeSessionId &&
        !(data.sessions ?? []).some((s) => s.id === incomingLayout.activeSessionId)
      ) {
        incomingLayout.activeSessionId = null;
      }
      // After a reconnect, what this device has open stays open, unless it's gone.
      const open = layoutRef.current;
      const stillThere =
        (data.projects ?? []).some((p) => p.id === open.activeProjectId) &&
        (!open.activeSessionId ||
          (data.sessions ?? []).some((session) => session.id === open.activeSessionId));
      layoutSync.load(incomingLayout, { keepOpen: !newSignIn && stillThere });

      for (const warning of data.dataWarnings ?? []) {
        pushToast({ tone: 'error', title: 'Saved data could not be read', body: warning });
      }

      if (data.layoutWasCorrupt || migrated.wasCorrupt) {
        pushToast({
          tone: 'info',
          title: 'Layout reset to defaults',
          body: 'Saved layout could not be read and was restored to defaults.',
        });
      }
    },
    [setTurnsBySession, drafts, layoutSync, pushToast],
  );

  const loadSessionTranscript = useCallback(
    async (sessionId: string): Promise<Turn[]> => {
      setLoadingSessionIds((prev) => ({ ...prev, [sessionId]: true }));
      const knownTurnIds = new Set((turnsBySessionRef.current[sessionId] ?? []).map((t) => t.id));
      try {
        const res = await turnLoads.load(
          () => api.getSession(sessionId),
          (data) => data.turns,
          sessionId,
        );
        const loadedTurns = res.turns ?? [];
        setTurnsBySession((prev) => ({
          ...prev,
          [sessionId]: mergeTranscriptTurns(prev[sessionId] ?? [], loadedTurns, knownTurnIds),
        }));
        if (res.session) {
          upsertSessionLocally(res.session, 'end');
        }
        return loadedTurns;
      } catch (err) {
        reportLoadError('Failed to load session', err);
        return [];
      } finally {
        setLoadingSessionIds((prev) => {
          const copy = { ...prev };
          delete copy[sessionId];
          return copy;
        });
      }
    },
    [setTurnsBySession, upsertSessionLocally, turnLoads],
  );

  const loadPhoneTranscript = useCallback(
    async (sessionId: string, range: { before?: string; refresh?: boolean }) => {
      const currentTurns = turnsBySessionRef.current[sessionId] ?? [];
      const knownTurnIds = new Set(currentTurns.map((turn) => turn.id));
      const res = await turnLoads.load(
        () =>
          api.getPhoneTranscript(
            sessionId,
            range.before
              ? { before: range.before }
              : range.refresh && currentTurns.length > 0
                ? { from: currentTurns[0].id }
                : {},
          ),
        (data) => data.turns,
        sessionId,
      );
      setTurnsBySession((prev) => {
        const current = prev[sessionId] ?? [];
        const pageIds = new Set(res.turns.map((turn) => turn.id));
        const snapshot = range.before
          ? [...res.turns, ...current.filter((turn) => !pageIds.has(turn.id))]
          : res.turns;
        return { ...prev, [sessionId]: mergeTranscriptTurns(current, snapshot, knownTurnIds) };
      });
      upsertSessionLocally(res.session, 'end');
      return { olderBefore: res.olderBefore, earlierPlan: res.earlierPlan };
    },
    [setTurnsBySession, upsertSessionLocally, turnLoads],
  );

  const markPhoneSessionRead = useCallback((sessionId: string, lastReadTurnId: string) => {
    wsRef.current?.send({ type: 'mark_phone_session_read', sessionId, lastReadTurnId });
  }, []);

  const resyncBootstrap = useCallback(async () => {
    setBootstrapping(true);
    try {
      const data = await turnLoads.load(
        () => api.getBootstrap(),
        (data) => data.activeTurns ?? [],
      );
      applyBootstrapData(data);
      setWorkspaceLoad({ state: 'ready' });
      // The folders and the harnesses' own sessions can have changed: that look takes seconds, so it comes after.
      void api.lookAgain().then(
        (lists) => {
          if (lastUsernameRef.current !== data.user.username) return;
          setProjects(lists.projects);
          setSessions((prev) => mergeIncomingSessionList(prev, lists.sessions, drafts));
        },
        () => {
          // The lists stay as they are; the next reconnect looks again.
        },
      );
      const activeSid = layoutRef.current.activeSessionId;
      if (activeSid && !isPhoneRef.current) {
        await loadSessionTranscript(activeSid);
      }
    } finally {
      setBootstrapping(false);
    }
  }, [applyBootstrapData, drafts, loadSessionTranscript, turnLoads]);

  const loadWorkspace = useCallback(() => {
    setWorkspaceLoad((prev) => (prev.state === 'ready' ? prev : { state: 'loading' }));
    resyncBootstrap().catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'Unable to connect to Sink server.';
      setWorkspaceLoad((prev) => (prev.state === 'ready' ? prev : { state: 'failed', message }));
    });
  }, [resyncBootstrap]);

  const handleServerEvent = useCallback(
    (ev: ServerEvent) => {
      switch (ev.type) {
        case 'connected':
          break;

        case 'projects_updated':
          setProjects(ev.projects);
          break;

        case 'session_created':
        case 'session_updated':
          if (ev.session.hiddenSubagent) {
            setSessions((prev) => prev.filter((session) => session.id !== ev.session.id));
            if (layoutRef.current.activeSessionId === ev.session.id)
              updateLayout({ activeSessionId: null });
          } else {
            upsertSessionLocally(ev.session);
          }
          break;

        case 'session_deleted':
          drafts.forget({ kind: 'session', id: ev.sessionId });
          setSessions((prev) => prev.filter((s) => s.id !== ev.sessionId));
          setTurnsBySession((prev) => {
            if (!(ev.sessionId in prev)) return prev;
            const copy = { ...prev };
            delete copy[ev.sessionId];
            return copy;
          });
          setPendingApprovals((prev) => prev.filter((a) => a.sessionId !== ev.sessionId));
          if (layoutRef.current.activeSessionId === ev.sessionId) {
            updateLayout({ activeSessionId: null });
          }
          break;

        case 'turn_started':
        case 'turn_updated':
        case 'turn_completed':
        case 'turn_patch': {
          const patch = ev.type === 'turn_patch';
          if (patch) turnLoads.receive(ev);
          setTurnsBySession(ev);
          const ended = patch
            ? ev.completed && endedAlert(ev.status, ev.waits)
            : ev.type === 'turn_completed' && endedAlert(ev.turn.status, ev.turn.waitsForAgents);
          if (ended && isPhoneRef.current && phoneNotificationViewRef.current?.alerts?.[ended]) {
            const session = sessionsRef.current.find((entry) => entry.id === ev.sessionId);
            if (session) {
              fireBrowserOrToastNotification({
                key: 'turn:' + (patch ? ev.turnId : ev.turn.id),
                title: ENDED_ALERT_TITLE[ended],
                body: session.customLabel || session.title,
                tone: ended === 'finished' ? 'success' : 'error',
                projectId: session.projectId,
                sessionId: session.id,
              });
            }
          }
          break;
        }

        case 'turn_delta':
          setTurnsBySession((prev) => ({
            ...prev,
            [ev.sessionId]: applyTurnDelta(prev[ev.sessionId] ?? [], ev),
          }));
          break;

        case 'step_started':
        case 'step_updated':
          setTurnsBySession((prev) => ({
            ...prev,
            [ev.sessionId]: upsertStepInTurns(prev[ev.sessionId] ?? [], ev.turnId, ev.step),
          }));
          break;

        case 'step_output_delta':
          setTurnsBySession((prev) => ({
            ...prev,
            [ev.sessionId]: appendStepOutputDelta(
              prev[ev.sessionId] ?? [],
              ev.turnId,
              ev.stepId,
              ev.delta,
              ev.liveLine,
            ),
          }));
          break;

        case 'approval_requested': {
          const approval = ev.approval;
          setPendingApprovals((prev) => {
            const without = prev.filter((a) => a.id !== approval.id);
            return [...without, approval].sort(
              (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
            );
          });
          const phone = isPhoneRef.current;
          const openSessionId = phone
            ? phoneNotificationViewRef.current?.sessionId
            : layoutRef.current.activeSessionId;
          const isOtherSession = openSessionId !== approval.sessionId;
          const notifySettings = settingsRef.current.notifications;
          // The chat in view shows the request itself.
          if (!phone && !isOtherSession && !document.hidden && !notifySettings.notifyActiveSession)
            break;
          const approvalsShown =
            !phone &&
            computeLayoutInvariants(
              layoutRef.current,
              null,
              new Set<PanelId>(),
            ).isPanelInShownPlace('approvals');
          const shouldNotify =
            document.hidden ||
            notifySettings.agentNeedsApproval ||
            (isOtherSession && !approvalsShown);

          if (shouldNotify) {
            fireBrowserOrToastNotification({
              key: `approval:${approval.id}`,
              title: `Approval needed · ${approval.sessionTitle}`,
              body: approval.command ?? approval.title,
              tone: 'approval',
              projectId: approval.projectId,
              sessionId: approval.sessionId,
              approvalId: approval.id,
              forceToastIfVisible: !phone || isOtherSession,
            });
          }
          break;
        }

        case 'approval_resolved':
          setPendingApprovals((prev) => prev.filter((a) => a.id !== ev.approvalId));
          closeBrowserNotification(`approval:${ev.approvalId}`);
          setToasts((prev) => prev.filter((t) => t.approvalId !== ev.approvalId));
          break;

        case 'harness_status_updated':
          setHarnesses(ev.harnesses);
          break;

        case 'capabilities_updated':
          setCapabilities((prev) => ({
            ...prev,
            [ev.harnessId]: ev.capabilities,
          }));
          break;

        case 'agents_box_updated': {
          setAgentsBox((prev) => sameBox(prev, ev.status));
          const cameBack = agentsBoxAwayRef.current && ev.status.state === 'ready';
          agentsBoxAwayRef.current = ev.status.state !== 'ready';
          // What couldn't be read while it was away: project folders and the harnesses' own chats.
          if (cameBack) {
            setConnectedAgain((n) => n + 1);
            void resyncBootstrap().catch(reportTo('Could not load the projects again'));
          }
          break;
        }

        case 'package_questions_updated':
          setPackageQuestions(ev.questions);
          break;

        case 'setting_asks_updated':
          setSettingAsks({ questions: ev.questions, undo: ev.undo });
          break;

        case 'settings_updated':
          liveSettings.changed(ev.settings);
          break;

        case 'themes_updated':
          setThemes(ev.themes);
          break;

        case 'layout_updated':
          layoutSync.remote(migrateLayoutState(ev.layout).layout);
          break;

        case 'context_usage_updated':
          setSessions((prev) =>
            prev.map((s) => (s.id === ev.sessionId ? { ...s, contextUsage: ev.contextUsage } : s)),
          );
          break;

        case 'notification': {
          const phone = isPhoneRef.current;
          // The phone uses the completion and approval events directly.
          if (phone) break;
          const ns = settingsRef.current.notifications;
          const openSessionId = layoutRef.current.activeSessionId;
          const isCurrent = openSessionId === ev.sessionId;
          if (isCurrent && !ns.notifyActiveSession && !document.hidden) {
            break;
          }
          if (ev.kind === 'agent_finished' && !ns.agentFinished) break;
          if (ev.kind === 'agent_failed' && !ns.agentFailed) break;
          fireBrowserOrToastNotification({
            key: `notif:${ev.kind}:${ev.sessionId}`,
            title: ev.title,
            body: ev.body,
            tone: ev.kind === 'agent_failed' ? 'error' : 'success',
            projectId: ev.projectId,
            sessionId: ev.sessionId,
            forceToastIfVisible: true,
          });
          break;
        }

        case 'fs_changed':
          fsChangedTopic.emit({ projectId: ev.projectId, paths: ev.paths });
          break;

        case 'open_file_changed':
          openFileChangedTopic.emit({
            projectId: ev.projectId,
            path: ev.path,
            exists: ev.exists,
            mtimeMs: ev.mtimeMs,
          });
          break;

        case 'git_changed':
          gitChangedTopic.emit({ projectId: ev.projectId });
          break;

        case 'terminal_shells_updated':
          terminalShellsTopic.emit(ev.shells);
          break;

        case 'terminal_output':
          terminalOutputTopic.emit({ shellId: ev.shellId, data: ev.data });
          break;

        case 'terminal_replay':
          terminalReplayTopic.emit({ shellId: ev.shellId, steps: ev.steps });
          break;

        case 'terminal_resized':
          terminalResizedTopic.emit({ shellId: ev.shellId, cols: ev.cols, rows: ev.rows });
          break;

        case 'terminal_exited':
          terminalExitedTopic.emit({
            shellId: ev.shellId,
            state: ev.state,
            exitCode: ev.exitCode,
            idleClosedMinutes: ev.idleClosedMinutes,
          });
          break;

        case 'run_updated':
          runUpdatedTopic.emit(ev.executions);
          break;

        case 'run_output':
          runOutputTopic.emit({ runId: ev.runId, chunk: ev.chunk });
          break;

        case 'test_updated':
          testUpdatedTopic.emit(ev.execution);
          break;

        case 'test_output':
          testOutputTopic.emit({ projectId: ev.projectId, runId: ev.runId, chunk: ev.chunk });
          break;

        case 'error':
          pushToast({
            tone: 'error',
            title: 'Server error',
            body: ev.message,
          });
          break;
      }
    },
    [
      setTurnsBySession,
      closeBrowserNotification,
      turnLoads,
      drafts,
      fireBrowserOrToastNotification,
      layoutSync,
      liveSettings,
      pushToast,
      resyncBootstrap,
      updateLayout,
      upsertSessionLocally,
    ],
  );

  const handleUnauthorized = useCallback(() => {
    wsRef.current?.disconnect();
    wsRef.current = null;
    closeAllBrowserNotifications();
    setUser(null);
    setAuthState('unauthenticated');
    setWorkspaceLoad({ state: 'loading' });
  }, [closeAllBrowserNotifications]);

  const logOut = useCallback(async () => {
    // Typed just now: on its way before the sign-in it needs ends.
    drafts.flush();
    await api.logOut();
    handleUnauthorized();
  }, [drafts, handleUnauthorized]);

  // Register global 401 handler
  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized);
    return () => setUnauthorizedHandler(null);
  }, [handleUnauthorized]);

  // Check initial auth status
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const status = await api.getAuthStatus();
        if (cancelled) return;
        if (status.authenticated) {
          setUser(status.user ?? { username: 'user' });
          setAuthState('authenticated');
        } else {
          setAuthState('unauthenticated');
        }
      } catch {
        if (!cancelled) {
          setAuthState('unauthenticated');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Bootstrap + WebSocket lifecycle when authenticated
  useEffect(() => {
    if (authState !== 'authenticated') return;

    loadWorkspace();

    const client = new SinkWsClient({
      onEvent: handleServerEvent,
      onStateChange: setWsState,
      onReconnect: () => {
        setConnectedAgain((n) => n + 1);
        resyncBootstrap().catch(() => {
          // Will retry on next reconnect
        });
      },
      onUnauthorized: handleUnauthorized,
      checkSignedIn: async () => (await api.getAuthStatus()).authenticated,
    });
    client.send({
      type: 'subscribe_session',
      sessionId: isPhoneRef.current ? null : layoutRef.current.activeSessionId,
    });
    wsRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      wsRef.current = null;
      closeAllBrowserNotifications();
    };
  }, [
    authState,
    closeAllBrowserNotifications,
    handleServerEvent,
    handleUnauthorized,
    loadWorkspace,
    resyncBootstrap,
  ]);

  useEffect(() => {
    if (!isPhone || wsState !== 'connected') return;
    const client = wsRef.current;
    const sendVisibility = (visible: boolean) =>
      client?.send({ type: 'phone_notification_visibility', visible });
    const syncVisibility = () => sendVisibility(!document.hidden);
    const hide = () => sendVisibility(false);
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', syncVisibility);
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', syncVisibility);
      if (wsRef.current === client && client) hide();
    };
  }, [isPhone, wsState]);

  // Lazily load session transcript & subscribe over WS when activeSessionId changes
  useEffect(() => {
    if (authState !== 'authenticated') return;
    const sid = isPhone ? null : layout.activeSessionId;
    wsRef.current?.send({ type: 'subscribe_session', sessionId: sid });
    if (!sid) return;

    // Skip immediate redundant REST reload right after POST /api/sessions already populated Turn 1
    if (recentlyCreatedSessionIdRef.current === sid) {
      recentlyCreatedSessionIdRef.current = null;
      return;
    }

    void loadSessionTranscript(sid).then((loadedTurns) => {
      const lastTurnId = loadedTurns[loadedTurns.length - 1]?.id ?? null;
      wsRef.current?.send({
        type: 'mark_session_read',
        sessionId: sid,
        lastReadTurnId: lastTurnId,
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authState, isPhone, layout.activeSessionId]);

  // Sync default Blank Chat harness when settings/harnesses load
  useEffect(() => {
    const { added, defaultHarness } = settings.harnesses;
    setActiveBlankHarnessIdState(
      (cur) =>
        blankChatHarness(userPickedBlankHarness ? cur : null, defaultHarness, added, harnesses) ??
        cur,
    );
  }, [harnesses, settings.harnesses, userPickedBlankHarness]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === layout.activeProjectId) ?? null,
    [projects, layout.activeProjectId],
  );

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === layout.activeSessionId) ?? null,
    [sessions, layout.activeSessionId],
  );

  const activeHarnessId: HarnessId = activeSession?.harnessId ?? activeBlankHarnessId;

  const activeHarnessColor = useMemo(() => {
    return harnessColor(activeHarnessId, settings.harnesses);
  }, [settings.harnesses, activeHarnessId]);

  useLayoutEffect(() => {
    if (!isPhone) return;
    applyTheme(theme);
    const color = activeTheme?.colors['surface-2'] ?? (theme === 'dark' ? '#181818' : '#E7E7E7');
    const tags = Array.from(
      document.querySelectorAll<HTMLMetaElement>('meta[data-sink-phone-color]'),
    );
    const previous = tags.map((tag) => tag.content);
    tags.forEach((tag) => {
      tag.content = color;
    });
    return () => {
      tags.forEach((tag, index) => {
        tag.content = previous[index];
      });
    };
  }, [activeTheme, isPhone, theme]);

  // Live Theme, Corners, Font Size, Reduced Motion, and Harness CSS Vars. Before every other effect: those that draw
  // with the page's colors (diagrams, the Terminal) read them in theirs.
  useLayoutEffect(() => {
    applyTheme(theme);
    applyLoadedTheme(activeTheme);
    applyWindowColor();
    // A theme's own corner style wins; without one, the Corners setting (Rounded by default) applies.
    applyCorners(activeTheme?.corners ?? settings.appearance.corners);
    applyChatFontSize(settings.chat.textSize);
    applyHarnessVars(activeHarnessColor, theme);
  }, [theme, activeTheme, settings.appearance.corners, settings.chat.textSize, activeHarnessColor]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => applyReducedMotion(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  // Reduce transparency and Increase contrast (APP-BASICS.md), from the computer's settings.
  useEffect(() => {
    applyMediaPrefs();
    const offs = [REDUCED_TRANSPARENCY_QUERY, MORE_CONTRAST_QUERY].map((q) =>
      subscribeMedia(q, applyMediaPrefs),
    );
    return () => offs.forEach((off) => off());
  }, []);

  // Tab title `(N) Sink` live badge
  useEffect(() => {
    const count = pendingApprovals.length;
    document.title = count > 0 ? `(${count}) Sink` : 'Sink';
  }, [pendingApprovals.length]);

  useEffect(() => forgetAnswersExcept(pendingApprovals), [pendingApprovals]);

  const activeTurns = useMemo(() => {
    if (!activeSession) return [];
    return turnsBySession[activeSession.id] ?? [];
  }, [activeSession, turnsBySession]);

  const activeDraft = useMemo(() => {
    if (activeSession) return activeSession.draft ?? EMPTY_DRAFT;
    if (activeProject) return blankDrafts[activeProject.id] ?? EMPTY_DRAFT;
    return EMPTY_DRAFT;
  }, [activeSession, activeProject, blankDrafts]);

  const activeDraftTarget = useMemo<DraftTarget | null>(() => {
    if (activeSession) return { kind: 'session', id: activeSession.id };
    if (activeProject) return { kind: 'project', id: activeProject.id };
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the ids: same target, no new object per update
  }, [activeSession?.id, activeProject?.id]);

  const activeQueue = useMemo(() => activeSession?.queuedMessages ?? [], [activeSession]);

  const loadingSession = Boolean(activeSession && loadingSessionIds[activeSession.id]);

  // ---- Actions ----

  const login = useCallback(async (username: string, password: string) => {
    try {
      const res = await api.login(username, password);
      if (res.ok) {
        setUser(res.user);
        setAuthState('authenticated');
        return { ok: true };
      }
      return { ok: false, error: res.error || 'Invalid username or password' };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to sign in',
      };
    }
  }, []);

  const selectProject = useCallback(
    (projectId: string | null) => {
      setDshProject((open) => (open === projectId ? open : null));
      updateLayout((prev) => ({
        ...prev,
        activeProjectId: projectId,
        activeSessionId:
          projectId && prev.activeProjectId === projectId ? prev.activeSessionId : null,
      }));
    },
    [updateLayout],
  );

  const writeDshRow = useCallback(
    async (projectId: string, opened: boolean) => {
      try {
        const { project } = await api.setProjectDshOpened(projectId, opened);
        setProjects((previous) =>
          previous.map((entry) => (entry.id === project.id ? project : entry)),
        );
        return true;
      } catch (error) {
        pushToast({
          tone: 'error',
          title: opened
            ? 'Could not add dsh to the project'
            : 'Could not remove dsh from the project',
          body: error instanceof Error ? error.message : undefined,
        });
        return false;
      }
    },
    [pushToast],
  );

  const startBlankChat = useCallback(
    (projectId: string, harnessId?: HarnessId) => {
      setDshProject(harnessId && !hasChatSessions(harnessId) ? projectId : null);
      if (harnessId && hasChatSessions(harnessId)) {
        setUserPickedBlankHarness(true);
        setActiveBlankHarnessIdState(harnessId);
      }
      updateLayout((prev) =>
        revealPanel(
          {
            ...prev,
            activeProjectId: projectId,
            activeSessionId: null,
            expandedProjectIds: prev.expandedProjectIds.includes(projectId)
              ? prev.expandedProjectIds
              : [...prev.expandedProjectIds, projectId],
          },
          'chat',
        ),
      );
      focusMessageBox();
    },
    [updateLayout],
  );

  const setActiveBlankHarnessId = useCallback(
    (harnessId: HarnessId) => {
      const projectId = layoutRef.current.activeProjectId;
      if (projectId && !hasChatSessions(harnessId)) {
        startBlankChat(projectId, harnessId);
      } else if (hasChatSessions(harnessId)) {
        setDshProject(null);
        setUserPickedBlankHarness(true);
        setActiveBlankHarnessIdState(harnessId);
      }
    },
    [startBlankChat],
  );

  const rememberDshProject = useCallback(() => {
    if (
      activeDshProjectId &&
      !projectsRef.current.find((entry) => entry.id === activeDshProjectId)?.dshOpened
    ) {
      void writeDshRow(activeDshProjectId, true);
    }
  }, [activeDshProjectId, writeDshRow]);

  const removeDshFromProject = useCallback(
    (projectId: string) => {
      void writeDshRow(projectId, false).then((saved) => {
        if (saved) setDshProject((open) => (open === projectId ? null : open));
      });
    },
    [writeDshRow],
  );

  const createProject = useCallback(
    async (name: string, parentPath?: string): Promise<Project> => {
      const project = await api.createProject(name, parentPath);
      setProjects((prev) => (prev.some((p) => p.id === project.id) ? prev : [...prev, project]));
      updateLayout((prev) => ({
        ...prev,
        activeProjectId: project.id,
        activeSessionId: null,
        expandedProjectIds: prev.expandedProjectIds.includes(project.id)
          ? prev.expandedProjectIds
          : [...prev.expandedProjectIds, project.id],
      }));
      return project;
    },
    [updateLayout],
  );

  const openFolder = useCallback(
    async (relativePath: string): Promise<Project> => {
      const project = await api.openFolder(relativePath);
      setProjects((prev) =>
        prev.some((p) => p.id === project.id)
          ? prev.map((p) => (p.id === project.id ? project : p))
          : [...prev, project],
      );
      updateLayout((prev) => ({
        ...prev,
        activeProjectId: project.id,
        activeSessionId: null,
        expandedProjectIds: prev.expandedProjectIds.includes(project.id)
          ? prev.expandedProjectIds
          : [...prev.expandedProjectIds, project.id],
      }));
      // Refresh sessions for newly opened folder
      resyncBootstrap().catch(reportTo('Could not load the sessions of this project'));
      return project;
    },
    [resyncBootstrap, updateLayout],
  );

  const setProjectIcon = useCallback(async (projectId: string, icon: string | null) => {
    const { project } = await api.setProjectIcon(projectId, icon);
    setProjects((previous) => previous.map((entry) => (entry.id === project.id ? project : entry)));
  }, []);

  const reorderProjects = useCallback(async (projectIds: string[]) => {
    setProjects((prev) => {
      const byId = new Map(prev.map((p) => [p.id, p]));
      const ordered: Project[] = [];
      projectIds.forEach((id, i) => {
        const p = byId.get(id);
        if (p) {
          ordered.push({ ...p, order: i });
          byId.delete(id);
        }
      });
      for (const rest of byId.values()) {
        ordered.push({ ...rest, order: ordered.length });
      }
      return ordered;
    });
    const updated = await api.reorderProjects(projectIds);
    if (Array.isArray(updated) && updated.length > 0) {
      setProjects(updated);
    }
  }, []);

  const removeProject = useCallback(
    async (projectId: string, deleteSinkData: boolean) => {
      await api.removeProject(projectId, deleteSinkData);
      const remaining = projectsRef.current.filter((p) => p.id !== projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      if (layoutRef.current.activeProjectId === projectId) {
        updateLayout({ activeProjectId: remaining[0]?.id ?? null, activeSessionId: null });
      }
      setSessions((prev) => prev.filter((s) => s.projectId !== projectId));
    },
    [updateLayout],
  );

  const sendMessage = useCallback(
    async (payload: SendMessagePayload) => {
      const { target } = payload;
      const content: SessionDraft = {
        text: payload.text,
        attachments: payload.attachments,
        updatedAt: new Date().toISOString(),
      };

      // The same message sent again after its answer got lost keeps its id, so the server never takes it twice.
      const phoneMessageId = drafts.messageId(
        target,
        JSON.stringify([
          payload.text,
          payload.attachments.map((a) => a.id),
          target.kind === 'project' ? activeBlankHarnessId : null,
        ]),
        () => newPhoneMessageId('desk2'),
      );
      drafts.beginSend(target);
      try {
        if (target.kind === 'project') {
          const res = await api.createSession({
            phoneMessageId,
            projectId: target.id,
            harnessId: activeBlankHarnessId,
            text: payload.text,
            attachments: payload.attachments,
            model: payload.model ?? null,
            effort: payload.effort,
            approvalMode: payload.approvalMode,
            permissionModes: payload.permissionModes,
            extraControlValues: payload.extraControls,
          });
          upsertSessionLocally(res.session);
          drafts.answered(target);
          drafts.sendSucceeded(target, { kind: 'session', id: res.session.id });
          if (res.turn) {
            recentlyCreatedSessionIdRef.current = res.session.id;
            setTurnsBySession((prev) => ({
              ...prev,
              [res.session.id]: mergeTurnInList(prev[res.session.id] ?? [], res.turn!, true),
            }));
          }
          // The new session opens only where the Blank Chat it came from is still open.
          const open = layoutRef.current;
          if (open.activeProjectId === target.id && !open.activeSessionId) {
            wsRef.current?.send({ type: 'subscribe_session', sessionId: res.session.id });
            showSession(target.id, res.session.id);
          }
          return;
        }

        const session = sessionsRef.current.find((s) => s.id === target.id) ?? null;
        const isWorking = Boolean(session && (session.signs.working || session.activeTurnId));
        if (isWorking || payload.queue) {
          const res = await api.enqueueMessage(target.id, {
            phoneMessageId,
            text: payload.text,
            attachments: payload.attachments,
            model: payload.model,
            effort: payload.effort,
            approvalMode: payload.approvalMode,
            extraControlValues: payload.extraControls,
          });
          if (res.session) upsertSessionLocally(res.session);
        } else {
          const res = await api.sendTurn(target.id, {
            phoneMessageId,
            text: payload.text,
            attachments: payload.attachments,
            model: payload.model ?? null,
            effort: payload.effort,
            approvalMode: payload.approvalMode,
            permissionModes: payload.permissionModes,
            extraControlValues: payload.extraControls,
            mode: 'send',
          });
          if (res.turn) {
            setTurnsBySession((prev) => ({
              ...prev,
              [target.id]: mergeTurnInList(prev[target.id] ?? [], res.turn!, true),
            }));
          }
          if (res.session) upsertSessionLocally(res.session);
        }
        drafts.answered(target);
        drafts.sendSucceeded(target);
      } catch (err) {
        drafts.sendFailed(target, content);
        if (refusedByServer(err)) drafts.answered(target);
        // An error the server gave says itself what is wrong; without one nobody knows whether the message arrived.
        if (err instanceof ApiError) throw err;
        throw new Error(
          'Sink did not confirm this message, so it may have arrived. Send it again as it is: it is never taken twice.',
          { cause: err },
        );
      }
    },
    [setTurnsBySession, activeBlankHarnessId, drafts, showSession, upsertSessionLocally],
  );

  const interruptActiveSession = useCallback(async () => {
    const sid = layoutRef.current.activeSessionId;
    if (!sid) return;
    await api.interruptSession(sid);
  }, []);

  const steerQueuedMessage = useCallback(async (sessionId: string, itemId: string) => {
    const res = await api.steerSession(sessionId, '', itemId);
    if (!res.ok) {
      throw new Error(
        'The message could not be sent into the running turn. It stays in the queue.',
      );
    }
  }, []);

  const removeQueuedMessage = useCallback(
    async (sessionId: string, itemId: string) => {
      const res = await api.deleteQueuedMessage(sessionId, itemId);
      if (res.session) upsertSessionLocally(res.session);
    },
    [upsertSessionLocally],
  );

  const editQueuedMessage = useCallback(
    async (sessionId: string, itemId: string, text: string) => {
      const res = await api.updateQueuedMessage(sessionId, itemId, { text });
      if (res.session) upsertSessionLocally(res.session);
    },
    [upsertSessionLocally],
  );

  const updateDraft = useCallback(
    (target: DraftTarget, input: DraftUpdateInput) => {
      drafts.update(target, input);
    },
    [drafts],
  );

  const uploadAttachment = useCallback((file: File) => {
    return api.uploadAttachment(file);
  }, []);

  const uploadPastedText = useCallback((text: string) => api.uploadPastedText(text), []);

  const answerFailed = useCallback(
    async (err: unknown) => {
      // Answered on another screen first: nothing to say.
      if (err instanceof ApiError && err.status === 409) return;
      pushToast({
        tone: 'error',
        title: 'Could not send your answer',
        body: err instanceof Error ? err.message : undefined,
      });
      await resyncBootstrap().catch(() => undefined);
    },
    [pushToast, resyncBootstrap],
  );

  const answerPackageQuestion = useCallback(
    (id: string, allow: boolean) => {
      setPackageQuestions((prev) => prev.filter((q) => q.id !== id));
      api.answerPackageQuestion(id, allow).catch(answerFailed);
    },
    [answerFailed],
  );

  const answerSettingQuestion = useCallback(
    (id: string, allow: boolean | null) => {
      setSettingAsks((prev) => ({
        ...prev,
        questions: prev.questions.filter((q) => q.id !== id),
      }));
      api.answerSettingAsk('questions', id, { allow }).catch(answerFailed);
    },
    [answerFailed],
  );

  const undoSettingChange = useCallback(
    (id: string, undo: boolean) => {
      setSettingAsks((prev) => (prev.undo?.id === id ? { ...prev, undo: null } : prev));
      api.answerSettingAsk('undo', id, { undo }).catch(answerFailed);
    },
    [answerFailed],
  );

  const resolveApproval = useCallback(
    async (approvalId: string, resolution: ApprovalResolution) => {
      await api.resolveApproval(approvalId, resolution);
      setPendingApprovals((prev) => prev.filter((a) => a.id !== approvalId));
      closeBrowserNotification(`approval:${approvalId}`);
      setToasts((prev) => prev.filter((t) => t.approvalId !== approvalId));
    },
    [closeBrowserNotification],
  );

  const updateSession = useCallback(
    async (sessionId: string, patch: UpdateSessionRequest): Promise<Session> => {
      const updated = await api.updateSession(sessionId, patch);
      upsertSessionLocally(updated);
      return updated;
    },
    [upsertSessionLocally],
  );

  const deleteSession = useCallback(
    async (sessionId: string, also: AlsoDelete) => {
      await api.deleteSession(sessionId, also);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      setTurnsBySession((prev) => {
        if (!(sessionId in prev)) return prev;
        const copy = { ...prev };
        delete copy[sessionId];
        return copy;
      });
      if (layoutRef.current.activeSessionId === sessionId) {
        updateLayout({ activeSessionId: null });
      }
    },
    [setTurnsBySession, updateLayout],
  );

  const sayIfFails = useCallback(
    async (title: string, work: Promise<void>, rethrow = false): Promise<void> => {
      try {
        await work;
      } catch (err) {
        pushToast({ tone: 'error', title, body: err instanceof Error ? err.message : undefined });
        if (rethrow) throw err;
      }
    },
    [pushToast],
  );

  const exportSession = useCallback(
    async (sessionId: string) => {
      const md = await api.exportSessionMarkdown(sessionId);
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      const safeName = sessionFileName(session);
      if (downloadsReplaceSink() && canShareFiles()) {
        const file = fileToShare(`${safeName}.md`, [md]);
        const save = async (): Promise<void> => {
          const res = await shareFile(file);
          if (res === 'saved') pushToast({ tone: 'success', title: `Exported ${safeName}.md` });
          else if (res === 'needs-tap')
            pushToast({
              tone: 'info',
              title: `${safeName}.md is ready`,
              stay: true,
              actionLabel: 'Save',
              onAction: () => void save().catch(reportTo('Could not export the session')),
            });
        };
        await save();
        return;
      }
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      pushToast({ tone: 'success', title: `Exported ${safeName}.md` });
    },
    [pushToast],
  );

  const refreshHarnesses = useCallback(async (checkUpdates = true) => {
    const next = await api.getHarnesses(checkUpdates);
    setHarnesses(next);
  }, []);

  const addHarness = useCallback(async (name: string, command: string) => {
    const { harnesses: next } = await api.addHarness(name, command);
    setHarnesses(next);
  }, []);

  const removeHarness = useCallback(async (harnessId: HarnessId) => {
    const { harnesses: next } = await api.removeHarness(harnessId);
    setHarnesses(next);
    // A Blank Chat that had it chosen goes back to the default harness.
    setActiveBlankHarnessIdState((cur) => {
      if (cur === harnessId) setUserPickedBlankHarness(false);
      return cur;
    });
  }, []);

  const installHarness = useCallback(
    async (harnessId: HarnessId): Promise<HarnessUpdateResponse> => {
      const res = await api.installHarness(harnessId);
      if (res.status) {
        setHarnesses((prev) =>
          prev.some((h) => h.id === harnessId)
            ? prev.map((h) => (h.id === harnessId ? res.status! : h))
            : [...prev, res.status!],
        );
      }
      await refreshHarnesses(false).catch(reportTo('Could not refresh the harness list'));
      return res;
    },
    [refreshHarnesses],
  );

  const uninstallHarness = useCallback(
    async (harnessId: HarnessId): Promise<HarnessUpdateResponse> => {
      const res = await api.uninstallHarness(harnessId);
      if (res.status) {
        setHarnesses((prev) => prev.map((h) => (h.id === harnessId ? res.status! : h)));
      }
      await refreshHarnesses(false).catch(reportTo('Could not refresh the harness list'));
      return res;
    },
    [refreshHarnesses],
  );

  const updateHarness = useCallback(
    async (harnessId: HarnessId, confirmed?: boolean): Promise<HarnessUpdateResponse> => {
      const res = await api.updateHarness(harnessId, confirmed);
      if (res.status) {
        setHarnesses((prev) => prev.map((h) => (h.id === harnessId ? res.status! : h)));
      } else {
        await refreshHarnesses(false).catch(reportTo('Could not refresh the harness list'));
      }
      return res;
    },
    [refreshHarnesses],
  );

  const closeHarnessProcess = useCallback(
    async (processId: string) => {
      const program = harnesses
        .flatMap((h) =>
          h.runningProcesses.map((p) => ({
            name: h.displayName,
            chats: p.activeSessionIds,
            id: p.processId,
          })),
        )
        .find((p) => p.id === processId);
      await api.closeHarnessProcess(processId);
      pushToast({
        tone: 'success',
        title: `${program?.name ?? 'Harness'} closed`,
        body: program?.chats.length
          ? 'The conversation is kept. Your next message starts it again.'
          : undefined,
      });
      await refreshHarnesses(false).catch(reportTo('Could not refresh the harness list'));
    },
    [refreshHarnesses, harnesses, pushToast],
  );

  const updateSettings = useCallback(
    async (patch: UpdateSettingsRequest) => {
      return liveSettings.save(() => api.updateSettings(patch));
    },
    [liveSettings],
  );

  const resetSettings = useCallback(async () => {
    return liveSettings.save(() => api.resetSettings());
  }, [liveSettings]);

  const stopAllWork = useCallback(async () => {
    const result = await api.stopAllWork();
    await refreshHarnesses(false).catch(reportTo('Could not refresh the harness list'));
    // Sink never says every process stopped unless the Workspace said so (HARNESSES.md); what didn't is shown.
    if (result.problems.length)
      throw new Error(`Not everything stopped. ${result.problems.join(' ')}`);
    pushToast({ tone: 'info', title: 'Stopped the running work Sink started' });
  }, [pushToast, refreshHarnesses]);

  // Several Panels ask for the same news. The server watches one project's folder and one Git state for each page: the
  // project of the Panel that asked last.
  const [watches] = useState(() => ({
    fs: new SharedWatch<string>((ids) =>
      wsRef.current?.send({ type: 'watch_fs', projectId: ids.at(-1) ?? null }),
    ),
    git: new SharedWatch<string>((ids) =>
      wsRef.current?.send({ type: 'watch_git', projectId: ids.at(-1) ?? null }),
    ),
    files: new SharedWatch<{ projectId: string; paths: string[] }>((files) =>
      wsRef.current?.send({ type: 'watch_files', files }),
    ),
  }));
  const watchProjectFs = useCallback((projectId: string) => watches.fs.add(projectId), [watches]);
  const watchProjectGit = useCallback((projectId: string) => watches.git.add(projectId), [watches]);
  const watchProjectFiles = useCallback(
    (projectId: string, paths: string[]) => watches.files.add({ projectId, paths }),
    [watches],
  );

  const sendTerminalEvent = useCallback(
    (
      event:
        | { type: 'terminal_attach'; shellId: string }
        | { type: 'terminal_detach'; shellId: string }
        | { type: 'terminal_input'; shellId: string; data: string }
        | { type: 'terminal_resize'; shellId: string; cols: number; rows: number },
    ) => {
      wsRef.current?.send(event);
    },
    [],
  );

  const searchProjectFiles = useCallback(async (q: string): Promise<ProjectFileSearchItem[]> => {
    const pid = layoutRef.current.activeProjectId;
    if (!pid) return [];
    return api.searchProjectFiles(pid, q);
  }, []);

  const requestNotificationPermission = useCallback(async () => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      window.isSecureContext === false
    ) {
      setNotificationSupport('unsupported');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setNotificationSupport(result);
    } catch {
      setNotificationSupport(detectNotificationSupport());
    }
  }, []);

  const value = useMemo<SinkContextValue>(
    () => ({
      isPhone,
      theme,
      themes,
      activeTheme,
      authState,
      user,
      wsState,
      connectedAgain,
      bootstrapping,
      workspaceLoad,
      loadWorkspace,
      projects,
      sessions,
      harnesses,
      capabilities,
      agentsBox,
      packageQuestions,
      answerPackageQuestion,
      settingAsks,
      answerSettingQuestion,
      undoSettingChange,
      settings,
      layout,
      pendingApprovals,
      activeProject,
      activeSession,
      activeTurns,
      turnsBySession,
      activeDraft,
      activeDraftTarget,
      unsavedDrafts,
      activeQueue,
      activeBlankHarnessId,
      activeHarnessColor,
      loadingSession,
      toasts,
      notificationSupport,
      login,
      logOut,
      phonePreferences,
      updatePhonePreferences,
      resyncBootstrap,
      loadSessionTranscript,
      loadPhoneTranscript,
      markPhoneSessionRead,
      setPhoneNotificationView,
      setActiveBlankHarnessId,
      selectProject,
      selectSession,
      startBlankChat,
      activeDshProjectId,
      rememberDshProject,
      removeDshFromProject,
      createProject,
      openFolder,
      reorderProjects,
      setProjectIcon,
      removeProject,
      sendMessage,
      interruptActiveSession,
      steerQueuedMessage,
      removeQueuedMessage,
      editQueuedMessage,
      updateDraft,
      uploadAttachment,
      uploadPastedText,
      resolveApproval,
      updateSession,
      deleteSession,
      exportSession,
      refreshHarnesses,
      addHarness,
      removeHarness,
      installHarness,
      uninstallHarness,
      updateHarness,
      closeHarnessProcess,
      updateSettings,
      resetSettings,
      updateLayout,
      followLayoutChanges,
      replaceLayout,
      resetLayout,
      stopAllWork,
      searchProjectFiles,
      watchProjectFs,
      watchProjectFiles,
      watchProjectGit,
      sendTerminalEvent,
      requestNotificationPermission,
      sayIfFails,
      pushToast,
      dismissToast,
      notifyModuleFailed,
    }),
    [
      isPhone,
      theme,
      themes,
      activeTheme,
      authState,
      user,
      wsState,
      connectedAgain,
      bootstrapping,
      workspaceLoad,
      loadWorkspace,
      projects,
      sessions,
      harnesses,
      capabilities,
      agentsBox,
      packageQuestions,
      answerPackageQuestion,
      settingAsks,
      answerSettingQuestion,
      undoSettingChange,
      settings,
      layout,
      pendingApprovals,
      activeProject,
      activeSession,
      activeTurns,
      turnsBySession,
      activeDraft,
      activeDraftTarget,
      unsavedDrafts,
      activeQueue,
      activeBlankHarnessId,
      activeHarnessColor,
      loadingSession,
      toasts,
      notificationSupport,
      login,
      logOut,
      phonePreferences,
      updatePhonePreferences,
      resyncBootstrap,
      loadSessionTranscript,
      loadPhoneTranscript,
      markPhoneSessionRead,
      setPhoneNotificationView,
      setActiveBlankHarnessId,
      selectProject,
      selectSession,
      startBlankChat,
      activeDshProjectId,
      rememberDshProject,
      removeDshFromProject,
      createProject,
      openFolder,
      reorderProjects,
      setProjectIcon,
      removeProject,
      sendMessage,
      interruptActiveSession,
      steerQueuedMessage,
      removeQueuedMessage,
      editQueuedMessage,
      updateDraft,
      uploadAttachment,
      uploadPastedText,
      resolveApproval,
      updateSession,
      deleteSession,
      exportSession,
      refreshHarnesses,
      addHarness,
      removeHarness,
      installHarness,
      uninstallHarness,
      updateHarness,
      closeHarnessProcess,
      updateSettings,
      resetSettings,
      updateLayout,
      followLayoutChanges,
      replaceLayout,
      resetLayout,
      stopAllWork,
      searchProjectFiles,
      watchProjectFs,
      watchProjectFiles,
      watchProjectGit,
      sendTerminalEvent,
      requestNotificationPermission,
      sayIfFails,
      pushToast,
      dismissToast,
      notifyModuleFailed,
    ],
  );

  const settingsPart = useMemo(
    () => ({ settings, updateSettings, activeTheme }),
    [settings, updateSettings, activeTheme],
  );

  return (
    <SinkContext.Provider value={value}>
      <SettingsContext.Provider value={settingsPart}>
        <ThemeModeContext.Provider value={theme}>{children}</ThemeModeContext.Provider>
      </SettingsContext.Provider>
    </SinkContext.Provider>
  );
}

export function useSink(): SinkContextValue {
  const ctx = useContext(SinkContext);
  if (!ctx) {
    throw new Error('useSink must be used within SinkProvider');
  }
  return ctx;
}

export function useSinkOptional(): SinkContextValue | null {
  return useContext(SinkContext);
}
