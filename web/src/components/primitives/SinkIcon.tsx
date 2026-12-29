import type { CSSProperties } from 'react';
import { ICON_MAP, type PathIconName, type SinkIconName } from './icons';

export interface ContextRingProps {
  /** Ring size in px (default 21 in composer) */
  size?: number;
  /** Used percentage 0..100 (default 62) */
  pct?: number;
  /** Arc stroke color (defaults to CSS var --ring-color or --text-3) */
  color?: string;
  /** Track stroke color (defaults to CSS var --ring-track or --surface-5) */
  track?: string;
  className?: string;
  style?: CSSProperties;
}

const RING_CIRCUMFERENCE = 47.12;

export function ContextRing({
  size = 21,
  pct = 62,
  color,
  track,
  className,
  style,
}: ContextRingProps) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const dash = `${(RING_CIRCUMFERENCE * (clamped / 100)).toFixed(1)} 47.2`;

  return (
    <svg
      aria-hidden="true"
      className={className}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      strokeWidth={2.6}
      style={{ display: 'block', flexShrink: 0, ...style }}
    >
      <circle cx={10} cy={10} r={7.5} stroke={track ?? 'var(--ring-track, var(--surface-5))'} />
      <circle
        cx={10}
        cy={10}
        r={7.5}
        stroke={color ?? 'var(--ring-color, var(--text-3))'}
        strokeDasharray={dash}
        transform="rotate(-90 10 10)"
        strokeLinecap="round"
      />
    </svg>
  );
}

export interface SinkIconProps {
  icon: SinkIconName;
  size?: number;
  color?: string;
  weight?: number;
  /** Context ring percentage (0..100), used when icon="ring" */
  pct?: number;
  /** Context ring track color, used when icon="ring" */
  track?: string;
  /** Rotate continuously (respects prefers-reduced-motion) */
  spin?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function SinkIcon({
  icon,
  size = 16,
  color,
  weight,
  pct = 62,
  track,
  spin = false,
  className,
  style,
}: SinkIconProps) {
  if (icon === 'ring') {
    return (
      <span
        aria-hidden="true"
        className={className}
        style={{
          display: 'inline-flex',
          width: 'max-content',
          flexShrink: 0,
          lineHeight: 0,
          ...style,
        }}
      >
        <ContextRing size={size} pct={pct} color={color} track={track} />
      </span>
    );
  }

  const def = ICON_MAP[icon as PathIconName] ?? ICON_MAP.plus;
  const isFill = 'fill' in def && def.fill === true;
  const strokeWidth = weight && Number(weight) > 0 ? Number(weight) : 'w' in def ? def.w : 1.4;
  const dashArray = 'dash' in def ? def.dash : undefined;
  const dimPath = 'dim' in def ? def.dim : undefined;
  const transform = def.tf;

  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        display: 'inline-flex',
        width: 'max-content',
        flexShrink: 0,
        lineHeight: 0,
        color: color ?? 'currentColor',
        ...style,
      }}
    >
      <svg
        className={spin ? 'sink-spin' : undefined}
        style={{ display: 'block' }}
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill={isFill ? 'currentColor' : 'none'}
        stroke={isFill ? 'none' : 'currentColor'}
        strokeWidth={isFill ? undefined : strokeWidth}
        strokeLinecap={isFill ? undefined : 'round'}
        strokeLinejoin={isFill ? undefined : 'round'}
        strokeDasharray={dashArray}
      >
        {dimPath ? <path d={dimPath} strokeOpacity={0.25} transform={transform} /> : null}
        <path d={def.d} transform={transform} />
      </svg>
    </span>
  );
}
