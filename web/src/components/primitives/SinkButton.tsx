import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { computeHarnessPalette, useCurrentTheme } from '../../lib/theme';
import type { SinkIconName } from './icons';
import { SinkIcon } from './SinkIcon';

export type SinkButtonKind = 'main' | 'secondary' | 'tinted' | 'destructive' | 'harness';
export type SinkButtonSize = 'S' | 'M' | 'L' | 'T' | 'B';
export type SinkButtonSurface = 'panel' | 'popup';

export interface SinkButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  label?: string;
  children?: ReactNode;
  kind?: SinkButtonKind;
  size?: SinkButtonSize;
  minSize?: 'B';
  surface?: SinkButtonSurface;
  /** Optional harness hex override for kind="harness" */
  harness?: string;
  /** Stretch to 100% width */
  full?: boolean;
  /** Optional leading icon */
  icon?: SinkIconName;
  iconSize?: number;
}

export function SinkButton({
  label,
  children,
  kind = 'main',
  size = 'M',
  minSize,
  surface = 'panel',
  harness,
  full = false,
  icon,
  iconSize = 16,
  type = 'button',
  disabled = false,
  className,
  style,
  ...rest
}: SinkButtonProps) {
  const theme = useCurrentTheme();
  let harnessStyle: CSSProperties | undefined;
  if (kind === 'harness' && harness && harness.startsWith('#')) {
    const p = computeHarnessPalette(harness, theme);
    harnessStyle = {
      '--btn-harness': p.color,
      '--btn-harness-hover': p.hover,
      '--btn-harness-pressed': p.pressed,
      '--btn-on-harness': p.onHarness,
    } as CSSProperties;
  }

  return (
    <button
      type={type}
      disabled={disabled}
      data-kind={kind}
      data-size={size}
      data-min-size={minSize}
      data-surface={surface}
      data-full={full ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      className={className ? `sink-btn ${className}` : 'sink-btn'}
      style={{ ...harnessStyle, ...style }}
      {...rest}
    >
      {icon ? <SinkIcon icon={icon} size={iconSize} color="currentColor" /> : null}
      {children ?? label}
    </button>
  );
}
