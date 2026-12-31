import type { Session } from './types.js';

type Named = Pick<Session, 'id' | 'helperOf'> & Partial<Pick<Session, 'customLabel' | 'title'>>;

/**
 * The helper chats an agent can mean by this word: the one with that id, else the one it gave that name, else those that
 * are called so in the chat list. More than one only in the last case. `helpers`: those of the chat that asks.
 */
export function helpersCalled<T extends Named>(helpers: readonly T[], wanted: string): T[] {
  const same = (name: string | null | undefined) =>
    name?.trim().toLowerCase() === wanted.trim().toLowerCase();
  const own = helpers.find((h) => h.id === wanted) ?? helpers.find((h) => same(h.helperOf?.name));
  return own ? [own] : helpers.filter((h) => same(h.customLabel || h.title));
}
