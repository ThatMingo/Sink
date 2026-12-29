// The refusals that hold chats back (GPT's fourth M3 re-check; the owner's decision of 2026-12-20: "try and see, per
// chat"). Sink keeps no copy of a subscription's limits: the real state is the provider's, and every copy Sink kept
// disagreed with it in a new way each review. It keeps only what actually happened to one chat:
//
// - A chat's reply was refused by a limit: that chat, on that model, on that route (its harness's sign-in or a
//   provider) and, for the sign-in, on that account, waits. Until the reset time the refusal gave, when it gave one
//   still ahead; else Sink tries again by itself after a minute, then after two, four and so on, at most an hour
//   (owner, 2026-12-27; before, the chat waited for the owner). Steer tries at once (a refused try costs nothing).
// - Nothing else is held: no other chat, no other model, no other provider, no other account. Switching the chat to
//   another model or provider, or another login, frees it at once. Other chats find out with their own try.
// - A reply in that chat on that model that went through ends its refusal. News from the harness between or during
//   replies ("requests go through again", a warning, another window) changes nothing here; the Usage Panel shows it.
//
// One rule gives each chat one of two answers: free, or wait until a time ahead.
import fs from 'node:fs';
import path from 'node:path';
import { signInModelName, type Session, type SessionLimitHold } from '@sink/shared';
import { writeFileAtomic } from './fs-utils.js';

/** One chat's refused reply, as it happened. */
export interface Refusal {
  sessionId: string;
  /** The chat's model that was refused ('' for the harness's default model). */
  model: string;
  /** Whether that model went to the harness's own sign-in (its subscription) rather than a provider. */
  signIn: boolean;
  /** For the sign-in: the account (login generation) it was refused on. */
  generation?: number;
  limitName: string | null;
  /** When the refusal said the limit ends; null: it didn't say. */
  resetsAt: string | null;
  /** Sink's clock when it heard it: a reset at or before this time says nothing about when the limit ends. */
  receivedAt: string;
  /** Without a reset time that says something: how many refusals in a row this was, each after its wait. */
  tries?: number;
}

/** The first wait after a refusal that gave no time; it doubles with each one in a row, up to the longest. */
const FIRST_WAIT_MS = 60_000;
const LONGEST_WAIT_MS = 60 * 60_000;

/** The reset time the refusal gave, unless it was at or before the moment Sink heard it: that says nothing. */
function saidReset(refusal: Pick<Refusal, 'resetsAt' | 'receivedAt'>): number | null {
  const reset = refusal.resetsAt ? Date.parse(refusal.resetsAt) : NaN;
  return Number.isFinite(reset) && reset > Date.parse(refusal.receivedAt) ? reset : null;
}

/** When a refusal's hold ends: at the reset it gave, else after Sink's own wait. */
function holdEnds(refusal: Refusal): number {
  const wait = Math.min(FIRST_WAIT_MS * 2 ** ((refusal.tries ?? 1) - 1), LONGEST_WAIT_MS);
  return saidReset(refusal) ?? Date.parse(refusal.receivedAt) + wait;
}

/** What one chat is now (its model) and which account its harness is signed in to now. */
export interface ChatNow {
  session: Pick<Session, 'id' | 'model'>;
  generation: number;
}

const FILE_VERSION = 2;

/**
 * Whether a chat's model may go to its harness's own sign-in (its subscription), not to a provider: a sign-in model, or
 * the harness's default model (no model chosen), which Sink can't place, so a login change frees it too.
 */
export function goesToSignIn(model: string | null | undefined): boolean {
  return !(model ?? '').trim() || signInModelName(model) !== null;
}

/** Whether two refusals are about the same chat, model, route and account. */
function sameKey(
  a: Pick<Refusal, 'sessionId' | 'model' | 'signIn' | 'generation'>,
  b: Pick<Refusal, 'sessionId' | 'model' | 'signIn' | 'generation'>,
): boolean {
  return (
    a.sessionId === b.sessionId &&
    a.model === b.model &&
    a.signIn === b.signIn &&
    (!a.signIn || a.generation === b.generation)
  );
}

/** Whether `refusal` is about this chat as it is now: same model, same route, same account. */
function covers(refusal: Refusal, chat: ChatNow): boolean {
  const model = chat.session.model ?? '';
  if (refusal.sessionId !== chat.session.id || refusal.model !== model) return false;
  if (refusal.signIn !== goesToSignIn(model)) return false;
  return !refusal.signIn || refusal.generation === chat.generation;
}

