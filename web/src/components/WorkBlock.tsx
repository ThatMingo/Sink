import {
  useContext,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import type {
  FileDiff,
  HarnessStateEvent,
  SinkSettings,
  StepItem,
  StepKind,
  ThinkingOpenSetting,
  Turn,
  WorkBlockItem,
  WorkBlockSubagentProseItem,
  WorkBlockThinkingItem,
} from '@sink/shared';
import { SinkButton, SinkIcon, SinkSign, type SinkIconName } from './primitives';
import { SubagentModel, SubagentTag } from './SubagentTag';
import { DiffView, Markdown } from './Markdown';
import { HarnessNotice } from './HarnessNotice';
import { CompactionRow } from './CompactionRow';
import { WritingMark } from './WritingMark';
import { compactionKind, type CompactionState } from '../lib/compaction';
import { useOpenHelperOf } from '../lib/helper-links';
import { WaitsForOwnerContext } from '../lib/session-works';
import { showSubagent, subagentTask } from '../lib/subagent-page';

/* ----------------------------------------------------------------------------
 * Duration, Verb & Non-LLM Work Summary Helpers (shared with StepsPanel)
 * ---------------------------------------------------------------------------- */

export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '0s';
  if (ms < 1000) return `${(ms / 1000).toFixed(1)}s`;
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return sec > 0 ? `${min}m ${sec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}

export function formatThinkingDurationMs(ms: number | null | undefined, live = false): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return live ? '0s' : '<1s';
  }
  if (ms < 1000) {
    return live ? '0s' : '<1s';
  }
  const totalSec = live ? Math.floor(ms / 1000) : Math.max(1, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return sec > 0 ? `${min}m ${sec}s` : `${min}m`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hr}h ${remMin}m` : `${hr}h`;
}

export function getStepElapsedMs(step: StepItem, nowMs: number): number {
  if (step.durationMs !== null && step.durationMs !== undefined && step.status !== 'running') {
    return step.durationMs;
  }
  const start = Date.parse(step.startedAt);
  if (!Number.isFinite(start)) return 0;
  if (step.completedAt && step.status !== 'running') {
    const end = Date.parse(step.completedAt);
    if (Number.isFinite(end)) return Math.max(0, end - start);
  }
  return Math.max(0, nowMs - start);
}

export function getTurnElapsedMs(turn: Turn, nowMs: number): number {
  if (
    turn.durationMs !== null &&
    turn.durationMs !== undefined &&
    turn.status !== 'running' &&
    turn.status !== 'starting'
  ) {
    return turn.durationMs;
  }
  const start = Date.parse(turn.startedAt);
  if (!Number.isFinite(start)) return 0;
  if (turn.completedAt && turn.status !== 'running' && turn.status !== 'starting') {
    const end = Date.parse(turn.completedAt);
    if (Number.isFinite(end)) return Math.max(0, end - start);
  }
  return Math.max(0, nowMs - start);
}

export function stepKindIcon(kind: StepKind): SinkIconName {
  switch (kind) {
    case 'read':
      return 'file';
    case 'search':
      return 'search';
    case 'edit':
      return 'pencil';
    case 'write':
      return 'filePlus';
    case 'command':
      return 'terminal';
    case 'web':
      return 'external';
    case 'subagent':
      return 'layers';
    case 'mcp':
      return 'plug';
    default:
      return 'sliders';
  }
}

const DEFAULT_VERBS: Record<StepKind, [done: string, running: string, failed: string]> = {
  read: ['Read', 'Reading', 'Read'],
  search: ['Searched', 'Searching', 'Search'],
  edit: ['Edited', 'Editing', 'Edit'],
  write: ['Wrote', 'Writing', 'Write'],
  command: ['Ran', 'Running', 'Run'],
  web: ['Fetched', 'Fetching', 'Fetch'],
  subagent: ['Delegated', 'Running subagent', 'Subagent'],
  mcp: ['Called', 'Calling', 'Call'],
  tool: ['Ran', 'Running', 'Run'],
  other: ['Ran', 'Running', 'Run'],
};

export function resolveStepVerb(step: StepItem): string {
  if (step.verb && step.verb.trim().length > 0) return step.verb;
  const tuple = DEFAULT_VERBS[step.kind] ?? DEFAULT_VERBS.other;
  if (step.status === 'running') return tuple[1];
  if (
    step.status === 'failed' ||
    step.status === 'denied' ||
    step.status === 'cancelled' ||
    step.status === 'unknown'
  ) {
    return tuple[2];
  }
  return tuple[0];
}

/** "Read: Reading /app/x" (a subagent's progress line) → "Reading /app/x". */
export function agentActionText(action: string | undefined | null): string {
  return (action ?? '').replace(/^[A-Za-z_][\w-]*:\s+/, '').trim();
}

