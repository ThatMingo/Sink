import { REDUCED_TRANSPARENCY_QUERY, useMediaQuery } from '../lib/media-prefs';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { flushSync } from 'react-dom';
import {
  harnessInfo,
  type ApprovalMode,
  type ApprovalRequest,
  type ApprovalResolution,
  type Attachment,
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
  messageFrom,
} from '@sink/shared';
import type { PhoneTranscriptState } from '../state/phone-transcript';
import { useCurrentTheme, getHarnessCssVars } from '../lib/theme';
import { CLOSE_ROOM } from './panelPadding';
import {
  SinkButton,
  SinkEmptyState,
  SinkIcon,
  SinkIconButton,
  SinkSign,
  SinkTextField,
} from './primitives';
import { resolveHarnessHex } from './ApprovalCard';
import { turnEndLine } from '../lib/reply-parts';
import { WaitsForOwnerContext } from '../lib/session-works';
import { missingForChat } from '../lib/shown-harnesses';
import { rateLimitLine, resetTime } from '../lib/rate-limit-words';
import { useFollowEnd } from '../lib/chat-follow';
import { useRestingTurns } from '../lib/rest-turns';
import type { DraftTarget, DraftUpdateInput } from '../state/draft-helpers';
import { labelWithShortcut } from '../lib/shortcut-labels';
import { useSettingsOptional } from '../state/settings-context';
import { Composer } from './Composer';
import { DshPage } from './DshPage';
import { useSink } from '../state/store';
import { FilesChanged, undoRefusal } from './FilesChanged';
import { ChatDivider, ForkButton, ForkedFrom, ForkStartsHere, useForkedTurns } from './ForkChat';
import { EditRefusedContext, RetryButton, useMessageActions } from './EditMessage';
import { VersionsProvider } from './MessageVersions';
import { canEdit } from '../lib/can-edit';
import { useNewestFirst } from '../lib/newest-first';
import { useStableCallback } from '../lib/stable-callback';
import { useBackToAsker } from './HelperLinks';
import { SubagentPage } from './SubagentPage';
import { renderNotice, ReplyRows } from './ReplyRows';
import { foldCompactionEvents } from '../lib/compaction';
import { noticesAfterReply } from '../lib/notices';
import { copyToClipboard, Markdown } from './Markdown';
import { HoldPlaceContext, type HoldPlace } from '../lib/pasted-text';
import { CanReplyContext, MarkedReply, ReplyButton } from './ReplyTo';
import { SentMessage } from './SentMessage';
import { formatDurationMs, getTurnElapsedMs } from './WorkBlock';

/* ----------------------------------------------------------------------------
 * Props Contract (MUST match frontend-app)
 * ---------------------------------------------------------------------------- */

export interface ChatPanelProps {
  phoneHeader?: (onSearch?: () => void) => ReactNode;
  phoneConnection?: ReactNode;
  phoneTranscript?: PhoneTranscriptState;
  project: Project | null;
  session: Session | null;
  /** The chat's messages are on their way: an empty list means nothing yet. */
  loading?: boolean;
  turns: Turn[];
  harnesses: HarnessStatus[];
  capabilities: Record<HarnessId, HarnessCapabilitiesCache>;
  settings: SinkSettings;
  pendingApprovals: ApprovalRequest[];
  draft: SessionDraft;
  draftTarget: DraftTarget | null;
  phoneSendPending?: boolean;
  onPhoneSessionRead?: (sessionId: string, turnId: string) => void;
  queue: QueuedMessage[];
  stepsPanelVisible: boolean;
  hideFilesChanged: boolean;
  approvalsPanelVisible: boolean;
  composerDetached: boolean;
  activeBlankHarnessId: HarnessId;
  phoneDefaultModel?: string;
  onDshOpened?: () => void;
  onSelectBlankHarness: (h: HarnessId) => void;
  onSend: (payload: {
    target: DraftTarget;
    text: string;
    attachments: Attachment[];
    model?: string;
    effort?: string;
    approvalMode?: ApprovalMode;
    permissionModes?: Record<string, string>;
    extraControls?: Record<string, string | boolean>;
  }) => Promise<void>;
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
  onJumpToSteps: (turnId: string, stepId?: string) => void;
  onOpenFile?: (path: string, opts?: { line?: number; highlightDiff?: boolean }) => void;
  onOpenLocalHref?: (href: string) => void;
  localFileDisabledReason?: string;
  onOpenProjectAction: () => void;
  onOpenSettings: (section?: string) => void;
  searchProjectFiles: (
    q: string,
  ) => Promise<Array<{ path: string; name: string; dir: string; isDir: boolean }>>;
  /** The request that Approve and Deny on the keyboard answer. */
  keyboardApprovalId?: string | null;
}

/* ----------------------------------------------------------------------------
 * Helpers
 * ---------------------------------------------------------------------------- */

/** Where a desktop session's Chat was left: at the bottom, or a turn at the top of the view and how far into it. */
type ChatSpot = { atBottom: boolean; top: number; anchor?: { turnId: string; offset: number } };
/** How long after a session switch its spot is held while the transcript loads and draws (ends early on any scroll by hand). */
const SETTLE_MS = 3000;
// The transcript reaches this far behind the Composer, and fades out over COMPOSER_FADE above it (the same as the
// 28px room under the last message, so nothing is faded when you are at the bottom).
const COMPOSER_OVERLAP = 40;
const COMPOSER_FADE = 28;
// Top edge (desktop): the text goes up to the Chat's edge, behind Find and the Tile's x, and once scrolled it fades
// out over TOP_FADE. The phone skips it: its title bar is frosted and the text scrolls under that instead.
const TOP_FADE = 20;

/** How far down in the transcript a turn stands, wherever the view is. */
const placeIn = (transcript: HTMLElement, row: HTMLElement) =>
  row.getBoundingClientRect().top - transcript.getBoundingClientRect().top;

