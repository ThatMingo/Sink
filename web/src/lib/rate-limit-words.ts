// How the Chat, the Composer and the Usage Panel word a harness's plan limits.
import type { RateLimitInfo } from '@sink/shared';

/**
 * When a limit starts again, in the viewer's own time, for "resets …": "at 3:00 PM" today, "Monday 3:00 PM" within the
 * week, else "Dec 24, 3:00 PM". A weekly limit's reset is usually another day, so the clock alone would read as a time
 * already past. Null for no time, or one that has passed (the limit no longer holds).
 */
export function resetTime(iso: string | null | undefined, now = new Date()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) return null;
  const clock = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === now.toDateString()) return `at ${clock}`;
  const days = (at.getTime() - now.getTime()) / 86_400_000;
  if (days < 6) return `${at.toLocaleDateString([], { weekday: 'long' })} ${clock}`;
  return `${at.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${clock}`;
}

/** "Weekly limit reached · resets Monday 3:00 PM", or "Close to your weekly limit · 85% used · resets …". */
export function rateLimitLine(
  info: RateLimitInfo | null | undefined,
  resetClock: string | null,
): string {
  const name = info?.limitName ?? null;
  const parts = [
    info?.warning
      ? `Close to your ${name ?? 'usage limit'}`
      : name
        ? `${name.charAt(0).toUpperCase()}${name.slice(1)} reached`
        : resetClock
          ? 'Limit reached'
          : info?.message || 'Rate limit reached',
  ];
  if (typeof info?.percent === 'number') parts.push(`${Math.round(info.percent)}% used`);
  if (resetClock) parts.push(`resets ${resetClock}`);
  return parts.join(' · ');
}
