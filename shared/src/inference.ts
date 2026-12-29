/**
 * Server Stats (LOCAL-MODELS.md): an own server's live numbers, read only from standard addresses, and the rows that
 * show them. Each own server in Settings → Providers with Server Stats on has its own rows.
 */

import { parsePrometheus } from './prometheus.js';

export type ServerNumbersState = 'running' | 'not_running' | 'key_refused' | 'not_supported';

/**
 * An own server's live numbers for Server Stats (LOCAL-MODELS.md), read from standard addresses only: the numbers
 * address (Prometheus text or JSON) and Ollama's loaded models (`/api/ps`, its fields start with `ps.`).
 */
export interface ServerNumbers {
  providerId: string;
  state: ServerNumbersState;
  /** In plain words, for a state other than running. */
  message?: string;
  /** For a running server: an address that gave no numbers, and why, in plain words. */
  notice?: string;
  /** Every field the server reported: a Prometheus sample by its name, a JSON value by its path. */
  fields?: Record<string, number | string | boolean | null>;
  /** What the server says about its numbers, by metric name; only when asked for (Settings → Server Stats). */
  about?: Record<string, string>;
  /** The server starts other model servers, each at its own port, so its card offers a Numbers key. */
  startsModels?: true;
  checkedAt: string;
}

/** The fields of Ollama's loaded models (`/api/ps`) start with this, such as `ps.models.0.name`. */
export const LOADED_MODELS_FIELD_PREFIX = 'ps';

// ---------------------------------------------------------------------------------------------------------------
// Rows (LOCAL-MODELS.md "Rows")
// ---------------------------------------------------------------------------------------------------------------

export type StatsFormat =
  'num' | 'mb' | 'gb' | 'tok' | 'tok_s' | 'percent' | 'ratio' | 'sec' | 'text';
export type StatsStyle = 'number' | 'bar' | 'gauge' | 'graph' | 'activity';

export const STATS_FORMATS: ReadonlyArray<{ id: StatsFormat; label: string }> = [
  { id: 'num', label: 'Num.' },
  { id: 'mb', label: 'MB' },
  { id: 'gb', label: 'GB' },
  { id: 'tok', label: 'Tok' },
  { id: 'tok_s', label: 'Tok/s' },
  { id: 'percent', label: '%' },
  { id: 'ratio', label: '0–1 as %' },
  { id: 'sec', label: 'Time' },
  { id: 'text', label: 'Text' },
];

export const STATS_STYLES: ReadonlyArray<{ id: StatsStyle; label: string }> = [
  { id: 'number', label: 'Number' },
  { id: 'bar', label: 'Bar' },
  { id: 'gauge', label: 'Gauge' },
  { id: 'graph', label: 'Graph' },
  { id: 'activity', label: 'Activity' },
];

/** A value: one field, or one field divided by another, shown as a percentage. */
export interface StatsValue {
  field: string;
  divideBy?: string;
}

export interface StatsExtra {
  field: string;
  format: StatsFormat;
}

export interface StatsScale {
  /** The maximum: a field or a fixed number. */
  maxField?: string;
  maxNumber?: number;
  /** The marker: a field. */
  markerField?: string;
}

/** The color roles a row's text can show in, such as green for generating. */
export type StatsTextColor = 'text-1' | 'connected' | 'warning' | 'failed' | 'code-name' | 'text-3';

/** An Activity state's sign: a still dot, a pulsing dot or a spinner. */
export type StatsActivityIcon = 'dot' | 'pulse' | 'spin';

/** One value an Activity state shows after its label, such as "512 tok/s" or "12s left". */
export interface StatsActivityExtra extends StatsExtra {
  prefix?: string;
  suffix?: string;
}

/**
 * How an Activity row shows one state text (the row's value), like a model server's dashboard: its words, color and
 * sign, an optional progress bar (a done field of a total field) and up to four values. A value the server doesn't report
 * right now is left out, so each state shows only what it has.
 */
