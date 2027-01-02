// Helper chats in the session list (docs/WORK/ASK-ANY-AGENT-PLAN.md, part 4): they stand under the chat whose agent
// asked, behind one row that is closed until the owner opens it. The desktop's tree and the phone's both ask here.
import type { Session } from '@sink/shared';
import { works } from './session-works';

export interface SessionsWithHelpers {
  /** The chats that stand in the list themselves, in the order they were given. */
  chats: Session[];
  /** By the id of the chat that asked, in the order they were given. */
  helpers: Map<string, Session[]>;
}

/**
 * A helper chat whose asking chat isn't in the list (deleted, for example) stands in the list like any chat. The older
 * versions of an edited chat don't stand there at all (the arrows under the message lead to them), and their helpers
 * stand under the version that does.
 */
export function splitHelpers(sessions: readonly Session[]): SessionsWithHelpers {
  const ids = new Set(sessions.map((s) => s.id));
  const newest = new Map(
    sessions.flatMap((s) =>
      s.olderVersionOf && ids.has(s.olderVersionOf) ? [[s.id, s.olderVersionOf] as const] : [],
    ),
  );
  const bosses = new Set(sessions.filter((s) => !s.helperOf && !newest.has(s.id)).map((s) => s.id));
  const chats: Session[] = [];
  const helpers = new Map<string, Session[]>();
  for (const session of sessions) {
    if (newest.has(session.id)) continue;
    const asker = session.helperOf?.sessionId;
    const boss = asker && (newest.get(asker) ?? asker);
    if (!boss || !bosses.has(boss)) {
      chats.push(session);
      continue;
    }
    const own = helpers.get(boss);
    if (own) own.push(session);
    else helpers.set(boss, [session]);
  }
  return { chats, helpers };
}

/** The chat in the list that stands for this one: itself, or the newest version of it. */
export const chatInList = (sessions: readonly Session[], id: string | null): string | null =>
  sessions.find((s) => s.id === id)?.olderVersionOf ?? id;

/** The chats without the older versions of edited ones, which stand in no list: the arrows under the message lead there. */
export function withoutOlderVersions(sessions: readonly Session[]): Session[] {
  const ids = new Set(sessions.map((s) => s.id));
  return sessions.filter((s) => !s.olderVersionOf || !ids.has(s.olderVersionOf));
}

/** Whether another version of this chat works: it changes the same files (the server's rule: `whichWorks`). */
export const anotherVersionWorks = (sessions: readonly Session[], chat: Session): boolean =>
  sessions.some((s) => s.id !== chat.id && inList(s) === inList(chat) && works(s));

/** Under which name a tree remembers that the helpers of this chat are shown. */
export const helpersRowKey = (bossId: string): string => `helpers:${bossId}`;

export function helperCount(helpers: readonly Session[]): string {
  return helpers.length === 1 ? '1 helper chat' : `${helpers.length} helper chats`;
}

/** What the row over the helpers says: how many there are, and how many of them work now. */
export function helpersRowLabel(helpers: readonly Session[]): string {
  const working = helpers.filter((s) => works(s)).length;
  return working ? `${helperCount(helpers)} · ${working} working` : helperCount(helpers);
}

/** The chat in the list that this one belongs to: itself, or its newest version. */
const inList = (s: Session): string => s.olderVersionOf ?? s.id;

/** The helper chats that go too when the owner deletes this chat and says so: those whose harness can delete one. */
export function deletableHelpers(sessions: readonly Session[], chatId: string): Session[] {
  const versions = new Set(sessions.filter((s) => inList(s) === chatId).map((s) => s.id));
  return sessions.filter(
    (s) => s.helperOf && versions.has(s.helperOf.sessionId) && s.supportsDelete !== false,
  );
}

/** The chats in the list that were forked from this one, in any of its versions, and those forked from them. */
export function forksOf(sessions: readonly Session[], chatId: string): string[] {
  const chatOf = new Map(sessions.map((s) => [s.id, inList(s)]));
  const found = new Set([chatId]);
  for (const id of found)
    for (const s of sessions)
      if (s.forkedFrom && chatOf.get(s.forkedFrom.sessionId) === id) found.add(inList(s));
  found.delete(chatId);
  return [...found];
}

/** Which chat this one was forked from, in words; null when it isn't a fork. An edit near the start of a fork makes a
 *  version without that note, so the other versions are asked too. */
export function forkedFromWords(sessions: readonly Session[], chat: Session): string | null {
  const from =
    chat.forkedFrom ?? sessions.find((s) => s.forkedFrom && inList(s) === inList(chat))?.forkedFrom;
  if (!from) return null;
  const first = sessions.find((s) => s.id === from.sessionId);
  return first
    ? `Forked from ${first.customLabel || first.title}`
    : 'Forked from a chat that is deleted';
}
