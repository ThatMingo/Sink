/**
 * What a Server Stats row shows from the numbers a server reports (LOCAL-MODELS.md "Rows"): a percentage is a share of
 * something, so an amount such as bytes becomes one with the row's own maximum, and never shows as "123,553,529,856%".
 */
import { fieldNumber, formatStatsValue, rowValue, scaleLevel } from './inference.js';
import type { StatsFormat, StatsRow } from './inference.js';
import { metricOf, suggestedFormat } from './stats-fields.js';

type Fields = Record<string, number | string | boolean | null>;

/** A field's own last word or words, without its labels and the path or server in front. */
const lastPart = (field: string) => metricOf(field).replace(/^.*[.:]/, '');

/** True for a field whose own name says it is a share already (GPU use), whatever maximum the row has. */
const isShare = (field: string): boolean =>
  /percent|(_|^)(pct|perc|ratio|util|utilization)$/i.test(lastPart(field));

/** How a share shows as a percentage: names in percent are 0–100, a ratio is 0–1; else as the user chose. */
const shareFormat = (field: string, chosen: StatsFormat): StatsFormat =>
  /percent|(_|^)pct$/i.test(lastPart(field))
    ? 'percent'
    : /(_|^)ratio$/i.test(lastPart(field))
      ? 'ratio'
      : chosen;

const AMOUNTS: Partial<Record<StatsFormat, string>> = {
  mb: 'bytes',
  gb: 'bytes',
  tok: 'tokens',
  tok_s: 'speed',
  sec: 'time',
};

/** What a field counts when it is an amount, which is no percentage without a total; undefined for any other number. */
function amountOf(field: string, value: number): { unit: string; format: StatsFormat } | undefined {
  if (isShare(field)) return undefined;
  const format = suggestedFormat(field, value);
  const unit = AMOUNTS[format];
  return unit ? { unit, format } : undefined;
}

/**
 * A value in the format chosen for it. As a percentage (**%** or **0–1 as %**) it is its share of `max`; a field that
 * is a share already stays as it is; an amount without a known total shows as the amount it is.
 */
export function formatFieldValue(
  field: string,
  value: number | string | undefined,
  format: StatsFormat,
  max?: number,
): string {
  if (typeof value !== 'number' || (format !== 'percent' && format !== 'ratio'))
    return formatStatsValue(value, format);
  if (isShare(field)) return formatStatsValue(value, shareFormat(field, format));
  if (max !== undefined && max > 0) return formatStatsValue((value / max) * 100, 'percent');
  return formatStatsValue(value, amountOf(field, value)?.format ?? format);
}

/** True when a row or an extra value is to show an amount as a percentage and nothing says of what. */
export function needsTotal(row: StatsRow, fields: Fields | undefined): boolean {
  const value = rowValue(row, fields);
  return (
    (row.format === 'percent' || row.format === 'ratio') &&
    !row.value.divideBy &&
    typeof value === 'number' &&
    !(rowMax(row, fields)! > 0) &&
    amountOf(row.value.field, value) !== undefined
  );
}

const rowMax = (row: StatsRow, fields: Fields | undefined): number | undefined =>
  row.scale.maxNumber ?? fieldNumber(fields, row.scale.maxField);

/** What a row shows now: its value, extra values, scale and level. */
export function rowReading(row: StatsRow, fields: Fields | undefined) {
  const value = rowValue(row, fields);
  const numeric = typeof value === 'number' ? value : undefined;
  const own = rowMax(row, fields);
  let max = own;
  let marker = fieldNumber(fields, row.scale.markerField);
  const divisor = fieldNumber(fields, row.value.divideBy);
  if (row.value.divideBy) {
    // The value is 0–100 now, so a maximum or marker field in the server's own unit is divided the same way. A typed
    // maximum is a percentage already.
    const share = (field: string | undefined, n: number | undefined) =>
      n === undefined || !field || !divisor || isShare(field) ? n : (n / divisor) * 100;
    max = row.scale.maxNumber ?? share(row.scale.maxField, own) ?? 100;
    marker = share(row.scale.markerField, marker);
  }
  /** An extra value's total: the row's, when both count the same thing. */
  const extraMax = (field: string, n: number | string | undefined) => {
    if (field === row.value.field) return row.value.divideBy ? divisor : own;
    const main = fieldNumber(fields, row.value.field);
    if (typeof n !== 'number' || main === undefined) return undefined;
    const unit = amountOf(field, n)?.unit;
    if (!unit || unit !== amountOf(row.value.field, main)?.unit) return undefined;
    return row.value.divideBy ? divisor : own;
  };
  return {
    value,
    text: !fields
      ? '—'
      : row.value.divideBy
        ? formatStatsValue(value, 'percent')
        : formatFieldValue(row.value.field, value, row.format, own),
    // One without a field yet, while the row is being edited, shows nothing.
    extras: row.extras
      .filter((e) => e.field !== '')
      .map((e) => {
        if (!fields) return '—';
        const v = rowValue({ value: { field: e.field } }, fields);
        return formatFieldValue(e.field, v, e.format, extraMax(e.field, v));
      }),
    numeric,
    max,
    marker,
    level: scaleLevel(numeric, max, marker),
  };
}