export interface StatsActivityState {
  /** The state text the value field holds, such as "generating". */
  text: string;
  /** What the row shows for it, such as "Generating". */
  label: string;
  color: StatsTextColor;
  icon: StatsActivityIcon;
  progress?: { field: string; maxField: string };
  extras: StatsActivityExtra[];
}

export interface StatsRow {
  id: string;
  name: string;
  value: StatsValue;
  extras: StatsExtra[];
  format: StatsFormat;
  style: StatsStyle;
  scale: StatsScale;
  /** Show the text value in place of the name, with a color per text. */
  textAsName?: boolean;
  textColors?: Record<string, StatsTextColor>;
  /** Style Activity: how each state text shows. */
  activity?: { states: StatsActivityState[] };
  hidden?: boolean;
}

/**
 * Sink's one field of its own: the names of the chats on the server's models that are compacting their context now
 * (LOCAL-MODELS.md "Server Stats"). Sink shows it above the rows; it measures nothing itself.
 */
export const SINK_FIELD_COMPACTING = 'sink.compacting';
export interface ServerStatsSettings {
  /** Each server's rows, by its provider id, in order (hidden rows included). */
  rows: Record<string, StatsRow[]>;
}

export const DEFAULT_SERVER_STATS_SETTINGS: ServerStatsSettings = { rows: {} };

/** At most this many rows for one server. */
export const MAX_STATS_ROWS = 40;

// ---------------------------------------------------------------------------------------------------------------
// Reading numbers
// ---------------------------------------------------------------------------------------------------------------

