import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { Session, Turn } from '@sink/shared';
import { anotherVersionWorks } from '../lib/helper-rows';
import { works } from '../lib/session-works';
import { SinkButton, SinkIcon, SinkTooltip } from './primitives';
import { UndoTurnDialog } from './UndoTurnDialog';

const FIRST_FILES = 3;
export const CODE_EDITOR_OFF = 'Turn on the Code Editor to open files.';

export function undoRefusal(
  session: Session | null,
  sessions: readonly Session[],
): string | undefined {
  if (!session) return undefined;
  if (session.readOnly) return 'This session is read-only.';
  if (session.activeTurnId || works(session))
    return 'Undo turn works once the session is done working.';
  if (anotherVersionWorks(sessions, session))
    return 'Undo turn works once the other version of this chat is done working.';
  return undefined;
}

/** The end of a reply: its changed files and Undo turn, or only Undo turn while the Panel shows them. */
export function FilesChanged({
  turn,
  refusal,
  hideList,
  onOpenFile,
}: {
  turn: Turn;
  /** Why Undo turn can't be pressed now (undoRefusal). */
  refusal?: string;
  hideList: boolean;
  /** Missing while the Code Editor is Off. */
  onOpenFile?: (path: string, turnId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState(false);
  const files = turn.filesChanged ?? [];
  if (files.length === 0 && !turn.canUndo && !turn.undone) return null;

  const undo = turn.undone ? (
    <span style={{ fontSize: 13, color: 'var(--text-3)' }}>Turn undone</span>
  ) : turn.canUndo ? (
    <SinkTooltip label={refusal}>
      <SinkButton
        kind="secondary"
        size="S"
        surface="popup"
        icon="undo"
        label="Undo turn"
        disabled={Boolean(refusal)}
        onClick={() => setAsking(true)}
      />
    </SinkTooltip>
  ) : null;

  const showList = files.length > 0 && !hideList;
  const shown = all ? files : files.slice(0, FIRST_FILES);
  const more = files.length - shown.length;
  const sum = (key: 'additions' | 'deletions') => files.reduce((n, f) => n + f[key], 0);
  const count = { fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 600 } as const;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {showList ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            boxSizing: 'border-box',
            padding: '8px 12px',
            borderRadius: 'var(--radius-12)',
            background: 'var(--surface-3)',
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              minHeight: 28,
              marginBottom: 2,
            }}
          >
            <span style={{ fontWeight: 700 }}>Files changed</span>
            <span style={{ color: 'var(--text-3)' }}>
              · {files.length} {files.length === 1 ? 'file' : 'files'}
            </span>
            <span style={{ ...count, color: 'var(--git-added)' }}>+{sum('additions')}</span>
            <span style={{ ...count, color: 'var(--git-removed)' }}>−{sum('deletions')}</span>
            <span style={{ flex: 1 }} />
            {undo}
          </div>
          {shown.map((f) => {
            const at = f.path.lastIndexOf('/') + 1;
            const deleted = f.status === 'deleted';
            const note = deleted ? 'deleted' : f.status === 'added' ? 'new' : null;
            return (
              <SinkTooltip key={f.path} label={onOpenFile ? undefined : CODE_EDITOR_OFF}>
                <div
                  role={onOpenFile ? 'button' : undefined}
                  tabIndex={onOpenFile ? 0 : undefined}
                  onClick={() => onOpenFile?.(f.path, turn.id)}
                  onKeyDown={(e) => e.key === 'Enter' && onOpenFile?.(f.path, turn.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    height: 28,
                    minWidth: 0,
                    cursor: onOpenFile ? 'pointer' : 'default',
                    opacity: onOpenFile ? 1 : 'var(--opacity-dim, 0.4)',
                  }}
                >
                  <SinkIcon icon="file" size={15} color="var(--text-3)" />
                  <span
                    title={f.path}
                    style={{
                      minWidth: 0,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 12,
                      color: f.undone || turn.undone ? 'var(--text-3)' : 'var(--text-1)',
                      textDecoration: deleted ? 'line-through' : undefined,
                    }}
                  >
                    <span style={{ color: 'var(--text-3)' }}>{f.path.slice(0, at)}</span>
                    {f.path.slice(at)}
                  </span>
                  {note ? <span style={{ color: 'var(--text-3)' }}>{note}</span> : null}
                  <span style={{ ...count, color: 'var(--git-added)' }}>+{f.additions}</span>
                  <span style={{ ...count, color: 'var(--git-removed)' }}>−{f.deletions}</span>
                </div>
              </SinkTooltip>
            );
          })}
          {more > 0 ? (
            <button
              type="button"
              aria-expanded={false}
              onClick={() => setAll(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                height: 28,
                padding: 0,
                border: 'none',
                background: 'none',
                font: 'inherit',
                color: 'var(--text-3)',
                cursor: 'pointer',
              }}
            >
              Show {more} more {more === 1 ? 'file' : 'files'}
              <SinkIcon icon="chevD" size={12} color="var(--text-3)" />
            </button>
          ) : null}
        </div>
      ) : undo ? (
        <div style={{ display: 'flex' }}>{undo}</div>
      ) : null}
      {turn.undone && turn.undoSkipped && turn.undoSkipped.length > 0 ? (
        <div style={{ fontSize: 13, color: 'var(--text-3)' }}>
          Skipped: {turn.undoSkipped.map((s) => `${s.name} (${s.reason})`).join(', ')}
        </div>
      ) : null}
      {/* Over the whole window: a turn draws only inside its own box (rest-turns.ts). */}
      {asking
        ? createPortal(
            <UndoTurnDialog
              sessionId={turn.sessionId}
              turnId={turn.id}
              onClose={() => setAsking(false)}
            />,
            document.body,
          )
        : null}
    </div>
  );
}
