import type { CSSProperties } from 'react';

export interface SinkToggleProps {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  /** Accessible label for screen readers */
  label: string;
  describedBy?: string;
  id?: string;
  className?: string;
  style?: CSSProperties;
}

export function SinkToggle({
  checked,
  onChange,
  disabled = false,
  label,
  describedBy,
  id,
  className,
  style,
}: SinkToggleProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      className={className ? `sink-toggle ${className}` : 'sink-toggle'}
      style={style}
      onClick={() => {
        if (!disabled && onChange) {
          onChange(!checked);
        }
      }}
    >
      <span aria-hidden="true" className="sink-toggle-knob" />
    </button>
  );
}
