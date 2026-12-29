import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { SinkIconName } from './icons';
import { SinkIcon } from './SinkIcon';
import { SinkSign, type SinkSignKind } from './SinkSign';

export type SinkPopupPlace = 'panel' | 'card';
export type SinkPopupItemSurface = 'popup' | 'tint' | 'card';

export interface SinkPopupItemProps {
  label: string;
  second?: string;
  icon?: SinkIconName;
  sign?: SinkSignKind;
  signText?: string;
  /** sign="letter": a project's own icon in place of the letter. */
  signImage?: string;
  harness?: string;
  chosen?: boolean;
  /** Highlighted card-style item */
  card?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Checkmark color when chosen (defaults to var(--accent); pass var(--harness) in session popups) */
  checkColor?: string;
  shortcut?: string;
  /** Show trailing chevron for submenu / drill-in */
  more?: boolean;
  surface?: SinkPopupItemSurface;
  /** Phone lists: long words go on the next line instead of being cut off, and only the chosen name is bold. */
  wrap?: boolean;
  onClick?: () => void;
  role?: 'menuitem' | 'option' | 'menuitemcheckbox' | 'menuitemradio';
  className?: string;
  style?: CSSProperties;
}

export function SinkPopupItem({
  label,
  second,
  icon,
  sign,
  signText,
  signImage,
  harness,
  chosen = false,
  card = false,
  danger = false,
  disabled = false,
  checkColor,
  shortcut,
  more = false,
  surface = 'popup',
  wrap = false,
  onClick,
  role = 'menuitem',
  className,
  style,
}: SinkPopupItemProps) {
  const hasLead = Boolean(icon || sign);
  const twoLine = Boolean(second);
  const words: CSSProperties = wrap
    ? { overflowWrap: 'anywhere' }
    : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' };

  return (
    <button
      type="button"
      role={role}
      aria-selected={role === 'option' ? chosen : undefined}
      aria-checked={role === 'menuitemcheckbox' || role === 'menuitemradio' ? chosen : undefined}
      disabled={disabled}
      onClick={onClick}
      data-surface={surface}
      data-chosen={chosen ? 'true' : undefined}
      data-card={card ? 'true' : undefined}
      data-danger={danger ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      className={className ? `sink-popup-item ${className}` : 'sink-popup-item'}
      style={{
        minHeight: twoLine ? 56 : 40,
        padding: twoLine || wrap ? '8px 12px' : '0 12px',
        ...style,
      }}
    >
      {hasLead ? (
        <span
          style={{
            width: 18,
            flexShrink: 0,
            display: 'inline-flex',
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          {icon ? <SinkIcon icon={icon} size={18} color="currentColor" /> : null}
          {!icon && sign ? (
            <SinkSign kind={sign} text={signText} image={signImage} harness={harness} size="xs" />
          ) : null}
        </span>
      ) : null}

      <span
        style={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <span
          style={{
            ...words,
            fontWeight: chosen || card || (twoLine && !wrap) ? 600 : 400,
          }}
        >
          {label}
        </span>
        {second ? (
          <span
            style={{
              fontSize: 13,
              fontWeight: 400,
              color: disabled ? 'var(--text-4)' : 'var(--text-3)',
              ...words,
            }}
          >
            {second}
          </span>
        ) : null}
      </span>

      {shortcut ? (
        <span
          style={{
            flexShrink: 0,
            fontSize: 12,
            color: 'var(--text-3)',
          }}
        >
          {shortcut}
        </span>
      ) : null}

      {chosen ? <SinkIcon icon="check" size={15} color={checkColor ?? 'var(--accent)'} /> : null}

      {more ? <SinkIcon icon="chevR" size={12} color="var(--text-3)" /> : null}
    </button>
  );
}

export function SinkPopupTitle({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <span
      style={{
        padding: '4px 10px 6px',
        fontSize: 13,
        fontWeight: 600,
        color: 'var(--text-3)',
        ...style,
      }}
    >
      {children}
    </span>
  );
}

export function SinkPopupSection({
  children,
  style,
}: {
  children: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <span
      style={{
        padding: '8px 10px 2px',
        fontSize: 12,
        fontWeight: 600,
        color: 'var(--text-3)',
        ...style,
      }}
    >
      {children}
    </span>
  );
}

export function SinkPopupBack({ label, onClick }: { label: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        border: 'none',
        background: 'transparent',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '4px 10px 8px',
        fontSize: 13,
        fontWeight: 600,
        color: 'var(--text-3)',
        width: 'max-content',
      }}
    >
      <SinkIcon icon="chevL" size={12} color="var(--text-3)" />
      {label}
    </button>
  );
}

export type SinkPopupEntry =
  | { type: 'title'; label: string }
  | { type: 'section'; label: string }
  | { type: 'back'; label: string; onClick?: () => void }
  | ({ type?: 'item'; id?: string } & Omit<SinkPopupItemProps, 'surface'>);

export interface SinkPopupProps {
  /** 'panel' = surface-3 (default), 'card' = surface-4 (popup opened over a card) */
  place?: SinkPopupPlace;
  width?: string | number;
  maxHeight?: string | number;
  items?: SinkPopupEntry[];
  children?: ReactNode;
  /** Called on Escape or outside pointerdown when provided */
  onClose?: () => void;
  role?: 'menu' | 'listbox' | 'dialog';
  ariaLabel?: string;
  anchor?: HTMLElement | null;
  preferAbove?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function SinkPopup({
  place = 'panel',
  width = 300,
  maxHeight,
  items,
  children,
  onClose,
  role = 'menu',
  ariaLabel,
  anchor,
  preferAbove = false,
  className,
  style,
}: SinkPopupProps) {
  const popupRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!popup || !anchor) return;
    popup.showPopover();
    const updatePosition = () => {
      const margin = 8;
      const gap = 6;
      const trigger = anchor.getBoundingClientRect();
      const { width, height } = popup.getBoundingClientRect();
      const below = window.innerHeight - trigger.bottom;
      const above = trigger.top;
      const openAbove = preferAbove
        ? above >= height + gap || above >= below
        : below < height + gap && above > below;
      const top = openAbove ? trigger.top - gap - height : trigger.bottom + gap;
      popup.style.left = `${Math.max(margin, Math.min(trigger.left, window.innerWidth - width - margin))}px`;
      popup.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - height - margin))}px`;
    };
    updatePosition();
    const observer = new ResizeObserver(updatePosition);
    observer.observe(popup);
    observer.observe(anchor);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      popup.hidePopover();
    };
  }, [anchor, preferAbove]);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    // Pointer presses, not mouse presses: in Edit Layout mode a press on a Panel starts a drag and cancels the mouse
    // events, and a popup must still close on it. Listened to first (capture), so nothing can swallow them.
    const onPointerDown = (e: PointerEvent) => {
      const el = popupRef.current;
      const target = e.target as Node | null;
      if (el && !el.contains(target) && !anchor?.contains(target)) onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [anchor, onClose]);

  const itemSurface: SinkPopupItemSurface = place === 'card' ? 'card' : 'popup';
  // A popup that can scroll keeps its ground and corners; the rows inside it scroll and fade (soft-edges.css).
  const scrolls = maxHeight !== undefined || Boolean(anchor);
  const padding = '12px 10px 10px';
  const itemRole = role === 'listbox' ? 'option' : 'menuitem';

  const content = (
    <>
      {items?.map((entry, idx) => {
        if (entry.type === 'title') {
          return <SinkPopupTitle key={`t-${idx}`}>{entry.label}</SinkPopupTitle>;
        }
        if (entry.type === 'section') {
          return <SinkPopupSection key={`s-${idx}`}>{entry.label}</SinkPopupSection>;
        }
        if (entry.type === 'back') {
          return <SinkPopupBack key={`b-${idx}`} label={entry.label} onClick={entry.onClick} />;
        }
        const {
          id,
          label,
          second,
          icon,
          sign,
          signText,
          signImage,
          harness,
          chosen,
          card,
          danger,
          disabled,
          checkColor,
          shortcut,
          more,
          onClick,
          role: entryRole,
          className: entryClassName,
          style: entryStyle,
        } = entry;
        return (
          <SinkPopupItem
            key={id ?? `i-${idx}`}
            surface={itemSurface}
            role={entryRole ?? itemRole}
            label={label}
            second={second}
            icon={icon}
            sign={sign}
            signText={signText}
            signImage={signImage}
            harness={harness}
            chosen={chosen}
            card={card}
            danger={danger}
            disabled={disabled}
            checkColor={checkColor}
            shortcut={shortcut}
            more={more}
            onClick={onClick}
            className={entryClassName}
            style={entryStyle}
          />
        );
      })}
      {children}
    </>
  );

  return (
    <div
      ref={popupRef}
      popover={anchor ? 'manual' : undefined}
      role={role}
      aria-label={ariaLabel}
      className={className}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        boxSizing: 'border-box',
        padding: scrolls ? 0 : padding,
        background: place === 'card' ? 'var(--surface-4)' : 'var(--surface-3)',
        borderRadius: 'var(--radius-26)',
        fontFamily: 'var(--font-sans)',
        color: 'var(--text-1)',
        fontSize: 14,
        lineHeight: 1.4,
        width: typeof width === 'number' ? `${width}px` : width,
        maxHeight:
          maxHeight !== undefined
            ? typeof maxHeight === 'number'
              ? `${maxHeight}px`
              : maxHeight
            : undefined,
        overflow: scrolls ? 'hidden' : undefined,
        ...(anchor
          ? {
              position: 'fixed',
              inset: 'auto',
              margin: 0,
              border: 0,
              maxWidth: 'calc(100vw - 16px)',
              maxHeight: `min(calc(100vh - 16px), ${typeof maxHeight === 'number' ? `${maxHeight}px` : (maxHeight ?? '100vh')})`,
            }
          : {}),
        ...style,
      }}
    >
      {scrolls ? (
        <div
          className="sink-soft-edges"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
            minHeight: 0,
            padding,
            overflowY: 'auto',
          }}
        >
          {content}
        </div>
      ) : (
        content
      )}
    </div>
  );
}
