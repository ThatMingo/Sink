import type { CSSProperties, ReactNode } from 'react';
import type { SinkIconName } from './icons';
import { SinkButton } from './SinkButton';
import { CORNER_CLIP, CLOSE_ROOM } from '../panelPadding';
import { SinkIcon } from './SinkIcon';
import { SinkIconButton, type SinkIconButtonTone } from './SinkIconButton';
import { SinkPill } from './SinkPill';
import { SinkToggle } from './SinkToggle';

export interface SinkPanelHeaderButton {
  icon: SinkIconName;
  label: string;
  onClick?: () => void;
  active?: boolean;
  tone?: SinkIconButtonTone;
  iconSize?: number;
  disabled?: boolean;
  spin?: boolean;
}

export interface SinkPanelHeaderToggle {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

export interface SinkPanelHeaderProps {
  title: string;
  count?: string | number;
  context?: string;
  sub?: string;
  /** Show dropdown chevron next to title (e.g. project/branch picker header) */
  chevron?: boolean;
  onTitleClick?: () => void;
  buttons?: SinkPanelHeaderButton[];
  pill?: string;
  toggle?: SinkPanelHeaderToggle;
  /** Optional S secondary button at the right end */
  action?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  /** Optional extra trailing controls */
  trailing?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export function SinkPanelHeader({
  title,
  count,
  context,
  sub,
  chevron = false,
  onTitleClick,
  buttons,
  pill,
  toggle,
  action,
  onAction,
  actionDisabled = false,
  trailing,
  className,
  style,
}: SinkPanelHeaderProps) {
  const titleContent = (
    <>
      <span
        style={{
          minWidth: 0,
          fontSize: 19,
          lineHeight: '30px',
          fontWeight: 800,
          color: 'var(--text-1)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {title}
      </span>
      {chevron ? <SinkIcon icon="chevD" size={12} color="var(--text-3)" /> : null}
      {count !== undefined && count !== '' ? (
        <span
          style={{
            fontSize: 13,
            lineHeight: '30px',
            fontWeight: 700,
            color: 'var(--text-3)',
            flexShrink: 0,
          }}
        >
          {count}
        </span>
      ) : null}
    </>
  );

  return (
    <div
      className={className}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        width: '100%',
        boxSizing: 'border-box',
        padding: '2px 2px 4px 8px',
        fontFamily: 'var(--font-sans)',
        lineHeight: 1.4,
        flexShrink: 0,
        ...style,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          height: 30,
          minWidth: 0,
          marginRight: CLOSE_ROOM,
          overflow: CORNER_CLIP,
        }}
      >
        {onTitleClick ? (
          <button
            type="button"
            onClick={onTitleClick}
            style={{
              flex: '1 1 auto',
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              border: 'none',
              background: 'transparent',
              padding: 0,
              margin: 0,
              textAlign: 'left',
            }}
          >
            {titleContent}
          </button>
        ) : (
          <span
            style={{
              flex: '1 1 auto',
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            {titleContent}
          </span>
        )}

        {context ? (
          <span
            style={{
              // Gives up its room before the title does.
              flexShrink: 1000,
              minWidth: 0,
              fontSize: 13,
              color: 'var(--text-3)',
              whiteSpace: 'nowrap',
              maxWidth: 180,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {context}
          </span>
        ) : null}

        {pill ? <SinkPill kind="status" label={pill} /> : null}

        {toggle ? (
          <SinkToggle
            checked={toggle.checked}
            onChange={toggle.onChange}
            label={toggle.label}
            disabled={toggle.disabled}
          />
        ) : null}

        {buttons && buttons.length > 0 ? (
          <span
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              flexShrink: 0,
            }}
          >
            {buttons.map((b, idx) => (
              <SinkIconButton
                key={`${b.icon}-${b.label}-${idx}`}
                icon={b.icon}
                label={b.label}
                size="M"
                tone={b.tone ?? 'normal'}
                active={b.active}
                iconSize={b.iconSize}
                disabled={b.disabled}
                spin={b.spin}
                onClick={b.onClick}
              />
            ))}
          </span>
        ) : null}

        {action ? (
          <SinkButton
            kind="secondary"
            surface="panel"
            size="S"
            label={action}
            disabled={actionDisabled}
            onClick={onAction}
          />
        ) : null}

        {trailing}
      </div>

      {sub ? <span style={{ fontSize: 13, color: 'var(--text-3)' }}>{sub}</span> : null}
    </div>
  );
}
