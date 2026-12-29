/**
 * Which server Server Stats' **Auto** shows (LOCAL-MODELS.md "Server Stats"): one that works on a request, by what the
 * servers report themselves. A server that says nothing about its requests only counts as running.
 */
import { NO_MODEL_LOADED, LOADED_MODEL_FIELD, knownServer } from './known-servers.js';

/** What a running server says it does: a request, nothing (or it doesn't say), or it has no model loaded. */
export type ServerWork = 'working' | 'ready' | 'no_model';

export function serverWork(fields: Record<string, unknown>): ServerWork {
  const known = knownServer(fields);
  const requests = known?.requestsField ? fields[known.requestsField] : undefined;
  if (typeof requests === 'number' && requests > 0) return 'working';
  if (fields[LOADED_MODEL_FIELD] === NO_MODEL_LOADED) return 'no_model';
  if (known?.modelsField && fields[known.modelsField] === 0) return 'no_model';
  return 'ready';
}

export interface ServerSeen {
  /** Null while it isn't running. */
  work: ServerWork | null;
  /** When it last worked, in ms. */
  workedAt?: number;
  /** Since when it is off: not running, or no model loaded. */
  offSince?: number;
}

/** What is known of a server after its newest answer (`work`). */
export function seeServer(
  before: ServerSeen | undefined,
  work: ServerWork | null,
  now: number,
): ServerSeen {
  const off = work === null || work === 'no_model';
  return {
    work,
    workedAt: work === 'working' ? now : before?.workedAt,
    offSince: off ? (before?.offSince ?? now) : undefined,
  };
}

/** Auto stays this long with a server that went quiet: an agent runs tests, and its model waits. */
export const AUTO_STAYS_MS = 5 * 60_000;
/** One missed answer, or the moment between two models, doesn't count as off yet. */
export const AUTO_OFF_MS = 10_000;

/**
 * The server Auto shows now, by id; null while none runs. It keeps the one it shows (`current`) until that is off, or
 * has done nothing for `AUTO_STAYS_MS` while another works. So servers that work at once, or in turns, never make it
 * jump back and forth.
 */
export function autoServer(
  order: readonly string[],
  seen: Readonly<Record<string, ServerSeen | undefined>>,
  current: string | null,
  now: number,
): string | null {
  const first = (work: ServerWork) => order.find((id) => seen[id]?.work === work);
  const shown = current !== null && order.includes(current) ? seen[current] : undefined;
  if (shown) {
    if (shown.offSince !== undefined) {
      if (now - shown.offSince < AUTO_OFF_MS) return current;
    } else {
      const quietFor = now - (shown.workedAt ?? -Infinity);
      if (quietFor < AUTO_STAYS_MS || !first('working')) return current;
    }
  }
  const best = first('working') ?? first('ready');
  if (best) return best;
  return shown?.work ? current : (first('no_model') ?? null);
}