/** Every leaf of a JSON answer by its path: { a: { b: [1] } } → { "a.b.0": 1 }. At most 400 fields. */
export function flattenFields(
  json: unknown,
  prefix = '',
  out: Record<string, number | string | boolean | null> = {},
): Record<string, number | string | boolean | null> {
  if (Object.keys(out).length >= 400) return out;
  if (json === null || typeof json !== 'object') {
    if (prefix)
      out[prefix] = json === undefined ? null : (json as number | string | boolean | null);
    return out;
  }
  const entries = Array.isArray(json)
    ? json.slice(0, 20).map((v, i) => [String(i), v] as const)
    : Object.entries(json);
  for (const [k, v] of entries) flattenFields(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}

/** A JSON answer that says "error": no numbers, whatever its HTTP status. */
export function saysError(json: unknown): boolean {
  return (
    json !== null &&
    typeof json === 'object' &&
    !Array.isArray(json) &&
    'error' in json &&
    Boolean((json as { error?: unknown }).error)
  );
}

/**
 * The fields of a numbers answer: JSON by each value's path, Prometheus text by each sample's name; null when the
 * answer is neither (HTML, words) or a JSON error. The one rule for Server Stats and the Live numbers line.
 */
export function numbersFromText(
  text: string,
): Record<string, number | string | boolean | null> | null {
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  if (json !== undefined) {
    if (saysError(json) || json === null || typeof json !== 'object') return null;
    return flattenFields(json);
  }
  return parsePrometheus(text);
}

/** True when the fields hold a number: words alone (or an empty answer) are no numbers. */
export function holdsNumbers(
  fields: Record<string, number | string | boolean | null> | null,
): boolean {
  return Boolean(fields && Object.values(fields).some((v) => typeof v === 'number'));
}

/** A row's main value from the fields; undefined when the server doesn't report it ("not available"). */
export function rowValue(
  r: Pick<StatsRow, 'value'>,
  fields: Record<string, unknown> | undefined,
): number | string | undefined {
  if (!fields) return undefined;
  const v = fields[r.value.field];
  if (v === undefined || v === null || v === '') return undefined;
  if (r.value.divideBy) {
    const d = fields[r.value.divideBy];
    if (typeof v !== 'number' || typeof d !== 'number' || d === 0) return undefined;
    return (v / d) * 100;
  }
  return typeof v === 'boolean' ? String(v) : (v as number | string);
}

export function fieldNumber(
  fields: Record<string, unknown> | undefined,
  field: string | undefined,
): number | undefined {
  if (!fields || !field) return undefined;
  const v = fields[field];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Seconds as a short time: 45s, 2m 05s, 1h 03m. */
export function formatSeconds(sec: number): string {
  const t = Math.max(0, Math.round(sec));
  if (t < 60) return `${t}s`;
  const pad = (v: number) => String(v).padStart(2, '0');
  if (t < 3600) return `${Math.floor(t / 60)}m ${pad(t % 60)}s`;
  return `${Math.floor(t / 3600)}h ${pad(Math.floor((t % 3600) / 60))}m`;
}

/** A value as the row's format shows it. */
export function formatStatsValue(v: number | string | undefined, format: StatsFormat): string {
  if (v === undefined) return 'not available';
  if (typeof v === 'string' || format === 'text') return String(v);
  const n = v;
  const group = (x: number, digits = 0) =>
    x.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
  switch (format) {
    case 'mb':
      return `${group(n / (1024 * 1024), 0)} MB`;
    case 'gb':
      return `${group(n / (1024 * 1024 * 1024), 1)} GB`;
    case 'tok':
      return `${group(n)} tok`;
    case 'tok_s':
      return `${group(n, 1)} tok/s`;
    case 'percent':
      return `${group(n, 1)}%`;
    case 'ratio':
      return `${group(n * 100, 1)}%`;
    case 'sec':
      return formatSeconds(n);
    default:
      return group(n, Number.isInteger(n) ? 0 : 2);
  }
}

/** Where a Bar, Gauge or Graph stands: normal, amber past its marker, red at its maximum. */
export function scaleLevel(
  value: number | undefined,
  max: number | undefined,
  marker: number | undefined,
): 'normal' | 'warning' | 'failed' {
  if (value === undefined) return 'normal';
  if (max !== undefined && value >= max) return 'failed';
  if (marker !== undefined && value > marker) return 'warning';
  return 'normal';
}

// ---------------------------------------------------------------------------------------------------------------
// Checking saved rows
// ---------------------------------------------------------------------------------------------------------------

const FORMAT_IDS = new Set<string>(STATS_FORMATS.map((f) => f.id));
const STYLE_IDS = new Set<string>(STATS_STYLES.map((s) => s.id));
const TEXT_COLORS = new Set<string>([
  'text-1',
  'connected',
  'warning',
  'failed',
  'code-name',
  'text-3',
]);
const ACTIVITY_ICONS = new Set<string>(['dot', 'pulse', 'spin']);
const shortText = (v: unknown, max = 40): v is string => typeof v === 'string' && v.length <= max;

/** An Activity row's states as Sink can show them, or null when they can't be read. At most 12 states. */
function cleanActivity(raw: unknown): { states: StatsActivityState[] } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const list = (raw as { states?: unknown }).states;
  if (!Array.isArray(list) || list.length > 12) return null;
  const states: StatsActivityState[] = [];
  for (const item of list) {
    const st = item as Record<string, unknown> | null;
    if (!st || typeof st !== 'object') return null;
    if (!shortText(st.text, 80) || !shortText(st.label, 80)) return null;
    if (typeof st.color !== 'string' || !TEXT_COLORS.has(st.color)) return null;
    if (typeof st.icon !== 'string' || !ACTIVITY_ICONS.has(st.icon)) return null;
    let progress: StatsActivityState['progress'];
    if (st.progress !== undefined) {
      const p = st.progress as Record<string, unknown> | null;
      if (
        !p ||
        typeof p !== 'object' ||
        typeof p.field !== 'string' ||
        typeof p.maxField !== 'string' ||
        p.field.length > 200 ||
        p.maxField.length > 200
      )
        return null;
      progress = { field: p.field, maxField: p.maxField };
    }
    if (!Array.isArray(st.extras) || st.extras.length > 4) return null;
    const extras: StatsActivityExtra[] = [];
    for (const e of st.extras) {
      const ex = e as Record<string, unknown> | null;
      if (!ex || typeof ex !== 'object' || typeof ex.field !== 'string' || ex.field.length > 200)
        return null;
      if (typeof ex.format !== 'string' || !FORMAT_IDS.has(ex.format)) return null;
      if (
        (ex.prefix !== undefined && !shortText(ex.prefix, 20)) ||
        (ex.suffix !== undefined && !shortText(ex.suffix, 20))
      )
        return null;
      extras.push({
        field: ex.field,
        format: ex.format as StatsFormat,
        ...(ex.prefix ? { prefix: ex.prefix as string } : {}),
        ...(ex.suffix ? { suffix: ex.suffix as string } : {}),
      });
    }
    states.push({
      text: st.text,
      label: st.label,
      color: st.color as StatsTextColor,
      icon: st.icon as StatsActivityIcon,
      ...(progress ? { progress } : {}),
      extras,
    });
  }
  return { states };
}
const fieldName = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 200;

/**
 * One row as Sink can show it, or null when the row can't be read. A part the user added and hasn't chosen a field for
 * yet (an extra value, a divisor, a maximum) is left out: the rest of the row still saves.
 */
export function cleanStatsRow(raw: unknown): StatsRow | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id || r.id.length > 80) return null;
  if (typeof r.name !== 'string' || r.name.length > 80) return null;
  const value = r.value as Record<string, unknown> | undefined;
  if (
    !value ||
    typeof value !== 'object' ||
    typeof value.field !== 'string' ||
    value.field.length > 200
  )
    return null;
  if (value.divideBy !== undefined && value.divideBy !== '' && !fieldName(value.divideBy))
    return null;
  if (typeof r.format !== 'string' || !FORMAT_IDS.has(r.format)) return null;
  if (typeof r.style !== 'string' || !STYLE_IDS.has(r.style)) return null;
  const extras: StatsExtra[] = [];
  if (r.extras !== undefined) {
    if (!Array.isArray(r.extras) || r.extras.length > 2) return null;
    for (const e of r.extras) {
      const x = e as Record<string, unknown> | null;
      if (
        !x ||
        typeof x !== 'object' ||
        (x.field !== '' && !fieldName(x.field)) ||
        typeof x.format !== 'string' ||
        !FORMAT_IDS.has(x.format)
      )
        return null;
      if (x.field !== '')
        extras.push({ field: x.field as string, format: x.format as StatsFormat });
    }
  }
  const scaleRaw = (r.scale ?? {}) as Record<string, unknown>;
  if (typeof scaleRaw !== 'object' || Array.isArray(scaleRaw)) return null;
  const scale: StatsScale = {};
  if (scaleRaw.maxField !== undefined && scaleRaw.maxField !== '') {
    if (!fieldName(scaleRaw.maxField)) return null;
    scale.maxField = scaleRaw.maxField;
  }
  if (scaleRaw.maxNumber !== undefined) {
    if (typeof scaleRaw.maxNumber !== 'number' || !Number.isFinite(scaleRaw.maxNumber)) return null;
    scale.maxNumber = scaleRaw.maxNumber;
  }
  if (scaleRaw.markerField !== undefined && scaleRaw.markerField !== '') {
    if (!fieldName(scaleRaw.markerField)) return null;
    scale.markerField = scaleRaw.markerField;
  }
  let textColors: Record<string, StatsTextColor> | undefined;
  if (r.textColors !== undefined) {
    if (!r.textColors || typeof r.textColors !== 'object' || Array.isArray(r.textColors))
      return null;
    const entries = Object.entries(r.textColors as Record<string, unknown>);
    if (
      entries.length > 20 ||
      entries.some(([k, c]) => k.length > 80 || typeof c !== 'string' || !TEXT_COLORS.has(c))
    )
      return null;
    textColors = Object.fromEntries(entries) as Record<string, StatsTextColor>;
  }
  let activity: StatsRow['activity'];
  if (r.activity !== undefined) {
    const clean = cleanActivity(r.activity);
    if (!clean) return null;
    activity = clean;
  }
  return {
    id: r.id,
    name: r.name,
    value: {
      field: value.field,
      ...(value.divideBy ? { divideBy: value.divideBy as string } : {}),
    },
    extras,
    format: r.format as StatsFormat,
    style: r.style as StatsStyle,
    scale,
    ...(r.textAsName === true ? { textAsName: true } : {}),
    ...(textColors ? { textColors } : {}),
    ...(activity ? { activity } : {}),
    ...(r.hidden === true ? { hidden: true } : {}),
  };
}

