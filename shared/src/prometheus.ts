/**
 * Prometheus text (the standard `/metrics` answer) as Server Stats fields (LOCAL-MODELS.md "Local model servers").
 *
 * Each sample is a field: `name` when it has no labels, `name{label="value",…}` (labels in name order) when it has.
 * A name whose samples all have labels also gets the plain `name`: the sum of its samples, so a row keeps working when
 * a label such as the model's name changes. A histogram's buckets (`_bucket` with `le`) are left out: they are many and
 * mean nothing on their own; its `_sum` and `_count` stay. Samples that aren't a finite number (NaN, Inf) are left out.
 */

/** At most this many fields from one answer, the sums first. */
export const MAX_PROMETHEUS_FIELDS = 400;

const NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*/;
const LABEL_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*/;

interface Sample {
  name: string;
  labels: Array<[string, string]>;
  value: number;
}

/** One sample line, or null when the line isn't one. */
function parseLine(line: string): Sample | null {
  const nameMatch = NAME.exec(line);
  if (!nameMatch) return null;
  const name = nameMatch[0];
  let i = name.length;
  const labels: Array<[string, string]> = [];
  if (line[i] === '{') {
    i += 1;
    for (;;) {
      while (line[i] === ' ' || line[i] === ',') i += 1;
      if (line[i] === '}') {
        i += 1;
        break;
      }
      const labelMatch = LABEL_NAME.exec(line.slice(i));
      if (!labelMatch) return null;
      i += labelMatch[0].length;
      while (line[i] === ' ') i += 1;
      if (line[i] !== '=') return null;
      i += 1;
      while (line[i] === ' ') i += 1;
      if (line[i] !== '"') return null;
      i += 1;
      let value = '';
      for (;;) {
        const c = line[i];
        if (c === undefined) return null;
        if (c === '"') break;
        if (c === '\\') {
          const next = line[i + 1];
          value += next === 'n' ? '\n' : (next ?? '');
          i += 2;
          continue;
        }
        value += c;
        i += 1;
      }
      i += 1;
      labels.push([labelMatch[0], value]);
    }
  }
  const rest = line.slice(i).trim().split(/\s+/);
  if (!rest[0] || rest.length > 2) return null;
  const value = Number(rest[0]);
  if (!/^[+-]?(\d|\.\d)/.test(rest[0]) && !/^[+-]?(Inf|NaN)$/i.test(rest[0])) return null;
  if (!Number.isFinite(value)) return { name, labels, value: NaN };
  return { name, labels, value };
}

const quote = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

/** The field name of a sample: `name`, or `name{a="x",b="y"}` with the labels in name order. */
export function prometheusFieldName(name: string, labels: ReadonlyArray<[string, string]>): string {
  if (!labels.length) return name;
  const sorted = [...labels].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${name}{${sorted.map(([k, v]) => `${k}="${quote(v)}"`).join(',')}}`;
}

/**
 * The fields of a Prometheus text, or null when the text holds no sample (comments alone, HTML, JSON). A text with
 * samples that are all NaN or Inf gives an empty object: the server answers in Prometheus text but reports no number.
 */
export function parsePrometheus(text: string): Record<string, number> | null {
  const plain = new Map<string, number>();
  const sums = new Map<string, number>();
  const labelled: Array<[string, number]> = [];
  let samples = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const sample = parseLine(line);
    if (!sample) continue;
    samples += 1;
    if (!Number.isFinite(sample.value)) continue;
    if (sample.name.endsWith('_bucket') && sample.labels.some(([k]) => k === 'le')) continue;
    if (!sample.labels.length) {
      plain.set(sample.name, sample.value);
      continue;
    }
    sums.set(sample.name, (sums.get(sample.name) ?? 0) + sample.value);
    labelled.push([prometheusFieldName(sample.name, sample.labels), sample.value]);
  }
  if (!samples) return null;
  const out: Record<string, number> = {};
  const put = (k: string, v: number) => {
    if (Object.keys(out).length < MAX_PROMETHEUS_FIELDS && !(k in out)) out[k] = v;
  };
  for (const [k, v] of plain) put(k, v);
  for (const [k, v] of sums) if (!plain.has(k)) put(k, v);
  for (const [k, v] of labelled) put(k, v);
  return out;
}

/** What the server says about each metric: the text's HELP lines, by metric name, each at most 300 characters. */
export function prometheusAbout(text: string): Record<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = /^#\s*HELP\s+([a-zA-Z_:][a-zA-Z0-9_:]*)\s+(\S.*)$/.exec(line.trim());
    if (!m || out.size >= MAX_PROMETHEUS_FIELDS) continue;
    const words = m[2].replace(/\\(.)/g, (_, c: string) => (c === 'n' ? ' ' : c));
    out.set(m[1], words.slice(0, 300));
  }
  return Object.fromEntries(out);
}
