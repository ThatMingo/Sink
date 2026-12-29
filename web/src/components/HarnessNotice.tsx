import { useState } from 'react';
import { SinkIcon } from './primitives';

/**
 * A harness notice in a reply, such as "Subagent completed" with the subagent's report.
 * One line, so a long report never pushes the reply off the screen; a click opens the rest.
 */
export function HarnessNotice({ label, detail }: { label: string; detail?: string | null }) {
  const [open, setOpen] = useState(false);
  const text = detail?.trim() ?? '';
  const long = text.length > 120 || text.includes('\n');
  const oneLine = text.replace(/\s+/g, ' ');

  const line = (
    <>
      {/* A long label ("Subagent started: …") shortens with an ellipsis; it never makes the reply wider. */}
      <span
        title={label}
        style={{
          fontWeight: 600,
          whiteSpace: 'nowrap',
          minWidth: 0,
          flex: '0 1 auto',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {label}
      </span>
      {text && !open ? (
        <span
          data-notice-detail="line"
          style={{
            minWidth: 0,
            flex: '1 1 0',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          · {oneLine}
        </span>
      ) : null}
    </>
  );

  return (
    <div
      data-harness-notice=""
      style={{
        fontSize: 12,
        color: 'var(--text-3)',
        display: 'flex',
        flexDirection: 'column',
        gap: 4,
        minWidth: 0,
      }}
    >
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          style={{
            border: 'none',
            background: 'transparent',
            padding: 0,
            margin: 0,
            font: 'inherit',
            color: 'inherit',
            textAlign: 'left',
            display: 'flex',
            alignItems: 'baseline',
            gap: 6,
            minWidth: 0,
            width: '100%',
            cursor: 'pointer',
          }}
        >
          {line}
          <span style={{ flexShrink: 0, alignSelf: 'center', display: 'inline-flex' }}>
            <SinkIcon icon={open ? 'chevD' : 'chevR'} size={12} color="var(--text-3)" />
          </span>
        </button>
      ) : (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}>{line}</div>
      )}
      {long && open ? (
        <div
          data-notice-detail="full"
          style={{
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            maxHeight: 240,
            overflowY: 'auto',
            padding: '8px 12px',
            background: 'var(--surface-1)',
            borderRadius: 'var(--radius-12)',
          }}
        >
          {text}
        </div>
      ) : null}
    </div>
  );
}
