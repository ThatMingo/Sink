import { useMemo, useState } from 'react';
import { startOfOutput } from '../lib/step-rows';
import { SinkIcon } from './primitives';

/** How much of an output shows before a click: in a row someone opened, and in one that opened by itself. */
const OPENED = { lines: 16, letters: 1600 };
export const OPENED_ITSELF = { lines: 5, letters: 300 };

/** A step's input, output or error in its open row. A long one shows its start; one click shows it all. */
export function StepOutputBox({
  text,
  label,
  tone = 'normal',
  short = false,
}: {
  text: string;
  label?: string;
  tone?: 'normal' | 'error';
  /** In a row that opened by itself. */
  short?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const cut = useMemo(() => startOfOutput(text, short ? OPENED_ITSELF : OPENED), [text, short]);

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
      <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
        {cut && !expanded ? cut.start : text}
      </div>
      {cut ? (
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
          {expanded
            ? 'Collapse output'
            : cut.moreLines
              ? `Show ${cut.moreLines} more ${cut.moreLines === 1 ? 'line' : 'lines'}`
              : 'Show all'}
          <SinkIcon icon={expanded ? 'chevU' : 'chevD'} size={12} color="var(--text-3)" />
        </button>
      ) : null}
    </div>
  );
}
