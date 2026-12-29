import type { CSSProperties } from 'react';
import { SinkIcon } from './SinkIcon';

export interface SinkCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function SinkCheckbox({
  checked,
  onChange,
  label,
  disabled = false,
  className,
  style,
}: SinkCheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={className ? `sink-checkbox ${className}` : 'sink-checkbox'}
      style={style}
    >
      {checked ? (
        <SinkIcon
          icon="check"
          size={12}
          weight={2}
          color={disabled ? 'var(--text-4)' : 'var(--on-accent)'}
        />
      ) : null}
    </button>
  );
}
