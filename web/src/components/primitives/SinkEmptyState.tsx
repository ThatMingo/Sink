import type { CSSProperties } from 'react';
import { SinkButton } from './SinkButton';

export interface SinkEmptyStateProps {
  title: string;
  line?: string;
  /** Optional S secondary action button label (only when one action fills the Panel) */
  action?: string;
  actionMinSize?: 'B';
  onAction?: () => void;
  className?: string;
  style?: CSSProperties;
}

export function SinkEmptyState({
  title,
  line,
  action,
  actionMinSize,
  onAction,
  className,
  style,
}: SinkEmptyStateProps) {
  return (
    <div
      className={className}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        flex: 1,
        minHeight: 140,
        width: '100%',
        gap: 4,
        boxSizing: 'border-box',
        padding: '0 20px',
        textAlign: 'center',
        fontFamily: 'var(--font-sans)',
        lineHeight: 1.5,
        ...style,
      }}
    >
      <span
        style={{
          fontSize: 14,
          fontWeight: 600,
          color: 'var(--text-2)',
          textWrap: 'balance',
        }}
      >
        {title}
      </span>
      {line ? (
        <span
          style={{
            fontSize: 13,
            fontWeight: 400,
            color: 'var(--text-3)',
            textWrap: 'balance',
          }}
        >
          {line}
        </span>
      ) : null}
      {action ? (
        <span style={{ display: 'flex', marginTop: 8 }}>
          <SinkButton
            kind="secondary"
            surface="panel"
            size="S"
            label={action}
            minSize={actionMinSize}
            onClick={onAction}
          />
        </span>
      ) : null}
    </div>
  );
}
