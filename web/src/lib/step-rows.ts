import type { StepItem } from '@sink/shared';
import { waitsForHelper } from './helper-links';

/** Shown in red: it failed, was refused, or was cancelled. */
export const stepFailed = ({ status }: Pick<StepItem, 'status'>): boolean =>
  status === 'failed' || status === 'denied' || status === 'cancelled';

/**
 * Whether a step's row is open: as the person left it, and until then only a failed one, with Settings → Chat →
 * Open failed steps. One that opened by itself shows less, so that the chat doesn't jump.
 */
export function rowOpen(
  step: StepItem,
  chosen: Readonly<Record<string, boolean>> | undefined,
  failedStepsOpen: boolean,
): { isOpen: boolean; openedItself: boolean } {
  const own = chosen?.[step.id];
  const openedItself = own === undefined && failedStepsOpen && stepFailed(step);
  return { isOpen: own ?? openedItself, openedItself };
}

/** Instead of "Waiting for helper", when that helper waits for the owner's answer. */
export const HELPER_WAITS_FOR_YOU = 'Helper waits for you';

/** What a step says it does, and to what. A call that waits for a helper says so, not the name of Sink's tool. */
export function stepWords(
  step: StepItem,
  verbOf: (step: StepItem) => string,
): { verb: string; target?: string } {
  if (waitsForHelper(step)) return { verb: 'Waiting for helper' };
  return { verb: verbOf(step), target: step.target ?? undefined };
}

/** At most `lines` lines and `letters` letters of an output (one line can be endless), or null when it is no longer. */
export function startOfOutput(
  text: string,
  { lines, letters }: { lines: number; letters: number },
): { start: string; moreLines: number } | null {
  const all = text.split('\n');
  const start = all.slice(0, lines).join('\n');
  if (start.length > letters) return { start: `${start.slice(0, letters)}…`, moreLines: 0 };
  return all.length > lines ? { start, moreLines: all.length - lines } : null;
}