function readSpot(el: HTMLElement, transcript: HTMLElement | null): ChatSpot {
  const top = el.getBoundingClientRect().top;
  const rows = transcript?.querySelectorAll<HTMLElement>('[data-turn-box]') ?? [];
  const anchor = Array.from(rows).find((row) => row.getBoundingClientRect().bottom > top);
  return {
    atBottom: false,
    top: el.scrollTop,
    anchor: anchor?.dataset.turnBox
      ? { turnId: anchor.dataset.turnBox, offset: anchor.getBoundingClientRect().top - top }
      : undefined,
  };
}

/** Made once: a new one for every time shown is slow in a long chat. */
const clock = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' });

function formatTimeShort(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return clock.format(d);
}

function buildCopyableReplyMarkdown(turn: Turn): string {
  const parts: string[] = [];
  if (turn.preWorkText.trim()) parts.push(turn.preWorkText.trim());
  for (const item of turn.workItems) {
    if ((item.type === 'prose' || item.type === 'subagent_prose') && item.text.trim()) {
      parts.push(item.text.trim());
      if (item.type === 'prose' && item.harnessEvent?.detail) parts.push(item.harnessEvent.detail);
    }
  }
  if (turn.answerText.trim()) parts.push(turn.answerText.trim());
  return parts.join('\n\n');
}

/* DOM-based Find highlighter (wraps matching text ranges inside transcript) */
function clearFindHighlights(container: HTMLElement): void {
  const marks = container.querySelectorAll('mark.sink-find-mark');
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark);
    parent.normalize();
  });
}

function applyFindHighlights(container: HTMLElement, query: string): HTMLElement[] {
  clearFindHighlights(container);
  const q = query.trim();
  if (!q) return [];

  const lowerQ = q.toLowerCase();
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.toLowerCase().includes(lowerQ)) {
        return NodeFilter.FILTER_SKIP;
      }
      const parentEl = node.parentElement;
      if (!parentEl) return NodeFilter.FILTER_REJECT;
      const tag = parentEl.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA' || tag === 'INPUT') {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes: Text[] = [];
  let cur: Node | null;
  while ((cur = walker.nextNode())) {
    nodes.push(cur as Text);
  }

  const createdMarks: HTMLElement[] = [];
  for (const textNode of nodes) {
    const text = textNode.nodeValue ?? '';
    const lowerText = text.toLowerCase();
    let idx = lowerText.indexOf(lowerQ);
    if (idx === -1) continue;

    const frag = document.createDocumentFragment();
    let lastPos = 0;
    while (idx !== -1) {
      if (idx > lastPos) {
        frag.appendChild(document.createTextNode(text.slice(lastPos, idx)));
      }
      const mark = document.createElement('mark');
      mark.className = 'sink-find-mark';
      mark.textContent = text.slice(idx, idx + q.length);
      frag.appendChild(mark);
      createdMarks.push(mark);
      lastPos = idx + q.length;
      idx = lowerText.indexOf(lowerQ, lastPos);
    }
    if (lastPos < text.length) {
      frag.appendChild(document.createTextNode(text.slice(lastPos)));
    }
    textNode.parentNode?.replaceChild(frag, textNode);
  }

  return createdMarks;
}

/* ----------------------------------------------------------------------------
 * Reply Turn Component
 * ---------------------------------------------------------------------------- */

interface TurnViewProps {
  phone: boolean;
  turn: Turn;
  harness: HarnessStatus | null;
  projectId?: string;
  settings: SinkSettings;
  stepsPanelVisible: boolean;
  hideFilesChanged: boolean;
  /** Not the session itself: it holds the draft, so each letter typed would draw every turn again. */
  undoRefused?: string;
  /** Whether the chat can go on from before this message (**Edit**, **Retry**). */
  editable: boolean;
  /** Retry stands only under the last reply: an older one would take the chat's later part away at one press. */
  retryable: boolean;
  onJumpToSteps: (turnId: string, stepId?: string) => void;
  onOpenFile?: (path: string, opts?: { line?: number; highlightDiff?: boolean }) => void;
  onOpenLocalHref?: (href: string) => void;
  localFileDisabledReason?: string;
}

