/**
 * The numbers a server reports, as a list a person can read and tick (LOCAL-MODELS.md "Rows"): a name in plain words, what
 * the server says it is, and how to show it. Worked out from the field's own name and the server's description by the
 * naming rules of Prometheus (the unit at the end of the name, `_total` on counters), the same for every server.
 */
import { LOADED_MODELS_FIELD_PREFIX, SINK_FIELD_COMPACTING } from './inference.js';
import type { StatsFormat, StatsRow } from './inference.js';

type FieldValue = number | string | boolean | null;

export interface StatsFieldChoice {
  field: string;
  /** In plain words, such as "Requests running". */
  name: string;
  /** What the server says about it (Prometheus' HELP line). */
  about?: string;
  value: FieldValue;
  format: StatsFormat;
}

/** A field's metric name, without its labels. */
export const metricOf = (field: string): string => field.split('{', 1)[0];

const UPPER = new Set(['gpu', 'cpu', 'ram', 'vram', 'kv', 'ssd', 'api', 'id', 'ane']);
const SHORT: Record<string, string> = { mem: 'memory', temp: 'temperature', util: 'use' };

/** Words in plain writing: "gpu_mem_used" is "GPU memory used". */
function plainWords(text: string): string {
  const words = text
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => (UPPER.has(w.toLowerCase()) ? w.toUpperCase() : (SHORT[w] ?? w)));
  const joined = words.join(' ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

/** The first word most metric names share, the server's own name (`basalt_…`); '' when there is none. */
function sharedFirstWord(metrics: readonly string[]): string {
  if (metrics.length < 5) return '';
  const counts = new Map<string, number>();
  for (const m of metrics) {
    const word = /^([a-zA-Z0-9]+)_./.exec(m)?.[1];
    if (word) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  for (const [word, n] of counts) if (n > metrics.length * 0.6) return `${word}_`;
  return '';
}

/** A metric name or a JSON path in plain words. */
export function readableFieldName(field: string, firstWord = ''): string {
  let metric = metricOf(field);
  // JSON: a.b.0.c, counted from 1 as people do.
  if (metric.includes('.')) {
    const loaded = `${LOADED_MODELS_FIELD_PREFIX}.models.`;
    if (metric.startsWith(loaded)) metric = `loaded_model.${metric.slice(loaded.length)}`;
    return metric
      .split('.')
      .map((part, i) => {
        if (/^\d+$/.test(part)) return String(Number(part) + 1);
        const words = plainWords(part);
        return i === 0 || words === words.toUpperCase() ? words : words.toLowerCase();
      })
      .join(' ');
  }
  metric = metric.slice(metric.lastIndexOf(':') + 1);
  if (firstWord && metric.startsWith(firstWord)) metric = metric.slice(firstWord.length);
  const short = metric
    .replace(/_total$/, '')
    .replace(/_bytes$/, '')
    .replace(/^num_/, '');
  return plainWords(short || metric) || field;
}

const GIB = 1024 ** 3;

/** How a number is best shown, from its unit: the end of its name, else the server's own words about it. */
export function suggestedFormat(field: string, value: FieldValue, about = ''): StatsFormat {
  if (typeof value !== 'number') return 'text';
  const name = metricOf(field)
    .toLowerCase()
    .replace(/_total$/, '');
  if (
    /tokens_per_second|tok_s(_|$)|_tps$/.test(name) ||
    /tokens?\/s|tokens per second/i.test(about)
  )
    return 'tok_s';
  if (/_bytes(_|$)|size_vram$/.test(name) || (/memory|\bsize$/.test(name) && value >= 1024 ** 2))
    return value >= GIB ? 'gb' : 'mb';
  if (/_(ratio|perc)$/.test(name)) return 'ratio';
  if (/percent|_pct$/.test(name) || /\bpercent\b|\(0-100\)/i.test(about)) return 'percent';
  if (/_seconds$|uptime/.test(name) && value >= 60) return 'sec';
  if (/tokens$/.test(name)) return 'tok';
  return 'num';
}

/** Adding these up over labels (two graphics cards, two models) means nothing. */
const NO_SUM = /ratio|perc|util|temp|celsius|per_second|tok_s|_info$|fan_speed/;

/** `{a="x",b="y"}` of a field as pairs. */
function labelsOf(field: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const text = field.slice(metricOf(field).length);
  for (const m of text.matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="((?:\\.|[^"\\])*)"/g))
    out.push([m[1], m[2].replace(/\\(.)/g, '$1')]);
  return out;
}

/** The labelled samples of each metric with more than one. */
export function labelledSamples(fields: Record<string, unknown>): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const f of Object.keys(fields)) {
    const metric = metricOf(f);
    if (metric !== f) by.set(metric, [...(by.get(metric) ?? []), f]);
  }
  for (const [metric, list] of by) if (list.length < 2) by.delete(metric);
  return by;
}

/** What tells a metric's samples apart, in words: the label values that aren't the same in all of them. */
export function labelWords(field: string, all: readonly string[]): string {
  const others = all.map((f) => new Map(labelsOf(f)));
  return labelsOf(field)
    .filter(([k, v]) => others.some((o) => o.get(k) !== v))
    .map(([, v]) => v)
    .join(' · ');
}

/** Every number (or text) the server reports now, once, in the server's order. */
export function statsFieldChoices(
  fields: Record<string, FieldValue>,
  about: Record<string, string> = {},
): StatsFieldChoice[] {
  const names = Object.keys(fields).filter(
    (f) => f !== SINK_FIELD_COMPACTING && fields[f] !== null && f.length <= 200,
  );
  const metrics = [...new Set(names.map(metricOf))];
  const firstWord = sharedFirstWord(metrics.filter((m) => !m.includes('.')));
  const samples = labelledSamples(fields);
  const out: StatsFieldChoice[] = [];
  const add = (field: string, name: string) => {
    const metric = metricOf(field);
    // A histogram's sum and count have its description.
    const words = about[metric] ?? about[metric.replace(/_(sum|count)$/, '')];
    out.push({
      field,
      name: name.slice(0, 80),
      ...(words ? { about: words } : {}),
      value: fields[field],
      format: suggestedFormat(field, fields[field], words),
    });
  };
  for (const metric of metrics) {
    const name = readableFieldName(metric, firstWord);
    const list = samples.get(metric);
    if (!list) {
      // One labelled sample alone is its metric's plain name.
      if (metric in fields) add(metric, name);
      continue;
    }
    if (metric in fields && !NO_SUM.test(metric)) add(metric, `${name} (all)`);
    for (const f of list) if (names.includes(f)) add(f, `${name} · ${labelWords(f, list)}`);
  }
  return out;
}

/** The row ticking a number makes. */
export function rowForChoice(choice: StatsFieldChoice, id: string): StatsRow {
  return {
    id,
    name: choice.name,
    value: { field: choice.field },
    extras: [],
    format: choice.format,
    style: 'number',
    scale: {},
  };
}

/** True when a row is still as ticking made it, so taking the tick away loses nothing. */
export function isAsTicked(row: StatsRow, choice: StatsFieldChoice): boolean {
  // MB or GB depends on how much it was when it was ticked.
  const plain = (r: StatsRow) =>
    JSON.stringify([
      r.name,
      r.value.field,
      r.value.divideBy ?? '',
      r.extras,
      r.format === 'gb' ? 'mb' : r.format,
      r.style,
      r.scale,
      r.textAsName ?? false,
      r.textColors ?? {},
      r.activity ?? null,
    ]);
  return plain(row) === plain(rowForChoice(choice, row.id));
}