/** A provider id as a key of the rows: what Sink makes, and never one of an object's own names. */
const serverKey = (k: string) => /^[A-Za-z0-9_-]{1,80}$/.test(k);

/** Whether a settings change holds rows Sink can read: at most 40 rows per server, each with its own id. */
export function isValidStatsRows(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  for (const [server, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!serverKey(server)) return false;
    if (!Array.isArray(list) || list.length > MAX_STATS_ROWS) return false;
    const ids = new Set<string>();
    for (const row of list) {
      const clean = cleanStatsRow(row);
      if (!clean || ids.has(clean.id)) return false;
      ids.add(clean.id);
    }
  }
  return true;
}

/** Each saved row list that can be read, by server, with the rows that can be read. */
function cleanRowLists(rows: Record<string, unknown> | undefined): Record<string, StatsRow[]> {
  const out: Record<string, StatsRow[]> = {};
  for (const [server, list] of Object.entries(rows ?? {})) {
    if (!serverKey(server) || !Array.isArray(list)) continue;
    out[server] = list
      .map(cleanStatsRow)
      .filter((r): r is StatsRow => r !== null)
      .slice(0, MAX_STATS_ROWS);
  }
  return out;
}

/** The server types rows belonged to before step 12 (2026-12-15). */
const OLD_SERVER_TYPES = ['omlx', 'strata', 'other'];