/** One turn. Only drawn again when something it shows changed, so old turns cost nothing while a new one is written. */
const TurnView = memo(function TurnView({
  phone,
  turn,
  projectId,
  undoRefused,
  editable,
  retryable,
  hideFilesChanged,
  harness,
  settings,
  stepsPanelVisible,
  onJumpToSteps,
  onOpenFile,
  onOpenLocalHref,
  localFileDisabledReason,
}: TurnViewProps) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const harnessMeta = harnessInfo(turn.harnessId, settings.harnesses.added);
  const badgeText = harness?.badge ?? harnessMeta.badge;
  const harnessName = harness?.displayName ?? harnessMeta.displayName;
  const harnessHex = resolveHarnessHex(turn.harnessId, settings.harnesses.colors);
  const isWorking = turn.status === 'starting' || turn.status === 'running';
  const isFinished = !isWorking;

  const coldStartNotice = turn.coldStartNotice?.trim() || null;
  const afterReply = foldCompactionEvents(noticesAfterReply(turn), isWorking);

  const handleCopyReply = async () => {
    const md = buildCopyableReplyMarkdown(turn);
    if (!md) return;
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
    }
  };

  const startClock = formatTimeShort(turn.startedAt);
  const endClock = formatTimeShort(turn.completedAt);
  const durationStr = isFinished ? formatDurationMs(getTurnElapsedMs(turn, Date.now())) : '';
  const resetClock = resetTime(turn.rateLimit?.resetsAt);
  const { attachments, text: typed } = turn.userMessage;

  return (
    <div
      data-turn-id={turn.id}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 20,
      }}
    >
      <SentMessage
        attachments={attachments}
        text={typed}
        phone={phone}
        from={messageFrom(turn.userMessage) ?? undefined}
        actions={useMessageActions(turn, phone, editable)}
      >
        {typed && (
          <Markdown content={typed} phone={phone} userText onOpenLocalFile={onOpenLocalHref} />
        )}
      </SentMessage>

      {/* Assistant Reply (left-aligned) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
        {/* Assistant Header: badge l (23px) + harness name + start time */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <SinkSign kind="badge" size="l" text={badgeText} harness={harnessHex} />
          <span style={{ fontSize: phone ? '1em' : 14, fontWeight: 700, color: 'var(--text-1)' }}>
            {harnessName}
          </span>
          {startClock ? (
            <span
              style={{
                fontSize: phone ? 'var(--phone-type-secondary)' : 13,
                color: 'var(--text-3)',
              }}
            >
              {startClock}
            </span>
          ) : null}
        </div>

        {/* Reply Content Body */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
          {/* Cold-start notice (shown ONLY when backend explicitly sets coldStartNotice) */}
          {coldStartNotice ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 24 }}>
              <SinkSign kind="working" />
              <span className="shim" style={{ fontSize: 13, fontWeight: 600 }}>
                {coldStartNotice}
              </span>
            </div>
          ) : isWorking && !turn.preWorkText && turn.workItems.length === 0 && !turn.answerText ? (
            // The harness has the prompt and the model hasn't answered yet (it may be reading a long prompt).
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 24 }}>
              <SinkSign kind="working" />
              <span className="shim" style={{ fontSize: 13, fontWeight: 600 }}>
                Waiting for the model
              </span>
            </div>
          ) : null}

          <ReplyRows
            turn={turn}
            projectId={projectId}
            phone={phone}
            settings={settings}
            stepsPanelVisible={stepsPanelVisible}
            harnessHex={harnessHex}
            onJumpToSteps={onJumpToSteps}
            onOpenLocalHref={onOpenLocalHref}
            localFileDisabledReason={localFileDisabledReason}
          />

          {/* Harness-specific state events (pure pass-through) */}
          {afterReply.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {afterReply.map(renderNotice)}
            </div>
          ) : null}

          {/* Rate-limit line: a reached limit in red, a "close to it" warning in amber */}
          {turn.status === 'rate_limited' || turn.rateLimit ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13,
                fontWeight: 600,
                color: turn.rateLimit?.warning ? 'var(--warning)' : 'var(--failed)',
              }}
            >
              <SinkIcon icon="warning" size={15} color="var(--warning)" />
              <span>{rateLimitLine(turn.rateLimit, resetClock)}</span>
            </div>
          ) : null}

          {/* Interrupted turn notice */}
          {turn.status === 'interrupted' ? (
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-3)' }}>
              {turn.interruptedByServerRestart ? 'Turn interrupted by server restart.' : 'Stopped.'}
            </div>
          ) : null}

          {turn.notSaved ? (
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--warning)' }}>
              This reply is not saved yet: {turn.notSaved}. Sink keeps trying.
            </div>
          ) : null}

          {/* Turn error banner */}
          {turn.status === 'failed' && turn.error ? (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-12)',
                background: 'var(--surface-3)',
                fontSize: 13,
                color: 'var(--failed)',
                wordBreak: 'break-word',
              }}
            >
              {turn.error}
            </div>
          ) : null}
        </div>

        {isFinished && !phone ? (
          <FilesChanged
            turn={turn}
            refusal={undoRefused}
            hideList={hideFilesChanged}
            onOpenFile={onOpenFile ? (p) => onOpenFile(p, { highlightDiff: true }) : undefined}
          />
        ) : null}

        {/* Reply Footer (when finished) */}
        {isFinished ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              marginLeft: -8,
            }}
          >
            {buildCopyableReplyMarkdown(turn) ? (
              <SinkIconButton
                icon={copied ? 'check' : 'copy'}
                size="M"
                minSize={phone ? 'B' : undefined}
                tone="quiet"
                label={copied ? 'Copied markdown' : 'Copy reply as Markdown'}
                onClick={() => void handleCopyReply()}
              />
            ) : null}
            <ReplyButton text={turn.answerText || buildCopyableReplyMarkdown(turn)} phone={phone} />
            <ForkButton turn={turn} phone={phone} />
            {editable && retryable ? <RetryButton turn={turn} phone={phone} /> : null}
            <span
              style={{
                marginLeft: buildCopyableReplyMarkdown(turn) ? 14 : 8,
                fontSize: 13,
                color: 'var(--text-3)',
              }}
            >
              {turnEndLine(endClock, durationStr, turn.modelUsed, settings.providers ?? [])}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
});

/* ----------------------------------------------------------------------------
 * ChatPanel Component
 * ---------------------------------------------------------------------------- */

