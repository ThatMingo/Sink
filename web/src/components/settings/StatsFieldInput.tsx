import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { findStatsFields, type StatsField } from '../../lib/stats-field-list';
import { SinkButton, SinkPopup, SinkTextField, type SinkPopupEntry } from '../primitives';

/** The longest field name a row can hold (`cleanStatsRow`). */
const MAX_FIELD = 200;

/**
 * A field name in a Server Stats row (LOCAL-MODELS.md "Rows"). Typing searches the fields the server reports; the row
 * takes a field only once it is chosen or typed in full, so a half-typed name never becomes the row's field. While the
 * server gives no numbers there is nothing to search, and the name is taken as typed.
 */
export function StatsFieldInput({
  label,
  value,
  onChange,
  fields,
  placeholder = 'type to search',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  fields: StatsField[];
  placeholder?: string;
}) {
  /** What is typed and not chosen yet; null while the box shows the row's own field. */
  const [typed, setTyped] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLSpanElement>(null);

  const found = open ? findStatsFields(fields, typed ?? '') : [];
  const asTyped = typed?.trim() ?? '';
  // A field the server reports only now and then (while it works) can still be named by hand.
  const offerTyped = asTyped !== '' && found.length === 0;
  const choices = [...found.map((f) => f.field), ...(offerTyped ? [asTyped] : [])];
  const active = Math.min(at, choices.length - 1);

  useEffect(() => {
    if (open)
      list.current?.querySelector('[data-card="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const close = () => {
    setOpen(false);
    setTyped(null);
    setAt(0);
  };
  const choose = (field: string) => {
    close();
    onChange(field);
  };
  const type = (text: string) => {
    const next = text.slice(0, MAX_FIELD);
    setTyped(next);
    setAt(0);
    setOpen(fields.length > 0 && next !== '');
    if (!fields.length || next === '' || fields.some((f) => f.field === next)) onChange(next);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!fields.length) return;
      e.preventDefault();
      if (!open) setOpen(true);
      else if (choices.length)
        setAt((active + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
    } else if (e.key === 'Enter' && open && active >= 0) {
      e.preventDefault();
      choose(choices[active]);
    }
  };

  const items: SinkPopupEntry[] = [
    ...found.map((f, i) => ({
      id: f.field,
      label: f.field,
      second: f.name ? `${f.value} · ${f.name}` : f.value,
      chosen: f.field === value,
      card: i === active,
      onClick: () => choose(f.field),
    })),
    ...(found.length ? [] : [{ type: 'section' as const, label: 'No number found' }]),
    ...(offerTyped
      ? [
          {
            id: 'as-typed',
            label: `Use "${asTyped}"`,
            second: 'The server does not report it now',
            card: active === found.length,
            onClick: () => choose(asTyped),
          },
        ]
      : []),
  ];

  return (
    <div ref={box} style={{ display: 'flex', gap: 6, alignItems: 'center', flex: 1, minWidth: 0 }}>
      <SinkTextField
        label={label}
        value={typed ?? value}
        onChange={type}
        onKeyDown={onKeyDown}
        onBlur={close}
        mono
        autoComplete="off"
        placeholder={placeholder}
        style={{ flex: 1, minWidth: 0 }}
      />
      <SinkButton
        kind="secondary"
        surface="panel"
        size="S"
        label="Fields"
        disabled={fields.length === 0}
        onClick={() => {
          setTyped(null);
          setAt(
            Math.max(
              0,
              fields.findIndex((f) => f.field === value),
            ),
          );
          setOpen((o) => !o);
        }}
      />
      {open ? (
        // A press in the list keeps the box's focus: leaving the box closes the list before the choice counts.
        <span ref={list} onMouseDown={(e) => e.preventDefault()}>
          <SinkPopup
            width={Math.max(340, box.current?.offsetWidth ?? 0)}
            maxHeight={320}
            role="listbox"
            ariaLabel={`Fields for ${label}`}
            anchor={box.current}
            items={items}
            onClose={close}
          />
        </span>
      ) : null}
    </div>
  );
}
