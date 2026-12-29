import type { CSSProperties } from 'react';
import { computeHarnessPalette, useCurrentTheme } from '../../lib/theme';
import { SinkIcon } from './SinkIcon';

export type SinkSignKind =
  | 'badge'
  | 'letter'
  | 'dotOn'
  | 'dotOff'
  | 'approval'
  | 'failed'
  | 'working'
  | 'outside'
  | 'new'
  | 'unsaved'
  | 'folder'
  | 'tabdot'
  | 'M'
  | 'A'
  | 'U'
  | 'D'
  | 'bar'
  | 'count'
  | 'warning'
  | 'lock'
  | 'pin';

export type SinkBadgeSize = 'xs' | 's' | 'm' | 'l' | 'xl';

export interface SinkSignProps {
  kind: SinkSignKind;
  /** Badge size (only applies when kind="badge") */
  size?: SinkBadgeSize;
  /** Badge short name (e.g. "Pi", "Cx", "CC"), project letter, or count text */
  text?: string;
  /** Harness color override (hex or CSS color); defaults to var(--harness) */
  harness?: string;
  /** Foreground color override for harness badge */
  onHarness?: string;
  /** Dimmed state (opacity: var(--opacity-dim)) */
  dim?: boolean;
  /** Custom color for kind="count" */
  color?: string;
  /** Animate working / outside spinners (default true) */
  animate?: boolean;
  ariaLabel?: string;
  /** kind="letter": the project's own icon (a data: URL), shown in place of the letter. */
  image?: string;
  className?: string;
  style?: CSSProperties;
}

const BADGE_SIZES: Record<SinkBadgeSize, { dim: number; radius: string; fontSize: number }> = {
  xs: { dim: 19, radius: 'var(--radius-6)', fontSize: 9 },
  s: { dim: 20, radius: 'var(--radius-6)', fontSize: 9 },
  m: { dim: 21, radius: 'var(--radius-6)', fontSize: 10 },
  l: { dim: 23, radius: 'var(--radius-6)', fontSize: 10 },
  xl: { dim: 26, radius: 'var(--radius-10)', fontSize: 11 },
};

const GIT_SIGNS: Record<'M' | 'A' | 'U' | 'D', { aria: string; color: string }> = {
  M: { aria: 'Modified', color: 'var(--git-modified)' },
  A: { aria: 'Added', color: 'var(--connected)' },
  U: { aria: 'New', color: 'var(--git-added)' },
  D: { aria: 'Deleted', color: 'var(--git-deleted)' },
};