export function summarizeWorkItems(
  items: WorkBlockItem[],
  agents: ReadonlyArray<{ name: string; action?: string }> = [],
): {
  summary: string;
  failedCount: number;
  totalSteps: number;
  liveAction: string;
} {
  const counts = {
    read: 0,
    search: 0,
    edit: 0,
    command: 0,
    web: 0,
    subagent: 0,
    other: 0,
  };
  let failedCount = 0;
  let totalSteps = 0;
  let hasThinking = false;
  let liveAction = 'Working';

  for (const item of items) {
    if (item.type === 'thinking') {
      hasThinking = true;
      if (item.streaming) {
        liveAction = item.subagentName ? `${item.subagentName} thinking` : 'Thinking';
      }
    } else if (item.type === 'prose') {
      if (item.streaming) {
        liveAction = 'Writing';
      }
    } else if (item.type === 'step') {
      const s = item.step;
      totalSteps += 1;
      if (s.status === 'failed' || s.status === 'denied') failedCount += 1;
      if (s.status === 'running') {
        const verb = resolveStepVerb(s);
        liveAction = s.target ? `${verb} ${s.target}` : verb;
      }
      switch (s.kind) {
        case 'read':
          counts.read += 1;
          break;
        case 'search':
          counts.search += 1;
          break;
        case 'edit':
        case 'write':
          counts.edit += 1;
          break;
        case 'command':
          counts.command += 1;
          break;
        case 'web':
          counts.web += 1;
          break;
        case 'subagent':
          counts.subagent += 1;
          break;
        default:
          counts.other += 1;
          break;
      }
    }
  }

  const parts: string[] = [];
  if (counts.read > 0) parts.push(`read ${counts.read} ${counts.read === 1 ? 'file' : 'files'}`);
  if (counts.search > 0)
    parts.push(`searched ${counts.search} ${counts.search === 1 ? 'time' : 'times'}`);
  if (counts.edit > 0) parts.push(`edited ${counts.edit} ${counts.edit === 1 ? 'file' : 'files'}`);
  if (counts.command > 0)
    parts.push(`ran ${counts.command} ${counts.command === 1 ? 'command' : 'commands'}`);
  if (counts.web > 0) parts.push(`fetched ${counts.web} ${counts.web === 1 ? 'page' : 'pages'}`);
  if (counts.subagent > 0)
    parts.push(`ran ${counts.subagent} ${counts.subagent === 1 ? 'subagent' : 'subagents'}`);
  if (counts.other > 0) parts.push(`ran ${counts.other} ${counts.other === 1 ? 'tool' : 'tools'}`);

  let summary: string;
  if (parts.length > 0) {
    const joined = parts.join(', ');
    summary = joined.charAt(0).toUpperCase() + joined.slice(1);
  } else if (hasThinking) {
    summary = 'Thought';
  } else {
    summary = 'Worked';
  }

  // Nothing of the main agent's runs: say what its subagents are doing (DESIGN.md SinkWorkLine,
  // "the current action"), not just "Working".
  if (liveAction === 'Working' && agents.length > 0) {
    const latest = agents[agents.length - 1];
    const action = agentActionText(latest.action);
    liveAction = action ? `${latest.name}: ${action}` : `${latest.name} working`;
    if (agents.length > 1) liveAction += ` · ${agents.length} subagents`;
  }

  return { summary, failedCount, totalSteps, liveAction };
}

export function getLatestLiveLine(liveOutput: string | null | undefined): string | null {
  if (!liveOutput) return null;
  const lines = liveOutput.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (trimmed.length > 0) return trimmed;
  }
  return null;
}

/* ----------------------------------------------------------------------------
 * Collapsible Long Output Block (1-click expand inside open step row)
 * ---------------------------------------------------------------------------- */

const OUTPUT_COLLAPSE_LINES = 16;

