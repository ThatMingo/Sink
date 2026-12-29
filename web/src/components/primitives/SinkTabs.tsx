import type { CSSProperties, KeyboardEvent } from 'react';
import type { SinkIconName } from './icons';
import { SinkIcon } from './SinkIcon';
import { SinkSign, type SinkSignKind } from './SinkSign';

export type SinkTabsKind = 'sidebar' | 'view' | 'file';
export type SinkTabsSurface = 'popup' | 'panel';

export interface SinkTabItem {
  id: string;
  /** Accessible name (also shown as tooltip) */
  label: string;
  /** Visible text (shown on active View entries, segmented controls, and file tabs) */
  text?: string;
  icon?: SinkIconName;
  iconSize?: number;
  iconColor?: string;
  selected?: boolean;
  count?: string | number;
  unsaved?: boolean;
  closeable?: boolean;
  /** Top-right amber dot indicating waiting approval */
  wait?: boolean;
  /** Leading connected green dot (e.g. running terminal/process tab) */
  dot?: boolean;
  /** Dashed ghost placeholder during drag */
  ghost?: boolean;
  signs?: SinkSignKind[];
  disabled?: boolean;
}

export interface SinkTabsProps {
  kind?: SinkTabsKind;
  /** 'panel' with kind="view" renders the 26px segmented control on surface-1 */
  surface?: SinkTabsSurface;
  items: SinkTabItem[];
  onSelect?: (id: string) => void;
  onClose?: (id: string) => void;
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
  /** The tabs share all the room they're given, and names shorten before anything is cut. */
  fill?: boolean;
  /** Tabs that don't fit go on to a next line, so every choice stays in view. */
  wrap?: boolean;
}

export function SinkTabs({
  kind = 'sidebar',
  surface = 'popup',
  items,
  onSelect,
  onClose,
  ariaLabel,
  className,
  style,
  fill = false,
  wrap = false,
}: SinkTabsProps) {
  const isSegmented = kind === 'view' && surface === 'panel';

  const trackStyle: CSSProperties =
    kind === 'sidebar'
      ? {
          padding: 4,
          gap: 2,
          borderRadius: 'var(--radius-pill)',
          background: 'var(--surface-1)',
        }
      : isSegmented
        ? {
            padding: 2,
            gap: 2,
            borderRadius: 'var(--radius-pill)',
            background: 'var(--surface-1)',
          }
        : kind === 'view'
          ? {
              padding: 4,
              gap: 4,
              borderRadius: 'var(--radius-pill)',
              background: 'var(--surface-2)',
            }
          : {
              gap: 4,
            };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!onSelect) return;
    const enabled = items.filter((t) => !t.disabled && !t.ghost);
    if (enabled.length === 0) return;
    const currentIdx = enabled.findIndex((t) => t.selected);
    let nextIdx: number;

    if (e.key === 'ArrowRight') {
      nextIdx = currentIdx >= 0 ? (currentIdx + 1) % enabled.length : 0;
    } else if (e.key === 'ArrowLeft') {
      nextIdx =
        currentIdx >= 0 ? (currentIdx - 1 + enabled.length) % enabled.length : enabled.length - 1;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = enabled.length - 1;
    } else {
      return;
    }

    e.preventDefault();
    const target = enabled[nextIdx];
    if (target) {
      onSelect(target.id);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={className}
      style={{
        display: 'flex',
        width: fill ? '100%' : 'max-content',
        minWidth: fill ? 0 : undefined,
        alignItems: 'center',
        boxSizing: 'border-box',
        fontFamily: 'var(--font-sans)',
        lineHeight: 1,
        ...trackStyle,
        // The same round ends on one line, and calm corners once there are more.
        ...(wrap
          ? {
              flexWrap: 'wrap',
              width: 'fit-content',
              maxWidth: '100%',
              minWidth: 0,
              borderRadius: 15,
            }
          : {}),
        ...style,
      }}
    >
      {items.map((t) => {
        const sel = Boolean(t.selected);
        const showClose = kind === 'file' && (sel || Boolean(t.closeable));
        const iconSize = t.iconSize ?? (kind === 'view' ? 16 : 17);

        let tabStyle: CSSProperties;
        let textStyle: CSSProperties = {};

        if (kind === 'sidebar') {
          tabStyle = { width: 50, height: 28, gap: 4 };
        } else if (isSegmented) {
          tabStyle = { height: 26, padding: '0 12px', gap: 6 };
          textStyle = { fontSize: 13, fontWeight: 600 };
        } else if (kind === 'view') {
          tabStyle = t.text
            ? { height: 30, padding: '0 12px 0 10px', gap: 8 }
            : { width: 34, height: 30 };
          textStyle = { fontSize: 14, fontWeight: 600 };
        } else {
          tabStyle = {
            height: 30,
            gap: 8,
            padding: showClose ? '0 8px 0 12px' : '0 12px',
          };
          textStyle = { fontSize: 13, fontWeight: sel ? 600 : 400 };
        }

        if (fill) {
          tabStyle = {
            ...tabStyle,
            flex: '1 1 auto',
            width: undefined,
            minWidth: t.text ? 46 : 34,
            justifyContent: 'center',
            overflow: 'hidden',
          };
          textStyle = {
            ...textStyle,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          };
        }

        if (t.ghost) {
          tabStyle = {
            ...tabStyle,
            border: '2px dashed var(--outline-dash)',
            background: 'transparent',
          };
        }

        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={sel}
            aria-label={t.label}
            title={t.label}
            disabled={t.disabled || t.ghost}
            className="sink-tab"
            style={tabStyle}
            onClick={() => {
              if (!t.disabled && !t.ghost && onSelect) {
                onSelect(t.id);
              }
            }}
          >
            {t.dot ? (
              <span
                aria-hidden="true"
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: 'var(--connected)',
                }}
              />
            ) : null}

            {t.icon && !t.ghost ? (
              <SinkIcon icon={t.icon} size={iconSize} color={t.iconColor ?? 'currentColor'} />
            ) : null}

            {t.text ? <span style={textStyle}>{t.text}</span> : null}

            {t.count !== undefined && t.count !== '' ? (
              <span style={{ fontSize: 11, fontWeight: 700 }}>{t.count}</span>
            ) : null}

            {t.signs?.map((sg, idx) => (
              <SinkSign key={`${sg}-${idx}`} kind={sg} />
            ))}

            {t.unsaved ? (
              <span
                role="img"
                aria-label="Unsaved changes"
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: 'var(--accent)',
                }}
              />
            ) : null}

            {showClose ? (
              <span
                role="button"
                aria-label={`Close ${t.label}`}
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  if (onClose) onClose(t.id);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 2,
                  borderRadius: '50%',
                }}
              >
                <SinkIcon icon="x" size={12} color="var(--text-3)" />
              </span>
            ) : null}

            {t.wait ? (
              <span
                role="img"
                aria-label="Waiting approval"
                style={{
                  position: 'absolute',
                  top: 4,
                  right: 6,
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: 'var(--warning)',
                }}
              />
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
