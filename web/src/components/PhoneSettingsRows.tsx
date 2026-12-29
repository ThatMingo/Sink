// The rows every Phone Settings screen is built from.
import type { ReactNode } from 'react';
import { SinkIcon, SinkToggle, type SinkIconName } from './primitives';

export function Group({ children }: { children: ReactNode }) {
  return <div className="sink-phone-settings-group">{children}</div>;
}

export function Row({
  label,
  value,
  icon,
  next,
  selected,
  danger,
  disabled,
  onClick,
}: {
  label: string;
  value?: string;
  icon?: SinkIconName;
  next?: boolean;
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      className="sink-phone-settings-row"
      data-danger={danger || undefined}
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
    >
      {icon && <SinkIcon icon={icon} size={22} />}
      <span className="sink-phone-settings-row-copy">
        <span>{label}</span>
        {value && <small>{value}</small>}
      </span>
      {selected && <SinkIcon className="sink-phone-settings-check" icon="check" size={20} />}
      {next && <SinkIcon className="sink-phone-settings-chevron" icon="chevR" size={16} />}
    </button>
  );
}

export function SwitchRow({
  label,
  checked,
  disabled,
  describedBy,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  describedBy?: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="sink-phone-settings-row sink-phone-settings-switch">
      <span className="sink-phone-settings-row-copy">{label}</span>
      <SinkToggle
        label={label}
        checked={checked}
        disabled={disabled}
        describedBy={describedBy}
        onChange={onChange}
      />
    </label>
  );
}

/** A row that only says something. */
export function InfoRow({
  label,
  value,
  sign,
}: {
  label: string;
  value?: string;
  sign?: ReactNode;
}) {
  return (
    <div className="sink-phone-settings-row">
      <span className="sink-phone-settings-row-copy">{label}</span>
      {value && (
        <span className="sink-phone-settings-row-state">
          {sign}
          {value}
        </span>
      )}
    </div>
  );
}

export function GroupTitle({ children }: { children: ReactNode }) {
  return <h2 className="sink-phone-settings-group-title">{children}</h2>;
}