function StepOutputBox({
  text,
  label,
  tone = 'normal',
}: {
  text: string;
  label?: string;
  tone?: 'normal' | 'error';
}) {
  const [expanded, setExpanded] = useState(false);
  const lines = useMemo(() => text.split('\n'), [text]);
  const isLong = lines.length > OUTPUT_COLLAPSE_LINES;
  const shown = isLong && !expanded ? lines.slice(0, OUTPUT_COLLAPSE_LINES).join('\n') : text;

  return (
    <div
      style={{
        margin: '2px 0 6px',
        padding: '8px 12px',
        borderRadius: 'var(--radius-12)',
        background: 'var(--surface-1)',
        fontFamily: 'var(--font-mono)',
        fontSize: 12,
        lineHeight: 1.7,
        color: tone === 'error' ? 'var(--git-removed)' : 'var(--code-plain)',
        overflowX: 'auto',
      }}
    >
      {label ? (
        <div
          style={{
            fontFamily: 'var(--font-sans)',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--text-3)',
            marginBottom: 4,
          }}
        >
          {label}
        </div>
      ) : null}
      <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{shown}</div>
      {isLong ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          style={{
            border: 'none',
            background: 'transparent',
            padding: '6px 0 0',
            margin: 0,
            fontFamily: 'var(--font-sans)',
            fontSize: 12,
            fontWeight: 600,
            color: 'var(--text-3)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          {expanded ? 'Collapse output' : `Show ${lines.length - OUTPUT_COLLAPSE_LINES} more lines`}
          <SinkIcon icon={expanded ? 'chevU' : 'chevD'} size={12} color="var(--text-3)" />
        </button>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * StepRow & Subagent Children Renderer (shared by WorkBlock and StepsPanel)
 * ---------------------------------------------------------------------------- */

export interface NestedSubagentItems {
  steps: StepItem[];
  prose: WorkBlockSubagentProseItem[];
  thinking: WorkBlockThinkingItem[];
  /** Everything above in the order the subagent did it. */
  ordered: NestedSubagentEntry[];
}

export type NestedSubagentEntry =
  | { kind: 'step'; step: StepItem }
  | { kind: 'prose'; item: WorkBlockSubagentProseItem }
  | { kind: 'thinking'; item: WorkBlockThinkingItem };

export interface StepRowProps {
  step: StepItem;
  isOpen: boolean;
  onToggle: (stepId: string, altKey: boolean) => void;
  nowMs: number;
  highlighted?: boolean;
  nested?: NestedSubagentItems;
  openMap?: Record<string, boolean>;
  showSubagentTag?: boolean;
  thinkingOpen?: ThinkingOpenSetting;
  onPhoneFileHref?: (href: string) => void;
}

function formatInputPayload(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  if (typeof input === 'string') return input.trim() ? input : null;
  try {
    const s = JSON.stringify(input, null, 2);
    if (s === '{}' || s === '[]') return null;
    return s;
  } catch {
    return String(input);
  }
}

function normalizeDiffs(diff: FileDiff | FileDiff[] | null | undefined): FileDiff[] {
  if (!diff) return [];
  return Array.isArray(diff) ? diff : [diff];
}

/** The prompt a subagent got: Claude Code's Agent/Task tool sends { prompt, description, subagent_type }. */
export function subagentPromptText(input: unknown): string | null {
  return subagentTask(input) ?? formatInputPayload(input);
}

/** What a subagent is doing right now, from the newest live item of its work; null when idle. */
export function subagentLiveAction(nested: NestedSubagentItems): string | null {
  for (let i = nested.ordered.length - 1; i >= 0; i--) {
    const e = nested.ordered[i];
    if (e.kind === 'step' && e.step.status === 'running') {
      const verb = resolveStepVerb(e.step);
      return e.step.target ? `${verb} ${e.step.target}` : verb;
    }
    if (e.kind === 'thinking' && e.item.streaming) return 'Thinking';
    if (e.kind === 'prose' && e.item.streaming) return 'Writing';
  }
  return null;
}

/**
 * How long a subagent has worked: from its step's start to its newest item. A subagent started
 * in the background ends its own step at once ("0.1s"), so the step's time alone says nothing.
 */
export function subagentGroupElapsedMs(
  step: StepItem,
  nested: NestedSubagentItems,
  nowMs: number,
): number {
  const start = Date.parse(step.startedAt);
  if (!Number.isFinite(start)) return 0;
  let end = start;
  for (const e of nested.ordered) {
    let t: number;
    if (e.kind === 'step') {
      if (e.step.status === 'running') return Math.max(0, nowMs - start);
      t = Date.parse(e.step.completedAt ?? e.step.startedAt);
    } else if (e.kind === 'thinking') {
      if (e.item.streaming) return Math.max(0, nowMs - start);
      t = Date.parse(e.item.completedAt ?? e.item.startedAt);
    } else {
      if (e.item.streaming) return Math.max(0, nowMs - start);
      t = Date.parse(e.item.createdAt);
    }
    if (Number.isFinite(t) && t > end) end = t;
  }
  return end - start;
}

/**
 * A subagent's finished thought: one line of its own text, opening to the whole thought.
 * Subagents think in short bursts between tool calls; as "Thought for <1s" rows they all looked
 * the same and stacked up (owner, 2026-12-07). Their thoughts arrive whole, so there's no time.
 */
function SubagentThoughtRow({
  item,
  defaultOpen,
}: {
  item: WorkBlockThinkingItem;
  defaultOpen: boolean;
}) {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? defaultOpen;
  const text = item.text.trim();
  const firstLine = text.replace(/\s+/g, ' ');
  return (
    <button
      type="button"
      data-subagent-thought={item.id}
      data-open={open ? 'true' : 'false'}
      aria-expanded={open}
      onClick={() => setUserOpen(!open)}
      title={open ? undefined : 'Click to show the whole thought'}
      style={{
        border: 'none',
        background: 'transparent',
        padding: 0,
        margin: 0,
        display: 'flex',
        alignItems: open ? 'flex-start' : 'center',
        gap: 8,
        minHeight: 24,
        minWidth: 0,
        width: '100%',
        textAlign: 'left',
        fontFamily: 'var(--font-sans)',
        fontSize: 13,
        lineHeight: 1.6,
        color: 'var(--text-3)',
      }}
    >
      <span style={{ flexShrink: 0, display: 'inline-flex', paddingTop: open ? 3 : 0 }}>
        <SinkIcon icon="sparkle" size={15} color="var(--text-4)" />
      </span>
      <span
        style={
          open
            ? { flex: 1, minWidth: 0, whiteSpace: 'pre-line', wordBreak: 'break-word' }
            : {
                flex: '0 1 auto',
                minWidth: 0,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }
        }
      >
        {open ? text : firstLine}
      </span>
    </button>
  );
}

/** "Prompt ›" / "Report ›": a quiet line that opens the text below it. Closed by default. */
function SubagentTextFold({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      data-subagent-text={label}
      style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        style={{
          border: 'none',
          background: 'transparent',
          padding: 0,
          margin: 0,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          height: 24,
          alignSelf: 'flex-start',
          fontFamily: 'var(--font-sans)',
          fontSize: 13,
          fontWeight: 600,
          color: 'var(--text-3)',
        }}
      >
        {label}
        <SinkIcon icon={open ? 'chevD' : 'chevR'} size={12} color="var(--text-3)" />
      </button>
      {open ? <StepOutputBox text={text} /> : null}
    </div>
  );
}

export function StepRow({
  step,
  isOpen,
  onToggle,
  nowMs,
  highlighted = false,
  nested,
  openMap,
  showSubagentTag = true,
  thinkingOpen = 'while_thinking',
  onPhoneFileHref,
}: StepRowProps) {
  const isRunning = step.status === 'running';
  const spins = !useContext(WaitsForOwnerContext) && isRunning;
  const isFailed =
    step.status === 'failed' || step.status === 'denied' || step.status === 'cancelled';
  const icon: SinkIconName = spins ? 'spin' : isFailed ? 'x' : stepKindIcon(step.kind);
  const iconColor = isFailed ? 'var(--failed)' : isRunning ? 'var(--text-1)' : 'var(--text-3)';
  const verb = resolveStepVerb(step);
  const elapsed = formatDurationMs(getStepElapsedMs(step, nowMs));
  const liveLine = isRunning ? getLatestLiveLine(step.liveOutput) : null;
  const diffs = normalizeDiffs(step.diff);
  const inputStr = useMemo(
    () => (isOpen ? formatInputPayload(step.input) : null),
    [isOpen, step.input],
  );
  const promptText = useMemo(
    () => (isOpen ? subagentPromptText(step.input) : null),
    [isOpen, step.input],
  );
  const outputText = step.output ?? step.liveOutput ?? null;

  const hasDiffCounts =
    !isFailed &&
    ((step.additions !== undefined && step.additions > 0) ||
      (step.deletions !== undefined && step.deletions > 0));

  const noteText = isFailed
    ? step.status === 'denied'
      ? 'denied'
      : step.status === 'cancelled'
        ? 'cancelled'
        : 'failed'
    : step.status === 'unknown'
      ? 'no result reported'
      : (step.note ?? null);

  // A step with a subagent's work under it is a fold of its own: its row opens and closes
  // everything the subagent did, closed by default (owner, 2026-12-07).
  const hasNested = Boolean(nested && nested.ordered.length > 0);
  const groupLive = hasNested ? subagentLiveAction(nested!) : null;
  const groupStepCount = hasNested ? nested!.steps.length : 0;
  const groupElapsedMs = hasNested ? subagentGroupElapsedMs(step, nested!, nowMs) : 0;

  const handleRowClick = (e: MouseEvent<HTMLButtonElement>) => {
    onToggle(step.id, e.altKey);
  };

  const fileTarget =
    onPhoneFileHref &&
    (step.kind === 'write' || step.kind === 'edit' || (step.kind === 'read' && verb !== 'List'))
      ? (diffs[0]?.path ?? step.target)
      : undefined;
  // A step that asked another agent opens that agent's chat, a subagent's step the subagent's page.
  const openHelper = useOpenHelperOf(step);
  const openSubagent = hasNested
    ? () => showSubagent({ sessionId: step.sessionId, stepId: step.id })
    : null;
  const open = openHelper ?? openSubagent;
  const toggleButton = (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={handleRowClick}
      title="Click to expand · Alt+click to expand/collapse all"
      style={{
        border: 'none',
        background: 'transparent',
        padding: 0,
        margin: 0,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        height: 28,
        minWidth: 0,
        width: fileTarget || open ? 'auto' : '100%',
        flexShrink: fileTarget ? 0 : undefined,
        textAlign: 'left',
        fontSize: 13,
        lineHeight: 1.5,
        fontFamily: 'var(--font-sans)',
      }}
    >
      <SinkIcon icon={icon} size={15} color={iconColor} spin={spins} />

      {showSubagentTag && step.subagentName ? <SubagentTag name={step.subagentName} /> : null}

      <span
        style={{
          flex: '0 1 auto',
          minWidth: 0,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          color: isFailed ? 'var(--failed)' : 'var(--text-1)',
        }}
      >
        {/* Tool calls stand out from the agent's text around them. */}
        <span style={{ fontWeight: 600 }}>{verb}</span>
        {step.target && !fileTarget ? (
          <>
            {' '}
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: 12,
                color: isFailed ? 'var(--failed)' : 'var(--text-1)',
              }}
            >
              {step.target}
            </span>
          </>
        ) : null}
        {noteText ? (
          <span style={{ color: isFailed ? 'var(--failed)' : 'var(--text-3)' }}> · {noteText}</span>
        ) : null}
      </span>

      <SubagentModel model={step.subagentModel} />

      {hasDiffCounts ? (
        <span
          style={{ display: 'inline-flex', gap: 6, flexShrink: 0, fontSize: 12, fontWeight: 600 }}
        >
          <span style={{ color: 'var(--git-added)' }}>+{step.additions ?? 0}</span>
          <span style={{ color: 'var(--git-removed)' }}>−{step.deletions ?? 0}</span>
        </span>
      ) : null}

      {groupStepCount > 0 ? (
        <span style={{ color: 'var(--text-3)', whiteSpace: 'nowrap', flexShrink: 0 }}>
          · {groupStepCount} {groupStepCount === 1 ? 'step' : 'steps'}
        </span>
      ) : null}

      <span style={{ color: 'var(--text-3)', whiteSpace: 'nowrap', flexShrink: 0 }}>
        ·{' '}
        {hasNested
          ? formatDurationMs(Math.max(getStepElapsedMs(step, nowMs), groupElapsedMs))
          : elapsed}
      </span>

      <SinkIcon icon={isOpen ? 'chevD' : 'chevR'} size={12} color="var(--text-3)" />
    </button>
  );

  return (
    <div
      data-step-id={step.id}
      data-subagent-fold={hasNested ? (isOpen ? 'open' : 'closed') : undefined}
      style={{
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 'var(--radius-10)',
        boxShadow: highlighted ? 'inset 0 0 0 2px var(--outline-focus)' : undefined,
        padding: highlighted ? '2px 4px' : undefined,
      }}
    >
      {fileTarget ? (
        <div className="sink-phone-step-with-file">
          {toggleButton}
          <button
            type="button"
            className="sink-phone-step-file"
            title={fileTarget}
            onClick={() =>
              onPhoneFileHref?.(fileTarget.split('/').map(encodeURIComponent).join('/'))
            }
          >
            <SinkIcon icon="file" size={14} />
            <span>{fileTarget}</span>
          </button>
        </div>
      ) : open ? (
        <div className="sink-step-row-with-open">
          {toggleButton}
          <SinkButton
            kind="secondary"
            size="S"
            label={openHelper ? 'Open chat' : 'Open'}
            title={openHelper ? undefined : 'Show all of this subagent’s work, full size'}
            onClick={open}
          />
        </div>
      ) : (
        toggleButton
      )}

      {/* A folded subagent says what it is doing right now. */}
      {hasNested && !isOpen && groupLive ? (
        <div
          data-subagent-live
          className="shim"
          style={{
            margin: '-4px 0 4px 23px',
            fontSize: 12,
            fontWeight: 600,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {groupLive}
        </div>
      ) : null}

      {/* Live running snippet (single-line ellipsis below row) */}
      {liveLine && !isOpen && !hasNested ? (
        <div
          style={{
            margin: '-4px 0 4px 23px',
            fontFamily: 'var(--font-mono)',
            fontSize: 11,
            color: 'var(--text-3)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {liveLine}
        </div>
      ) : null}

      {/* Expanded details */}
      {isOpen && !hasNested ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {isFailed && step.error ? <StepOutputBox text={step.error} tone="error" /> : null}

          {diffs.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '2px 0 6px' }}>
              {diffs.map((d, i) => (
                <DiffView key={`${d.path}-${i}`} diff={d} maxLines={24} />
              ))}
            </div>
          ) : null}

          {inputStr ? <StepOutputBox text={inputStr} label="Input" /> : null}

          {outputText && !isFailed ? (
            <StepOutputBox
              text={outputText}
              label={
                step.exitCode !== null && step.exitCode !== undefined
                  ? `Output (exit ${step.exitCode})`
                  : undefined
              }
            />
          ) : null}

          {!step.error && diffs.length === 0 && !inputStr && !outputText ? (
            <div
              style={{
                margin: '2px 0 6px',
                padding: '6px 12px',
                borderRadius: 'var(--radius-12)',
                background: 'var(--surface-1)',
                fontSize: 12,
                color: 'var(--text-3)',
              }}
            >
              {isRunning ? 'Running…' : 'No output recorded.'}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* The subagent's own work, set apart on a card, in the order it happened. */}
      {hasNested && isOpen ? (
        <div
          data-subagent-group={step.id}
          style={{
            marginTop: 4,
            marginBottom: 4,
            padding: '8px 12px',
            borderRadius: 'var(--radius-12)',
            background: 'var(--surface-3)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            minWidth: 0,
          }}
        >
          {promptText ? <SubagentTextFold label="Prompt" text={promptText} /> : null}

          {nested!.ordered.map((entry) => {
            if (entry.kind === 'thinking') {
              if (!entry.item.streaming) {
                return (
                  <SubagentThoughtRow
                    key={entry.item.id}
                    item={entry.item}
                    defaultOpen={thinkingOpen === 'always'}
                  />
                );
              }
              return (
                <SinkThinkingBlock
                  key={entry.item.id}
                  item={
                    entry.item.subagentName ? { ...entry.item, subagentName: null } : entry.item
                  }
                  opens={thinkingOpen}
                  nowMs={nowMs}
                />
              );
            }
            if (entry.kind === 'prose') {
              return (
                <SubagentProseRow
                  key={entry.item.id}
                  item={entry.item}
                  hideTag
                  onPhoneFileHref={onPhoneFileHref}
                />
              );
            }
            const childStep = entry.step;
            const childFailed =
              childStep.status === 'failed' ||
              childStep.status === 'denied' ||
              childStep.status === 'cancelled';
            const childOpen = openMap?.[childStep.id] ?? childFailed;
            return (
              <StepRow
                key={childStep.id}
                step={childStep}
                isOpen={childOpen}
                onToggle={onToggle}
                nowMs={nowMs}
                openMap={openMap}
                showSubagentTag={false}
                thinkingOpen={thinkingOpen}
                onPhoneFileHref={onPhoneFileHref}
              />
            );
          })}

          {isFailed && step.error ? <StepOutputBox text={step.error} tone="error" /> : null}
          {outputText && !isFailed ? (
            <SubagentTextFold
              label={step.status === 'running' ? 'Output so far' : 'Report'}
              text={outputText}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Subagent Prose Row (20px surface-3 tag + markdown / live cursor)
 * ---------------------------------------------------------------------------- */

export function SubagentProseRow({
  item,
  onPhoneFileHref,
  hideTag = false,
}: {
  item: WorkBlockSubagentProseItem;
  onPhoneFileHref?: (href: string) => void;
  /** Inside a subagent's own fold the row above already names it. */
  hideTag?: boolean;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 8,
        minWidth: 0,
      }}
    >
      {hideTag ? null : (
        <div style={{ paddingTop: 2, flexShrink: 0 }}>
          <SubagentTag name={item.subagentName} />
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <Markdown
          content={item.text}
          growing={item.streaming}
          phone={Boolean(onPhoneFileHref)}
          onOpenLocalFile={onPhoneFileHref}
        />
        {item.streaming ? <WritingMark /> : null}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Step-Count Pill (shown in Chat when Steps Panel is visible)
 * ---------------------------------------------------------------------------- */

function StepCountPill({
  count,
  running,
  onClick,
}: {
  count: number;
  running: boolean;
  onClick: () => void;
}) {
  const label = `${count} ${count === 1 ? 'step' : 'steps'}${running ? ' · running' : ''}`;
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        border: 'none',
        margin: 0,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height: 24,
        padding: '0 8px 0 10px',
        borderRadius: 'var(--radius-pill)',
        background: 'var(--surface-4)',
        fontSize: 12,
        fontWeight: 600,
        color: 'var(--text-1)',
        whiteSpace: 'nowrap',
        flexShrink: 0,
      }}
    >
      {label}
      <SinkIcon icon="chevR" size={12} color="var(--text-2)" />
    </button>
  );
}

/* ----------------------------------------------------------------------------
 * SinkThinking Block
 * ---------------------------------------------------------------------------- */

interface SinkThinkingBlockProps {
  item: WorkBlockThinkingItem;
  /** Settings → Chat → Thinking open. */
  opens: ThinkingOpenSetting;
  nowMs: number;
  stepPill?: {
    count: number;
    running: boolean;
    onClick: () => void;
  };
}

export function SinkThinkingBlock({ item, opens, nowMs, stepPill }: SinkThinkingBlockProps) {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const isOpen =
    userOpen ?? (opens === 'always' || (opens === 'while_thinking' && item.streaming === true));

  const durationText = useMemo(() => {
    const start = Date.parse(item.startedAt);
    if (item.streaming) {
      if (!Number.isFinite(start)) return null;
      return formatThinkingDurationMs(Math.max(0, nowMs - start), true);
    }
    if (item.durationMs !== null && item.durationMs !== undefined && item.durationMs > 0) {
      return formatThinkingDurationMs(item.durationMs, false);
    }
    if (Number.isFinite(start) && item.completedAt) {
      const end = Date.parse(item.completedAt);
      if (Number.isFinite(end) && end > start) {
        return formatThinkingDurationMs(end - start, false);
      }
    }
    if (item.durationMs === 0) {
      return '<1s';
    }
    if (Number.isFinite(start)) {
      return formatThinkingDurationMs(Math.max(0, nowMs - start), false);
    }
    return '<1s';
  }, [item.streaming, item.durationMs, item.startedAt, item.completedAt, nowMs]);

  const paragraphs = useMemo(() => {
    const raw = (item.text ?? '').trim();
    if (!raw) return [];
    return raw.split(/\n\n+/);
  }, [item.text]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        fontFamily: 'var(--font-sans)',
        fontSize: 13,
        lineHeight: 1.6,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 24, flexWrap: 'wrap' }}>
        <button
          type="button"
          data-thinking={item.streaming ? 'live' : 'done'}
          aria-expanded={isOpen}
          onClick={() => setUserOpen((prev) => (prev === null ? !isOpen : !prev))}
          style={{
            border: 'none',
            background: 'transparent',
            padding: 0,
            margin: 0,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            height: 24,
          }}
        >
          {item.streaming ? <SinkSign kind="working" /> : null}
          {item.subagentName ? <SubagentTag name={item.subagentName} /> : null}
          <span
            className={item.streaming ? 'shim' : undefined}
            style={{
              fontWeight: 600,
              // DESIGN.md: the shimmer is its own colour band; a set colour would hide it.
              color: item.streaming ? undefined : 'var(--text-3)',
              whiteSpace: 'nowrap',
            }}
          >
            {item.streaming
              ? durationText
                ? `Thinking · ${durationText}`
                : 'Thinking'
              : `Thought for ${durationText}`}
          </span>
          <SinkIcon icon={isOpen ? 'chevD' : 'chevR'} size={12} color="var(--text-3)" />
        </button>

        {stepPill ? (
          <StepCountPill
            count={stepPill.count}
            running={stepPill.running}
            onClick={stepPill.onClick}
          />
        ) : null}
      </div>

      {isOpen && (paragraphs.length > 0 || item.streaming) ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            marginTop: 6,
          }}
        >
          {paragraphs.length === 0 && item.streaming ? (
            <p style={{ margin: 0, color: 'var(--text-3)' }}>
              <span
                aria-hidden="true"
                style={{
                  display: 'inline-block',
                  width: 7,
                  height: 14,
                  verticalAlign: -2,
                  background: 'var(--harness)',
                }}
              />
            </p>
          ) : (
            paragraphs.map((para, idx) => {
              const isLast = idx === paragraphs.length - 1;
              return (
                <p
                  key={idx}
                  style={{
                    margin: 0,
                    whiteSpace: 'pre-line',
                    color: 'var(--text-3)',
                  }}
                >
                  {para}
                  {item.streaming && isLast ? <WritingMark /> : null}
                </p>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Grouping Subagent Items Under Their Parent Spawning Step
 * ---------------------------------------------------------------------------- */

export function groupSubagentChildren(items: WorkBlockItem[]): {
  topLevelItems: WorkBlockItem[];
  nestedByParentId: Map<string, NestedSubagentItems>;
} {
  // Collect all toolCallIds/ids of top-level steps so subagent children can attach
  const parentStepIds = new Set<string>();
  for (const item of items) {
    if (item.type === 'step' && !item.step.parentToolUseId) {
      if (item.step.toolCallId) parentStepIds.add(item.step.toolCallId);
      parentStepIds.add(item.step.id);
    }
  }

  const nestedByParentId = new Map<string, NestedSubagentItems>();
  const ensureBucket = (pid: string): NestedSubagentItems => {
    let b = nestedByParentId.get(pid);
    if (!b) {
      b = { steps: [], prose: [], thinking: [], ordered: [] };
      nestedByParentId.set(pid, b);
    }
    return b;
  };

  const topLevelItems: WorkBlockItem[] = [];
  for (const item of items) {
    if (
      item.type === 'step' &&
      item.step.parentToolUseId &&
      parentStepIds.has(item.step.parentToolUseId)
    ) {
      const b = ensureBucket(item.step.parentToolUseId);
      b.steps.push(item.step);
      b.ordered.push({ kind: 'step', step: item.step });
      continue;
    }
    if (
      item.type === 'subagent_prose' &&
      item.parentToolUseId &&
      parentStepIds.has(item.parentToolUseId)
    ) {
      const b = ensureBucket(item.parentToolUseId);
      b.prose.push(item);
      b.ordered.push({ kind: 'prose', item });
      continue;
    }
    if (
      item.type === 'thinking' &&
      item.parentToolUseId &&
      parentStepIds.has(item.parentToolUseId)
    ) {
      const b = ensureBucket(item.parentToolUseId);
      b.thinking.push(item);
      // A finished thought with no text has nothing to open: Claude Code's subagents send many
      // of these, which showed as a column of "Thought for <1s" rows (owner, 2026-12-07).
      if (item.streaming || item.text.trim()) {
        // Back-to-back finished thoughts read as one thought.
        const last = b.ordered[b.ordered.length - 1];
        if (!item.streaming && last?.kind === 'thinking' && !last.item.streaming) {
          last.item = {
            ...last.item,
            text: `${last.item.text.trim()}\n\n${item.text.trim()}`,
            completedAt: item.completedAt ?? last.item.completedAt,
          };
        } else {
          b.ordered.push({ kind: 'thinking', item });
        }
      }
      continue;
    }
    topLevelItems.push(item);
  }

  return { topLevelItems, nestedByParentId };
}

/* ----------------------------------------------------------------------------
 * WorkBlock Component (SinkWorkLine + 2px Harness Bar + Interleaved Items)
 * ---------------------------------------------------------------------------- */

export interface WorkBlockProps {
  /** One stretch of a reply's work (`partTurns`): its thinking, steps and notices. */
  turn: Turn;
  /** The whole reply still works, also when this stretch of it is done. */
  replyWorking?: boolean;
  settings: SinkSettings;
  stepsPanelVisible: boolean;
  onJumpToSteps: (turnId: string, stepId?: string) => void;
  style?: CSSProperties;
  onPhoneFileHref?: (href: string) => void;
}

type RenderSegment =
  | { kind: 'thinking'; item: WorkBlockThinkingItem; attachedSteps?: StepItem[] }
  | { kind: 'steps'; steps: StepItem[] }
  | { kind: 'notice'; id: string; event: HarnessStateEvent }
  | { kind: 'subagent_prose'; item: WorkBlockSubagentProseItem }
  | { kind: 'compaction'; id: string; state: CompactionState; detail?: string };

export function WorkBlock({
  turn,
  replyWorking,
  settings,
  stepsPanelVisible,
  onJumpToSteps,
  style,
  onPhoneFileHref,
}: WorkBlockProps) {
  const isWorking = turn.status === 'starting' || turn.status === 'running';
  const replyIsWorking = replyWorking ?? isWorking;
  // This stretch is done, but a background agent it started still works.
  const agentsWorking = replyIsWorking && !isWorking && (turn.agents?.length ?? 0) > 0;
  const showsNow = isWorking || agentsWorking;
  const waits = useContext(WaitsForOwnerContext);
  const moves = showsNow && !waits;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [openStepIds, setOpenStepIds] = useState<Record<string, boolean>>({});

  // Reset user override when turn transitions from working -> finished so stepsAfterTurn applies cleanly
  const [wasWorking, setWasWorking] = useState(replyIsWorking);
  useEffect(() => {
    if (wasWorking && !replyIsWorking) {
      setUserExpanded(null);
      setWasWorking(false);
    } else if (!wasWorking && replyIsWorking) {
      setWasWorking(true);
    }
  }, [replyIsWorking, wasWorking]);

  const hasLiveWork =
    showsNow ||
    turn.workItems.some(
      (w) =>
        (w.type === 'thinking' && w.streaming) ||
        (w.type === 'step' && w.step.status === 'running'),
    );

  useEffect(() => {
    if (!hasLiveWork) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [hasLiveWork]);

  const { summary, failedCount, liveAction } = useMemo(
    () => summarizeWorkItems(turn.workItems, turn.agents),
    [turn.workItems, turn.agents],
  );

  const { topLevelItems, nestedByParentId } = useMemo(
    () => groupSubagentChildren(turn.workItems),
    [turn.workItems],
  );

  // Determine default open state from Chat settings. A stretch that is done folds while the reply goes on,
  // except with All.
  const defaultOpen = isWorking
    ? settings.chat.stepsWhileWorking !== 'folded'
    : replyIsWorking
      ? settings.chat.stepsWhileWorking === 'all'
      : settings.chat.stepsAfterTurn === 'all';
  const isOpen = userExpanded !== null ? userExpanded : defaultOpen;

  // Build chronological render segments (merging consecutive steps into runs,
  // and attaching step pills to immediately preceding thinking blocks when Steps Panel is visible)
  const segments = useMemo<RenderSegment[]>(() => {
    const out: RenderSegment[] = [];
    // One compaction is one row: repeated "compacting" events fold into it, the end event turns it done in place.
    let openCompaction: Extract<RenderSegment, { kind: 'compaction' }> | null = null;
    for (const item of topLevelItems) {
      const compaction = item.type === 'prose' ? compactionKind(item.harnessEvent) : null;
      if (compaction === 'start') {
        if (!openCompaction) {
          openCompaction = { kind: 'compaction', id: item.id, state: 'running' };
          out.push(openCompaction);
        }
        continue;
      }
      if (compaction) {
        const state: CompactionState = compaction === 'aborted' ? 'aborted' : 'done';
        const detail =
          state === 'aborted' && item.type === 'prose'
            ? item.harnessEvent?.detail?.trim() || undefined
            : undefined;
        if (openCompaction) {
          openCompaction.state = state;
          if (detail) openCompaction.detail = detail;
          openCompaction = null;
        } else {
          out.push({ kind: 'compaction', id: item.id, state, ...(detail ? { detail } : {}) });
        }
        continue;
      }
      if (item.type === 'step') {
        const last = out[out.length - 1];
        if (stepsPanelVisible && last?.kind === 'thinking') {
          if (!last.attachedSteps) last.attachedSteps = [];
          last.attachedSteps.push(item.step);
        } else if (last?.kind === 'steps') {
          last.steps.push(item.step);
        } else {
          out.push({ kind: 'steps', steps: [item.step] });
        }
      } else if (item.type === 'thinking') {
        out.push({ kind: 'thinking', item });
      } else if (item.type === 'prose' && item.harnessEvent) {
        out.push({ kind: 'notice', id: item.id, event: item.harnessEvent });
      } else if (item.type === 'subagent_prose') {
        out.push({ kind: 'subagent_prose', item });
      }
    }
    if (openCompaction && !isWorking) openCompaction.state = 'stopped';
    return out;
  }, [topLevelItems, stepsPanelVisible, isWorking]);

  // All step IDs in this WorkBlock (for Alt+click toggle-all)
  const allStepIds = useMemo(() => {
    const ids: string[] = [];
    for (const item of turn.workItems) {
      if (item.type === 'step') ids.push(item.step.id);
    }
    return ids;
  }, [turn.workItems]);

  const handleToggleStep = (stepId: string, altKey: boolean) => {
    if (altKey) {
      // Alt+click expands or collapses all step rows in this WorkBlock
      setOpenStepIds((prev) => {
        const currentlyOpen = prev[stepId] ?? false;
        const target = !currentlyOpen;
        const next: Record<string, boolean> = {};
        for (const id of allStepIds) {
          next[id] = target;
        }
        return next;
      });
      return;
    }
    setOpenStepIds((prev) => {
      const stepItem = turn.workItems.find((i) => i.type === 'step' && i.step.id === stepId);
      const isFailed =
        stepItem?.type === 'step' &&
        (stepItem.step.status === 'failed' ||
          stepItem.step.status === 'denied' ||
          stepItem.step.status === 'cancelled');
      const cur = prev[stepId] ?? isFailed;
      return { ...prev, [stepId]: !cur };
    });
  };

  // With nothing in it yet, the line of the stretch that works still says that the agent works, and for how long.
  const empty = turn.workItems.length === 0;
  if (empty && !isWorking) return null;

  // A finished stretch whose own time nobody recorded shows none.
  const elapsedStr =
    showsNow || turn.durationMs != null || turn.completedAt
      ? formatDurationMs(getTurnElapsedMs(turn, nowMs))
      : null;
  const limitLast10 = isWorking && settings.chat.stepsWhileWorking === 'last_10' && !showEarlier;

  return (
    <div data-work="" style={{ display: 'flex', flexDirection: 'column', gap: 8, ...style }}>
      {/* SinkWorkLine Header (24px) */}
      <button
        type="button"
        disabled={empty}
        aria-expanded={isOpen}
        onClick={() => setUserExpanded((prev) => (prev === null ? !isOpen : !prev))}
        style={{
          border: 'none',
          background: 'transparent',
          padding: 0,
          margin: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          height: 24,
          minWidth: 0,
          width: '100%',
          overflow: 'hidden',
          textAlign: 'left',
          fontFamily: 'var(--font-sans)',
          fontSize: 13,
          lineHeight: 1.6,
        }}
      >
        {moves ? <SinkSign kind="working" /> : null}
        <span
          className={moves ? 'shim' : undefined}
          style={{
            flex: '0 1 auto',
            minWidth: 0,
            fontWeight: 600,
            // DESIGN.md: the shimmer is its own colour band; a set colour would hide it.
            color: moves ? undefined : 'var(--text-2)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {!showsNow ? summary : moves ? liveAction : 'Waiting for your answer'}
        </span>
        {elapsedStr ? (
          <span style={{ color: 'var(--text-3)', whiteSpace: 'nowrap', flexShrink: 0 }}>
            · {elapsedStr}
          </span>
        ) : null}
        {!showsNow && failedCount > 0 ? (
          <span style={{ color: 'var(--failed)', whiteSpace: 'nowrap', flexShrink: 0 }}>
            · {failedCount} failed
          </span>
        ) : null}
        {empty ? null : (
          <SinkIcon icon={isOpen ? 'chevD' : 'chevR'} size={12} color="var(--text-3)" />
        )}
      </button>

      {/* WorkBlock Body with 2px left bar in harness color */}
      {isOpen && !empty ? (
        <div
          style={{
            borderLeft: '2px solid var(--harness)',
            // The line runs down the middle of the Work line's 15px spinner; items line up with its text.
            marginLeft: 6.5,
            paddingLeft: 14.5,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            minWidth: 0,
          }}
        >
          {segments.map((seg, segIdx) => {
            if (seg.kind === 'thinking') {
              const attached = seg.attachedSteps;
              const pill =
                stepsPanelVisible && attached && attached.length > 0
                  ? {
                      count: attached.length,
                      running: attached.some((s) => s.status === 'running'),
                      onClick: () => onJumpToSteps(turn.id, attached[0].id),
                    }
                  : undefined;

              return (
                <SinkThinkingBlock
                  key={seg.item.id}
                  item={seg.item}
                  opens={settings.chat.thinkingOpen}
                  nowMs={nowMs}
                  stepPill={pill}
                />
              );
            }

            if (seg.kind === 'compaction') {
              return <CompactionRow key={seg.id} state={seg.state} detail={seg.detail} />;
            }

            if (seg.kind === 'notice') {
              return (
                <HarnessNotice key={seg.id} label={seg.event.label} detail={seg.event.detail} />
              );
            }

            if (seg.kind === 'subagent_prose') {
              return (
                <SubagentProseRow
                  key={seg.item.id}
                  item={seg.item}
                  onPhoneFileHref={onPhoneFileHref}
                />
              );
            }

            // seg.kind === 'steps'
            if (stepsPanelVisible) {
              const running = seg.steps.some((s) => s.status === 'running');
              return (
                <div
                  key={`pill-${segIdx}`}
                  style={{ display: 'flex', alignItems: 'center', height: 24 }}
                >
                  <StepCountPill
                    count={seg.steps.length}
                    running={running}
                    onClick={() => onJumpToSteps(turn.id, seg.steps[0]?.id)}
                  />
                </div>
              );
            }

            const total = seg.steps.length;
            const earlierCount = limitLast10 && total > 10 ? total - 10 : 0;
            const earlierSteps = earlierCount > 0 ? seg.steps.slice(0, earlierCount) : [];
            const earlierFailed = earlierSteps.filter(
              (s) => s.status === 'failed' || s.status === 'denied',
            ).length;
            const visibleSteps = earlierCount > 0 ? seg.steps.slice(earlierCount) : seg.steps;

            return (
              <div
                key={`steps-${segIdx}`}
                style={{ display: 'flex', flexDirection: 'column', gap: 2 }}
              >
                {earlierCount > 0 ? (
                  <button
                    type="button"
                    aria-expanded={false}
                    onClick={() => setShowEarlier(true)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      padding: 0,
                      margin: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      height: 28,
                      fontSize: 13,
                      color: 'var(--text-3)',
                      textAlign: 'left',
                    }}
                  >
                    <span>
                      {earlierCount} earlier {earlierCount === 1 ? 'step' : 'steps'}
                    </span>
                    {earlierFailed > 0 ? (
                      <span style={{ color: 'var(--failed)' }}>{earlierFailed} failed</span>
                    ) : null}
                    <SinkIcon icon="chevR" size={12} color="var(--text-3)" />
                  </button>
                ) : null}

                {visibleSteps.map((step) => {
                  const isFailed =
                    step.status === 'failed' ||
                    step.status === 'denied' ||
                    step.status === 'cancelled';
                  const rowOpen = openStepIds[step.id] ?? isFailed;
                  const nested =
                    (step.toolCallId ? nestedByParentId.get(step.toolCallId) : undefined) ??
                    nestedByParentId.get(step.id);

                  return (
                    <StepRow
                      key={step.id}
                      step={step}
                      isOpen={rowOpen}
                      onToggle={handleToggleStep}
                      nowMs={nowMs}
                      nested={nested}
                      openMap={openStepIds}
                      thinkingOpen={settings.chat.thinkingOpen}
                      onPhoneFileHref={onPhoneFileHref}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
