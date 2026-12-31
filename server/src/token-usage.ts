import fs from 'node:fs';
import path from 'node:path';
import type { TokenCounts, TokenHour } from '@sink/shared';
import { writeFileAtomic } from './fs-utils.js';

const FILE_VERSION = 1;
const HOUR_MS = 3_600_000;
/** Hours kept in the file: a month and a day, so a month's view can come later without starting from nothing. */
const KEEP_HOURS = 32 * 24;
/** Hours the Usage Panel gets: today and the six days before it, in any time zone. */
const SHOWN_HOURS = 8 * 24;
/** A chat's running totals are forgotten when it reported nothing for this long. */
const KEEP_TOTALS_MS = 90 * 24 * HOUR_MS;
const SAVE_DELAY_MS = 2_000;

const COUNTS: ReadonlyArray<keyof TokenCounts> = ['input', 'cacheRead', 'cacheWrite', 'output'];

/** The Usage Panel's key for a provider's tokens. */
export function providerTokensKey(providerId: string): string {
  return `provider:${providerId}`;
}

/** The Usage Panel's key for a sign-in's tokens: per account, so two accounts of one service are counted apart. */
export function signInTokensKey(harnessId: string, account: string): string {
  return `sign-in:${harnessId}:${account}`;
}

interface RunningTotal {
  tokens: TokenCounts;
  /** When it was last reported (ms). */
  at: number;
}

interface SavedFile {
  version: number;
  hours: Record<string, Record<string, TokenCounts>>;
  totals: Record<string, Record<string, RunningTotal>>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whole, non-negative numbers only: a harness's odd value counts as nothing. */
function cleaned(raw: Partial<Record<keyof TokenCounts, unknown>>): TokenCounts {
  const out = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  for (const k of COUNTS) {
    const v = raw[k];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = Math.round(v);
  }
  return out;
}

const sumOf = (t: TokenCounts): number => t.input + t.cacheRead + t.cacheWrite + t.output;

function hourOf(ms: number): string {
  return new Date(Math.floor(ms / HOUR_MS) * HOUR_MS).toISOString();
}

/**
 * The tokens each subscription and provider used, hour by hour, as the harnesses reported them while they worked in
 * Sink (CHAT.md "Usage"). Kept in Sink's data folder; nothing in it is the user's work.
 *
 * Harnesses report in two ways. Some say what one model call used (new tokens: added as they come). Others say the
 * running total of the chat so far (Claude Code per model, Codex per chat): Sink keeps the last total of each chat, also
 * over a restart, and adds only what grew. A total smaller than the one before means the count started again (the chat
 * was cleared, or reopened without its old total), so all of it is new. A total of nothing (a harness that failed to
 * start) says nothing and leaves the last total as it was. The first total of a chat whose conversation began before
 * Sink counted it (a chat from before this count, or begun outside Sink) is only where counting starts.
 */
export class TokenUsage {
  private readonly file: string;
  private hours: SavedFile['hours'] = {};
  private totals: SavedFile['totals'] = {};
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.file = path.join(dataDir, 'token-usage.json');
    try {
      const saved: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (isObject(saved) && saved.version === FILE_VERSION) {
        if (isObject(saved.hours))
          for (const [key, hours] of Object.entries(saved.hours)) {
            if (!isObject(hours)) continue;
            const kept: Record<string, TokenCounts> = {};
            for (const [hour, t] of Object.entries(hours))
              if (isObject(t) && Number.isFinite(Date.parse(hour))) kept[hour] = cleaned(t);
            this.hours[key] = kept;
          }
        if (isObject(saved.totals))
          for (const [sessionId, counts] of Object.entries(saved.totals)) {
            if (!isObject(counts)) continue;
            const kept: Record<string, RunningTotal> = {};
            for (const [name, total] of Object.entries(counts))
              if (isObject(total) && isObject(total.tokens) && typeof total.at === 'number')
                kept[name] = { tokens: cleaned(total.tokens), at: total.at };
            this.totals[sessionId] = kept;
          }
      }
    } catch {
      // None yet, or unreadable: counting starts again. A running total then counts once in full.
    }
  }

