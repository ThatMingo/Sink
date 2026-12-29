import {
  useRef,
  type CSSProperties,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
  type Ref,
} from 'react';
import type { SinkIconName } from './icons';
import { SinkIcon } from './SinkIcon';
import { SinkIconButton } from './SinkIconButton';

export type SinkTextFieldKind = 'field' | 'inline' | 'area';
/**
 * What the field sits on; the field is always one step lighter. 'card': a box that is itself one step above a popup's
 * card (like a harness's sign-in box in Settings → Harnesses), where a 'popup' field has the box's own colour.
 */
export type SinkTextFieldSurface = 'panel' | 'popup' | 'card';

export interface SinkTextFieldProps {
  kind?: SinkTextFieldKind;
  surface?: SinkTextFieldSurface;
  value: string;
  onChange: (value: string) => void;
  onClear?: () => void;
  placeholder?: string;
  /** Leading icon (only shown for kind="field") */
  icon?: SinkIconName;
  /** Show trailing clear button when value is non-empty (default true for kind="field") */
  clearable?: boolean;
  /** Use monospace font (12px) */
  mono?: boolean;
  /** Inline error message; renders 2px failed ring + red caption below */
  error?: string;
  disabled?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
  autoComplete?: string;
  type?: 'text' | 'password' | 'search' | 'email' | 'url';
  name?: string;
  id?: string;
  /** Accessible label (defaults to placeholder) */
  label?: string;
  width?: string | number;
  rows?: number;
  /** Optional trailing slot (e.g. button in bottom-right of kind="area") */
  trailing?: ReactNode;
  inputRef?: Ref<HTMLInputElement | HTMLTextAreaElement>;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement | HTMLTextAreaElement>;
  onFocus?: FocusEventHandler<HTMLInputElement | HTMLTextAreaElement>;
  onBlur?: FocusEventHandler<HTMLInputElement | HTMLTextAreaElement>;
  className?: string;
  style?: CSSProperties;
}

export function SinkTextField({
  kind = 'field',
  surface = 'panel',
  value,
  onChange,
  onClear,
  placeholder,
  icon,
  clearable = true,
  mono = false,
  error,
  disabled = false,
  readOnly = false,
  autoFocus = false,
  autoComplete,
  type = 'text',
  name,
  id,
  label,
  width = '100%',
  rows = 3,
  trailing,
  inputRef,
  onKeyDown,
  onFocus,
  onBlur,
  className,
  style,
}: SinkTextFieldProps) {
  const internalInputRef = useRef<HTMLInputElement | null>(null);
  const isArea = kind === 'area';
  const hasError = Boolean(error);
  const showClear = kind === 'field' && clearable && value.length > 0 && !disabled && !readOnly;

  const boxStyle: CSSProperties =
    kind === 'inline'
      ? {
          height: 23,
          padding: '0 8px',
          borderRadius: 'var(--radius-6)',
        }
      : isArea
        ? {
            minHeight: 64,
            flexDirection: 'column',
            alignItems: 'stretch',
            padding: '10px 12px',
            borderRadius: 'var(--radius-12)',
          }
        : {
            height: 32,
            gap: 8,
            padding: showClear ? '0 3px 0 12px' : '0 12px',
            borderRadius: 'var(--radius-pill)',
          };

  const inputStyle: CSSProperties = {
    flex: 1,
    minWidth: 0,
    border: 'none',
    outline: 'none',
    background: 'transparent',
    padding: 0,
    margin: 0,
    font: 'inherit',
    color: disabled ? 'var(--text-4)' : 'var(--text-1)',
    ...(mono ? { fontFamily: 'var(--font-mono)', fontSize: 12 } : {}),
  };

  const handleClear = () => {
    if (onClear) {
      onClear();
    } else {
      onChange('');
    }
    internalInputRef.current?.focus();
  };

  const setInputRef = (node: HTMLInputElement | null) => {
    internalInputRef.current = node;
    if (typeof inputRef === 'function') {
      inputRef(node);
    } else if (inputRef && 'current' in inputRef) {
      (inputRef as { current: HTMLInputElement | HTMLTextAreaElement | null }).current = node;
    }
  };

  const setTextareaRef = (node: HTMLTextAreaElement | null) => {
    if (typeof inputRef === 'function') {
      inputRef(node);
    } else if (inputRef && 'current' in inputRef) {
      (inputRef as { current: HTMLInputElement | HTMLTextAreaElement | null }).current = node;
    }
  };

  return (
    <div
      className={className}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        width: typeof width === 'number' ? `${width}px` : width,
        fontFamily: 'var(--font-sans)',
        fontSize: 'var(--phone-input-size, 14px)',
        lineHeight: 1.5,
        ...style,
      }}
    >
      <div
        className="sink-field-box"
        data-kind={kind}
        data-surface={surface}
        data-error={hasError ? 'true' : undefined}
        data-disabled={disabled ? 'true' : undefined}
        style={boxStyle}
      >
        {kind === 'field' && icon ? (
          <SinkIcon icon={icon} size={15} color="var(--text-3)" weight={1.5} />
        ) : null}

        {isArea ? (
          <textarea
            ref={setTextareaRef}
            id={id}
            name={name}
            aria-label={label ?? placeholder ?? 'Text area'}
            aria-invalid={hasError || undefined}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            disabled={disabled}
            readOnly={readOnly}
            autoFocus={autoFocus}
            rows={rows}
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            onBlur={onBlur}
            style={{
              ...inputStyle,
              alignSelf: 'stretch',
              resize: 'none',
            }}
          />
        ) : (
          <input
            ref={setInputRef}
            id={id}
            name={name}
            type={type}
            aria-label={label ?? placeholder ?? 'Text field'}
            aria-invalid={hasError || undefined}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            disabled={disabled}
            readOnly={readOnly}
            autoFocus={autoFocus}
            autoComplete={autoComplete}
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            onBlur={onBlur}
            style={inputStyle}
          />
        )}

        {showClear ? (
          <SinkIconButton
            icon="x"
            size="S"
            tone="quiet"
            iconSize={12}
            label="Clear"
            onClick={handleClear}
          />
        ) : null}

        {trailing ? (
          <span
            style={{
              alignSelf: isArea ? 'flex-end' : 'center',
              display: 'inline-flex',
              margin: isArea ? '-4px -6px -4px 0' : undefined,
            }}
          >
            {trailing}
          </span>
        ) : null}
      </div>

      {hasError ? (
        <span
          role="alert"
          style={{
            padding: '0 12px',
            fontSize: 12,
            lineHeight: 1.4,
            color: 'var(--failed)',
          }}
        >
          {error}
        </span>
      ) : null}
    </div>
  );
}
