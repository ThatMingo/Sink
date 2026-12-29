import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { computeHarnessPalette, useCurrentTheme } from '../../lib/theme';
import type { SinkIconName } from './icons';
import { SinkIcon } from './SinkIcon';

export type SinkIconButtonSize = 'S' | 'M' | 'L' | 'C' | 'R' | 'RC' | 'RL' | 'B';
export type SinkIconButtonTone = 'normal' | 'quiet' | 'danger';
export type SinkIconButtonSurface = 'panel' | 'composer';

export interface SinkIconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> {
  icon: SinkIconName;
  /** Accessible label & tooltip */
  label: string;
  size?: SinkIconButtonSize;
  minSize?: 'B';
  tone?: SinkIconButtonTone;
  surface?: SinkIconButtonSurface;
  /** True when its popup is open or the toggleable state is active/selected */
  active?: boolean;
  /** Fill color override for round buttons (size="R" | "RC" | "RL"): hex or CSS color/var */
  fill?: string;
  /** Icon color override for round buttons (size="R" | "RC" | "RL") */
  color?: string;
  /** Override icon size in px (e.g. 20 for Projects + and Settings gear exceptions) */
  iconSize?: number;
  /** Context ring percentage (0..100), used when icon="ring" */
  pct?: number;
  /** Override SVG stroke weight */
  weight?: number;
  /** Spin the icon continuously (respects prefers-reduced-motion) */
  spin?: boolean;
  /** Optional top-right overlay badge (e.g. count pill on Panel-as-icon button) */
  badge?: ReactNode;
}

const SIZE_SPEC: Record<
  SinkIconButtonSize,
  { w: number | string; h: number | string; disc: number | string; icon: number }
> = {
  S: { w: 26, h: 26, disc: 26, icon: 15 },
  M: { w: 30, h: 30, disc: 30, icon: 17 },
  L: { w: 37, h: 37, disc: 37, icon: 18 },
  C: { w: 32, h: 36, disc: 32, icon: 20 },
  R: { w: 37, h: 37, disc: 37, icon: 17 },
  RC: { w: 32, h: 32, disc: 32, icon: 16 },
  RL: { w: 40, h: 40, disc: 40, icon: 19 },
  B: {
    w: 'var(--height-button-b)',
    h: 'var(--height-button-b)',
    disc: 'var(--height-button-b)',
    icon: 18,
  },
};

export function SinkIconButton({
  icon,
  label,
  size = 'M',
  minSize,
  tone = 'normal',
  surface = 'panel',
  active = false,
  fill,
  color,
  iconSize,
  pct = 62,
  weight,
  spin = false,
  badge,
  type = 'button',
  disabled = false,
  title,
  className,
  style,
  ...rest
}: SinkIconButtonProps) {
  const theme = useCurrentTheme();
  const spec = SIZE_SPEC[size];
  const isRound = size === 'R' || size === 'RC' || size === 'RL';
  const resolvedIconSize = iconSize && iconSize > 0 ? iconSize : icon === 'ring' ? 21 : spec.icon;

  let roundVars: CSSProperties | undefined;
  if (isRound && (fill || color)) {
    if (fill && fill.startsWith('#')) {
      const p = computeHarnessPalette(fill, theme);
      roundVars = {
        '--ib-fill': p.color,
        '--ib-fill-hover': p.hover,
        '--ib-fill-pressed': p.pressed,
        '--ib-color': color ?? p.onHarness,
      } as CSSProperties;
    } else if (fill === 'var(--accent)') {
      roundVars = {
        '--ib-fill': 'var(--accent)',
        '--ib-fill-hover': 'var(--accent-hover)',
        '--ib-fill-pressed': 'var(--accent-pressed)',
        '--ib-color': color ?? 'var(--on-accent)',
      } as CSSProperties;
    } else {
      roundVars = {
        ...(fill ? { '--ib-fill': fill, '--ib-fill-hover': fill, '--ib-fill-pressed': fill } : {}),
        ...(color ? { '--ib-color': color } : {}),
      } as CSSProperties;
    }
  }

  return (
    <button
      type={type}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active ? true : undefined}
      title={title ?? label}
      data-size={size}
      data-min-size={minSize}
      data-tone={tone}
      data-surface={surface}
      data-active={active ? 'true' : undefined}
      data-round={isRound ? 'true' : undefined}
      data-ring={icon === 'ring' ? 'true' : undefined}
      className={className ? `sink-icon-btn ${className}` : 'sink-icon-btn'}
      style={{
        position: badge ? 'relative' : undefined,
        width: spec.w,
        height: spec.h,
        ...roundVars,
        ...style,
      }}
      {...rest}
    >
      <span
        className="sink-icon-btn-disc"
        style={{
          width: spec.disc,
          height: spec.disc,
          minWidth: spec.disc,
          minHeight: spec.disc,
          borderRadius: '50%',
        }}
      >
        <SinkIcon
          icon={icon}
          size={resolvedIconSize}
          color={icon === 'ring' ? undefined : 'currentColor'}
          weight={weight}
          pct={pct}
          spin={spin}
        />
      </span>
      {badge}
    </button>
  );
}
