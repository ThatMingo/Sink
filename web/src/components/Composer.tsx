import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  harnessInfo,
  attachmentRefusal,
  type ApprovalMode,
  type ApprovalRequest,
  type ApprovalResolution,
  type Attachment,
  type EffortLevelOption,
  type HarnessCapabilitiesCache,
  type HarnessId,
  type HarnessStatus,
  type Project,
  type QueuedMessage,
  type Session,
  type SessionDraft,
  type SinkSettings,
  type Turn,
  hasChatSessions,
  limitHolds,
  queueWaitsUntil,
  showsHarness,
} from '@sink/shared';
import { computeHarnessPalette, useCurrentTheme, getHarnessCssVars } from '../lib/theme';
import { useFreshProviderChecks } from '../lib/commit-message-models';
import { onFocusMessageBox } from '../lib/message-box-focus';
import { pasteBecomesCard } from '../lib/pasted-text';
import {
  modelEffortLevels,
  modelDisplayName,
  modelProviderLabel,
  newChatModel,
  permissionChangeWaits,
  permissionModeGroupsFor,
  pickPermissionModes,
  sentEffort,
  shownEffort,
} from '@sink/shared';
import { composerModels } from '../lib/composer-models';
import { EffortPendingNote } from './EffortPendingNote';
import { openAtChosen } from '../lib/open-at-chosen';
import { resetTime } from '../lib/rate-limit-words';
import { isSendKey } from '../lib/send-key';
import {
  addAttachmentsToDraft,
  draftTargetKey,
  prependToDraft,
  type DraftTarget,
  type DraftUpdateInput,
} from '../state/draft-helpers';
import { useSinkOptional, type SendMessagePayload } from '../state/store';
import { askAgentSnippetTopic } from '../state/workspace-events';
import {
  ICON_MAP,
  SinkButton,
  SinkIcon,
  SinkIconButton,
  SinkPanelHeader,
  SinkPill,
  SinkPopupItem,
  SinkProgress,
  SinkSlider,
  type SinkIconName,
  SoftBox,
} from './primitives';
import { agentsBoxWait } from '../lib/agents-box-notice';
import { resolveHarnessHex, SinkApprovalCard } from './ApprovalCard';
import { useEditInComposer } from './EditMessage';
import { useForkedComposer } from './ForkChat';
import { usePicturePreview } from './ImagePreview';
import { ComposerModelList } from './ComposerModelList';
import { QueueEditField } from './QueueEditField';
import { PhoneModelListHeader } from './PhoneBackButton';

const NO_HARNESS = 'No harness is installed';

/* ----------------------------------------------------------------------------
 * Props Contract (used inline in ChatPanel AND standalone when detached)
 * ---------------------------------------------------------------------------- */

export interface ComposerProps {
  phone?: boolean;
  project: Project | null;
  session: Session | null;
  turns?: Turn[];
  harnesses: HarnessStatus[];
  capabilities: Record<HarnessId, HarnessCapabilitiesCache>;
  settings: SinkSettings;
  pendingApprovals: ApprovalRequest[];
  draft: SessionDraft;
  /** The chat this composer writes in; null while no project is open. */
  draftTarget: DraftTarget | null;
  phoneSendPending?: boolean;
  queue: QueuedMessage[];
  approvalsPanelVisible: boolean;
  activeBlankHarnessId: HarnessId;
  phoneDefaultModel?: string;
  onSend: (payload: SendMessagePayload) => Promise<void>;
  onInterrupt: () => Promise<void>;
  onSteerQueued: (sessionId: string, itemId: string) => Promise<void>;
  onQueueRemove: (sessionId: string, itemId: string) => Promise<void>;
  onQueueEdit: (sessionId: string, itemId: string, text: string) => Promise<void>;
  onDraftChange: (target: DraftTarget, input: DraftUpdateInput) => void;
  onUploadAttachment: (file: File) => Promise<Attachment>;
  onUploadPastedText: (text: string) => Promise<Attachment>;
  onResolveApproval: (id: string, res: ApprovalResolution) => Promise<void>;
  onUpdateSessionPrefs: (patch: {
    model?: string;
    effort?: string;
    approvalMode?: ApprovalMode;
    extraControls?: Record<string, string | boolean>;
  }) => Promise<void>;
  /** Instead of the chat's own, for a fork that isn't made yet. */
  onUpdatePermissionModes?: (modes: Record<string, string>) => Promise<void>;
  onOpenSettings?: (section?: string) => void;
  searchProjectFiles: (
    q: string,
  ) => Promise<Array<{ path: string; name: string; dir: string; isDir: boolean }>>;
  detached?: boolean;
  /** The request that Approve and Deny on the keyboard answer. */
  keyboardApprovalId?: string | null;
  onHeightChange?: (height: number) => void;
}

type PopupDock = null | 'mode' | 'model' | 'models' | 'context' | 'mention' | 'slash';

interface FileSearchHit {
  path: string;
  name: string;
  dir: string;
  isDir: boolean;
}

/* ----------------------------------------------------------------------------
 * Formatting Helpers
 * ---------------------------------------------------------------------------- */

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTokenCount(n: number): string {
  if (!Number.isFinite(n)) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(Math.round(n));
}

function resolvePermissionIcon(iconName?: string, isAutoLike?: boolean): SinkIconName {
  if (iconName && iconName in ICON_MAP) {
    return iconName as SinkIconName;
  }
  return isAutoLike ? 'bolt' : 'hand';
}

/* ----------------------------------------------------------------------------
 * Composer Component
 * ---------------------------------------------------------------------------- */

/** The @ mention being typed: its text and where it is in the message. */
type MentionQuery = { query: string; start: number; end: number };

/** While a fork is being written, the message box is already the new chat's. */
export function Composer(props: ComposerProps) {
  return <MessageBox {...useForkedComposer(props)} />;
}

