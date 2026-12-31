import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { dimsWindow } from '../../lib/loaded-theme';
import type { SinkIconName } from './icons';
import { SinkButton } from './SinkButton';
import { SinkIcon } from './SinkIcon';
import { SinkSign } from './SinkSign';
import { SinkTextField } from './SinkTextField';
import { SinkToggle } from './SinkToggle';

export type SinkDialogKind = 'confirm' | 'delete' | 'field' | 'changes';

export interface SinkDialogFileRow {
  label: string;
  detail?: string;
  icon?: SinkIconName;
}

export interface SinkDialogChangeRow {
  section: string;
  setting: string;
  old?: string;
  next?: string;
  note?: string;
  tone?: 'muted' | 'warn';
  toggle?: boolean;
  toggleLabel?: string;
  onToggle?: (checked: boolean) => void;
}

export interface SinkDialogFieldConfig {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  error?: string;
  label?: string;
  autoFocus?: boolean;
}

export interface SinkDialogProps {
  open?: boolean;
  /** Wrap in centered full-viewport overlay-dim backdrop (default true) */
  modal?: boolean;
  kind?: SinkDialogKind;
  buttonMinSize?: 'B';
  danger?: boolean;
  title: string;
  /** A small button at the right of the title. */
  titleAction?: ReactNode;
  body?: ReactNode;
  rows?: SinkDialogFileRow[];
  changes?: SinkDialogChangeRow[];
  foot?: string;
  field?: SinkDialogFieldConfig;
  warning?: string;
  cancelLabel?: string;
  secondaryAction?: {
    label: string;
    kind?: 'secondary' | 'destructive';
    disabled?: boolean;
    onClick: () => void;
  };
  okLabel?: string;
  okDisabled?: boolean;
  confirmFirst?: boolean;
  hideCancel?: boolean;
  onCancel?: () => void;
  onConfirm?: () => void;
  width?: string | number;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export function SinkDialog({
  open = true,
  modal = true,
  kind = 'confirm',
  buttonMinSize,
  danger = false,
  title,
  titleAction,
  body,
  rows,
  changes,
  foot,
  field,
  warning,
  cancelLabel = 'Cancel',
  secondaryAction,
  okLabel = 'OK',
  okDisabled = false,
  confirmFirst = false,
  hideCancel = false,
  onCancel,
  onConfirm,
  width = 380,
  children,
  className,
  style,
}: SinkDialogProps) {
  useEffect(() => {
    if (!open || !modal || !onCancel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, modal, onCancel]);

  if (!open) return null;

  const okKind = kind === 'delete' || danger ? 'destructive' : 'main';

  const confirmButton = (
    <SinkButton
      kind={okKind}
      size="M"
      label={okLabel}
      minSize={buttonMinSize}
      disabled={okDisabled}
      onClick={onConfirm}
    />
  );

  const card = (
    <div
      role="dialog"
      aria-modal={modal ? 'true' : undefined}
      aria-label={title}
      className={className}
      onClick={(e) => e.stopPropagation()}
      style={{
        width: typeof width === 'number' ? `${width}px` : width,
        maxWidth: 'calc(100vw - 32px)',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: '20px 20px 16px 20px',
        background: 'var(--surface-3)',
        borderRadius: 'var(--radius-20)',
        fontFamily: 'var(--font-sans)',
        color: 'var(--text-1)',
        fontSize: 14,
        lineHeight: 1.5,
        ...style,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ flex: 1, fontSize: 16, fontWeight: 700, color: 'var(--text-1)' }}>
          {title}
        </span>
        {titleAction}
      </div>

      {body ? <div style={{ color: 'var(--text-2)' }}>{body}</div> : null}

      {kind === 'delete' && rows && rows.length > 0 ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            marginLeft: -26,
          }}
        >
          {rows.map((r, idx) => (
            <div
              key={`${r.label}-${idx}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                height: 29,
                gap: 8,
                padding: '0 10px 0 26px',
                borderRadius: 'var(--radius-10)',
                fontSize: 14,
              }}
            >
              <SinkIcon icon={r.icon ?? 'file'} size={15} color="var(--text-3)" />
              <span
                style={{
                  color: 'var(--text-2)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {r.label}
              </span>
              {r.detail ? (
                <span
                  style={{
                    fontSize: 12,
                    color: 'var(--text-3)',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {r.detail}
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {kind === 'changes' && changes && changes.length > 0 ? (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            padding: '6px 12px',
            background: 'var(--surface-4)',
            borderRadius: 'var(--radius-12)',
            fontSize: 13,
          }}
        >
          {changes.map((c, idx) => (
            <div
              key={`${c.section}-${c.setting}-${idx}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                minHeight: 28,
              }}
            >
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ color: 'var(--text-3)' }}>{c.section} · </span>
                <span style={{ color: 'var(--text-1)' }}>{c.setting}</span>
              </span>
              {c.next !== undefined ? (
                <span
                  style={{
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span style={{ color: 'var(--text-3)' }}>{c.old}</span>
                  <SinkIcon icon="chevR" size={10} color="var(--text-3)" />
                  <span style={{ color: 'var(--text-1)', fontWeight: 600 }}>{c.next}</span>
                </span>
              ) : null}
              {c.note ? (
                <span
                  style={{
                    flexShrink: 0,
                    whiteSpace: 'nowrap',
                    color: c.tone === 'warn' ? 'var(--warning)' : 'var(--text-3)',
                  }}
                >
                  {c.note}
                </span>
              ) : null}
              {c.toggle !== undefined ? (
                <span
                  style={{
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    color: 'var(--text-2)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {c.toggleLabel}
                  <SinkToggle
                    checked={c.toggle}
                    onChange={c.onToggle}
                    label={c.toggleLabel ?? c.setting}
                  />
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {foot ? (
        <span style={{ fontSize: 13, lineHeight: '18px', color: 'var(--text-3)' }}>{foot}</span>
      ) : null}

      {kind === 'field' && field ? (
        <SinkTextField
          kind="field"
          surface="popup"
          value={field.value}
          onChange={field.onChange}
          placeholder={field.placeholder}
          error={field.error}
          label={field.label}
          clearable={false}
          autoFocus={field.autoFocus ?? true}
          // A name that is there already is replaced by typing, as in every rename.
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !okDisabled && onConfirm) {
              e.preventDefault();
              onConfirm();
            }
          }}
        />
      ) : null}

      {children}

      {warning ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8,
            padding: '10px 12px',
            background: 'var(--surface-4)',
            borderRadius: 'var(--radius-12)',
          }}
        >
          <span style={{ display: 'inline-flex', marginTop: 2 }}>
            <SinkSign kind="warning" />
          </span>
          <span style={{ color: 'var(--text-1)' }}>{warning}</span>
        </div>
      ) : null}

      <div
        style={{
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 12,
          marginTop: 4,
        }}
      >
        {confirmFirst ? confirmButton : null}
        {!hideCancel ? (
          <SinkButton
            kind="secondary"
            surface="popup"
            size="M"
            label={cancelLabel}
            minSize={buttonMinSize}
            onClick={onCancel}
          />
        ) : null}
        {secondaryAction ? (
          <SinkButton
            kind={secondaryAction.kind ?? 'destructive'}
            surface="popup"
            size="M"
            label={secondaryAction.label}
            minSize={buttonMinSize}
            disabled={secondaryAction.disabled}
            onClick={secondaryAction.onClick}
          />
        ) : null}
        {!confirmFirst ? confirmButton : null}
      </div>
    </div>
  );

  if (!modal) {
    return card;
  }

  return (
    <div
      ref={dimsWindow}
      className="sink-overlay"
      onClick={() => {
        if (onCancel) onCancel();
      }}
    >
      {card}
    </div>
  );
}
