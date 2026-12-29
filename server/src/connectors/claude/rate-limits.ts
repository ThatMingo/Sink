// What Claude Code says about its plan's limits, read once for the Chat and the Usage Panel: the news it sends while it
// works (`rate_limit_event`) and its answer when Sink asks (`/usage`).
// Shapes and units as Claude Code 2.1.353 writes them. The news: `status` is allowed, allowed_warning or rejected;
// `resetsAt` is in seconds; each window in `unifiedWindows` has its use as a share (0 to 1) and its reset in seconds.
// The answer: `rate_limits` has each window's use in percent (0 to 100) and its reset as a date.
import {
  limitScopeOf,
  type LimitScope,
  type RateLimitInfo,
  type UsageLimitBar,
} from '@sink/shared';

/** The limits the Usage Panel shows, in its order. */
const WINDOWS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'five_hour', label: '5-hour limit' },
  { id: 'seven_day', label: 'Weekly limit' },
  { id: 'seven_day_opus', label: 'Weekly Opus limit' },
  { id: 'seven_day_sonnet', label: 'Weekly Sonnet limit' },
];

/** A limit's name in the Chat's sentence ("Close to your weekly limit"). */
const NAMES: Readonly<Record<string, string>> = {
  five_hour: '5-hour limit',
  seven_day: 'weekly limit',
  seven_day_opus: 'weekly Opus limit',
  seven_day_sonnet: 'weekly Sonnet limit',
  seven_day_overage_included: 'weekly limit',
  overage: 'extra usage limit',
};

export interface ClaudeRateLimitNews {
  /** What the turn shows: a reached limit or a warning, `clear` when the limit no longer holds, null for nothing. */
  turn: Omit<RateLimitInfo, 'raw'> | 'clear' | null;
  /** With `clear`: the one family of models whose limit the news names, when it names one (only that one ends). */
  clearedScope?: LimitScope;
  /** The limits as they stand now, for the Usage Panel; windows that already started again are left out. */
  limits: Array<UsageLimitBar & { id: string }>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const seconds = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
/** A share (0 to 1) as a percent, kept between 0 and 100. */
const percentOf = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, v * 100)) : null;
const iso = (s: number) => new Date(s * 1000).toISOString();

export function readClaudeRateLimit(
  info: Record<string, unknown>,
  nowMs = Date.now(),
): ClaudeRateLimitNews {
  const status = typeof info.status === 'string' ? info.status : '';
  const resetsAt = seconds(info.resetsAt);
  const type = typeof info.rateLimitType === 'string' ? info.rateLimitType : '';
  const percent = percentOf(info.utilization);
  // A limit whose reset time has passed no longer holds, whatever the news says (Claude Code's own rule for a refusal).
  const past = resetsAt !== null && resetsAt * 1000 <= nowMs;

  let turn: ClaudeRateLimitNews['turn'] = null;
  if (status === 'allowed') turn = 'clear';
  // A warning whose reset has passed is old news. A refusal whose reset has passed is still a refusal (GPT's third M3
  // re-check: it was dropped): its time says nothing about when it ends, so it has none.
  else if (status === 'rejected' || (status === 'allowed_warning' && !past)) {
    const warning = status === 'allowed_warning';
    const limitName = NAMES[type] ?? null;
    const scope = limitScopeOf(type);
    const known = resetsAt !== null && !past;
    turn = {
      message: warning
        ? `Close to your ${limitName ?? 'usage limit'}`
        : `${limitName ? limitName.charAt(0).toUpperCase() + limitName.slice(1) : 'Limit'} reached`,
      resetsAt: known ? iso(resetsAt) : null,
      retryAfterSeconds: known ? Math.round(resetsAt - nowMs / 1000) : null,
      ...(warning ? { warning: true } : {}),
      limitName,
      ...(scope ? { scope } : {}),
      // Claude Code's news about its plan: the subscription's own limit (sessions/limits.ts).
      planLimit: true,
      percent,
    };
  }

  const found = new Map<string, { percent: number; resetsAt: number | null }>();
  const windows = isObject(info.unifiedWindows) ? info.unifiedWindows : {};
  for (const { id } of WINDOWS) {
    const w = windows[id];
    const p = isObject(w) ? percentOf(w.utilization) : null;
    if (isObject(w) && p !== null) found.set(id, { percent: p, resetsAt: seconds(w.resetsAt) });
  }
  // The limit the news is about, when the windows don't already say it.
  if (percent !== null && WINDOWS.some((w) => w.id === type) && !found.has(type))
    found.set(type, { percent, resetsAt });

  const limits: ClaudeRateLimitNews['limits'] = [];
  for (const { id, label } of WINDOWS) {
    const w = found.get(id);
    if (!w || (w.resetsAt !== null && w.resetsAt * 1000 <= nowMs)) continue;
    limits.push({
      id,
      label,
      percent: w.percent,
      resetsAt: w.resetsAt !== null ? iso(w.resetsAt) : null,
    });
  }
  const clearedScope = turn === 'clear' ? limitScopeOf(type) : undefined;
  return { turn, ...(clearedScope ? { clearedScope } : {}), limits };
}

/**
 * A refusal Claude Code said earlier, as it stands now: null once its reset time has passed (Claude Code's own rule:
 * compare the reset with the clock before calling the limit current), else with the time left counted again.
 */
export function refusalNow<T extends Omit<RateLimitInfo, 'raw'>>(
  refusal: T | null,
  nowMs = Date.now(),
): T | null {
  if (!refusal?.resetsAt) return refusal;
  const resetMs = Date.parse(refusal.resetsAt);
  if (!Number.isFinite(resetMs)) return refusal;
  if (resetMs <= nowMs) return null;
  return { ...refusal, retryAfterSeconds: Math.round((resetMs - nowMs) / 1000) };
}

/**
 * Claude Code's answer to "where do the plan's limits stand?" (its `/usage` numbers), as Usage Panel bars. null when the
 * answer has none: not on a plan (a key or a provider), or a shape this version of Sink doesn't know.
 */
export function readClaudePlanUsage(
  answer: unknown,
  nowMs = Date.now(),
): Array<UsageLimitBar & { id: string }> | null {
  if (!isObject(answer) || answer.rate_limits_available !== true || !isObject(answer.rate_limits))
    return null;
  const windows = answer.rate_limits;
  const limits: Array<UsageLimitBar & { id: string }> = [];
  for (const { id, label } of WINDOWS) {
    const w = windows[id];
    if (!isObject(w) || typeof w.utilization !== 'number' || !Number.isFinite(w.utilization))
      continue;
    const resetMs =
      typeof w.resets_at === 'string'
        ? Date.parse(w.resets_at)
        : typeof w.resets_at === 'number'
          ? w.resets_at * 1000
          : NaN;
    const resets = Number.isFinite(resetMs) && resetMs > 0 ? resetMs : null;
    if (resets !== null && resets <= nowMs) continue;
    limits.push({
      id,
      label,
      percent: Math.max(0, Math.min(100, w.utilization)),
      resetsAt: resets !== null ? new Date(resets).toISOString() : null,
    });
  }
  return limits.length ? limits : null;
}
