import { isValidElement, useState, type CSSProperties, type ReactNode } from 'react';
import { SinkIconButton } from './SinkIconButton';
import { createPortal } from 'react-dom';

/** Shows its label under the content while the pointer or the keyboard focus is on it. */
export function SinkTooltip({
  label,
  children,
  style,
}: {
  label: string | undefined;
  children: ReactNode;
  style?: CSSProperties;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!label) return <>{children}</>;
  const show = (el: HTMLElement): void => {
    const r = el.getBoundingClientRect();
    setAt({ x: r.left + r.width / 2, y: r.bottom + 4 });
  };
  return (
    <div
      // An icon button never gets squeezed, with or without a tooltip; anything else may shrink.
      style={{
        minWidth: 0,
        ...(isValidElement(children) && children.type === SinkIconButton ? { flexShrink: 0 } : {}),
        ...style,
      }}
      onMouseEnter={(e) => show(e.currentTarget)}
      onMouseLeave={() => setAt(null)}
      onFocus={(e) => show(e.currentTarget)}
      onBlur={() => setAt(null)}
    >
      {children}
      {at
        ? createPortal(
            <div
              role="tooltip"
              style={{
                position: 'fixed',
                left: Math.max(130, Math.min(at.x, window.innerWidth - 130)),
                top: at.y,
                transform: 'translateX(-50%)',
                zIndex: 5000,
                pointerEvents: 'none',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                width: 'max-content',
                maxWidth: 320,
              }}
            >
              <span
                style={{
                  width: 8,
                  height: 8,
                  marginBottom: -4,
                  background: 'var(--surface-5, var(--surface-4))',
                  borderRadius: 2,
                  transform: 'rotate(45deg)',
                }}
              />
              <span
                style={{
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-10)',
                  background: 'var(--surface-5, var(--surface-4))',
                  color: 'var(--text-1)',
                  fontSize: 13,
                  fontWeight: 600,
                  lineHeight: 1.3,
                }}
              >
                {label}
              </span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
