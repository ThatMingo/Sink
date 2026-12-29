import type { ReactNode } from 'react';

/** The pieces every Settings section is built from: a group heading and a setting's row. */

export function SettingGroupHeader({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <div
      style={{
        minHeight: 34,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        gap: 8,
        padding: '10px 8px 4px',
        fontSize: 13,
        lineHeight: '18px',
        fontWeight: 700,
        color: 'var(--text-3)',
        minWidth: 0,
      }}
    >
      <span style={{ minWidth: 0 }}>{title}</span>
      {right ? <div style={{ flexShrink: 0 }}>{right}</div> : null}
    </div>
  );
}

/** The least a row's words keep beside its control. */
export const CONTROL_ROW_WORDS = '40%';

export function SettingRow({
  id,
  highlighted,
  label,
  sub,
  inlineNote,
  inlineTone = 'muted',
  control,
}: {
  id?: string;
  highlighted?: boolean;
  label: string;
  sub?: ReactNode;
  inlineNote?: string;
  inlineTone?: 'muted' | 'warn' | 'failed';
  control: ReactNode;
}) {
  return (
    <div
      id={id ? `setting-${id}` : undefined}
      style={{
        minHeight: sub ? 54 : 44,
        flexShrink: 0,
        padding: sub ? '8px 8px' : '4px 8px',
        borderRadius: 'var(--radius-12)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        minWidth: 0,
        background: highlighted ? 'var(--surface-4)' : 'transparent',
        boxShadow: highlighted ? 'inset 0 0 0 2px var(--outline-focus)' : undefined,
      }}
    >
      <div
        style={{
          flex: 1,
          // A long control (a model's name) gets shorter before the words beside it get narrower than this.
          minWidth: CONTROL_ROW_WORDS,
          display: 'flex',
          flexDirection: 'column',
          gap: 3,
        }}
      >
        <div
          style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap', minWidth: 0 }}
        >
          <span
            style={{
              fontSize: 14,
              lineHeight: '20px',
              fontWeight: 400,
              color: 'var(--text-1)',
            }}
          >
            {label}
          </span>
          {inlineNote ? (
            <span
              style={{
                fontSize: 13,
                lineHeight: '18px',
                fontWeight: 600,
                color:
                  inlineTone === 'warn'
                    ? 'var(--warning)'
                    : inlineTone === 'failed'
                      ? 'var(--failed)'
                      : 'var(--text-3)',
              }}
            >
              {inlineNote}
            </span>
          ) : null}
        </div>
        {sub ? (
          <span
            style={{
              fontSize: 13,
              lineHeight: '19px',
              color: 'var(--text-3)',
              wordBreak: 'break-word',
            }}
          >
            {sub}
          </span>
        ) : null}
      </div>
      <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 8 }}>{control}</div>
    </div>
  );
}
