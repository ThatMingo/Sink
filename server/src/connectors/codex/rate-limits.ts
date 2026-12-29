// Where Codex's ChatGPT plan stands (CHAT.md "Usage"): Codex's app server answers `account/rateLimits/read` and tells
// `account/rateLimits/updated` as the plan is used. Both carry a snapshot with up to two windows, each its share used
// (0 to 100), its length in minutes and its reset time (seconds since 1970). Checked against Codex 0.179's own
// protocol (`codex app-server generate-ts`): `GetAccountRateLimitsResponse`, `RateLimitSnapshot`, `RateLimitWindow`.
import type { UsageLimitBar } from '@sink/shared';

type Limit = UsageLimitBar & { id: string };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A window's name from its length: the plan's 5-hour and weekly windows, otherwise its length in plain words. */
export function codexWindowLabel(minutes: number | null): string {
  if (minutes === 300) return '5-hour limit';
  if (minutes === 10_080) return 'Weekly limit';
  if (minutes === 1_440) return 'Daily limit';
  if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) return 'Limit';
  if (minutes % 1_440 === 0) return `${minutes / 1_440}-day limit`;
  if (minutes % 60 === 0) return `${minutes / 60}-hour limit`;
  return `${minutes}-minute limit`;
}

/** One window of a snapshot as a limit, or null when it isn't one. */
function windowLimit(raw: unknown): Limit | null {
  if (!isObject(raw)) return null;
  const used = raw.usedPercent;
  if (typeof used !== 'number' || !Number.isFinite(used)) return null;
  const minutes =
    typeof raw.windowDurationMins === 'number' && Number.isFinite(raw.windowDurationMins)
      ? raw.windowDurationMins
      : null;
  const resets =
    typeof raw.resetsAt === 'number' && Number.isFinite(raw.resetsAt) && raw.resetsAt > 0
      ? new Date(raw.resetsAt * 1000).toISOString()
      : null;
  return {
    // By its length, so the 5-hour window stays the 5-hour bar whichever slot Codex puts it in.
    id: minutes === null ? 'codex-window' : `codex-${minutes}m`,
    label: codexWindowLabel(minutes),
    percent: Math.min(100, Math.max(0, used)),
    resetsAt: resets,
  };
}

/**
 * The limits in one snapshot (`RateLimitSnapshot`). A rolling update names only what changed: a window it leaves out
 * is left as it was (Codex's own note on `AccountRateLimitsUpdatedNotification`). Empty when it names none.
 */
export function readCodexSnapshot(snapshot: unknown): Limit[] {
  if (!isObject(snapshot)) return [];
  const out: Limit[] = [];
  for (const slot of ['primary', 'secondary'] as const) {
    const limit = windowLimit(snapshot[slot]);
    if (limit && !out.some((l) => l.id === limit.id)) out.push(limit);
  }
  return out;
}

/**
 * The plan's limits in an answer to `account/rateLimits/read`: the `codex` bucket when Codex names buckets (the one its
 * chats use), else the single view. Null when the answer holds none.
 */
export function readCodexRateLimits(answer: unknown): Limit[] | null {
  if (!isObject(answer)) return null;
  const buckets = isObject(answer.rateLimitsByLimitId) ? answer.rateLimitsByLimitId : null;
  const limits = readCodexSnapshot(buckets?.codex ?? answer.rateLimits);
  return limits.length ? limits : null;
}

/** The limits in an `account/rateLimits/updated` notice, only for the bucket Codex's chats use. */
export function readCodexRateLimitsUpdate(params: unknown): Limit[] {
  if (!isObject(params) || !isObject(params.rateLimits)) return [];
  const id = params.rateLimits.limitId;
  if (typeof id === 'string' && id !== 'codex') return [];
  return readCodexSnapshot(params.rateLimits);
}

/** Codex's words when it has no ChatGPT sign-in to ask for: there is no plan to show, which is not a failure. */
export function isNoPlanError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /authentication required/i.test(message);
}