function MessageBox({
  phone = false,
  project,
  session,
  turns,
  harnesses,
  capabilities,
  settings,
  pendingApprovals,
  draft,
  draftTarget,
  phoneSendPending = false,
  queue,
  approvalsPanelVisible,
  activeBlankHarnessId,
  phoneDefaultModel,
  onSend,
  onInterrupt,
  onSteerQueued,
  onQueueRemove,
  onQueueEdit,
  onDraftChange,
  onUploadAttachment,
  onUploadPastedText,
  onResolveApproval,
  onUpdateSessionPrefs,
  onUpdatePermissionModes,
  searchProjectFiles,
  detached = false,
  keyboardApprovalId,
  onHeightChange,
}: ComposerProps) {
  const sink = useSinkOptional();
  const rootRef = useRef<HTMLDivElement>(null);
  const phoneDockRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [openPopup, setOpenPopup] = useState<PopupDock>(null);
  useFreshProviderChecks(openPopup === 'model' || openPopup === 'models');
  // Sending and refusals belong to the chat they happened in, not to the chat open by then.
  const targetKey = draftTarget ? draftTargetKey(draftTarget) : '';
  const [sendingKeys, setSendingKeys] = useState<ReadonlySet<string>>(new Set());
  const sending = sendingKeys.has(targetKey);
  const [draggingOver, setDraggingOver] = useState(false);
  const [refusals, setRefusals] = useState<Record<string, string>>({});
  const refusedMsg = refusals[targetKey] ?? null;
  const unsavedWhy = sink?.unsavedDrafts[targetKey];
  const setRefusedFor = useCallback((key: string, message: string | null) => {
    setRefusals((prev) => {
      const next = { ...prev };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });
  }, []);
  const setRefusedMsg = useCallback(
    (message: string | null) => setRefusedFor(targetKey, message),
    [setRefusedFor, targetKey],
  );
  const [hoveredAttachId, setHoveredAttachId] = useState<string | null>(null);
  const { open: openPictures, preview: picturePreview } = usePicturePreview();

  // Blank-chat local prefs (before a session exists on server)
  const [blankModel, setBlankModel] = useState<string | undefined>(undefined);
  const [blankEffort, setBlankEffort] = useState<string | undefined>(undefined);
  const [blankPermissionModes, setBlankPermissionModes] = useState<Record<string, string>>({});

  // @ file mention & / slash picker state
  const [mentionQuery, setMentionQuery] = useState<MentionQuery | null>(null);
  const [fileHits, setFileHits] = useState<FileSearchHit[]>([]);
  const [fileSearchLoading, setFileSearchLoading] = useState(false);
  const [pickerIndex, setPickerIndex] = useState(0);
  // The list follows the highlighted entry as the arrow keys move it.
  useEffect(() => {
    const picked = rootRef.current?.querySelector<HTMLElement>('[data-sink-picked="true"]');
    if (!phone) {
      picked?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const dock = phoneDockRef.current?.querySelector<HTMLElement>('.sink-phone-dock-list');
    if (!picked || !dock) return;
    const row = picked.getBoundingClientRect();
    const bounds = dock.getBoundingClientRect();
    // Clear of the list's soft edges.
    const [top, bottom] = [bounds.top + 20, bounds.bottom - 20];
    if (row.bottom > bottom) dock.scrollTop += row.bottom - bottom;
    if (row.top < top) dock.scrollTop += row.top - top;
  }, [pickerIndex, openPopup, phone]);
  useLayoutEffect(() => {
    if (openPopup !== 'models') return;
    openAtChosen(
      rootRef.current?.querySelector<HTMLElement>('[data-sink-model-list]') ?? null,
      '[aria-selected="true"]',
    );
  }, [openPopup]);

  // Queue inline editing
  const [queueEdit, setQueueEdit] = useState<{
    sessionId: string;
    itemId: string;
    text: string;
  } | null>(null);

  // Prompt history (↑/↓ in empty input)
  const [localHistoryByKey, setLocalHistoryByKey] = useState<Record<string, string[]>>({});
  const localHistory = localHistoryByKey[targetKey];
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const savedDraftBeforeHistoryRef = useRef<string>('');

  // Another chat opened: its own history and its own pickers.
  useEffect(() => {
    setHistoryIndex(-1);
    setOpenPopup(null);
    setMentionQuery(null);
  }, [targetKey]);
  const activeHarnessId: HarnessId = session ? session.harnessId : activeBlankHarnessId;
  const activeHarness = useMemo(
    () => harnesses.find((h) => h.id === activeHarnessId) ?? null,
    [harnesses, activeHarnessId],
  );
  const activeCaps = capabilities[activeHarnessId];
  const noHarness = !session && !harnesses.some(showsHarness);
  const harnessHex = resolveHarnessHex(activeHarnessId, settings.harnesses.colors);
  const harnessMeta = harnessInfo(activeHarnessId, settings.harnesses.added);
  const harnessDisplayName = activeHarness?.displayName ?? harnessMeta.displayName;
  const theme = useCurrentTheme();
  const scopedVars = useMemo(() => getHarnessCssVars(harnessHex, theme), [harnessHex, theme]);

  // Reset blank prefs when switching blank harness
  useEffect(() => {
    setBlankModel(undefined);
    setBlankEffort(undefined);
    setBlankPermissionModes({});
  }, [activeBlankHarnessId]);

  // Close popups on outside click or Escape
  useEffect(() => {
    if (!openPopup) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpenPopup(null);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpenPopup(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [openPopup]);

  useEffect(() => onFocusMessageBox(() => textareaRef.current?.focus()), []);

  // Listen for Code Editor "Ask Agent" snippets (pastes into draft without sending)
  useEffect(() => {
    return askAgentSnippetTopic.subscribe((ev) => {
      if (!draftTarget || !ev.text) return;
      onDraftChange(draftTarget, (prev) => {
        const cur = prev.text ?? '';
        const sep = cur.trim().length > 0 ? '\n\n' : '';
        return { ...prev, text: `${cur}${sep}${ev.text}\n` };
      });
      textareaRef.current?.focus();
    });
  }, [draftTarget, onDraftChange]);

  const edit = useEditInComposer({
    sessionId: draftTarget?.kind === 'session' ? draftTarget.id : undefined,
    draft,
    onDraftChange,
    focus: () => textareaRef.current?.focus(),
  });

  // Measure composer height for ChatPanel transcript bottom padding
  useEffect(() => {
    if (!onHeightChange || !rootRef.current) return;
    const el = rootRef.current;
    const report = () => onHeightChange(el.offsetHeight);
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onHeightChange]);

  // Auto-size the text box upward up to 200px (CHAT.md: "The composer grows upward with its text").
  // Measured again whenever its width changes, not only the text: a height measured while the Composer's place was
  // squeezed (the placeholder wrapping letter by letter) stayed until the next keystroke, looking randomly taller.
  const fitTextarea = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta || ta.offsetWidth === 0) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(200, Math.max(26, ta.scrollHeight))}px`;
  }, []);
  useLayoutEffect(fitTextarea, [draft.text, fitTextarea]);
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta || typeof ResizeObserver === 'undefined') return;
    let width = ta.offsetWidth;
    const ro = new ResizeObserver(() => {
      if (ta.offsetWidth === width) return;
      width = ta.offsetWidth;
      fitTextarea();
    });
    ro.observe(ta);
    return () => ro.disconnect();
  }, [fitTextarea]);

  const chatModel = session?.model ?? null;
  const modelOptions = useMemo(
    () => composerModels(activeHarnessId, activeCaps?.models ?? [], chatModel),
    [activeCaps?.models, activeHarnessId, chatModel],
  );

  const currentModelId =
    (session
      ? session.model
      : (blankModel ?? modelOptions.find((model) => model.id === phoneDefaultModel)?.id)) ||
    newChatModel(activeHarnessId, modelOptions, activeCaps?.defaultModel, settings.litellm, {
      providers: settings.providers ?? [],
      chats: sink?.sessions ?? [],
    });
  /** Nothing is chosen and Sink takes none by itself: Send first opens the list. */
  const mustChooseModel = !currentModelId && modelOptions.length > 0;

  const currentModelObj = useMemo(
    () => modelOptions.find((m) => m.id === currentModelId) ?? null,
    [modelOptions, currentModelId],
  );

  const savedEffort = session ? session.effort : blankEffort;
  const effortLevels = useMemo<EffortLevelOption[]>(
    () => modelEffortLevels(currentModelObj, activeCaps?.effortLevels, savedEffort),
    [currentModelObj, activeCaps?.effortLevels, savedEffort],
  );
  const currentEffortId = shownEffort(effortLevels, [
    savedEffort,
    currentModelObj?.defaultEffort,
    activeCaps?.defaultEffort,
  ]);

  const currentEffortIdx = Math.max(
    0,
    effortLevels.findIndex((e) => e.id === currentEffortId),
  );
  const currentEffortLabel = effortLevels[currentEffortIdx]?.label ?? '';

  // Generic harness-native permission mode groups (100% driven by harness capabilities)
  const permissionModeGroups = useMemo(
    () => permissionModeGroupsFor(activeCaps?.permissionModeGroups ?? [], currentModelObj),
    [activeCaps?.permissionModeGroups, currentModelObj],
  );

  const activePermissionModes = useMemo(
    () =>
      pickPermissionModes(
        permissionModeGroups,
        session ? session.permissionModes : blankPermissionModes,
      ),
    [permissionModeGroups, session, blankPermissionModes],
  );

  const primaryPermissionGroup = permissionModeGroups[0] ?? null;
  const primaryPermissionSelectedId = primaryPermissionGroup
    ? (activePermissionModes[primaryPermissionGroup.id] ?? primaryPermissionGroup.defaultValue)
    : undefined;
  const primaryPermissionOption =
    primaryPermissionGroup?.options.find((o) => o.id === primaryPermissionSelectedId) ??
    primaryPermissionGroup?.options[0] ??
    null;

  const isWorking = Boolean(
    session?.signs.working ||
    session?.activeTurnId ||
    turns?.some((t) => t.status === 'running' || t.status === 'starting'),
  );
  const permissionWaits = permissionChangeWaits(
    permissionModeGroups,
    turns?.find((t) => t.status === 'running' || t.status === 'starting')?.permissionModesUsed,
    session?.permissionModes,
  );
  // Its reply ended, but its background agents still work and it goes on after them.
  const agentsWork = Boolean(turns?.some((t) => t.agents?.length));
  const isReadOnly = Boolean(session?.readOnly);

  // Over by itself in a while: until then the message can be written, not sent.
  const boxWait = agentsBoxWait(sink?.agentsBox ?? null);

  const disabledReason = useMemo<string | null>(() => {
    if (!project) return 'Open or create a project to start chatting';
    if (isReadOnly && !(boxWait && session?.readOnlyCause))
      return session?.readOnlyReason || 'This session is read-only';
    if (!hasChatSessions(activeHarnessId)) return 'dsh is used in its own page, in the Chat place';
    if (!activeHarness) return 'No harness available';
    if (noHarness) return NO_HARNESS;
    if (activeHarness.connectionState === 'not_installed') {
      return `${activeHarness.displayName} is not installed`;
    }
    if (boxWait || activeHarness.connectionState === 'checking') return null;
    if (activeHarness.connectionState !== 'connected') {
      return activeHarness.disconnectReason || `${activeHarness.displayName} is disconnected`;
    }
    return null;
  }, [project, isReadOnly, session, noHarness, activeHarness, activeHarnessId, boxWait]);

  const inputDisabled = Boolean(disabledReason);
  const checking = !isWorking && activeHarness?.connectionState === 'checking';
  const sendWait = disabledReason
    ? null
    : (boxWait ?? (checking ? `Checking ${activeHarness.displayName}…` : null));

  // Slash commands filtered by current text when starting with '/'
  const slashCommands = useMemo(() => {
    if (!draft.text.startsWith('/') || draft.text.includes('\n') || draft.text.includes(' ')) {
      return [];
    }
    const q = draft.text.slice(1).toLowerCase();
    return (activeCaps?.slashCommands ?? []).filter(
      (cmd) =>
        cmd.name.toLowerCase().includes(q) || (cmd.description ?? '').toLowerCase().includes(q),
    );
  }, [draft.text, activeCaps?.slashCommands]);

  // Live @ project file search
  useEffect(() => {
    if (!mentionQuery || !project) {
      setFileHits([]);
      return;
    }
    let cancelled = false;
    setFileSearchLoading(true);
    const timer = window.setTimeout(() => {
      searchProjectFiles(mentionQuery.query)
        .then((hits) => {
          if (!cancelled) {
            setFileHits(hits.slice(0, 12));
            setPickerIndex(0);
          }
        })
        .catch(() => {
          if (!cancelled) setFileHits([]);
        })
        .finally(() => {
          if (!cancelled) setFileSearchLoading(false);
        });
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mentionQuery, project, searchProjectFiles]);

  // Prompt history combined from session turns + local sent history
  const promptHistory = useMemo(() => {
    const fromTurns = (turns ?? [])
      .filter((t) => !t.userMessage.helperAnswers)
      .map((t) => t.userMessage.text)
      .filter(Boolean);
    return [...fromTurns, ...(localHistory ?? [])];
  }, [turns, localHistory]);

  // Session-scoped waiting approval (docked ONLY when Approvals Panel is not visible)
  const sessionPendingApproval = useMemo<ApprovalRequest | null>(() => {
    if (approvalsPanelVisible || !session) return null;
    const matches = pendingApprovals
      .filter((a) => a.status === 'pending' && a.sessionId === session.id)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    return matches[0] ?? null;
  }, [approvalsPanelVisible, session, pendingApprovals]);

  // Strict Single-Slot Dock Priority: active popup > waiting approval > queued messages
  const activeDock: PopupDock | 'approval' | 'queue' = useMemo(() => {
    if (openPopup) return openPopup;
    if (sessionPendingApproval) return 'approval';
    if (queue.length > 0) return 'queue';
    return null;
  }, [openPopup, sessionPendingApproval, queue.length]);

  // The chat's own word on its limit, which the server's queue follows too (GPT's second M3 re-check, CHAT.md).
  const queueWaitTime = queueWaitsUntil(session);
  const queues = isWorking || limitHolds(session);

  // Context ring visibility (ONLY when harness reports usage & setting is On)
  const contextUsage = session?.contextUsage ?? null;
  const showContextRing = Boolean(
    settings.chat.showContextInComposer && contextUsage && contextUsage.maxTokens > 0,
  );
  const contextPct = contextUsage
    ? Math.max(0, Math.min(100, Math.round(contextUsage.percentage)))
    : 0;

  const updateText = useCallback(
    (text: string) => {
      if (!draftTarget) return;
      onDraftChange(draftTarget, (prev) => ({
        ...prev,
        text,
        updatedAt: new Date().toISOString(),
      }));
    },
    [draftTarget, onDraftChange],
  );

  // Detect @mention or /slash trigger as user types
  const handleTextChange = (nextText: string, cursorPos: number) => {
    setRefusedMsg(null);
    setHistoryIndex(-1);
    updateText(nextText);

    // Check `/` command at start of input
    if (
      nextText.startsWith('/') &&
      !nextText.includes(' ') &&
      !nextText.includes('\n') &&
      (activeCaps?.slashCommands?.length ?? 0) > 0
    ) {
      setMentionQuery(null);
      setPickerIndex(0);
      setOpenPopup('slash');
      return;
    } else if (openPopup === 'slash') {
      setOpenPopup(null);
    }

    // Check `@` mention right before cursor
    const beforeCursor = nextText.slice(0, cursorPos);
    const match = beforeCursor.match(/(?:^|\s)@([^\s@]*)$/);
    if (match && project) {
      const query = match[1];
      const start = cursorPos - query.length - 1;
      setMentionQuery({ query, start, end: cursorPos });
      setOpenPopup('mention');
    } else {
      setMentionQuery(null);
      if (openPopup === 'mention') setOpenPopup(null);
    }
  };

  const applyMention = (hit: FileSearchHit) => {
    if (!mentionQuery) return;
    const before = draft.text.slice(0, mentionQuery.start);
    const after = draft.text.slice(mentionQuery.end);
    const insertion = `@${hit.path} `;
    const nextText = `${before}${insertion}${after}`;
    updateText(nextText);
    setMentionQuery(null);
    setOpenPopup(null);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (ta) {
        const pos = before.length + insertion.length;
        ta.focus();
        ta.setSelectionRange(pos, pos);
      }
    });
  };

  const applySlashCommand = (cmdName: string) => {
    const clean = cmdName.startsWith('/') ? cmdName : `/${cmdName}`;
    updateText(`${clean} `);
    setOpenPopup(null);
    if (phone) textareaRef.current?.focus({ preventScroll: true });
    else requestAnimationFrame(() => textareaRef.current?.focus());
  };

  // Attachment validation & upload
  const handleAddFiles = useCallback(
    async (files: FileList | File[]) => {
      const arr = Array.from(files);
      if (arr.length === 0 || !draftTarget) return;
      // The files go to the chat they were added in, even if another chat is open by the time
      // the upload is done (SINK-69).
      const target = draftTarget;
      const key = draftTargetKey(target);
      setRefusedFor(key, null);

      if (activeCaps && activeCaps.supportsAttachments === false) {
        setRefusedFor(key, `${harnessDisplayName} does not support attachments.`);
        return;
      }

      for (const file of arr) {
        const isImg = file.type.startsWith('image/');
        if (
          isImg &&
          activeCaps?.supportedAttachmentTypes &&
          activeCaps.supportedAttachmentTypes.length > 0 &&
          !activeCaps.supportedAttachmentTypes.includes('image')
        ) {
          setRefusedFor(key, `${harnessDisplayName} does not support image attachments.`);
          continue;
        }
        try {
          const uploaded = await onUploadAttachment(file);
          const refusal = attachmentRefusal({
            harnessId: activeHarnessId,
            harnessName: harnessDisplayName,
            attachment: uploaded,
          });
          if (refusal) {
            setRefusedFor(key, refusal);
            continue;
          }
          onDraftChange(target, (prev) => addAttachmentsToDraft(prev, [uploaded]));
        } catch (err) {
          setRefusedFor(key, err instanceof Error ? err.message : `Failed to attach ${file.name}`);
        }
      }
    },
    [
      activeCaps,
      activeHarnessId,
      draftTarget,
      harnessDisplayName,
      onDraftChange,
      onUploadAttachment,
      setRefusedFor,
    ],
  );

  const handleRemoveAttachment = (id: string) => {
    if (!draftTarget) return;
    onDraftChange(draftTarget, (prev) => ({
      ...prev,
      attachments: prev.attachments.filter((a) => a.id !== id),
      updatedAt: new Date().toISOString(),
    }));
  };

  // Paste handling: images -> upload; long text (>10 lines or >500 chars) -> collapsed Pasted text card
  const handlePaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    if (inputDisabled) return;
    const files = Array.from(e.clipboardData.files ?? []);
    if (files.length > 0) {
      e.preventDefault();
      await handleAddFiles(files);
      return;
    }

    const pastedText = e.clipboardData.getData('text/plain');
    if (!pastedText) return;
    if (pasteBecomesCard(pastedText) && draftTarget) {
      e.preventDefault();
      const target = draftTarget;
      setRefusedMsg(null);
      try {
        const uploaded = await onUploadPastedText(pastedText);
        onDraftChange(target, (prev) => addAttachmentsToDraft(prev, [uploaded]));
      } catch {
        // The card couldn't be made: the pasted text itself goes into the message instead.
        onDraftChange(target, (prev) => ({
          ...prev,
          text: prev.text ? `${prev.text}\n${pastedText}` : pastedText,
          updatedAt: new Date().toISOString(),
        }));
      }
    }
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDraggingOver(false);
    if (inputDisabled) return;
    // File dragged from File Explorer adds @relativePath reference(s) (FILE-EXPLORER.md line 46)
    const sinkFileRaw = e.dataTransfer.getData('application/x-sink-file');
    if (sinkFileRaw) {
      let paths: string[];
      try {
        const parsed = JSON.parse(sinkFileRaw);
        paths = Array.isArray(parsed)
          ? parsed.filter((p): p is string => typeof p === 'string' && p.length > 0)
          : [sinkFileRaw];
      } catch {
        paths = [sinkFileRaw];
      }
      if (paths.length > 0 && draftTarget) {
        const refs = paths.map((p) => `@${p}`).join(' ');
        onDraftChange(draftTarget, (prev) => ({
          ...prev,
          text: prev.text
            ? `${prev.text}${prev.text.endsWith(' ') || prev.text.endsWith('\n') ? '' : ' '}${refs} `
            : `${refs} `,
          updatedAt: new Date().toISOString(),
        }));
        textareaRef.current?.focus();
      }
      return;
    }
    if (e.dataTransfer.files?.length) {
      await handleAddFiles(e.dataTransfer.files);
    }
  };

  const hasContent = draft.text.trim().length > 0 || draft.attachments.length > 0;
  const canSubmit = !sending && ((!inputDisabled && !sendWait && hasContent) || phoneSendPending);
  const isStopAction = (isWorking || agentsWork) && !hasContent && !phoneSendPending;
  const phoneSendLabel = phone && (sending ? 'Sending' : phoneSendPending ? 'Retry send' : null);

  const handlePrimaryAction = async () => {
    if (isStopAction) {
      await onInterrupt();
      return;
    }
    if (!canSubmit || !draftTarget) return;
    if (mustChooseModel) {
      setOpenPopup('models');
      return;
    }

    // SINK-71: Preserve user text verbatim; trim ONLY to check emptiness (in hasContent).
    const target = draftTarget;
    const key = draftTargetKey(target);
    const textToSend = draft.text;
    const attachToSend = [...draft.attachments];
    setSendingKeys((prev) => new Set(prev).add(key));
    setOpenPopup(null);
    setRefusedFor(key, null);
    try {
      if (textToSend.trim()) {
        setLocalHistoryByKey((prev) => ({
          ...prev,
          [key]: [...(prev[key] ?? []).slice(-49), textToSend],
        }));
      }
      setHistoryIndex(-1);
      // The draft empties while the message is on its way, and comes back if sending fails.
      await (edit.editing ? edit.send : onSend)({
        target,
        text: textToSend,
        attachments: attachToSend,
        model: currentModelId || undefined,
        effort: sentEffort(effortLevels, currentEffortId, savedEffort),
        permissionModes:
          Object.keys(activePermissionModes).length > 0 ? activePermissionModes : undefined,
        queue: queues,
      });
    } catch (err) {
      setRefusedFor(key, err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSendingKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  // Keyboard handling inside textarea (pickers, Enter-to-send, list auto-continuation, ↑/↓ history)
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Active @mention or /slash list keyboard navigation
    if (openPopup === 'mention' && fileHits.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPickerIndex((i) => (i + 1) % fileHits.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPickerIndex((i) => (i - 1 + fileHits.length) % fileHits.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyMention(fileHits[pickerIndex] ?? fileHits[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpenPopup(null);
        return;
      }
    }

    if (openPopup === 'slash' && slashCommands.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setPickerIndex((i) => (i + 1) % slashCommands.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setPickerIndex((i) => (i - 1 + slashCommands.length) % slashCommands.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = slashCommands[pickerIndex] ?? slashCommands[0];
        if (chosen) applySlashCommand(chosen.name);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpenPopup(null);
        return;
      }
    }

    // ↑ / ↓ prompt history when empty or actively browsing history
    if (
      (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
      !e.shiftKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      promptHistory.length > 0
    ) {
      const isBrowsing = historyIndex >= 0;
      const isEmpty = draft.text.length === 0;
      if (e.key === 'ArrowUp' && (isEmpty || isBrowsing)) {
        e.preventDefault();
        if (!isBrowsing) savedDraftBeforeHistoryRef.current = draft.text;
        const nextIdx = isBrowsing ? Math.max(0, historyIndex - 1) : promptHistory.length - 1;
        setHistoryIndex(nextIdx);
        updateText(promptHistory[nextIdx]);
        return;
      }
      if (e.key === 'ArrowDown' && isBrowsing) {
        e.preventDefault();
        if (historyIndex >= promptHistory.length - 1) {
          setHistoryIndex(-1);
          updateText(savedDraftBeforeHistoryRef.current);
        } else {
          const nextIdx = historyIndex + 1;
          setHistoryIndex(nextIdx);
          updateText(promptHistory[nextIdx]);
        }
        return;
      }
    }

    // Enter handling
    if (e.key === 'Enter') {
      if (isSendKey(e, settings.chat.enterBehavior)) {
        e.preventDefault();
        if (canSubmit) void handlePrimaryAction();
        return;
      }

      // Markdown list auto-continuation on newline
      const ta = e.currentTarget;
      const selStart = ta.selectionStart ?? draft.text.length;
      const selEnd = ta.selectionEnd ?? draft.text.length;
      if (selStart === selEnd) {
        const lineStart = draft.text.lastIndexOf('\n', selStart - 1) + 1;
        const currentLine = draft.text.slice(lineStart, selStart);
        const bulletMatch = currentLine.match(/^(\s*)([-*+])\s+(.*)$/);
        const numMatch = currentLine.match(/^(\s*)(\d+)\.\s+(.*)$/);

        if (bulletMatch) {
          e.preventDefault();
          const [, indent, marker, body] = bulletMatch;
          if (body.trim() === '') {
            // Empty list item -> remove marker
            const nextText = draft.text.slice(0, lineStart) + draft.text.slice(selStart);
            updateText(nextText);
            requestAnimationFrame(() => ta.setSelectionRange(lineStart, lineStart));
          } else {
            const insert = `\n${indent}${marker} `;
            const nextText = draft.text.slice(0, selStart) + insert + draft.text.slice(selEnd);
            updateText(nextText);
            const pos = selStart + insert.length;
            requestAnimationFrame(() => ta.setSelectionRange(pos, pos));
          }
          return;
        }

        if (numMatch) {
          e.preventDefault();
          const [, indent, numStr, body] = numMatch;
          if (body.trim() === '') {
            const nextText = draft.text.slice(0, lineStart) + draft.text.slice(selStart);
            updateText(nextText);
            requestAnimationFrame(() => ta.setSelectionRange(lineStart, lineStart));
          } else {
            const nextNum = parseInt(numStr, 10) + 1;
            const insert = `\n${indent}${nextNum}. `;
            const nextText = draft.text.slice(0, selStart) + insert + draft.text.slice(selEnd);
            updateText(nextText);
            const pos = selStart + insert.length;
            requestAnimationFrame(() => ta.setSelectionRange(pos, pos));
          }
          return;
        }
      }
    }
  };

  // Preference updates (either persisted on active session OR kept locally in Blank Chat). A change the harness refuses
  // is said in the Composer and the shown choice stays (SINK-18); unsaid, a refused model switch looked stuck.
  const sayIfRefused = (change: Promise<unknown>, key = targetKey) =>
    change.then(undefined, (err: unknown) =>
      setRefusedFor(
        key,
        err instanceof Error && err.message ? err.message : 'The change was refused',
      ),
    );

  const selectModel = async (modelId: string) => {
    if (session) await sayIfRefused(onUpdateSessionPrefs({ model: modelId }));
    else setBlankModel(modelId);
    setOpenPopup('model');
  };

  const selectEffort = async (stopIdx: number) => {
    const opt = effortLevels[stopIdx];
    if (!opt) return;
    if (session) await sayIfRefused(onUpdateSessionPrefs({ effort: opt.id }));
    else setBlankEffort(opt.id);
  };

  const selectPermissionMode = async (groupId: string, optionId: string) => {
    const nextModes: Record<string, string> = {
      ...activePermissionModes,
      [groupId]: optionId,
    };
    if (!session) return setBlankPermissionModes(nextModes);
    await sayIfRefused(
      onUpdatePermissionModes
        ? onUpdatePermissionModes(nextModes)
        : sink
          ? sink.updateSession(session.id, { permissionModes: nextModes })
          : onUpdateSessionPrefs({ extraControls: nextModes }),
    );
  };

  // Queue inline editing handlers
  const beginQueueEdit = (item: QueuedMessage) => {
    setQueueEdit({ sessionId: item.sessionId, itemId: item.id, text: item.text });
  };

  const commitQueueEdit = async () => {
    if (!queueEdit) return;
    const { sessionId, itemId, text } = queueEdit;
    const item = sink?.sessions
      .find((s) => s.id === sessionId)
      ?.queuedMessages.find((q) => q.id === itemId);
    setQueueEdit(null);
    if (item && item.text === text) return;
    // SINK-71: Preserve whitespace verbatim; trim only to check emptiness.
    if (text.trim().length === 0 && (!item || item.attachments.length === 0)) return;
    try {
      await onQueueEdit(sessionId, itemId, text);
    } catch (err) {
      // For example, the message was sent while it was being edited: the edit isn't lost.
      onDraftChange({ kind: 'session', id: sessionId }, (prev) =>
        prependToDraft(prev, { text, attachments: [], updatedAt: '' }),
      );
      setRefusedFor(
        `session:${sessionId}`,
        `${err instanceof Error ? err.message : 'The queued message could not be changed'}. Your edit is in the composer.`,
      );
    }
  };

  const runQueueAction = async (sessionId: string, action: () => Promise<void>) => {
    try {
      await action();
    } catch (err) {
      setRefusedFor(
        `session:${sessionId}`,
        err instanceof Error ? err.message : 'The queued message could not be changed',
      );
    }
  };

  const notNow = disabledReason ?? sendWait;
  const placeholderText = notNow
    ? notNow
    : isWorking
      ? 'Type to queue…'
      : `Message ${harnessDisplayName}…`;
  // An empty box is as tall as its placeholder: measure again when the placeholder changes.
  useLayoutEffect(fitTextarea, [placeholderText, fitTextarea]);

  // The provider shows next to the model before the first send (the same name can come from two providers).
  const modelProvider = phone ? null : modelProviderLabel(currentModelId, settings.providers ?? []);
  const modelPillLabel =
    (currentModelObj?.label ||
      modelDisplayName(currentModelId) ||
      (mustChooseModel ? 'Choose a model' : 'Default model')) +
    (modelProvider ? ` · ${modelProvider}` : '');
  const modelPillEffort = phone
    ? currentEffortLabel === 'Medium'
      ? 'Med'
      : currentEffortLabel.slice(0, 5)
    : currentEffortLabel;
  const modelPickerDisabled = modelOptions.length === 0 && effortLevels.length === 0;
  // Without levels, and nothing to say about them, the first step would hold only the model's name: skip it.
  const modelStepIsEmpty =
    modelOptions.length > 0 && effortLevels.length === 0 && !currentModelObj?.effortPendingReason;

  const permissionToolbarIcon: SinkIconName = primaryPermissionOption
    ? resolvePermissionIcon(primaryPermissionOption.icon, primaryPermissionOption.isAutoLike)
    : 'hand';

  const permissionToolbarLabel = useMemo(() => {
    if (permissionModeGroups.length === 0) {
      return 'Permission mode';
    }
    const parts = permissionModeGroups
      .map((group, idx) => {
        const selId = activePermissionModes[group.id] ?? group.defaultValue;
        const opt = group.options.find((o) => o.id === selId) ?? group.options[0];
        if (!opt) return null;
        const prefix = group.label || (idx === 0 ? 'Permission mode' : group.id);
        return `${prefix}: ${opt.label}`;
      })
      .filter((p): p is string => Boolean(p));
    return parts.length > 0 ? parts.join(' · ') : 'Permission mode';
  }, [permissionModeGroups, activePermissionModes]);

  const rateLimitClock = resetTime(queueWaitTime);
  const queueTitle = rateLimitClock
    ? session?.limitHold?.guessed
      ? `Queued · tries again ${rateLimitClock}`
      : `Queued · sends when the limit resets ${rateLimitClock}`
    : `Queued · ${queue.length}`;

  // Composer Box (identical whether bare or inside harness-tint frame)
  const composerBox = (
    <div
      className={phone ? 'sink-phone-message-box' : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        if (!inputDisabled) setDraggingOver(true);
      }}
      onDragLeave={() => setDraggingOver(false)}
      onDrop={(e) => void handleDrop(e)}
      style={{
        display: phone ? 'var(--phone-box-display, flex)' : 'flex',
        flexDirection: 'column',
        gap: phone ? 'var(--phone-box-gap, 10px)' : 10,
        boxSizing: 'border-box',
        padding: phone ? 'var(--phone-box-padding)' : '12px 10px 10px 20px',
        background: 'var(--surface-3)',
        borderRadius: 'var(--radius-26)',
        flexShrink: 0,
        boxShadow: draggingOver ? 'inset 0 0 0 2px var(--outline-focus)' : undefined,
      }}
    >
      {/* Hidden native file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          if (e.target.files) void handleAddFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Attachments strip */}
      {draft.attachments.length > 0 ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {draft.attachments.map((att) => {
            const isHovered = hoveredAttachId === att.id;
            if (att.kind === 'image') {
              return (
                <div
                  key={att.id}
                  onMouseEnter={() => setHoveredAttachId(att.id)}
                  onMouseLeave={() => setHoveredAttachId((cur) => (cur === att.id ? null : cur))}
                  style={{
                    position: 'relative',
                    width: 56,
                    height: 56,
                    flexShrink: 0,
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const photos = draft.attachments.filter((a) => a.kind === 'image');
                      openPictures(photos, photos.indexOf(att));
                    }}
                    title={att.name}
                    style={{
                      border: 'none',
                      padding: 0,
                      margin: 0,
                      width: 56,
                      height: 56,
                      borderRadius: 'var(--radius-12)',
                      overflow: 'hidden',
                      background: 'var(--surface-4)',
                      display: 'block',
                    }}
                  >
                    {att.url ? (
                      <img
                        src={att.url}
                        alt={att.name}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          display: 'block',
                        }}
                      />
                    ) : (
                      <span
                        style={{
                          width: '100%',
                          height: '100%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <SinkIcon icon="file" size={24} color="var(--text-2)" />
                      </span>
                    )}
                  </button>
                  {isHovered ? (
                    <button
                      type="button"
                      aria-label={`Remove ${att.name}`}
                      onClick={() => handleRemoveAttachment(att.id)}
                      style={{
                        border: 'none',
                        padding: 0,
                        position: 'absolute',
                        top: -6,
                        right: -6,
                        width: 20,
                        height: 20,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 'var(--radius-pill)',
                        background: 'var(--surface-0)',
                      }}
                    >
                      <SinkIcon icon="x" size={10} color="var(--text-1)" />
                    </button>
                  ) : null}
                </div>
              );
            }

            const isPaste = att.kind === 'pasted_text';
            const metaLine = isPaste ? `${att.lineCount ?? 1} lines` : formatBytes(att.sizeBytes);

            return (
              <div
                key={att.id}
                onMouseEnter={() => setHoveredAttachId(att.id)}
                onMouseLeave={() => setHoveredAttachId((cur) => (cur === att.id ? null : cur))}
                style={{
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  height: 56,
                  maxWidth: 220,
                  boxSizing: 'border-box',
                  padding: '0 14px 0 12px',
                  borderRadius: 'var(--radius-12)',
                  background: 'var(--surface-4)',
                  flexShrink: 0,
                }}
              >
                <SinkIcon icon={isPaste ? 'copy' : 'file'} size={28} color="var(--text-2)" />
                <span
                  style={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1.3 }}
                >
                  <span
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: 'var(--text-1)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {att.name}
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
                    {metaLine}
                  </span>
                </span>
                {isHovered ? (
                  <button
                    type="button"
                    aria-label={`Remove ${att.name}`}
                    onClick={() => handleRemoveAttachment(att.id)}
                    style={{
                      border: 'none',
                      padding: 0,
                      position: 'absolute',
                      top: -6,
                      right: -6,
                      width: 20,
                      height: 20,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 'var(--radius-pill)',
                      background: 'var(--surface-0)',
                    }}
                  >
                    <SinkIcon icon="x" size={10} color="var(--text-1)" />
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {edit.note}

      {/* Refused attachment / send error inline notice */}
      {refusedMsg ? (
        <span style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.4, color: 'var(--failed)' }}>
          {refusedMsg}
        </span>
      ) : null}

      {/* Closing the page now would lose this draft */}
      {unsavedWhy ? (
        <span style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.4, color: 'var(--warning)' }}>
          This draft is not saved yet: {unsavedWhy} Sink tries again. Keep this page open.
        </span>
      ) : null}

      {/* A permission change that waits: with the other warnings, above the text */}
      {permissionWaits ? (
        <span
          role="status"
          style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.4, color: 'var(--warning)' }}
        >
          Permission change not applied until next turn. Press Stop to end this one now.
        </span>
      ) : null}

      {/* Message Textarea */}
      <textarea
        ref={textareaRef}
        data-sink-composer-input="true"
        rows={1}
        value={draft.text}
        disabled={inputDisabled}
        placeholder={placeholderText}
        aria-label={placeholderText}
        onChange={(e) =>
          handleTextChange(e.target.value, e.target.selectionStart ?? e.target.value.length)
        }
        onKeyDown={handleKeyDown}
        onPaste={(e) => void handlePaste(e)}
        style={{
          border: 'none',
          outline: 'none',
          background: 'transparent',
          resize: 'none',
          width: '100%',
          minHeight: phone ? 'var(--phone-box-text-min-height)' : 26,
          maxHeight: phone ? 'var(--phone-input-max-height)' : 200,
          padding: '2px 8px 0 0',
          margin: 0,
          fontFamily: 'var(--font-sans)',
          fontSize: 'var(--phone-input-size, 14px)',
          lineHeight: 1.5,
          color: inputDisabled ? 'var(--text-4)' : 'var(--text-1)',
          overflowY: 'auto',
        }}
      />

      <div
        className={phone ? 'sink-phone-composer-actions' : undefined}
        style={{
          display: 'flex',
          alignItems: 'center',
          // As tall as Send, so Send's gap below equals its gap to the right and it follows the box's corner (16 + 10
          // = 26). The buttons on the left can be clicked 2 px above and below that.
          height: phone ? undefined : 'var(--height-field)',
          marginLeft: phone ? undefined : -10,
          opacity: isReadOnly ? 'var(--opacity-dim)' : undefined,
        }}
      >
        {/* Left: Add attachment (+), Approval mode (hand/bolt), Context fullness ring */}
        <SinkIconButton
          icon="plus"
          size="C"
          iconSize={phone ? 22 : undefined}
          surface="composer"
          label="Add attachment"
          disabled={inputDisabled || activeCaps?.supportsAttachments === false}
          onClick={() => fileInputRef.current?.click()}
        />

        <SinkIconButton
          icon={permissionToolbarIcon}
          size="C"
          iconSize={phone ? 22 : undefined}
          surface="composer"
          active={openPopup === 'mode'}
          disabled={inputDisabled || noHarness}
          label={noHarness ? NO_HARNESS : permissionToolbarLabel}
          title={noHarness ? NO_HARNESS : permissionToolbarLabel}
          onClick={() => setOpenPopup((cur) => (cur === 'mode' ? null : 'mode'))}
        />

        {showContextRing ? (
          <SinkIconButton
            icon="ring"
            size="C"
            surface="composer"
            active={openPopup === 'context'}
            pct={contextPct}
            iconSize={phone ? 23 : 21}
            label={`Context: ${contextPct}% used`}
            onClick={() => setOpenPopup((cur) => (cur === 'context' ? null : 'context'))}
          />
        ) : null}

        <span style={{ flex: 1, minWidth: 8 }} />

        {/* Right: Blank Chat Harness Switcher + Model & Effort Pill + Send/Stop/Queue Button */}
        <span
          style={{ display: 'flex', alignItems: 'center', gap: 6, flex: '0 1 auto', minWidth: 0 }}
        >
          <SinkPill
            kind="picker"
            label={modelPillLabel}
            second={effortLevels.length ? modelPillEffort : undefined}
            open={openPopup === 'model' || openPopup === 'models'}
            disabled={inputDisabled || modelPickerDisabled}
            fit
            limit={220}
            height={phone ? 36 : 30}
            ariaLabel={phone ? 'Model and effort' : undefined}
            style={
              phone ? { maxWidth: 'calc(var(--width-attachment) - var(--space-28))' } : undefined
            }
            title={
              modelPickerDisabled
                ? (disabledReason ?? `${harnessDisplayName} has not reported selectable models yet`)
                : `${modelPillLabel}${effortLevels.length > 0 ? ` · ${currentEffortLabel}` : ''}`
            }
            onClick={() =>
              setOpenPopup((cur) =>
                cur === 'model' || cur === 'models' ? null : modelStepIsEmpty ? 'models' : 'model',
              )
            }
          />
        </span>

        <span style={{ display: 'flex', marginLeft: phone ? 'var(--space-6)' : 12 }}>
          <SinkIconButton
            icon={
              phoneSendPending && !sending
                ? 'retry'
                : isStopAction
                  ? 'stop'
                  : queues
                    ? 'queue'
                    : 'arrowUp'
            }
            size={phone ? 'RL' : 'RC'}
            fill={harnessHex}
            label={phoneSendLabel || (isStopAction ? 'Stop' : queues ? 'Queue' : 'Send')}
            title={
              phoneSendLabel ||
              notNow ||
              (isStopAction ? 'Stop active turn' : queues ? 'Queue message' : 'Send message')
            }
            disabled={isStopAction ? false : !canSubmit}
            onClick={() => void handlePrimaryAction()}
          />
        </span>
      </div>
    </div>
  );

  /* --------------------------------------------------------------------------
   * Docked Content Slot (strictly 1 active inside harness-tint frame)
   * -------------------------------------------------------------------------- */
  let dockedContent: ReactNode = null;

  if (activeDock === 'mode') {
    dockedContent = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 8px 0' }}>
        {permissionModeGroups.length === 0 ? (
          <span
            style={{
              textAlign: 'center',
              fontSize: 13,
              color: 'var(--text-3)',
              padding: '6px 8px',
            }}
          >
            No permission modes reported for this harness yet.
          </span>
        ) : (
          permissionModeGroups.map((group, groupIdx) => {
            const selectedId = activePermissionModes[group.id] ?? group.defaultValue;
            const selectedOpt = group.options.find((o) => o.id === selectedId) ?? group.options[0];
            const isPrimary = groupIdx === 0;

            return (
              <div
                key={group.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  marginTop: isPrimary ? 0 : 8,
                }}
              >
                {isPrimary ? (
                  <span style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-3)' }}>
                    {selectedOpt?.description || selectedOpt?.label || group.label || ''}
                  </span>
                ) : (
                  <>
                    {group.label ? (
                      <span
                        style={{
                          textAlign: 'center',
                          fontSize: 12,
                          fontWeight: 600,
                          color: 'var(--text-3)',
                        }}
                      >
                        {group.label}
                      </span>
                    ) : null}
                    {selectedOpt?.description ? (
                      <span
                        style={{
                          textAlign: 'center',
                          fontSize: 12,
                          color: 'var(--text-3)',
                          marginTop: -4,
                        }}
                      >
                        {selectedOpt.description}
                      </span>
                    ) : null}
                  </>
                )}

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                    gap: 12,
                  }}
                >
                  {group.options.map((opt) => {
                    const isUnavailable = Boolean(opt.unavailable);
                    const isActive = !isUnavailable && opt.id === selectedId;
                    const iconName = opt.icon
                      ? resolvePermissionIcon(opt.icon, opt.isAutoLike)
                      : undefined;
                    return (
                      <SinkButton
                        key={opt.id}
                        kind={isActive ? 'main' : 'tinted'}
                        size="B"
                        minSize={phone ? 'B' : undefined}
                        icon={iconName}
                        label={opt.label}
                        title={
                          isUnavailable
                            ? opt.unavailableReason || opt.description || 'Unavailable'
                            : opt.description
                        }
                        disabled={isUnavailable}
                        full
                        onClick={() => {
                          if (!isUnavailable) {
                            void selectPermissionMode(group.id, opt.id);
                          }
                        }}
                      />
                    );
                  })}
                </div>
                {group.options.some((o) => o.unavailable) ? (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                      padding: '2px 4px 0',
                    }}
                  >
                    {group.options
                      .filter((o) => o.unavailable)
                      .map((o) => (
                        <span
                          key={o.id}
                          style={{
                            textAlign: 'center',
                            fontSize: 11,
                            color: 'var(--text-3)',
                          }}
                        >
                          {o.label}: {o.unavailableReason || o.description || 'Unavailable'}
                        </span>
                      ))}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    );
  } else if (activeDock === 'model' || activeDock === 'models') {
    const modelDropdown = (
      <SinkPill
        kind="dropdown"
        opens="up"
        height={phone ? 44 : 34}
        width="100%"
        label={modelPillLabel}
        open={activeDock === 'models'}
        disabled={modelOptions.length === 0}
        onClick={() => setOpenPopup((cur) => (cur === 'models' ? 'model' : 'models'))}
      />
    );

    dockedContent = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '8px 8px 0' }}>
        {phone && activeDock === 'models' && (
          <PhoneModelListHeader
            backTo={modelStepIsEmpty ? 'message box' : 'model and effort'}
            onBack={() => setOpenPopup(modelStepIsEmpty ? null : 'model')}
          />
        )}
        {/* Upward-opening Model List */}
        {activeDock === 'models' ? (
          <ComposerModelList
            models={modelOptions}
            chosen={currentModelId}
            phone={phone}
            onPick={(id) => void selectModel(id)}
          />
        ) : null}

        {!phone || activeDock !== 'models' ? (
          <div
            style={{
              display: phone ? 'flex' : 'grid',
              flexDirection: phone ? 'column' : undefined,
              gridTemplateColumns:
                effortLevels.length > 0 ? 'minmax(0, 2fr) minmax(0, 3fr)' : 'minmax(0, 1fr)',
              gap: phone ? 16 : 10,
              alignItems: phone ? 'stretch' : 'center',
            }}
          >
            {!phone ? modelDropdown : null}

            {effortLevels.length > 0 ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: phone ? 'column' : undefined,
                  alignItems: phone ? 'stretch' : 'center',
                  gap: 10,
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    width: phone ? undefined : 58,
                    flexShrink: 0,
                    textAlign: 'center',
                    fontSize: phone ? 16 : 14,
                    fontWeight: 700,
                    color: 'var(--harness)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {currentEffortLabel}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <SinkSlider
                    size={phone ? 'L' : 'S'}
                    track={phone ? 'phone' : 'tint'}
                    width="100%"
                    value={currentEffortIdx}
                    stops={effortLevels.length}
                    stopLabels={effortLevels.map((e) => e.label)}
                    harness={harnessHex}
                    label="Effort"
                    onChange={(idx) => void selectEffort(idx)}
                  />
                </div>
              </div>
            ) : currentModelObj?.effortPendingReason ? (
              <EffortPendingNote harness={activeHarnessId} model={currentModelObj} phone={phone} />
            ) : null}
            {phone ? modelDropdown : null}
          </div>
        ) : null}
      </div>
    );
  } else if (activeDock === 'context' && contextUsage) {
    const details: string[] = [];
    if (contextUsage.inputTokens !== undefined) {
      details.push(`In ${formatTokenCount(contextUsage.inputTokens)}`);
    }
    if (contextUsage.outputTokens !== undefined) {
      details.push(`Out ${formatTokenCount(contextUsage.outputTokens)}`);
    }
    if (contextUsage.cachedTokens !== undefined && contextUsage.cachedTokens > 0) {
      details.push(`Cached ${formatTokenCount(contextUsage.cachedTokens)}`);
    }
    if (contextUsage.reasoningTokens !== undefined && contextUsage.reasoningTokens > 0) {
      details.push(`Reasoning ${formatTokenCount(contextUsage.reasoningTokens)}`);
    }

    dockedContent = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 8px 0' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '0 8px' }}>
          <span style={{ fontWeight: 600, fontSize: 14 }}>{contextPct}% used</span>
          <span style={{ flex: 1 }} />
          <span style={{ fontSize: 13, color: 'var(--text-3)' }}>
            {formatTokenCount(contextUsage.usedTokens)} of{' '}
            {formatTokenCount(contextUsage.maxTokens)} tokens
          </span>
        </div>
        <div style={{ padding: '0 8px' }}>
          <SinkProgress
            pct={contextPct}
            size="M"
            track="tint"
            width="100%"
            ariaLabel="Context fullness"
          />
        </div>
        {details.length > 0 ? (
          <span style={{ padding: '0 8px', fontSize: 12, color: 'var(--text-3)' }}>
            {details.join(' · ')}
          </span>
        ) : null}
      </div>
    );
  } else if (activeDock === 'mention') {
    dockedContent = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 8px 0' }}>
        <span style={{ padding: '0 8px', fontSize: 12, fontWeight: 600, color: 'var(--text-3)' }}>
          Files{fileSearchLoading ? ' · searching…' : ''}
        </span>
        <SoftBox
          className={phone ? 'sink-phone-dock-list' : undefined}
          gap={2}
          padding="6px 0"
          box={{
            background: 'var(--on-tint-fill)',
            borderRadius: 'var(--radius-20)',
            maxHeight: phone ? undefined : 240,
          }}
        >
          {fileHits.length === 0 ? (
            <span style={{ padding: '10px 16px', fontSize: 13, color: 'var(--text-3)' }}>
              {fileSearchLoading ? 'Searching project folder…' : 'No matching files'}
            </span>
          ) : (
            fileHits.map((hit, idx) => (
              <div
                key={hit.path}
                data-sink-picked={idx === pickerIndex ? 'true' : undefined}
                style={{ display: 'grid', padding: '0 6px' }}
              >
                <SinkPopupItem
                  surface="tint"
                  role="option"
                  wrap={phone}
                  icon={hit.isDir ? 'folder' : 'file'}
                  label={hit.name}
                  second={hit.dir || '.'}
                  card={!phone && idx === pickerIndex}
                  onClick={() => applyMention(hit)}
                />
              </div>
            ))
          )}
        </SoftBox>
      </div>
    );
  } else if (activeDock === 'slash') {
    dockedContent = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 8px 0' }}>
        <span style={{ padding: '0 8px', fontSize: 12, fontWeight: 600, color: 'var(--text-3)' }}>
          Commands
        </span>
        <SoftBox
          className={phone ? 'sink-phone-dock-list' : undefined}
          gap={2}
          padding="6px 0"
          box={{
            background: 'var(--on-tint-fill)',
            borderRadius: 'var(--radius-20)',
            maxHeight: phone ? undefined : 240,
          }}
        >
          {slashCommands.length === 0 ? (
            <span style={{ padding: '10px 16px', fontSize: 13, color: 'var(--text-3)' }}>
              No matching commands
            </span>
          ) : (
            slashCommands.map((cmd, idx) => (
              <div
                key={cmd.name}
                data-sink-picked={idx === pickerIndex ? 'true' : undefined}
                style={{ display: 'grid', padding: '0 6px' }}
              >
                <SinkPopupItem
                  surface="tint"
                  role="option"
                  wrap={phone}
                  label={cmd.name.startsWith('/') ? cmd.name : `/${cmd.name}`}
                  second={phone ? undefined : cmd.description}
                  card={!phone && idx === pickerIndex}
                  onClick={() => applySlashCommand(cmd.name)}
                />
              </div>
            ))
          )}
        </SoftBox>
      </div>
    );
  } else if (activeDock === 'approval' && sessionPendingApproval) {
    dockedContent = (
      <SinkApprovalCard
        place="docked"
        buttonMinSize={phone ? 'B' : undefined}
        approval={sessionPendingApproval}
        harness={activeHarness}
        harnessColor={harnessHex}
        projectName={project?.name}
        sessionName={session?.customLabel || session?.title}
        isKeyboardTarget={keyboardApprovalId === sessionPendingApproval.id}
        onResolve={onResolveApproval}
      />
    );
  } else if (activeDock === 'queue' && queue.length > 0) {
    // Steering while nothing is running simply sends the message now.
    const canSteer = Boolean(activeCaps?.supportsSteer) || !isWorking;
    dockedContent = (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 8px 0' }}>
        <span style={{ padding: '0 8px', fontSize: 12, fontWeight: 600, color: 'var(--text-3)' }}>
          {queueTitle}
        </span>
        {queue.map((q) => {
          const isEditing = queueEdit?.itemId === q.id;
          return (
            <div
              key={q.id}
              style={{
                minHeight: 58,
                boxSizing: 'border-box',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '8px 10px 8px 16px',
                borderRadius: 'var(--radius-queued)',
                background: 'var(--on-tint-fill)',
              }}
            >
              {isEditing ? (
                <QueueEditField
                  text={queueEdit.text}
                  enterBehavior={settings.chat.enterBehavior}
                  onChange={(text) => setQueueEdit((prev) => (prev ? { ...prev, text } : prev))}
                  onSave={() => void commitQueueEdit()}
                  onCancel={() => setQueueEdit(null)}
                />
              ) : (
                <button
                  type="button"
                  title="Click to edit queued message"
                  onClick={() => beginQueueEdit(q)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    padding: 0,
                    margin: 0,
                    flex: 1,
                    minWidth: 0,
                    textAlign: 'left',
                    color: 'var(--text-1)',
                    fontSize: 14,
                    lineHeight: 1.4,
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {q.text}
                </button>
              )}

              <SinkIconButton
                icon="x"
                size="M"
                minSize={phone ? 'B' : undefined}
                tone="quiet"
                label="Remove from queue"
                onClick={() =>
                  void runQueueAction(q.sessionId, () => onQueueRemove(q.sessionId, q.id))
                }
              />

              {canSteer ? (
                <SinkIconButton
                  icon="steer"
                  size="R"
                  minSize={phone ? 'B' : undefined}
                  fill="var(--accent)"
                  label="Steer agent with this message"
                  onClick={() =>
                    void runQueueAction(q.sessionId, () => onSteerQueued(q.sessionId, q.id))
                  }
                />
              ) : null}
            </div>
          );
        })}
      </div>
    );
  }

  const isDocked = activeDock !== null && dockedContent !== null;

  // The window's background is outside this box, so it gets the frame's color by name (see global.css).
  const frameTint = phone && isDocked ? computeHarnessPalette(harnessHex, theme).tint : null;
  useLayoutEffect(() => {
    if (!frameTint) return;
    const root = document.documentElement;
    root.style.setProperty('--phone-behind-keyboard', frameTint);
    return () => {
      root.style.removeProperty('--phone-behind-keyboard');
    };
  }, [frameTint]);

  const composerBody = (
    <div
      ref={rootRef}
      style={{
        ...scopedVars,
        width: '100%',
        maxWidth: detached ? undefined : 'var(--width-transcript, 850px)',
        margin: detached ? 0 : '0 auto',
        boxSizing: 'border-box',
        fontFamily: 'var(--font-sans)',
        color: 'var(--text-1)',
        fontSize: 14,
        lineHeight: 1.5,
        ...(phone ? {} : { display: 'flex', flexDirection: 'column', minHeight: 0 }),
      }}
    >
      {/* Always the same wrapper, so the text box never remounts (and keeps focus) when a dock opens. */}
      <div
        className={phone ? 'sink-phone-message-box-dock' : undefined}
        data-sink-composer-dock={isDocked ? 'open' : undefined}
        style={
          isDocked && !phone
            ? {
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
                gap: 20,
                padding: 8,
                borderRadius: 'var(--radius-frame)',
                background: 'var(--harness-tint)',
                margin: detached ? 0 : '0 -8px -8px',
              }
            : undefined
        }
      >
        {isDocked && phone ? (
          <div className="sink-phone-dock-frame" data-phone-popup={openPopup ? 'true' : undefined}>
            <div
              className="sink-phone-dock-content"
              data-phone-dock={activeDock}
              ref={phoneDockRef}
              onMouseDown={
                openPopup === 'slash' || openPopup === 'mention'
                  ? (event) => event.preventDefault()
                  : undefined
              }
            >
              {dockedContent}
            </div>
          </div>
        ) : isDocked ? (
          dockedContent
        ) : null}
        {composerBox}
      </div>

      {/* An attached picture, large */}
      {picturePreview}
    </div>
  );

  if (detached) {
    return (
      <section
        aria-label="Composer"
        style={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          width: '100%',
          minHeight: 0,
          minWidth: 0,
          background: 'var(--surface-2)',
          borderRadius: 'var(--radius-20)',
          padding: 10,
          boxSizing: 'border-box',
          gap: 10,
          overflow: 'hidden',
        }}
      >
        <SinkPanelHeader
          title="Composer"
          context={session ? session.customLabel || session.title : project?.name}
        />
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-end',
            overflowY: 'auto',
          }}
        >
          {composerBody}
        </div>
      </section>
    );
  }

  return composerBody;
}
