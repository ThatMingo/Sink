import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  harnessInfo,
  type ApprovalRequest,
  type FilesChangedEntry,
  type HarnessStatus,
  type Project,
  type Session,
  type SinkSettings,
  type Turn,
} from '@sink/shared';
import { showSubagent, subagentModelLabel } from '../lib/subagent-page';
import { buildActivity, formatClock, type ActivityEntry } from '../lib/activity';
import { resolveHarnessHex } from './ApprovalCard';
import { PanelScroll, PanelShell } from './PanelShell';
import { SinkEmptyState, SinkPanelHeader, SinkSign } from './primitives';

export interface AgentActivityPanelProps {
  sessions: Session[];
  projects: Project[];
  approvals: ApprovalRequest[];
  turnsBySession: Record<string, Turn[]>;
  harnesses: HarnessStatus[];
  settings: SinkSettings;
  onSelectSession: (projectId: string, sessionId: string) => void;
}

const oneLine = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;

const CHIP_GAP = 6;
/** More than these never fit in one row, so no more are measured. */
const MOST_IN_A_ROW = 20;

const chip = {
  height: 24,
  boxSizing: 'border-box',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '0 8px',
  borderRadius: 'var(--radius-6)',
  background: 'var(--surface-4)',
  fontFamily: 'var(--font-mono)',
  fontSize: 12,
  whiteSpace: 'nowrap',
  flexShrink: 0,
} as const;

function FileChip({ file, mayShorten }: { file: FilesChangedEntry; mayShorten?: boolean }) {
  return (
    <span title={file.path} style={mayShorten ? { ...chip, flexShrink: 1, minWidth: 0 } : chip}>
      <span style={{ ...oneLine, minWidth: 0, color: 'var(--text-2)' }}>
        {file.path.split('/').pop()}
      </span>
      {file.additions > 0 ? (
        <span style={{ fontWeight: 600, color: 'var(--git-added)' }}>+{file.additions}</span>
      ) : null}
      {file.deletions > 0 ? (
        <span style={{ fontWeight: 600, color: 'var(--git-removed)' }}>−{file.deletions}</span>
      ) : null}
    </span>
  );
}

const moreStyle = { flexShrink: 0, fontSize: 12, whiteSpace: 'nowrap' } as const;

