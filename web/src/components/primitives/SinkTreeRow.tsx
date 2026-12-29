import {
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { SinkIcon } from './SinkIcon';
import { SinkIconButton } from './SinkIconButton';
import type { SinkIconName } from './icons';

export interface SinkTreeRowAction {
  icon: SinkIconName;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
}

export interface SinkTreeRowProps {
  label: ReactNode;
  detail?: string;
  icon?: SinkIconName;
  depth?: number;
  chevron?: 'none' | 'closed' | 'open';
  selected?: boolean;
  target?: boolean;
  dimmed?: boolean;
  add?: number;
  del?: number;
  note?: string;
  /** Optional 2px left accent bar (e.g. active session's harness color on agent-changed files). */
  barColor?: string;
  /** Shown at the right end, such as a file's Git letter. */
  mark?: ReactNode;
  actions?: SinkTreeRowAction[];
  title?: string;
  labelColor?: string;
  onClick?: (e: MouseEvent | KeyboardEvent) => void;
  onDoubleClick?: () => void;
  onContextMenu?: (e: MouseEvent) => void;
  style?: CSSProperties;
  rowProps?: Record<string, unknown>;
}

/** SinkRow, tree kind: 29 tall, radius-10. */
export function SinkTreeRow({
  label,
  detail,
  icon = 'file',
  depth = 0,
  chevron = 'none',
  selected = false,
  target = false,
  dimmed = false,
  add,
  del,
  note,
  barColor,
  mark,
  actions,
  title,
  labelColor,
  onClick,
  onDoubleClick,
  onContextMenu,
  style,
  rowProps,
}: SinkTreeRowProps) {
  const [hover, setHover] = useState(false);
  const strong = selected || target;
  const quiet = dimmed ? 'var(--text-4)' : 'var(--text-3)';
  return (
    <div
      role="button"
      tabIndex={0}
      title={title}
      data-sink-tree-row=""
      data-selected={selected ? 'true' : undefined}
      aria-disabled={dimmed || undefined}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick?.(e);
        }
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHover(false);
      }}
      {...rowProps}
      style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        height: 29,
        flexShrink: 0,
        minWidth: 0,
        boxSizing: 'border-box',
        padding: `0 10px 0 ${8 + 16 * depth}px`,
        borderRadius: 'var(--radius-10)',
        fontSize: 14,
        cursor: onClick && !dimmed ? 'pointer' : 'default',
        background: strong
          ? 'var(--surface-4)'
          : hover && !dimmed
            ? 'var(--surface-3)'
            : 'transparent',
        boxShadow: target
          ? 'inset 0 0 0 2px color-mix(in srgb, var(--text-1) 60%, transparent)'
          : undefined,
        ...style,
      }}
    >
      {barColor ? (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 2,
            top: 5,
            bottom: 5,
            width: 2,
            borderRadius: 1,
            background: barColor,
          }}
        />
      ) : null}
      <span
        style={{
          width: 10,
          flexShrink: 0,
          display: 'inline-flex',
          justifyContent: 'center',
          transform: chevron === 'open' ? 'rotate(90deg)' : undefined,
        }}
      >
        {chevron !== 'none' ? <SinkIcon icon="chevR" size={10} color="var(--text-3)" /> : null}
      </span>
      <SinkIcon icon={icon} size={15} color={quiet} />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span
          style={{
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            color: dimmed
              ? 'var(--text-4)'
              : (labelColor ?? (strong ? 'var(--text-1)' : 'var(--text-2)')),
            textDecoration: note === 'deleted' ? 'line-through' : undefined,
          }}
        >
          {label}
        </span>
        {detail ? (
          <span
            style={{
              fontSize: 12,
              color: quiet,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              minWidth: 0,
            }}
          >
            {detail}
          </span>
        ) : null}
      </span>
      {note ? <span style={{ flexShrink: 0, fontSize: 12, color: quiet }}>{note}</span> : null}
      {add !== undefined || del !== undefined ? (
        <span
          style={{
            flexShrink: 0,
            display: 'flex',
            gap: 6,
            fontFamily: 'var(--font-mono)',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          <span style={{ color: dimmed ? 'var(--text-4)' : 'var(--git-added)' }}>+{add ?? 0}</span>
          <span style={{ color: dimmed ? 'var(--text-4)' : 'var(--git-removed)' }}>
            −{del ?? 0}
          </span>
        </span>
      ) : null}
      {mark}
      {hover && actions && actions.length > 0 ? (
        <span style={{ display: 'flex', marginRight: -6 }}>
          {actions.map((a) => (
            <SinkIconButton
              key={a.label}
              icon={a.icon}
              size="S"
              label={a.label}
              disabled={a.disabled}
              onClick={(e) => {
                e.stopPropagation();
                a.onClick?.();
              }}
            />
          ))}
        </span>
      ) : null}
    </div>
  );
}
