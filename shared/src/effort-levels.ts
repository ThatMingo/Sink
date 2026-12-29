// The effort picker: which levels it offers and which one it shows (CHAT.md; local-model recovery, plan PR 1). The
// Composer and the server use the same rule, so a message sent later from the queue has the level the picker shows.
import type { HarnessModelOption } from './types.js';

/**
 * The effort levels the Composer offers: only those the harness reports for the model, or for every model. While the
 * model isn't in the harness's list (its provider is still listing), the harness's levels stand in for its own, unless
 * the chat's saved level isn't one of them: then none show, so the picker never shows another level than is sent.
 */
export function modelEffortLevels<L extends { id: string }>(
  model: (Pick<HarnessModelOption, 'supportsEffort'> & { effortLevels?: L[] }) | null,
  harnessLevels: L[] | undefined,
  saved?: string | null,
): L[] {
  if (model?.effortLevels && model.effortLevels.length > 0) return model.effortLevels;
  if (model?.supportsEffort === false) return [];
  const levels = harnessLevels ?? [];
  return model || !saved || levels.some((l) => l.id === saved) ? levels : [];
}

/**
 * The effort level the Composer shows, and so sends: the first wish that this model offers (the chat's saved level,
 * then the model's default, then the harness's), else the model's first level. A level saved for another model that
 * this one doesn't offer is never sent (local-model recovery, plan PR 1, item #19). Empty when the model has no levels.
 */
export function shownEffort(
  levels: readonly { id: string }[],
  wishes: readonly (string | null | undefined)[],
): string {
  return wishes.find((id) => id && levels.some((l) => l.id === id)) || levels[0]?.id || '';
}

/**
 * The effort level a message carries: the level shown, or the chat's saved level as it is when none can be shown. A
 * level that can't be shown is never cleared for that, whatever the reason: the model isn't listed yet, its levels
 * aren't reported yet, or it has none (the server then leaves the level out of the turn: effortForTurn). GPT's review
 * of the recovery, 1, and its re-check, A.
 */
export function sentEffort(
  levels: readonly { id: string }[],
  shown: string,
  saved: string | null | undefined,
): string | undefined {
  return (levels.length > 0 ? shown : saved) || undefined;
}
