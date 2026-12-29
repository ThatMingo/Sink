import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { computeHarnessPalette, useCurrentTheme } from '../../lib/theme';

export type SinkSliderSize = 'S' | 'M' | 'L';
export type SinkSliderTrack = 'mac' | 'tint' | 'phone';

export interface SinkSliderProps {
  /** Zero-based active stop index */
  value: number;
  /** Number of discrete stops (minimum 2) */
  stops?: number;
  /** Optional human-readable stop names for aria-valuetext */
  stopLabels?: readonly string[];
  onChange?: (stop: number) => void;
  size?: SinkSliderSize;
  width?: number | string;
  track?: SinkSliderTrack;
  disabled?: boolean;
  /** Optional word displayed inside the slider track (e.g. effort label) */
  word?: string;
  /** Optional harness hex override; defaults to var(--harness) */
  harness?: string;
  label?: string;
  className?: string;
  style?: CSSProperties;
}

const SLIDER_HEIGHTS: Record<SinkSliderSize, number> = {
  S: 34,
  M: 40,
  L: 44,
};

export function SinkSlider({
  value,
  stops = 4,
  stopLabels,
  onChange,
  size = 'M',
  width = '100%',
  track = 'mac',
  disabled = false,
  word,
  harness,
  label = 'Effort',
  className,
  style,
}: SinkSliderProps) {
  const theme = useCurrentTheme();
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const count = Math.max(2, stops);
  const active = Math.max(0, Math.min(count - 1, Math.round(value)));
  const H = SLIDER_HEIGHTS[size];
  const dotSize = 6;
  const inset = 3;
  const knobSize = H - 2 * inset + (dragging && !disabled ? 4 : 0);

  const resolvedPalette =
    harness && harness.startsWith('#') ? computeHarnessPalette(harness, theme) : null;

  const activeFill = disabled
    ? 'var(--text-4)'
    : resolvedPalette
      ? resolvedPalette.color
      : (harness ?? 'var(--harness)');

  const trackBg =
    track === 'phone'
      ? resolvedPalette
        ? resolvedPalette.trackPhone
        : 'var(--harness-track-phone)'
      : track === 'tint'
        ? 'var(--on-tint-fill)'
        : 'var(--track)';

  const fraction = (idx: number) => (count > 1 ? idx / (count - 1) : 0);
  const activeFrac = fraction(active);
  const wordOnRight = activeFrac < 0.5;

  const stopFromClientX = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return active;
    const rect = el.getBoundingClientRect();
    const usable = Math.max(1, rect.width - H);
    const ratio = (clientX - rect.left - H / 2) / usable;
    return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))));
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    const next = stopFromClientX(e.clientX);
    if (next !== active && onChange) {
      onChange(next);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging || disabled) return;
    const next = stopFromClientX(e.clientX);
    if (next !== active && onChange) {
      onChange(next);
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setDragging(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || !onChange) return;
    let next: number;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      next = Math.min(count - 1, active + 1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      next = Math.max(0, active - 1);
    } else if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = count - 1;
    } else {
      return;
    }
    e.preventDefault();
    if (next !== active) {
      onChange(next);
    }
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={count - 1}
      aria-valuenow={active}
      aria-valuetext={stopLabels?.[active]}
      aria-disabled={disabled || undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      className={className ? `sink-slider ${className}` : 'sink-slider'}
      style={{
        position: 'relative',
        flexShrink: 0,
        width: typeof width === 'number' ? `${width}px` : width,
        height: H,
        borderRadius: H / 2,
        background: trackBg,
        cursor: disabled ? 'not-allowed' : dragging ? 'grabbing' : 'pointer',
        touchAction: 'none',
        userSelect: 'none',
        ...style,
      }}
    >
      {/* Filled segment */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          borderRadius: H / 2,
          width: `calc(${H}px + ${activeFrac} * (100% - ${H}px))`,
          background: activeFill,
        }}
      />

      {/* Stop dots */}
      {Array.from({ length: count }, (_, idx) => {
        if (idx === active) return null;
        const f = fraction(idx);
        return (
          <span
            key={idx}
            aria-hidden="true"
            style={{
              position: 'absolute',
              width: dotSize,
              height: dotSize,
              borderRadius: '50%',
              top: (H - dotSize) / 2,
              left: `calc(${H / 2 - dotSize / 2}px + ${f} * (100% - ${H}px))`,
              background: idx < active ? 'var(--slider-stop-on-fill)' : 'var(--text-4)',
              pointerEvents: 'none',
            }}
          />
        );
      })}

      {/* Knob */}
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          boxSizing: 'border-box',
          borderRadius: '50%',
          background: 'var(--knob)',
          width: knobSize,
          height: knobSize,
          top: (H - knobSize) / 2,
          left: `calc(${H / 2 - knobSize / 2}px + ${activeFrac} * (100% - ${H}px))`,
          border: `3px solid ${activeFill}`,
          pointerEvents: 'none',
        }}
      />

      {/* Optional inline word */}
      {word ? (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 0,
            lineHeight: `${H}px`,
            fontFamily: 'var(--font-sans)',
            fontSize: size === 'L' ? 16 : 14,
            fontWeight: 700,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            ...(wordOnRight
              ? { right: 16, color: 'var(--text-1)' }
              : {
                  left: 16,
                  color: resolvedPalette ? resolvedPalette.onHarness : 'var(--on-harness)',
                }),
          }}
        >
          {word}
        </span>
      ) : null}
    </div>
  );
}