export class LimitHolds {
  private readonly file: string;
  private refusals: Refusal[] = [];

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'limit-holds.json');
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) as {
        version?: number;
        refusals?: unknown;
        holds?: unknown;
      };
      if (saved.version === FILE_VERSION && Array.isArray(saved.refusals))
        this.refusals = saved.refusals.filter(isRefusal);
      // The 2026-12-20 Sink's file: a chat's own refusals are kept as they were; a subscription limit that held
      // other chats is not (each chat finds out with its own try).
      else if (saved.version === 1 && Array.isArray(saved.holds))
        this.refusals = saved.holds.flatMap(fromOldHold);
    } catch {
      // None yet, or unreadable: no chat is held back (the next refusal says so again).
    }
  }

  /** A chat's reply was refused: it replaces that chat's earlier refusal of the same model on the same account. */
  refuse(refusal: Refusal): void {
    const before = this.refusals.find((r) => sameKey(r, refusal));
    this.refusals = this.refusals.filter((r) => r !== before);
    this.refusals.push({
      ...refusal,
      ...(saidReset(refusal) === null ? { tries: triesNow(before, refusal) } : {}),
    });
    this.save();
  }

  /**
   * A reply in this chat on `model` went through: that chat's refusal of that model ends, on the account the reply
   * began on (`generation`) when it went to the sign-in; a reply on an older account ends nothing of the new one's.
   */
  wentThrough(sessionId: string, model: string | null, generation: number): void {
    const before = this.refusals.length;
    const signIn = goesToSignIn(model);
    const key = { sessionId, model: model ?? '', signIn, ...(signIn ? { generation } : {}) };
    this.refusals = this.refusals.filter((r) => !sameKey(r, key));
    if (this.refusals.length !== before) this.save();
  }

  /** A chat was deleted: its refusals go. */
  forget(sessionId: string): void {
    const before = this.refusals.length;
    this.refusals = this.refusals.filter((r) => r.sessionId !== sessionId);
    if (this.refusals.length !== before) this.save();
  }

  /** The one answer for this chat: null (free) or wait until a time ahead. */
  answer(chat: ChatNow, nowMs = Date.now()): SessionLimitHold | null {
    const refusal = this.refusals.find((r) => covers(r, chat));
    if (!refusal) return null;
    const ends = holdEnds(refusal);
    // A time that has passed: that limit is over, or it is time to try again.
    if (!(ends > nowMs)) return null;
    return {
      until: new Date(ends).toISOString(),
      limitName: refusal.limitName,
      ...(saidReset(refusal) === null ? { guessed: true as const } : {}),
    };
  }

  /** Every refusal kept, for tests. */
  all(): readonly Refusal[] {
    return this.refusals;
  }

  private save(): void {
    // A refusal whose hold ended a day ago says nothing any more.
    const stale = Date.now() - 24 * 3600_000;
    this.refusals = this.refusals.filter((r) => holdEnds(r) >= stale);
    writeFileAtomic(
      this.file,
      `${JSON.stringify({ version: FILE_VERSION, refusals: this.refusals }, null, 2)}\n`,
    );
  }
}

/**
 * The count of refusals in a row for the wait after `refusal`. Refused again before the last wait was over (the owner
 * tried): the count stays. After a pause longer than the longest wait it starts again.
 */
function triesNow(before: Refusal | undefined, refusal: Refusal): number {
  if (!before || saidReset(before) !== null) return 1;
  const sinceEnd = Date.parse(refusal.receivedAt) - holdEnds(before);
  if (sinceEnd > LONGEST_WAIT_MS) return 1;
  return (before.tries ?? 1) + (sinceEnd >= 0 ? 1 : 0);
}

function isRefusal(v: unknown): v is Refusal {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.sessionId === 'string' &&
    typeof r.model === 'string' &&
    typeof r.signIn === 'boolean' &&
    (r.generation === undefined || Number.isSafeInteger(r.generation)) &&
    typeof r.receivedAt === 'string' &&
    (r.resetsAt === null || typeof r.resetsAt === 'string') &&
    (r.limitName === null || typeof r.limitName === 'string') &&
    (r.tries === undefined || (Number.isSafeInteger(r.tries) && (r.tries as number) > 0))
  );
}

/** A chat's own refusal kept by the 2026-12-20 Sink (`kind: 'request'`); its subscription limits are dropped. */
function fromOldHold(v: unknown): Refusal[] {
  if (!v || typeof v !== 'object') return [];
  const h = v as Record<string, unknown>;
  if (h.kind !== 'request' || typeof h.sessionId !== 'string' || typeof h.model !== 'string')
    return [];
  const refusal: Refusal = {
    sessionId: h.sessionId,
    model: h.model,
    signIn: goesToSignIn(h.model),
    ...(Number.isSafeInteger(h.generation) ? { generation: h.generation as number } : {}),
    limitName: typeof h.limitName === 'string' ? h.limitName : null,
    resetsAt: typeof h.resetsAt === 'string' ? h.resetsAt : null,
    receivedAt: typeof h.receivedAt === 'string' ? h.receivedAt : new Date(0).toISOString(),
  };
  // A sign-in refusal kept with no account can't be tied to one: not kept.
  return refusal.signIn && refusal.generation === undefined ? [] : [refusal];
}
