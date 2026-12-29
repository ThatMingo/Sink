import { SINK_FIELD_COMPACTING, statsFieldChoices } from '@sink/shared';
import type { Fields } from './server-stats';

/** One field a server reports, as a field box lists it: its own name, its name in plain words and its value now. */
export interface StatsField {
  field: string;
  name: string;
  about: string;
  value: string;
}

/** Every field the server reports now, in the server's order; empty while it gives no numbers. */
export function statsFieldList(
  fields: Fields | undefined,
  about: Record<string, string> | undefined,
): StatsField[] {
  if (!fields) return [];
  const words = new Map(statsFieldChoices(fields, about).map((c) => [c.field, c]));
  return Object.entries(fields)
    .filter(([field]) => field !== SINK_FIELD_COMPACTING)
    .map(([field, value]) => ({
      field,
      name: words.get(field)?.name ?? '',
      about: words.get(field)?.about ?? '',
      value: value === null ? 'null' : String(value).slice(0, 40),
    }));
}

/**
 * The fields a typed text finds: each of its words is somewhere in the field's name, its plain words or the server's
 * description. Fields whose own name or plain name has the words come before those that only mention them.
 */
export function findStatsFields(list: readonly StatsField[], typed: string): StatsField[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const byName = list.filter((f) => has(`${f.field} ${f.name}`));
  const named = new Set(byName);
  return [
    ...byName,
    ...list.filter((f) => !named.has(f) && has(`${f.field} ${f.name} ${f.about}`)),
  ];
}
