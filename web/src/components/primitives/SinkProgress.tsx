import type { CSSProperties } from 'react';

export type SinkProgressSize = 'M' | 'S';
export type SinkProgressTrack = 'panel' | 'tint';

export interface SinkProgressProps {
  /** Percentage 0..100 (ignored when indeterminate) */
  pct?: number;
  /** No known share: a short fill moves along the track (DESIGN.md SinkProgress). */
  indeterminate?: boolean;
  size?: SinkProgressSize;
  /** Override fill color; defaults to semantic (text-3, warning >= 80, failed >= 100) */
  color?: string;
  track?: SinkProgressTrack;
  width?: string | number;
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
}

export function SinkProgress({
  pct = 0,
  indeterminate = false,
  size = 'M',
  color,
  track = 'panel',
  width = '100%',
  ariaLabel,
  className,
  style,
}: SinkProgressProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const fill =
    color ??
    (clamped >= 100 ? 'var(--failed)' : clamped >= 80 ? 'var(--warning)' : 'var(--text-3)');
  const height = size === 'S' ? 4 : 6;
  const trackBg = track === 'tint' ? 'var(--on-tint-fill)' : 'var(--track)';

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuenow={indeterminate ? undefined : Math.round(clamped)}
      aria-valuemin={indeterminate ? undefined : 0}
      aria-valuemax={indeterminate ? undefined : 100}
      className={className}
      style={{
        position: 'relative',
        overflow: 'hidden',
        borderRadius: 'var(--radius-pill)',
        width: typeof width === 'number' ? `${width}px` : width,
        height,
        background: trackBg,
        flexShrink: 0,
        ...style,
      }}
    >
      <div
        className={indeterminate ? 'sink-progress-indeterminate' : undefined}
        style={
          indeterminate
            ? { background: color ?? 'var(--text-3)' }
            : {
                position: 'absolute',
                left: 0,
                top: 0,
                bottom: 0,
                borderRadius: 'var(--radius-pill)',
                width: `${clamped}%`,
                background: fill,
              }
        }
      />
    </div>
  );
}