  /**
   * Tokens a chat used. `key` is whose they were (`providerTokensKey`, `signInTokensKey`); null when they belong to no
   * one the Usage Panel shows (work begun on an account signed out since): a running total still moves on, so they are
   * never counted later for someone else. With `runningTotal`, `tokens` is that count's total so far in the chat.
   */
  record(input: {
    key: string | null;
    sessionId: string;
    tokens: Partial<Record<keyof TokenCounts, unknown>>;
    runningTotal?: string;
    /** The harness's conversation began in the turn that reports it: its first total is all new. */
    chatIsNew?: boolean;
  }): void {
    const now = this.now();
    let added = cleaned(input.tokens);
    if (sumOf(added) === 0) return;
    if (input.runningTotal) {
      const known = this.totals[input.sessionId] !== undefined;
      const counts = (this.totals[input.sessionId] ??= {});
      const before = counts[input.runningTotal];
      counts[input.runningTotal] = { tokens: added, at: now };
      if (before && sumOf(added) >= sumOf(before.tokens)) {
        const grown = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
        for (const k of COUNTS) grown[k] = Math.max(0, added[k] - before.tokens[k]);
        added = grown;
      } else if (!before && !known && !input.chatIsNew) {
        // The first total Sink hears of a chat that already had a conversation (begun before Sink counted tokens,
        // outside Sink, or its count lost) holds all of its past: it is where counting starts, not today's use.
        return this.scheduleSave();
      }
    }
    if (input.key && sumOf(added) > 0) {
      const hours = (this.hours[input.key] ??= {});
      const hour = hourOf(now);
      const at = (hours[hour] ??= { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 });
      for (const k of COUNTS) at[k] += added[k];
    }
    this.scheduleSave();
  }

  /**
   * A chat forked from another one: `carried` is where the harness's running totals stand that it goes on from, which
   * the first chat used. A total that isn't in there starts at zero.
   */
  forked(sessionId: string, carried: Record<string, TokenCounts> = {}): void {
    const at = this.now();
    // Never reported by a harness: it only says that this chat is known, so its first total isn't taken for its past.
    const none = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
    this.totals[sessionId] = { forked: { tokens: none, at } };
    for (const [name, tokens] of Object.entries(carried))
      this.totals[sessionId][name] = { tokens: cleaned(tokens), at };
    this.scheduleSave();
  }

  /** The hours of the last eight days in which `key` used tokens, oldest first; undefined when none. */
  recent(key: string): TokenHour[] | undefined {
    const hours = this.hours[key];
    if (!hours) return undefined;
    const from = this.now() - SHOWN_HOURS * HOUR_MS;
    const shown = Object.entries(hours)
      .filter(([hour, t]) => Date.parse(hour) + HOUR_MS > from && sumOf(t) > 0)
      .sort(([a], [b]) => Date.parse(a) - Date.parse(b))
      .map(([hour, tokens]) => ({ hour, tokens: { ...tokens } }));
    return shown.length ? shown : undefined;
  }

  /** Writes what is waiting now (Sink stopping, tests). */
  flush(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.save();
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      try {
        this.save();
      } catch (err) {
        // A full disk or a read-only data folder: the counts stay in memory and the next one tries again.
        console.warn(
          '[sink] Could not save the token counts:',
          err instanceof Error ? err.message : String(err),
        );
      }
    }, SAVE_DELAY_MS);
    this.saveTimer.unref?.();
  }

  private save(): void {
    const now = this.now();
    const oldestHour = now - KEEP_HOURS * HOUR_MS;
    for (const [key, hours] of Object.entries(this.hours)) {
      for (const hour of Object.keys(hours)) if (Date.parse(hour) < oldestHour) delete hours[hour];
      if (!Object.keys(hours).length) delete this.hours[key];
    }
    for (const [sessionId, counts] of Object.entries(this.totals)) {
      for (const [name, total] of Object.entries(counts))
        if (total.at < now - KEEP_TOTALS_MS) delete counts[name];
      if (!Object.keys(counts).length) delete this.totals[sessionId];
    }
    const file: SavedFile = { version: FILE_VERSION, hours: this.hours, totals: this.totals };
    writeFileAtomic(this.file, `${JSON.stringify(file)}\n`);
  }
}