export function SinkSign({
  kind,
  size = 'm',
  text,
  harness,
  onHarness,
  dim = false,
  color,
  animate = true,
  ariaLabel,
  image,
  className,
  style,
}: SinkSignProps) {
  const theme = useCurrentTheme();
  const baseStyle: CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    boxSizing: 'border-box',
    fontFamily: 'var(--font-sans)',
    lineHeight: 1,
    userSelect: 'none',
  };

  if (kind === 'badge') {
    const spec = BADGE_SIZES[size];
    const resolvedHex =
      harness && harness.startsWith('#') ? computeHarnessPalette(harness, theme) : null;
    const bg = resolvedHex ? resolvedHex.color : (harness ?? 'var(--harness)');
    const fg = onHarness ?? (resolvedHex ? resolvedHex.onHarness : 'var(--on-harness)');
    const label = text ?? 'Pi';
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? label}
        className={className}
        style={{
          ...baseStyle,
          width: spec.dim,
          height: spec.dim,
          borderRadius: spec.radius,
          fontSize: spec.fontSize,
          fontWeight: 800,
          background: bg,
          color: fg,
          opacity: dim ? 'var(--opacity-dim)' : undefined,
          ...style,
        }}
      >
        {label}
      </span>
    );
  }

  if (kind === 'letter') {
    const label = text ?? 'S';
    if (image) {
      // DESIGN.md: a project's own icon is 20 × 20, radius-6, in place of the letter.
      return (
        <img
          src={image}
          alt={ariaLabel ?? label}
          className={className}
          draggable={false}
          style={{
            width: 20,
            height: 20,
            borderRadius: 'var(--radius-6)',
            objectFit: 'cover',
            flexShrink: 0,
            display: 'block',
            ...style,
          }}
        />
      );
    }
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? label}
        className={className}
        style={{
          ...baseStyle,
          width: 20,
          height: 20,
          borderRadius: 'var(--radius-6)',
          fontSize: 11,
          fontWeight: 800,
          background: 'var(--surface-5)',
          color: 'var(--text-2)',
          ...style,
        }}
      >
        {label}
      </span>
    );
  }

  if (kind === 'dotOn') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Connected'}
        className={className}
        style={{
          ...baseStyle,
          width: 7,
          height: 7,
          borderRadius: '50%',
          background: 'var(--connected)',
          ...style,
        }}
      />
    );
  }

  if (kind === 'dotOff') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Not connected'}
        className={className}
        style={{
          ...baseStyle,
          width: 7,
          height: 7,
          borderRadius: '50%',
          border: '2px solid var(--text-3)',
          ...style,
        }}
      />
    );
  }

  if (kind === 'approval') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Waiting approval'}
        className={className}
        style={{
          ...baseStyle,
          width: 17,
          height: 17,
          borderRadius: '50%',
          background: 'var(--warning)',
          color: 'var(--on-warning)',
          fontSize: 11,
          fontWeight: 800,
          ...style,
        }}
      >
        !
      </span>
    );
  }

  if (kind === 'failed') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Failed'}
        className={className}
        style={{
          ...baseStyle,
          width: 17,
          height: 17,
          borderRadius: '50%',
          background: 'var(--failed)',
          color: 'var(--on-harness)',
          ...style,
        }}
      >
        <SinkIcon icon="x" size={10} weight={2.8} color="currentColor" />
      </span>
    );
  }

  if (kind === 'working') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Working'}
        className={className}
        style={{ ...baseStyle, ...style }}
      >
        <SinkIcon icon="spin" size={15} color={color ?? 'var(--text-3)'} spin={animate} />
      </span>
    );
  }

  if (kind === 'outside') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Working outside Sink'}
        className={className}
        style={{ ...baseStyle, ...style }}
      >
        <SinkIcon icon="outside" size={15} color={color ?? 'var(--text-3)'} spin={animate} />
      </span>
    );
  }

  if (kind === 'new') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'New messages'}
        className={className}
        style={{
          ...baseStyle,
          width: 8,
          height: 8,
          margin: '0 4px',
          borderRadius: '50%',
          background: 'var(--accent)',
          ...style,
        }}
      />
    );
  }

  if (kind === 'unsaved') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Unsaved changes'}
        className={className}
        style={{
          ...baseStyle,
          width: 7,
          height: 7,
          borderRadius: '50%',
          background: 'var(--accent)',
          ...style,
        }}
      />
    );
  }

  if (kind === 'folder') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Holds changed files'}
        className={className}
        style={{
          ...baseStyle,
          width: 5,
          height: 5,
          margin: '0 4px',
          borderRadius: '50%',
          background: 'var(--text-3)',
          ...style,
        }}
      />
    );
  }

  if (kind === 'tabdot') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Waiting approval'}
        className={className}
        style={{
          ...baseStyle,
          width: 7,
          height: 7,
          borderRadius: '50%',
          background: 'var(--warning)',
          ...style,
        }}
      />
    );
  }

  if (kind === 'M' || kind === 'A' || kind === 'U' || kind === 'D') {
    const info = GIT_SIGNS[kind];
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? info.aria}
        className={className}
        style={{
          ...baseStyle,
          width: 12,
          fontSize: 11,
          fontWeight: 700,
          color: info.color,
          ...style,
        }}
      >
        {kind}
      </span>
    );
  }

  if (kind === 'bar') {
    const resolvedHex =
      harness && harness.startsWith('#')
        ? computeHarnessPalette(harness, theme).color
        : (harness ?? 'var(--harness)');
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Changed by the agent'}
        className={className}
        style={{
          ...baseStyle,
          width: 3,
          height: 15,
          borderRadius: 'var(--radius-pill)',
          background: resolvedHex,
          ...style,
        }}
      />
    );
  }

  if (kind === 'count') {
    const label = text ?? '0';
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? label}
        className={className}
        style={{
          ...baseStyle,
          fontSize: 11,
          fontWeight: 700,
          color: color ?? 'var(--text-2)',
          ...style,
        }}
      >
        {label}
      </span>
    );
  }

  if (kind === 'warning') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Warning'}
        className={className}
        style={{ ...baseStyle, ...style }}
      >
        <SinkIcon icon="warning" size={15} color={color ?? 'var(--warning)'} />
      </span>
    );
  }

  if (kind === 'lock') {
    return (
      <span
        role="img"
        aria-label={ariaLabel ?? 'Read-only'}
        className={className}
        style={{ ...baseStyle, ...style }}
      >
        <SinkIcon icon="lock" size={13} color={color ?? 'var(--text-4)'} />
      </span>
    );
  }

  // kind === 'pin'
  return (
    <span
      role="img"
      aria-label={ariaLabel ?? 'Pinned'}
      className={className}
      style={{ ...baseStyle, ...style }}
    >
      <SinkIcon icon="pin" size={12} color={color ?? 'var(--text-3)'} />
    </span>
  );
}