export function ChatPanel({
  phoneHeader,
  phoneConnection,
  phoneTranscript,
  project,
  session,
  loading,
  turns: allTurns,
  harnesses,
  capabilities,
  settings,
  pendingApprovals,
  draft,
  draftTarget,
  phoneSendPending,
  onPhoneSessionRead,
  queue,
  stepsPanelVisible,
  hideFilesChanged,
  approvalsPanelVisible,
  composerDetached,
  activeBlankHarnessId,
  phoneDefaultModel,
  onDshOpened,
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
  onJumpToSteps,
  onOpenFile,
  onOpenLocalHref,
  localFileDisabledReason,
  onOpenProjectAction,
  onOpenSettings,
  searchProjectFiles,
  keyboardApprovalId,
}: ChatPanelProps) {
  const phone = phoneHeader != null;
  const turns = useForkedTurns(session?.id, allTurns);
  // The phone's own header has it.
  const undoRefused = undoRefusal(session, useSink().sessions);
  const askerHeader = useBackToAsker(session);
  const backToAsker = phone ? null : askerHeader;
  const reduceTransparency = useMediaQuery(REDUCED_TRANSPARENCY_QUERY);
  const scrollRef = useRef<HTMLDivElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const scrollMemoryRef = useRef<Map<string, ChatSpot>>(new Map());
  const settleRef = useRef<{ spot: ChatSpot; until: number } | null>(null);
  const hasTranscript = turns.length > 0;

  // Following the newest output, and what decides it.
  const {
    followingRef,
    away,
    onScroll: follow,
    settle,
    leaveFor,
    toEnd,
  } = useFollowEnd(scrollRef, transcriptRef, [phone, session?.id, hasTranscript]);
  // Once the transcript is scrolled away from its very top, text leaving at the top edge fades out (desktop).
  const [scrolledFromTop, setScrolledFromTop] = useState(false);
  const [composerHeight, setComposerHeight] = useState(116);
  // Width of the transcript's own scrollbar (0 for scrollbars drawn over the text: trackpad Macs, phones).
  const [scrollbarWidth, setScrollbarWidth] = useState(0);

  const applySpot = useCallback(
    (el: HTMLDivElement, spot: ChatSpot | undefined) => {
      if (!spot || spot.atBottom) {
        el.scrollTop = el.scrollHeight;
      } else {
        const row = spot.anchor
          ? transcriptRef.current?.querySelector<HTMLElement>(
              `[data-turn-box="${CSS.escape(spot.anchor.turnId)}"]`,
            )
          : null;
        el.scrollTop =
          spot.anchor && row
            ? el.scrollTop +
              row.getBoundingClientRect().top -
              el.getBoundingClientRect().top -
              spot.anchor.offset
            : spot.top;
      }
      settle();
    },
    [settle],
  );

  // In-chat Find state
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findCount, setFindCount] = useState(0);
  const [findIndex, setFindIndex] = useState(0);
  const findMarksRef = useRef<HTMLElement[]>([]);

  const turnActions = {
    jumpToSteps: useStableCallback(onJumpToSteps),
    openFile: useStableCallback(onOpenFile),
    openLocalHref: useStableCallback(onOpenLocalHref),
  };
  const harnessMap = useMemo(() => {
    const m = new Map<HarnessId, HarnessStatus>();
    for (const h of harnesses) m.set(h.id, h);
    return m;
  }, [harnesses]);

  const activeHarnessId: HarnessId = session ? session.harnessId : activeBlankHarnessId;
  const activeHarnessHex = resolveHarnessHex(activeHarnessId, settings.harnesses.colors);
  const theme = useCurrentTheme();
  const scopedVars = useMemo(
    () => getHarnessCssVars(activeHarnessHex, theme),
    [activeHarnessHex, theme],
  );

  const firstDrawn = useNewestFirst(
    session?.id,
    turns.length,
    (id) => phone || findOpen || scrollMemoryRef.current.get(id)?.atBottom === false,
  );

  const activeTheme = useSettingsOptional()?.activeTheme;
  useRestingTurns(
    transcriptRef,
    [phone, session?.id, hasTranscript],
    // A loaded theme can bring fonts of its own.
    [settings, activeTheme, stepsPanelVisible, hideFilesChanged],
  );

  // Remember where each desktop session was left: at the bottom, or the turn at the top of the view and how far
  // into it. Saved only from real scroll events, never read while another session's transcript is on screen
  // (that read used to save the other session's clamped position, so coming back landed mid-reply).
  useLayoutEffect(() => {
    if (phone) return;
    const el = scrollRef.current;
    if (!el) return;
    const spot = session?.id ? scrollMemoryRef.current.get(session.id) : undefined;
    // Keep the spot while the transcript finishes loading and drawing, until the person scrolls themselves.
    settleRef.current = { spot: spot ?? { atBottom: true, top: 0 }, until: Date.now() + SETTLE_MS };
    applySpot(el, spot);
  }, [phone, session?.id, hasTranscript, applySpot]);

  useEffect(() => {
    if (phone) return;
    const el = scrollRef.current;
    const content = transcriptRef.current;
    if (!el || !content) return;
    const resettle = () => {
      const settle = settleRef.current;
      if (!settle) return;
      if (Date.now() > settle.until) {
        settleRef.current = null;
        return;
      }
      applySpot(el, settle.spot);
    };
    const stop = () => {
      settleRef.current = null;
    };
    const observer = new ResizeObserver(resettle);
    observer.observe(content);
    observer.observe(el);
    const userInputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    for (const type of userInputs) el.addEventListener(type, stop, { passive: true });
    return () => {
      observer.disconnect();
      for (const type of userInputs) el.removeEventListener(type, stop);
    };
  }, [phone, session?.id, hasTranscript, applySpot]);

  // The edge fades below are a mask on the scrolling box, which also holds its scrollbar. Measure the scrollbar so
  // the fades leave it alone. On the desktop the same room is kept on the left too (scrollbar-gutter both-edges),
  // so the box's sides hold two scrollbar widths there.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const sides = el.offsetWidth - el.clientWidth;
      setScrollbarWidth(Math.max(0, phone ? sides : sides / 2));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (transcriptRef.current) observer.observe(transcriptRef.current);
    return () => observer.disconnect();
  }, [phone, session?.id, hasTranscript]);

  // The older turns came in above: whoever scrolled up in that moment keeps the place.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const spot = session?.id ? scrollMemoryRef.current.get(session.id) : undefined;
    if (!phone && firstDrawn === 0 && el && spot) applySpot(el, spot);
  }, [firstDrawn, phone, session?.id, applySpot]);

  const phonePositions = phoneTranscript?.positions;
  const phoneShownRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const transcript = transcriptRef.current;
    if (!phonePositions || !session?.id || !el || !transcript) return;
    const opened = phoneShownRef.current !== session.id;
    phoneShownRef.current = session.id;
    const saved = phonePositions.get(session.id);
    const anchor = saved?.anchor;
    const row = anchor
      ? transcript.querySelector<HTMLElement>(`[data-turn-box="${CSS.escape(anchor.turnId)}"]`)
      : null;
    if (saved && anchor && row && !opened) {
      // This runs at every new word. Safari scrolls ahead of what it tells the page, so putting the view back where it
      // was last seen throws a chat that still glides back a bit, word after word. Only a turn that moved within the
      // transcript (older ones came in above) moves the view, and only by as much as it moved.
      const at = placeIn(transcript, row);
      const moved = at - anchor.at;
      if (!(Math.abs(moved) >= 1)) return;
      el.scrollTop += moved;
      phonePositions.set(session.id, { top: el.scrollTop, anchor: { ...anchor, at } });
    } else if (saved) {
      el.scrollTop =
        anchor && row
          ? el.scrollTop +
            row.getBoundingClientRect().top -
            el.getBoundingClientRect().top -
            anchor.offset
          : saved.top;
      // Still to come in: it is put in its place then.
      if (anchor && !row) phoneShownRef.current = null;
    } else if (opened || followingRef.current) {
      el.scrollTop = el.scrollHeight;
    } else {
      // The finger has just started to pull the chat up: its place is saved with the scroll that follows.
      return;
    }
    settle();
  }, [phonePositions, session?.id, turns, composerHeight, settle, followingRef]);

  const latestTurn = turns.at(-1);
  const newestFinishedTurnId = latestTurn?.completedAt ? latestTurn.id : null;
  const markLatestRead = useCallback(() => {
    if (
      !onPhoneSessionRead ||
      !session ||
      !newestFinishedTurnId ||
      !followingRef.current ||
      document.visibilityState !== 'visible'
    )
      return;
    if (session.lastReadTurnId !== newestFinishedTurnId || session.signs.newMessages) {
      onPhoneSessionRead(session.id, newestFinishedTurnId);
    }
  }, [onPhoneSessionRead, session, newestFinishedTurnId, followingRef]);

  useEffect(() => {
    if (!onPhoneSessionRead) return;
    markLatestRead();
    document.addEventListener('visibilitychange', markLatestRead);
    return () => document.removeEventListener('visibilitychange', markLatestRead);
  }, [markLatestRead, onPhoneSessionRead]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setScrolledFromTop(el.scrollTop > 1);
    const nearBottom = follow();
    if (session?.id && phoneTranscript) {
      if (nearBottom) {
        phoneTranscript.positions.delete(session.id);
      } else {
        const top = el.getBoundingClientRect().top;
        const transcript = transcriptRef.current;
        const rows = transcript?.querySelectorAll<HTMLElement>('[data-turn-box]') ?? [];
        const anchor = Array.from(rows).find((row) => row.getBoundingClientRect().bottom > top);
        phoneTranscript.positions.set(session.id, {
          top: el.scrollTop,
          anchor:
            transcript && anchor?.dataset.turnBox
              ? {
                  turnId: anchor.dataset.turnBox,
                  offset: anchor.getBoundingClientRect().top - top,
                  at: placeIn(transcript, anchor),
                }
              : undefined,
        });
      }
      if (!nearBottom && el.scrollTop <= 120 && !phoneTranscript.error) phoneTranscript.loadOlder();
    } else if (session?.id) {
      scrollMemoryRef.current.set(
        session.id,
        nearBottom ? { atBottom: true, top: el.scrollTop } : readSpot(el, transcriptRef.current),
      );
    }
    if (nearBottom) markLatestRead();
  }, [follow, markLatestRead, phoneTranscript, session?.id]);

  // Show more and Show less: what the person reads stays where it is. Whoever isn't at the bottom afterwards has
  // stopped following, so the next words of a reply don't pull the chat away.
  const holdPlaceNow: HoldPlace = (anchor, change) => {
    const el = scrollRef.current;
    if (!el) return change();
    settleRef.current = null;
    const before = anchor.getBoundingClientRect().top;
    flushSync(change);
    el.scrollTop += anchor.getBoundingClientRect().top - before;
    settle();
    handleScroll();
  };
  const holdPlace = useStableCallback(holdPlaceNow) ?? null;

  const scrollToLatest = useCallback(() => {
    settleRef.current = null;
    if (phone) {
      // Clear the saved spot before a streaming update can restore it.
      if (session?.id) phonePositions?.delete(session.id);
      if (findOpen) {
        setFindOpen(false);
        setFindQuery('');
      }
      toEnd();
      markLatestRead();
    } else {
      toEnd('smooth');
    }
  }, [findOpen, markLatestRead, phone, phonePositions, session?.id, toEnd]);

  // Wrap onSend so sending always jumps to bottom
  const handleSendAndScroll = useCallback(
    async (payload: Parameters<ChatPanelProps['onSend']>[0]) => {
      settleRef.current = null;
      if (session?.id) phonePositions?.delete(session.id);
      toEnd();
      await onSend(payload);
    },
    [onSend, phonePositions, session?.id, toEnd],
  );

  // Find in this chat: Ctrl/Cmd+Shift+F here, and the Find command (App.tsx)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
      }
    };
    const onCustomFind = () => {
      setFindOpen(true);
      requestAnimationFrame(() => findInputRef.current?.select());
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('sink:open-find', onCustomFind);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('sink:open-find', onCustomFind);
    };
  }, []);

  // Find still covers the full transcript. Opening a session by itself loads only the latest page.
  useEffect(() => {
    if (findOpen && findQuery.trim() && phoneTranscript?.hasOlder && !phoneTranscript.error) {
      phoneTranscript.loadOlder();
    }
  }, [findOpen, findQuery, phoneTranscript]);

  // Apply / clear DOM find highlights
  useEffect(() => {
    const container = transcriptRef.current;
    if (!container) return;
    if (!findOpen || !findQuery.trim()) {
      clearFindHighlights(container);
      findMarksRef.current = [];
      setFindCount(0);
      setFindIndex(0);
      return;
    }
    const marks = applyFindHighlights(container, findQuery);
    findMarksRef.current = marks;
    setFindCount(marks.length);
    setFindIndex(marks.length > 0 ? 0 : 0);
    return () => {
      clearFindHighlights(container);
      findMarksRef.current = [];
    };
  }, [findOpen, findQuery, turns]);

  // Update active match ring & scroll into view
  useEffect(() => {
    const marks = findMarksRef.current;
    if (marks.length === 0) return;
    const safeIdx = ((findIndex % marks.length) + marks.length) % marks.length;
    marks.forEach((m, i) => {
      if (i === safeIdx) {
        m.setAttribute('data-current', 'true');
      } else {
        m.removeAttribute('data-current');
      }
    });
    const match = marks[safeIdx];
    if (!match) return;
    leaveFor(match);
    match.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [findIndex, findCount, leaveFor]);

  const stepFind = (delta: number) => {
    if (findCount === 0) return;
    setFindIndex((cur) => (cur + delta + findCount) % findCount);
  };

  const closeFind = () => {
    setFindOpen(false);
    setFindQuery('');
  };

  // Determine where to place the "New messages" divider (after lastReadTurnId if newer turns exist)
  const newMessagesAfterIndex = useMemo(() => {
    if (!session?.lastReadTurnId || !session.signs.newMessages) return -1;
    const idx = turns.findIndex((t) => t.id === session.lastReadTurnId);
    if (idx >= 0 && idx < turns.length - 1) return idx;
    return -1;
  }, [session?.lastReadTurnId, session?.signs.newMessages, turns]);

  const missing = useMemo(
    () => missingForChat(activeHarnessId, settings.harnesses.added, harnesses),
    [activeHarnessId, harnesses, settings.harnesses.added],
  );

  // dsh's own page takes the Chat place. Once opened it's only hidden, so it stays as it was.
  const showsDsh = !session && Boolean(project) && !hasChatSessions(activeBlankHarnessId);
  const [dshOpened, setDshOpened] = useState(showsDsh);
  if (showsDsh && !dshOpened) setDshOpened(true);

  // How far the transcript reaches behind the Composer (only when the Composer sits under this Chat).
  const composerOverlap = !composerDetached && !showsDsh && hasTranscript ? COMPOSER_OVERLAP : 0;
  // Text fades out just above the Composer and is gone by its top edge, so nothing is cut at a hard line. A mask
  // (not a coloured overlay) so bubbles of any colour fade the same, in every theme.
  // At the top (once scrolled, desktop only), text fades out over TOP_FADE.
  // With Reduce transparency (APP-BASICS.md), the fades become plain edges: text stops at a line, it doesn't fade.
  const topFadeLength = reduceTransparency ? 0 : TOP_FADE;
  const composerFadeLength = reduceTransparency ? 0 : COMPOSER_FADE;
  const topFade = scrolledFromTop && !phone && topFadeLength > 0;
  const topStops = topFade ? `transparent 0, #000 ${topFadeLength}px` : '#000 0';
  const bottomStops =
    composerOverlap > 0
      ? `#000 calc(100% - ${composerOverlap + composerFadeLength}px), transparent calc(100% - ${composerOverlap}px)`
      : '#000 100%';
  const edgeMaskImage =
    topFade || composerOverlap > 0
      ? `linear-gradient(to bottom, ${topStops}, ${bottomStops})`
      : undefined;
  // A solid strip over the scrollbar (0 wide when it is drawn over the text) keeps it sharp; only the text fades.
  const maskImage = edgeMaskImage && `linear-gradient(#000, #000), ${edgeMaskImage}`;
  const maskSize = `${scrollbarWidth}px 100%, 100% 100%`;
  const edgeMask: CSSProperties = maskImage
    ? {
        maskImage,
        WebkitMaskImage: maskImage,
        maskSize,
        WebkitMaskSize: maskSize,
        maskPosition: 'right top, left top',
        WebkitMaskPosition: 'right top, left top',
        maskRepeat: 'no-repeat',
        WebkitMaskRepeat: 'no-repeat',
      }
    : {};
  const jumpBottomOffset = composerDetached
    ? 16
    : `calc(${composerHeight + 12}px + var(--phone-bottom, 10px))`;

  const openFind = () => {
    if (phone) {
      // Safari needs focus inside the tap event to show the software keyboard.
      flushSync(() => setFindOpen(true));
      findInputRef.current?.focus();
    } else {
      setFindOpen(true);
      requestAnimationFrame(() => findInputRef.current?.focus());
    }
  };
  // A helper chat's way back stands at the top, in line with Find and the x, so the text starts below that.
  const textToTop = !phone && Boolean(project) && hasTranscript && !showsDsh && !backToAsker;
  const showFindButton = !findOpen && turns.length > 0 && !session?.readOnly;

  return (
    <section
      aria-label="Chat"
      className={phone ? 'sink-phone-chat' : undefined}
      style={{
        ...scopedVars,
        ...(phone
          ? ({ '--phone-message-box-height': composerHeight + 'px' } as CSSProperties)
          : {}),
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
        minHeight: 0,
        minWidth: 0,
        background: 'var(--surface-2)',
        borderRadius: phone ? 0 : 'var(--radius-20)',
        overflow: 'hidden',
        boxSizing: 'border-box',
        // Nothing in the Chat, a subagent's page included, covers the Tile's x or the options button in its corner.
        isolation: phone ? undefined : 'isolate',
        // The Chat has no top row of its own. Its text goes up to the top edge, behind Find and the Tile's x; anything
        // else at the top starts below them, except the way back from a helper chat, which stands beside them.
        paddingTop: textToTop || backToAsker ? undefined : CLOSE_ROOM,
      }}
    >
      {phone ? (
        <header className="sink-phone-title-bar sink-phone-session-header">
          {phoneHeader(showFindButton ? openFind : undefined)}
        </header>
      ) : null}
      {phoneConnection}
      {backToAsker}

      {/* Top Floating Bar: Read-Only Card & In-Chat Find Bar */}
      {session?.readOnly || findOpen ? (
        <div
          style={{
            position: 'absolute',
            top: phone ? 'calc(var(--phone-title-offset) + 4px)' : backToAsker ? 58 : 10,
            left: 10,
            right: `calc(10px + ${CLOSE_ROOM})`,
            zIndex: 6,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            pointerEvents: 'none',
          }}
        >
          {/* Read-only top card */}
          {session?.readOnly ? (
            <div
              style={{
                pointerEvents: 'auto',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: 12,
                borderRadius: 'var(--radius-16)',
                background: 'var(--surface-3)',
                fontSize: 13,
                color: 'var(--text-2)',
              }}
            >
              <SinkIcon icon="lock" size={16} color="var(--text-4)" />
              <span style={{ flex: 1, minWidth: 0 }}>
                {session.readOnlyReason || 'This session is read-only.'}
              </span>
              {!phone && (
                <SinkButton
                  kind="secondary"
                  surface="popup"
                  size="S"
                  label="Harnesses"
                  onClick={() => onOpenSettings('harnesses')}
                />
              )}
            </div>
          ) : null}

          {/* In-chat Find bar */}
          {findOpen ? (
            <div
              className={phone ? 'sink-phone-find' : undefined}
              style={{
                pointerEvents: 'auto',
                alignSelf: 'flex-end',
                display: 'flex',
                width: phone ? 'min(100%, 440px)' : undefined,
                alignItems: 'center',
                gap: phone ? 'var(--space-4)' : 8,
                padding: '6px 8px',
                borderRadius: 'var(--radius-16)',
                background: 'var(--surface-3)',
              }}
            >
              <SinkTextField
                icon="search"
                surface="popup"
                width={phone ? '100%' : 240}
                style={
                  phone
                    ? {
                        flex: 1,
                        minWidth: 0,
                        minHeight: 'var(--height-button-b)',
                        fontSize: 'var(--phone-text-size)',
                      }
                    : undefined
                }
                value={findQuery}
                onChange={setFindQuery}
                placeholder="Find in chat…"
                autoFocus
                inputRef={findInputRef}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    stepFind(e.shiftKey ? -1 : 1);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    closeFind();
                  }
                }}
              />
              <span
                className={phone ? 'sink-phone-find-count' : undefined}
                style={{
                  fontSize: phone ? 'var(--phone-type-secondary)' : 12,
                  color: 'var(--text-3)',
                  whiteSpace: 'nowrap',
                  minWidth: phone ? undefined : 44,
                  textAlign: 'center',
                }}
              >
                {findQuery.trim()
                  ? findCount > 0
                    ? `${findIndex + 1} of ${findCount}`
                    : '0 of 0'
                  : ''}
              </span>
              <SinkIconButton
                icon="chevU"
                size={phone ? 'L' : 'S'}
                minSize={phone ? 'B' : undefined}
                tone="quiet"
                style={phone ? { flexShrink: 0 } : undefined}
                label="Previous match"
                disabled={findCount === 0}
                onClick={() => stepFind(-1)}
              />
              <SinkIconButton
                icon="chevD"
                size={phone ? 'L' : 'S'}
                minSize={phone ? 'B' : undefined}
                tone="quiet"
                style={phone ? { flexShrink: 0 } : undefined}
                label="Next match"
                disabled={findCount === 0}
                onClick={() => stepFind(1)}
              />
              <SinkIconButton
                icon="x"
                size={phone ? 'L' : 'S'}
                minSize={phone ? 'B' : undefined}
                tone="quiet"
                style={phone ? { flexShrink: 0 } : undefined}
                label="Close find"
                onClick={closeFind}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Quiet Find trigger button in top-right when turns exist & Find is closed. As big as the Tile's x beside it. */}
      {!phone && showFindButton ? (
        <div
          style={{
            position: 'absolute',
            top: 10,
            right: `calc(10px + ${CLOSE_ROOM})`,
            zIndex: 5,
          }}
        >
          <SinkIconButton
            icon="search"
            size="M"
            tone="quiet"
            className="sink-over-text"
            label={labelWithShortcut('Find in chat', settings, 'find')}
            onClick={openFind}
          />
        </div>
      ) : null}

      {/* Main Transcript Area or Empty States */}
      {showsDsh ? null : !project ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <SinkEmptyState
            title="No project open"
            line="A project is a folder that your chats work in."
            action="New project"
            onAction={onOpenProjectAction}
          />
        </div>
      ) : phoneTranscript && session && !phoneTranscript.ready ? (
        <div className="sink-phone-transcript-state" role="status">
          {phoneTranscript.error ? (
            <button type="button" onClick={phoneTranscript.retry}>
              {phoneTranscript.error} Retry
            </button>
          ) : (
            'Loading transcript…'
          )}
        </div>
      ) : turns.length === 0 && session && loading ? (
        <div
          role="status"
          style={{
            flex: 1,
            display: 'grid',
            placeItems: 'center',
            fontSize: 13,
            color: 'var(--text-2)',
          }}
        >
          Loading chat…
        </div>
      ) : turns.length === 0 ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {missing ? (
            <SinkEmptyState
              title={missing.title}
              line={phone ? missing.phoneLine : missing.line}
              action={phone ? undefined : missing.action.label}
              onAction={phone ? undefined : () => onOpenSettings(missing.action.section)}
            />
          ) : (
            <SinkEmptyState
              title={session ? 'Empty session' : 'New session'}
              line={
                session
                  ? 'Send a message below to continue this session.'
                  : 'Send a message to start one.'
              }
            />
          )}
        </div>
      ) : (
        <div
          ref={scrollRef}
          className={phone ? 'sink-phone-transcript sink-phone-scroll-under-title' : undefined}
          onScroll={handleScroll}
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            // The transcript never scrolls sideways; wide things (code, tables) scroll inside themselves.
            overflowX: 'hidden',
            ...(phone
              ? {}
              : {
                  // The first message starts below Find and the x; only scrolled text passes behind them.
                  paddingBlockStart: `calc(${session?.readOnly ? 68 : 20}px${textToTop ? ` + ${CLOSE_ROOM}` : ''})`,
                  paddingBlockEnd: 28 + composerOverlap,
                }),
            paddingInline: phone ? 'var(--phone-transcript-side)' : 28,
            // A mouse-style scrollbar takes room on the right only, which moved the transcript left of the
            // Composer below. Keeping the same room on both sides keeps both centred on one line. Overlay
            // scrollbars (trackpad Macs, phones) take no room, so nothing changes there.
            ...(phone ? {} : { scrollbarGutter: 'stable both-edges' }),
            boxSizing: 'border-box',
            ...edgeMask,
          }}
        >
          <div
            ref={transcriptRef}
            data-sink-transcript=""
            className={phone ? 'sink-phone-below-title' : undefined}
            style={{
              ...(phone
                ? ({
                    '--phone-title-gap': session?.readOnly ? '68px' : '20px',
                    paddingBlockEnd: 28 + composerOverlap,
                  } as CSSProperties)
                : {}),
              width: '100%',
              maxWidth: 'var(--width-transcript, 850px)',
              margin: '0 auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 24,
            }}
          >
            {phoneTranscript?.hasOlder && (
              <div className="sink-phone-older">
                <button
                  type="button"
                  disabled={phoneTranscript.loading}
                  onClick={
                    phoneTranscript.error ? phoneTranscript.retry : phoneTranscript.loadOlder
                  }
                >
                  {phoneTranscript.loading
                    ? 'Loading older messages…'
                    : phoneTranscript.error
                      ? 'Could not load messages. Retry'
                      : 'Load older messages'}
                </button>
              </div>
            )}
            <VersionsProvider
              session={session}
              turns={turns}
              boxRef={scrollRef}
              places={phonePositions ?? scrollMemoryRef.current}
            >
              <CanReplyContext.Provider value={Boolean(session) && !session?.readOnly}>
                <EditRefusedContext.Provider value={undoRefused}>
                  <MarkedReply boxRef={scrollRef} phone={phone} />
                  {turns.map((turn, idx) =>
                    idx < firstDrawn ? null : (
                      <div
                        key={turn.id}
                        data-turn-box={turn.id}
                        // The newest turn is always drawn: its height is the one that changes.
                        data-newest={idx === turns.length - 1 ? '' : undefined}
                        className="sink-turn-box"
                      >
                        <HoldPlaceContext.Provider value={holdPlace}>
                          <WaitsForOwnerContext.Provider value={Boolean(session?.signs.approval)}>
                            <TurnView
                              phone={phone}
                              turn={turn}
                              projectId={project?.id}
                              harness={harnessMap.get(turn.harnessId) ?? null}
                              settings={settings}
                              stepsPanelVisible={stepsPanelVisible}
                              hideFilesChanged={hideFilesChanged}
                              undoRefused={undoRefused}
                              editable={
                                turns === allTurns &&
                                canEdit(session, turns, idx, phoneTranscript?.hasOlder)
                              }
                              retryable={idx === turns.length - 1}
                              onJumpToSteps={turnActions.jumpToSteps!}
                              onOpenFile={turnActions.openFile}
                              onOpenLocalHref={turnActions.openLocalHref}
                              localFileDisabledReason={localFileDisabledReason}
                            />
                          </WaitsForOwnerContext.Provider>
                        </HoldPlaceContext.Provider>

                        <ForkedFrom session={session} turnId={turn.id} />
                        {idx === newMessagesAfterIndex ? (
                          <ChatDivider>New messages</ChatDivider>
                        ) : null}
                      </div>
                    ),
                  )}
                </EditRefusedContext.Provider>
              </CanReplyContext.Provider>
            </VersionsProvider>
            <ForkStartsHere session={session} />
          </div>
        </div>
      )}

      {dshOpened ? (
        <DshPage
          status={harnessMap.get('dsh')}
          visible={showsDsh}
          onOpened={onDshOpened}
          onOpenSettings={onOpenSettings}
        />
      ) : null}

      {/* Jump to latest button (centered 12px above composer box) */}
      {away && !showsDsh ? (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: jumpBottomOffset,
            transform: 'translateX(-50%)',
            zIndex: 6,
          }}
        >
          {phone ? (
            <SinkIconButton
              className="sink-phone-jump-latest"
              size="B"
              icon="arrowDown"
              label="Jump to latest"
              onClick={scrollToLatest}
            />
          ) : (
            <SinkButton
              kind="secondary"
              surface="panel"
              size="S"
              icon="arrowDown"
              label="Jump to latest"
              onClick={scrollToLatest}
            />
          )}
        </div>
      ) : null}

      {!composerDetached && !showsDsh ? (
        <div
          style={{
            position: 'relative',
            zIndex: 7,
            marginTop: -composerOverlap,
            // Clicks beside the Composer reach the transcript (and its scrollbar) behind it.
            pointerEvents: 'none',
            display: 'flex',
            justifyContent: 'center',
            // Never taller than the Chat: a big question gets shorter and scrolls, and the message box stays in view.
            ...(phone ? { flexShrink: 0 } : { minHeight: 0 }),
            // Same side room as the transcript, so the Composer is exactly as wide as it. The phone page sets its own.
            padding: '0 var(--phone-message-box-side, 28px) var(--phone-bottom, 10px)',
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: 'var(--width-transcript, 850px)',
              pointerEvents: 'auto',
              ...(phone ? {} : { display: 'flex', flexDirection: 'column', minHeight: 0 }),
            }}
          >
            <Composer
              phone={phone}
              project={project}
              session={session}
              turns={allTurns}
              harnesses={harnesses}
              capabilities={capabilities}
              settings={settings}
              pendingApprovals={pendingApprovals}
              draft={draft}
              draftTarget={draftTarget}
              phoneSendPending={phoneSendPending}
              queue={queue}
              approvalsPanelVisible={approvalsPanelVisible}
              activeBlankHarnessId={activeBlankHarnessId}
              phoneDefaultModel={phoneDefaultModel}
              onSend={handleSendAndScroll}
              onInterrupt={onInterrupt}
              onSteerQueued={onSteerQueued}
              onQueueRemove={onQueueRemove}
              onQueueEdit={onQueueEdit}
              onDraftChange={onDraftChange}
              onUploadAttachment={onUploadAttachment}
              onUploadPastedText={onUploadPastedText}
              onResolveApproval={onResolveApproval}
              onUpdateSessionPrefs={onUpdateSessionPrefs}
              onOpenSettings={onOpenSettings}
              searchProjectFiles={searchProjectFiles}
              keyboardApprovalId={keyboardApprovalId}
              onHeightChange={setComposerHeight}
            />
          </div>
        </div>
      ) : null}
      <SubagentPage
        session={session}
        turns={turns}
        projectId={project?.id}
        settings={settings}
        phone={phone}
        onOpenLocalHref={onOpenLocalHref}
        localFileDisabledReason={localFileDisabledReason}
      />
    </section>
  );
}
