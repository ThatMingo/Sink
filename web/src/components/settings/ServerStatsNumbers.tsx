import { useMemo, useState } from 'react';
import {
  MAX_STATS_ROWS,
  formatStatsValue,
  isAsTicked,
  rowForChoice,
  statsFieldChoices,
  type StatsFieldChoice,
  type StatsRow,
} from '@sink/shared';
import type { Fields } from '../../lib/server-stats';
import { SinkCheckbox, SinkTextField } from '../primitives';

/**
 * Settings → Server Stats' list of numbers (LOCAL-MODELS.md "Rows"): everything the server reports now, by a readable
 * name with the server's own description and the live value. A tick adds a row for it; taking the tick away removes that
 * row, or hides it when the user has changed it.
 */
export function ServerStatsNumbers({
  serverName,
  fields,
  about,
  rows,
  newRowId,
  onChange,
}: {
  serverName: string;
  fields: Fields | undefined;
  about: Record<string, string> | undefined;
  rows: StatsRow[];
  newRowId: () => string;
  onChange: (rows: StatsRow[]) => void;
}) {
  const [search, setSearch] = useState('');
  const choices = useMemo(() => (fields ? statsFieldChoices(fields, about) : []), [fields, about]);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = choices.filter((c) => {
    const text = `${c.name} ${c.about ?? ''} ${c.field}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const full = rows.length >= MAX_STATS_ROWS;

  /** The rows that show this number alone (not divided by another). */
  const rowsOf = (c: StatsFieldChoice) =>
    rows.filter((r) => r.value.field === c.field && r.value.divideBy === undefined);

  const tick = (c: StatsFieldChoice, on: boolean) => {
    const mine = new Set(rowsOf(c).map((r) => r.id));
    if (!on)
      onChange(
        rows
          .filter((r) => !(mine.has(r.id) && isAsTicked(r, c)))
          .map((r) => (mine.has(r.id) ? { ...r, hidden: true } : r)),
      );
    else if (mine.size)
      onChange(rows.map((r) => (mine.has(r.id) ? { ...r, hidden: undefined } : r)));
    else onChange([...rows, rowForChoice(c, newRowId())]);
  };

  if (!fields)
    return (
      <div style={{ fontSize: 13, color: 'var(--text-3)', padding: '8px 0' }}>
        Once {serverName} gives numbers, they show here to tick. Click a row in the preview to edit
        it.
      </div>
    );
  return (
    <div
      data-sink-stats-numbers
      style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}
    >
      <span style={{ fontSize: 13, color: 'var(--text-3)' }}>
        Tick what you want to see. Click a row in the preview to edit it.
      </span>
      <SinkTextField
        label="Search numbers"
        placeholder="Search numbers"
        value={search}
        onChange={setSearch}
      />
      {full ? (
        <span style={{ fontSize: 12, color: 'var(--text-3)' }}>
          {`That's the most rows one server can have (${MAX_STATS_ROWS}).`}
        </span>
      ) : null}
      {found.map((c) => {
        const mine = rowsOf(c);
        const on = mine.some((r) => !r.hidden);
        const disabled = !on && !mine.length && full;
        return (
          <div
            key={c.field}
            data-sink-stats-number={c.field}
            title={c.field}
            onClick={disabled ? undefined : () => tick(c, !on)}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '4px 0',
              minWidth: 0,
              cursor: disabled ? undefined : 'pointer',
            }}
          >
            <span onClick={(e) => e.stopPropagation()} style={{ display: 'flex', marginTop: 1 }}>
              <SinkCheckbox
                label={c.name}
                checked={on}
                disabled={disabled}
                onChange={(next) => tick(c, next)}
              />
            </span>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <span style={{ fontSize: 13, color: 'var(--text-1)' }}>{c.name}</span>
              {c.about ? (
                <span style={{ display: 'block', fontSize: 12, color: 'var(--text-3)' }}>
                  {c.about}
                </span>
              ) : null}
            </span>
            <span
              style={{
                maxWidth: 150,
                fontSize: 13,
                color: 'var(--text-2)',
                fontVariantNumeric: 'tabular-nums',
                textAlign: 'right',
                overflowWrap: 'anywhere',
              }}
            >
              {formatStatsValue(
                typeof c.value === 'number' ? c.value : String(c.value ?? ''),
                c.format,
              )}
            </span>
          </div>
        );
      })}
      {!found.length ? (
        <span style={{ fontSize: 13, color: 'var(--text-3)' }}>No number matches.</span>
      ) : null}
    </div>
  );
}
