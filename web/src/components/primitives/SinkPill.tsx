import type { AriaAttributes, CSSProperties, MouseEventHandler } from 'react';
import type { SinkIconName } from './icons';
import { SinkIcon } from './SinkIcon';
import { SinkSign } from './SinkSign';

export type SinkPillKind = 'status' | 'tag' | 'picker' | 'dropdown';

export interface SinkPillSignItem {
  text: string;
  harness?: string;
}

export interface SinkPillProps {
  kind?: SinkPillKind;
  label?: string;
  /** Secondary muted label inside a picker pill (e.g. effort level in model pill) */
  second?: string;
  icon?: SinkIconName;
  /** Optional harness badges inside a picker pill */
  signs?: SinkPillSignItem[];
  open?: boolean;
  disabled?: boolean;
  mono?: boolean;
  textSize?: number;
  /** Shrink to fit available space with ellipsis */
  fit?: boolean;
  /** Max width in px when fit=true */
  limit?: number;
  width?: string | number;
  height?: number;
  /** Direction dropdown opens (determines open chevron icon: chevU vs chevD) */
  opens?: 'up' | 'down';
  onClick?: MouseEventHandler<HTMLElement>;
  ariaLabel?: string;
  ariaExpanded?: boolean;
  ariaHaspopup?: AriaAttributes['aria-haspopup'];
  title?: string;
  className?: string;
  style?: CSSProperties;
}

export function SinkPill({
  kind = 'status',
  label,
  second,
  icon,
  signs,
  open = false,
  disabled = false,
  mono = false,
  textSize,
  fit = false,
  limit,
  width,
  height,
  opens = 'up',
  onClick,
  ariaLabel,
  ariaExpanded,
  ariaHaspopup,
  title,
  className,
  style,
}: SinkPillProps) {
  const isInteractive = Boolean(onClick) || kind === 'picker' || kind === 'dropdown';
  const hasSigns = Boolean(signs && signs.length > 0);
  const hasLabel = Boolean(label) || !hasSigns;

  const iconSize = kind === 'dropdown' || kind === 'picker' ? 15 : kind === 'tag' ? 10 : 11;
  const iconColor = disabled ? 'var(--text-4)' : kind === 'tag' ? 'var(--text-3)' : 'var(--text-2)';
  const chevColor = disabled
    ? 'var(--text-4)'
    : kind === 'dropdown'
      ? 'var(--text-2)'
      : 'var(--text-3)';
  const dropChev: SinkIconName = open ? (opens === 'up' ? 'chevU' : 'chevD') : 'chevR';

  const resolvedWidth =
    width !== undefined
      ? typeof width === 'number'
        ? `${width}px`
        : width
      : kind === 'dropdown'
        ? '100%'
        : undefined;

  const rootStyle: CSSProperties = {
    width: resolvedWidth,
    height: height !== undefined ? height : undefined,
    ...(fit
      ? {
          flexShrink: 1,
          minWidth: 0,
          maxWidth: limit ? `${limit}px` : '100%',
        }
      : {}),
    ...style,
  };

  const labelStyle: CSSProperties = {
    whiteSpace: 'nowrap',
    ...(mono ? { fontFamily: 'var(--font-mono)', fontSize: 12 } : {}),
    ...(kind === 'dropdown'
      ? {
          flex: 1,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          textAlign: 'left',
          fontSize: textSize ?? 14,
          fontWeight: 600,
        }
      : kind === 'picker'
        ? {
            fontSize: textSize ?? (mono ? 12 : 13),
            fontWeight: 600,
            ...(fit || width !== undefined
              ? {
                  ...(width !== undefined ? { flex: 1, textAlign: 'left' } : {}),
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }
              : {}),
          }
        : kind === 'tag'
          ? { fontSize: textSize ?? (mono ? 12 : 11), fontWeight: 500 }
          : { fontSize: textSize ?? 11, fontWeight: 700 }),
  };

  const content = (
    <>
      {icon ? <SinkIcon icon={icon} size={iconSize} color={iconColor} /> : null}
      {hasSigns ? (
        <span
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
          }}
        >
          {signs!.map((sg, idx) => (
            <SinkSign
              key={`${sg.text}-${idx}`}
              kind="badge"
              size="s"
              text={sg.text}
              harness={sg.harness}
            />
          ))}
        </span>
      ) : null}
      {hasLabel && label ? <span style={labelStyle}>{label}</span> : null}
      {second ? (
        <span
          style={{
            whiteSpace: 'nowrap',
            fontSize: 13,
            fontWeight: 500,
            color: disabled ? 'var(--text-4)' : 'var(--text-3)',
          }}
        >
          {second}
        </span>
      ) : null}
      {kind === 'picker' ? <SinkIcon icon="chevD" size={10} color={chevColor} /> : null}
      {kind === 'dropdown' ? <SinkIcon icon={dropChev} size={12} color={chevColor} /> : null}
    </>
  );

  const classes = className ? `sink-pill ${className}` : 'sink-pill';

  if (isInteractive) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onClick as MouseEventHandler<HTMLButtonElement>}
        aria-label={ariaLabel}
        aria-expanded={
          ariaExpanded ?? (kind === 'picker' || kind === 'dropdown' ? open : undefined)
        }
        aria-haspopup={
          ariaHaspopup ?? (kind === 'picker' || kind === 'dropdown' ? 'listbox' : undefined)
        }
        title={title}
        data-kind={kind}
        data-interactive="true"
        data-open={open ? 'true' : undefined}
        data-disabled={disabled ? 'true' : undefined}
        className={classes}
        style={rootStyle}
      >
        {content}
      </button>
    );
  }

  return (
    <span
      aria-label={ariaLabel}
      title={title}
      data-kind={kind}
      className={classes}
      style={rootStyle}
    >
      {content}
    </span>
  );
}