/**
 * The saved rows. Rows saved before step 12 belonged to a server type (oMLX, Strata, Other): the user's own rows of a
 * type go to each server that had that type (`oldTypes`, by provider id), and the ready-made ones go (LOCAL-MODELS.md:
 * the user's own rows stay). A server that already has rows of its own keeps them.
 */
export function cleanServerStatsSettings(
  raw: unknown,
  oldTypes: Record<string, string> = {},
): ServerStatsSettings {
  const rows = (raw && typeof raw === 'object' ? (raw as { rows?: unknown }).rows : undefined) as
    Record<string, unknown> | undefined;
  const lists = cleanRowLists(
    rows && typeof rows === 'object' && !Array.isArray(rows) ? rows : undefined,
  );
  const out: Record<string, StatsRow[]> = {};
  for (const [server, list] of Object.entries(lists))
    if (!OLD_SERVER_TYPES.includes(server)) out[server] = list;
  for (const [server, type] of Object.entries(oldTypes)) {
    if (out[server] || !serverKey(server)) continue;
    const own = (rows?.[type] as Array<{ readyMade?: unknown }> | undefined) ?? [];
    const kept = (lists[type] ?? []).filter(
      (r) =>
        !own.some(
          (o) =>
            o &&
            typeof o === 'object' &&
            (o as { id?: unknown }).id === r.id &&
            o.readyMade === true,
        ),
    );
    if (kept.length) out[server] = kept.map((r) => cloneStatsRow(r));
  }
  return { rows: out };
}

export function cloneStatsRow(r: StatsRow): StatsRow {
  return JSON.parse(JSON.stringify(r)) as StatsRow;
}
