import type { CSSProperties } from 'react';
import { SINK_TEXT_FONT } from '../lib/loaded-theme';
import type { ThemeMode } from '../lib/theme';
import { SinkButton, type SinkButtonKind, SinkIcon, SinkIconButton, SinkSign } from './primitives';

export type ToastTone = 'info' | 'success' | 'warning' | 'error' | 'approval';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  body?: string;
  approvalId?: string;
  /** Stays until dismissed. */
  stay?: boolean;
  sessionId?: string;
  /** A page to read before choosing. */
  link?: { label: string; href: string };
  /** Answers to a question; whoever shows it takes it away. */
  choices?: Array<{ label: string; kind: SinkButtonKind; onChoose: () => void }>;
  actionLabel?: string;
  onAction?: () => void;
  /** Shown in Sink's own colors and font: it must be readable whatever theme is loaded. */
  ownLook?: ThemeMode;
  createdAt: number;
}

export interface ToastBannerProps {
  toasts: ToastItem[];
  buttonMinSize?: 'B';
  onDismiss: (id: string) => void;
}

const OWN_FONT = { '--font-sans': SINK_TEXT_FONT } as CSSProperties;

export function ToastBanner({ toasts, onDismiss, buttonMinSize }: ToastBannerProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="sink-toast-banner"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
      style={{
        position: 'fixed',
        // Above dialogs and Settings (`.sink-overlay`, 1000): a failure inside one must be seen.
        zIndex: 1100,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        width: 340,
        pointerEvents: 'none',
      }}
    >
      {toasts.map((toast) => {
        const isAlert = toast.tone === 'approval' || toast.tone === 'warning';
        const isError = toast.tone === 'error';
        const titleOnly = !(toast.body || toast.link || toast.choices || toast.onAction);

        return (
          <div
            key={toast.id}
            role={isError || isAlert ? 'alert' : 'status'}
            data-session-notification={toast.sessionId ? '' : undefined}
            // The attribute brings back every color role of tokens.css for what is inside.
            data-theme={toast.ownLook}
            style={{
              ...(toast.ownLook ? OWN_FONT : {}),
              pointerEvents: 'auto',
              display: 'flex',
              // One line sits level with its sign and the X; with more under it, they stay at the top.
              alignItems: titleOnly ? 'center' : 'flex-start',
              gap: 10,
              padding: '10px 10px 10px 12px',
              background: 'var(--surface-3)',
              borderRadius: 'var(--radius-16)',
              boxShadow: isAlert
                ? 'inset 0 0 0 2px var(--warning)'
                : isError
                  ? 'inset 0 0 0 2px var(--failed)'
                  : 'inset 0 0 0 2px var(--surface-4)',
              color: 'var(--text-1)',
              fontFamily: 'var(--font-sans)',
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: titleOnly ? 0 : 2,
                flexShrink: 0,
              }}
            >
              {toast.tone === 'approval' ? (
                <SinkSign kind="approval" />
              ) : toast.tone === 'warning' ? (
                <SinkSign kind="warning" />
              ) : toast.tone === 'error' ? (
                <SinkSign kind="failed" />
              ) : toast.tone === 'success' ? (
                <SinkIcon icon="check" size={16} color="var(--connected)" />
              ) : (
                <SinkIcon icon="bell" size={16} color="var(--text-2)" />
              )}
            </span>

            <div
              style={{
                flex: 1,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <span
                className="sink-toast-title"
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  lineHeight: 1.35,
                  color: 'var(--text-1)',
                  wordBreak: 'break-word',
                }}
              >
                {toast.title}
              </span>
              {toast.body ? (
                <span
                  className="sink-toast-body"
                  style={{
                    fontSize: 12,
                    fontWeight: 400,
                    lineHeight: 1.4,
                    color: 'var(--text-3)',
                    wordBreak: 'break-word',
                  }}
                >
                  {toast.body}
                </span>
              ) : null}
              {toast.link ? (
                <a
                  href={toast.link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontSize: 12, color: 'var(--text-2)' }}
                >
                  {toast.link.label}
                </a>
              ) : null}
              {toast.choices ? (
                <div style={{ marginTop: 4, display: 'flex', gap: 8 }}>
                  {toast.choices.map((choice) => (
                    <SinkButton
                      key={choice.label}
                      kind={choice.kind}
                      surface="popup"
                      size="S"
                      minSize={buttonMinSize}
                      label={choice.label}
                      onClick={choice.onChoose}
                    />
                  ))}
                </div>
              ) : null}
              {toast.actionLabel && toast.onAction ? (
                <div style={{ marginTop: 4 }}>
                  <SinkButton
                    kind="secondary"
                    surface="popup"
                    size="S"
                    minSize={buttonMinSize}
                    label={toast.actionLabel}
                    onClick={() => {
                      toast.onAction?.();
                      onDismiss(toast.id);
                    }}
                  />
                </div>
              ) : null}
            </div>

            <SinkIconButton
              icon="x"
              size="S"
              minSize={buttonMinSize}
              tone="quiet"
              iconSize={12}
              label="Dismiss notification"
              onClick={() => onDismiss(toast.id)}
            />
          </div>
        );
      })}
    </div>
  );
}
