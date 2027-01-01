// The time in a chat's row, short and in words.
import type { Session } from '@sink/shared';
import { formatDate } from './file-kinds';

/** How long ago, as one number: of minutes, hours, days or months. Null for less than a minute. */
function age(iso: string): { n: number; unit: 'minute' | 'hour' | 'day' | 'month' } | null {
  const min = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return null;
  if (min < 60) return { n: min, unit: 'minute' };
  const hours = Math.floor(min / 60);
  if (hours < 24) return { n: hours, unit: 'hour' };
  const days = Math.floor(hours / 24);
  if (days < 30) return { n: days, unit: 'day' };
  return { n: Math.floor(days / 30), unit: 'month' };
}

const SHORT = { minute: 'm', hour: 'h', day: 'd', month: 'mo' } as const;

/** What the row shows: "now", "25m", "3h". */
export function chatAge(iso: string): string {
  if (Number.isNaN(Date.parse(iso))) return '';
  const a = age(iso);
  return a ? `${a.n}${SHORT[a.unit]}` : 'now';
}

type TimedChat = Pick<Session, 'signs' | 'createdAt' | 'lastActivityAt' | 'createdOutsideSink'>;

/** What the row's time counts from: the start of the turn while Sink works on it, else the last message or reply. */
function activityWords({ signs, lastActivityAt, createdOutsideSink }: TimedChat): string {
  if (Number.isNaN(Date.parse(lastActivityAt))) return '';
  const a = age(lastActivityAt);
  const span = a ? `${a.n} ${a.unit}${a.n === 1 ? '' : 's'}` : 'less than a minute';
  const ago = a ? `${span} ago` : 'just now';
  if (signs.working)
    return signs.approval ? `Waiting for your answer. Started ${ago}` : `Working for ${span}`;
  if (signs.agentsWorking) return `Replied ${ago}. Its subagents still work`;
  if (signs.failed) return `Failed ${ago}`;
  // Sink can't always tell whether someone still works on it elsewhere.
  if (signs.workingOutside || createdOutsideSink) return `Last activity ${ago}`;
  return `Finished ${ago}`;
}

/** Said when pointing at the time in a chat's row. */
export function chatTimeWords(chat: TimedChat): string {
  const created = Date.parse(chat.createdAt);
  return [
    activityWords(chat),
    created
      ? `Created ${formatDate(created).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}
