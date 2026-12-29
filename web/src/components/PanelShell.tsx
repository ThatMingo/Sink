import type { ReactNode } from 'react';
import { PANEL_PAD } from './panelPadding';

/** A Panel's own surface: padding 10, its parts 10 apart. */
export function PanelShell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        height: '100%',
        width: '100%',
        minHeight: 0,
        minWidth: 0,
        padding: PANEL_PAD,
        boxSizing: 'border-box',
        borderRadius: 'var(--radius-20)',
        background: 'var(--surface-2)',
        overflow: 'hidden',
      }}
    >
      {children}
    </section>
  );
}

export function PanelScroll({ gap = 2, children }: { gap?: number; children: ReactNode }) {
  return (
    <div
      className="sink-soft-edges"
      style={{
        flex: 1,
        minHeight: 0,
        overflowY: 'auto',
        display: 'flex',
        flexDirection: 'column',
        gap,
      }}
    >
      {children}
    </div>
  );
}