/** One row of edited files, whatever the card's width: the newest first, as many as fit whole, then how many more. */
function EditedFiles({ files }: { files: FilesChangedEntry[] }) {
  const row = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState(1);
  useLayoutEffect(() => {
    if (!row.current || !ruler.current) return;
    const room = row.current;
    const measure = () => {
      const [more, ...chips] = [...(ruler.current?.children ?? [])].map(
        (el) => el.getBoundingClientRect().width,
      );
      let used = 0;
      let count = 0;
      for (const width of chips) {
        used += width + (count > 0 ? CHIP_GAP : 0);
        const rest = count + 1 < files.length ? CHIP_GAP + more : 0;
        if (used + rest > room.getBoundingClientRect().width) break;
        count += 1;
      }
      // The newest always shows, cut short when it has to be.
      setFit(Math.max(1, count));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(room);
    // The font may come in later than the card.
    watch.observe(ruler.current);
    return () => watch.disconnect();
  }, [files]);
  const rest = files.slice(fit);
  return (
    <span
      ref={row}
      data-edited-files=""
      style={{ position: 'relative', display: 'flex', width: '100%', overflow: 'hidden' }}
    >
      <span
        ref={ruler}
        aria-hidden="true"
        style={{ position: 'absolute', visibility: 'hidden', display: 'flex' }}
      >
        <span style={moreStyle}>+{files.length} more</span>
        {files.slice(0, MOST_IN_A_ROW).map((f) => (
          <FileChip key={f.path} file={f} />
        ))}
      </span>
      <span
        style={{ display: 'flex', alignItems: 'center', gap: CHIP_GAP, minWidth: 0, width: '100%' }}
      >
        {files.slice(0, fit).map((f) => (
          <FileChip key={f.path} file={f} mayShorten={fit === 1} />
        ))}
        {rest.length > 0 ? (
          <span
            title={rest.map((f) => f.path).join('\n')}
            style={{ ...moreStyle, color: 'var(--text-3)' }}
          >
            +{rest.length} more
          </span>
        ) : null}
      </span>
    </span>
  );
}

function ActivityCard({
  entry,
  settings,
  badge,
  harnessName,
  nowMs,
  onOpen,
}: {
  entry: ActivityEntry;
  settings: SinkSettings;
  badge: string;
  harnessName: string;
  nowMs: number;
  onOpen: () => void;
}) {
  const color = resolveHarnessHex(entry.session.harnessId, settings.harnesses.colors);
  const inSink = entry.state !== 'outside';
  const model = subagentModelLabel(entry.model, settings.providers ?? []);
  return (
    <button
      type="button"
      onClick={onOpen}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        width: '100%',
        flexShrink: 0,
        boxSizing: 'border-box',
        padding: 12,
        border: 'none',
        borderRadius: 'var(--radius-16)',
        background: 'var(--surface-3)',
        color: 'var(--text-1)',
        fontFamily: 'inherit',
        fontSize: 14,
        lineHeight: 1.5,
        textAlign: 'left',
        cursor: 'pointer',
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%' }}>
        <SinkSign kind="badge" size="s" text={badge} harness={color} />
        <span
          title={[entry.projectName, harnessName, model].filter(Boolean).join(' · ')}
          style={{ flex: 1, minWidth: 0, display: 'flex', fontSize: 13, color: 'var(--text-3)' }}
        >
          {/* A long project name never pushes the model away: it takes half the room at most. */}
          <span style={{ ...oneLine, flexShrink: 0, maxWidth: '50%' }}>{entry.projectName}</span>
          <span style={{ flexShrink: 0, whiteSpace: 'pre' }}> · </span>
          {/* The badge says the harness already; its name stands here only while the model isn't known. */}
          <span
            data-subagent-model={entry.agentId ? '' : undefined}
            style={{ ...oneLine, minWidth: 0 }}
          >
            {model ?? harnessName}
          </span>
        </span>
        {inSink && entry.startedAt ? (
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text-3)' }}>
            {formatClock(nowMs - Date.parse(entry.startedAt))}
          </span>
        ) : null}
      </span>
      <span style={{ fontSize: 15, fontWeight: 700, overflowWrap: 'anywhere' }}>{entry.title}</span>
      {inSink ? (
        <span
          style={{
            display: 'flex',
            alignItems: 'baseline',
            gap: 6,
            minWidth: 0,
            maxWidth: '100%',
            fontSize: 13,
            whiteSpace: 'nowrap',
          }}
        >
          <span
            style={{
              flexShrink: 0,
              color: entry.state === 'waiting' ? 'var(--warning)' : 'var(--text-2)',
            }}
          >
            {entry.verb}
          </span>
          <span
            style={{
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
            }}
          >
            {entry.object}
          </span>
        </span>
      ) : (
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 13,
            color: 'var(--text-3)',
          }}
        >
          <SinkSign kind="outside" />
          Working outside Sink
        </span>
      )}
      {inSink && entry.files.length > 0 ? <EditedFiles files={entry.files} /> : null}
      {inSink ? (
        <span
          aria-hidden="true"
          style={{
            position: 'relative',
            display: 'block',
            width: '100%',
            height: 3,
            marginTop: 2,
            borderRadius: 999,
            background: 'var(--surface-4)',
            overflow: 'hidden',
          }}
        >
          <span
            className={entry.state === 'working' ? 'sink-work-line' : undefined}
            style={
              entry.state === 'working'
                ? { background: color }
                : {
                    position: 'absolute',
                    inset: 0,
                    borderRadius: 999,
                    opacity: 0.4,
                    background: color,
                  }
            }
          />
        </span>
      ) : null}
    </button>
  );
}

export function AgentActivityPanel({
  sessions,
  projects,
  approvals,
  turnsBySession,
  harnesses,
  settings,
  onSelectSession,
}: AgentActivityPanelProps) {
  const { waiting, working } = useMemo(
    () => buildActivity(sessions, projects, approvals, turnsBySession),
    [sessions, projects, approvals, turnsBySession],
  );
  const going = waiting.length + working.length > 0;
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!going) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [going]);

  // With only working agents their number stands beside the title, and the group needs no name of its own.
  const onlyWorking = waiting.length === 0 && working.length > 0;

  const group = (title: string, entries: ActivityEntry[]) =>
    entries.length > 0 ? (
      <div
        role="group"
        aria-label={title}
        style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        {onlyWorking ? null : (
          <span style={{ padding: '0 8px', fontSize: 13, fontWeight: 700, color: 'var(--text-3)' }}>
            {title} {entries.length}
          </span>
        )}
        {entries.map((entry) => {
          const info = harnessInfo(entry.session.harnessId, settings.harnesses.added);
          const status = harnesses.find((h) => h.id === entry.session.harnessId);
          return (
            <ActivityCard
              key={entry.agentId ? `${entry.session.id}:${entry.agentId}` : entry.session.id}
              entry={entry}
              settings={settings}
              badge={status?.badge ?? info.badge}
              harnessName={status?.displayName ?? info.displayName}
              nowMs={nowMs}
              onOpen={() => {
                // A subagent's card opens its page over its chat, any other card the chat itself.
                const { stepId, session } = entry;
                showSubagent(stepId ? { sessionId: session.id, stepId } : null);
                onSelectSession(session.projectId, session.id);
              }}
            />
          );
        })}
      </div>
    ) : null;

  return (
    <PanelShell label="Agent Activity">
      <SinkPanelHeader title="Agent Activity" count={onlyWorking ? working.length : undefined} />
      {going ? (
        <PanelScroll gap={10}>
          {group('Waiting for you', waiting)}
          {group('Working', working)}
        </PanelScroll>
      ) : (
        <SinkEmptyState
          title="No agent is working"
          line="Working sessions from every project show here."
        />
      )}
    </PanelShell>
  );
}
