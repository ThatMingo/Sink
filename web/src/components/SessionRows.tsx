import { useState } from 'react';
import type { Session } from '@sink/shared';
import { helpersRowLabel } from '../lib/helper-rows';
import { showsWorking } from '../lib/session-works';
import { SinkIcon, SinkPill, SinkSign, type SinkSignKind } from './primitives';

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const days = Math.floor(hr / 24);
  if (days < 30) return `${days}d`;
  const months = Math.floor(days / 30);
  return `${months}mo`;
}

function collectSessionSigns(session: Session): SinkSignKind[] {
  const result: SinkSignKind[] = [];
  if (session.signs.approval) result.push('approval');
  if (showsWorking(session)) result.push('working');
  if (session.signs.workingOutside) result.push('outside');
  if (session.signs.failed) result.push('failed');
  if (session.signs.newMessages) result.push('new');
  if (session.readOnly || session.signs.readOnly) result.push('lock');
  return result.slice(0, 2);
}

/** The signs a closed row shows for the rows inside it. */
export function collectProjectSigns(projectSessions: Session[]): SinkSignKind[] {
  const priority: SinkSignKind[] = [];
  if (projectSessions.some((s) => s.signs.approval)) priority.push('approval');
  if (projectSessions.some(showsWorking)) priority.push('working');
  if (projectSessions.some((s) => s.signs.workingOutside)) priority.push('outside');
  if (projectSessions.some((s) => s.signs.failed)) priority.push('failed');
  if (projectSessions.some((s) => s.signs.newMessages)) priority.push('new');
  return priority.slice(0, 2);
}

/** The dot next to a harness icon: green while the harness is on there. Hovering says it in words. */
export function HarnessDot({ on, label }: { on: boolean; label: string }) {
  return (
    <span title={label} style={{ display: 'inline-flex', flexShrink: 0 }}>
      <SinkSign kind={on ? 'dotOn' : 'dotOff'} ariaLabel={label} />
    </span>
  );
}

/** The dot stands this far to the left of a row's indent. */
const DOT_ROOM = 16;

/** One chat in the Project–Sessions Panel's tree. */
export function SessionRow({
  session,
  selected,
  connected,
  dot,
  badge,
  harnessColor,
  indent,
  onOpen,
  onMenu,
}: {
  session: Session;
  selected: boolean;
  connected: boolean;
  /** Whether the harness is on for this chat, and the words for it. */
  dot: { on: boolean; label: string };
  /** The harness's letters, or null where the row above already names the harness. */
  badge: string | null;
  harnessColor: string;
  indent: number;
  onOpen: () => void;
  onMenu: (x: number, y: number) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const dimmed = session.readOnly || !connected;
  const signs = collectSessionSigns(session);
  const displayName = session.customLabel || session.title || 'Untitled session';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onMenu(e.clientX, e.clientY);
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        height: 37,
        borderRadius: 'var(--radius-12)',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: `0 12px 0 ${indent}px`,
        background: selected ? 'var(--surface-4)' : hovered ? 'var(--surface-3)' : 'transparent',
        cursor: 'pointer',
        userSelect: 'none',
        minWidth: 0,
        flexShrink: 0,
      }}
    >
      {badge ? (
        <span
          style={{
            marginLeft: -DOT_ROOM,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            flexShrink: 0,
          }}
        >
          <HarnessDot {...dot} />
          <SinkSign kind="badge" size="m" text={badge} harness={harnessColor} dim={dimmed} />
        </span>
      ) : (
        <span style={{ marginLeft: -DOT_ROOM, display: 'inline-flex', flexShrink: 0 }}>
          <HarnessDot {...dot} />
        </span>
      )}

      {session.pinned ? (
        <span style={{ marginRight: -4, display: 'inline-flex', flexShrink: 0 }}>
          <SinkSign kind="pin" />
        </span>
      ) : null}

      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 14,
          fontWeight: selected ? 600 : 400,
          color: selected ? 'var(--text-1)' : dimmed ? 'var(--text-4)' : 'var(--text-2)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {displayName}
      </span>

      {session.worktreeBranch ? (
        <SinkPill kind="tag" icon="branch" label={session.worktreeBranch} fit limit={72} />
      ) : null}

      <span
        style={{
          fontSize: 11,
          fontWeight: 400,
          color: 'var(--text-3)',
          flexShrink: 0,
        }}
      >
        {formatRelativeTime(session.lastActivityAt)}
      </span>

      {signs.map((sg, idx) => (
        <SinkSign key={`${sg}-${idx}`} kind={sg} />
      ))}
    </div>
  );
}

/** Stands under a chat whose agent asked other agents, and opens or closes the rows of those helper chats. */
export function HelpersRow({
  helpers,
  open,
  selected,
  indent,
  onToggle,
}: {
  helpers: Session[];
  open: boolean;
  /** The open chat is one of these, and its own row is folded away. */
  selected: boolean;
  /** The indent of the helper chats' rows: the arrow stands in line with their dots. */
  indent: number;
  onToggle: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const signs = open ? [] : collectProjectSigns(helpers);
  return (
    <button
      type="button"
      aria-expanded={open}
      data-sink-helpers=""
      onClick={onToggle}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        height: 28,
        border: 'none',
        borderRadius: 'var(--radius-12)',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: `0 12px 0 ${indent - DOT_ROOM}px`,
        background: selected ? 'var(--surface-4)' : hovered ? 'var(--surface-3)' : 'transparent',
        color: 'var(--text-3)',
        fontSize: 12,
        textAlign: 'left',
        cursor: 'pointer',
        userSelect: 'none',
        minWidth: 0,
        flexShrink: 0,
      }}
    >
      <span
        style={{
          display: 'inline-flex',
          transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
          flexShrink: 0,
        }}
      >
        <SinkIcon icon="chevR" size={10} color="var(--text-3)" />
      </span>
      <span
        style={{
          flex: 1,
          minWidth: 0,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {helpersRowLabel(helpers)}
      </span>
      {signs.map((kind) => (
        <SinkSign key={kind} kind={kind} />
      ))}
    </button>
  );
}
