import {
  harnessInfo,
  type AddedHarness,
  type HarnessId,
  type HarnessStatus,
  type HarnessUsageSummary,
  type PlanLimitsCheck,
  type ProviderPlanCheck,
  type UsageSource,
  type UsageLimitBar,
  type UsageSummaryResponse,
} from '@sink/shared';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './fs-utils.js';
import type { PlanLimitsAnswer } from './connectors/types.js';
import type { ProviderPlanUsage } from './provider-plan-usage.js';
import type { SinkStore } from './store.js';
import { providerTokensKey, signInTokensKey, type TokenUsage } from './token-usage.js';

/** One limit as its harness last said it, and when that was true. */
interface WindowReport extends UsageLimitBar {
  reportedAt: string;
}

/** What one harness's signed-in account last said about its plan's limits. */
interface AccountReport {
  /**
   * Which account (a one-way digest of the sign-in's label, never the label), null when signed out, absent when unknown.
   * A sign-in Sink can't tell apart from another (no address in it) gets a value of its own each time.
   */
  account?: string | null;
  /** Counts the changes of account: news is kept only from work begun in the current one (GPT's M3 re-check). */
  generation?: number;
  windows: Record<string, WindowReport>;
  /**
   * While a Log in waits for the harness to name its account: the account signed in before, and its limits. If the
   * harness then names that same account, its limits come back (they are that account's); any other answer drops them.
   */
  before?: { account: string; windows: Record<string, WindowReport> };
}

const FILE_VERSION = 2;

/**
 * The sign-in's account as the Usage Panel tells accounts apart: a digest, so the file holds no address. Only a sign-in
 * that names who it is (`identity`, its address) is the same account again, also after a restart; one that names only
 * its plan ("Pro") could be anyone's, so it is a new account each time Sink hears of it (GPT's M3 re-check).
 */
/** The start of an account Sink can't tell apart from another (no address): a value of its own each time. */
const UNCONFIRMED = 'unconfirmed-';

export function limitsAccountOf(
  signIn: { signedIn: boolean; account?: string; identity?: string } | null,
): string | null {
  if (!signIn?.signedIn) return null;
  if (!signIn.identity) return `${UNCONFIRMED}${crypto.randomUUID()}`;
  return crypto
    .createHash('sha256')
    .update(`sink-limits-account:${signIn.account ?? ''}`)
    .digest('hex')
    .slice(0, 32);
}

/**
 * The plan limits each harness last reported, kept in Sink's data folder so the Usage Panel still shows them after a
 * restart (CHAT.md "Usage"): what harnesses say while they work, and what their running chats answer when asked.
 *
 * Kept for one account at a time: another sign-in starts empty, and news from work begun before it (a turn, a question
 * to a running chat) is not kept: each change of account is a new generation, and news carries the generation its work
 * began in (finding 16 of the Stop and M3 review, GPT's M3 re-check). Each limit keeps the time it was true, so news
 * that arrives late replaces only limits older than it.
 */
export class ReportedLimits {
  private readonly file: string;
  private reports: Record<string, AccountReport> = {};

  constructor(dataDir: string) {
    this.file = path.join(dataDir, 'usage-limits.json');
    try {
      const saved: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      // An older file kept one record for every account: not kept, the next news or Refresh fills the Panel again.
      if (isObject(saved) && saved.version === FILE_VERSION && isObject(saved.harnesses))
        for (const [id, report] of Object.entries(saved.harnesses))
          if (isObject(report) && isObject(report.windows))
            this.reports[id] = report as unknown as AccountReport;
    } catch {
      // None yet, or unreadable: the next report writes it again. Nothing in it is the user's work.
    }
  }

  /** The generation the harness's limits are kept for now: work takes it when it begins. */
  generation(harnessId: HarnessId): number {
    return this.reports[harnessId]?.generation ?? 0;
  }

  /**
   * The account work begun in `generation` was done on, while it is still the one signed in: null when signed out, when
   * not known, or when another account came since (its news is dropped, its tokens too).
   */
  accountOf(harnessId: HarnessId, generation: number): string | null {
    const report = this.reports[harnessId];
    if (!report || generation !== this.generation(harnessId)) return null;
    return report.account ?? null;
  }

  /**
   * The harness is signed in to this account now (null: signed out). Another account than before, an unknown one
   * included, is a new generation and starts empty.
   */
  setAccount(harnessId: HarnessId, account: string | null): void {
    const before = this.reports[harnessId];
    if (before && before.account === account) return;
    const generation = this.generation(harnessId) + 1;
    // A Log in whose account isn't named yet (GPT's fourth M3 re-check): a new, empty account at once, the last named
    // one kept aside until the harness answers.
    const lastNamed =
      before?.account && !before.account.startsWith(UNCONFIRMED)
        ? { account: before.account, windows: before.windows }
        : before?.before;
    if (account?.startsWith(UNCONFIRMED))
      this.reports[harnessId] = {
        account,
        generation,
        windows: {},
        ...(lastNamed ? { before: lastNamed } : {}),
      };
    else if (
      account &&
      before?.account?.startsWith(UNCONFIRMED) &&
      before.before?.account === account
    )
      // The same account signed in again: its limits come back; anything newer heard meanwhile wins.
      this.reports[harnessId] = {
        account,
        generation,
        windows: newest(before.before.windows, before.windows),
      };
    else this.reports[harnessId] = { account, generation, windows: {} };
    this.save();
  }

  /**
   * A new report, true at `asOf`, from work begun in `generation`: each limit it names replaces the one before unless
   * that one is newer; limits it doesn't name stay as last reported. News from work begun before the current account is
   * dropped.
   */
  record(
    harnessId: HarnessId,
    limits: ReadonlyArray<UsageLimitBar & { id: string }>,
    asOf = Date.now(),
    generation = this.generation(harnessId),
  ): void {
    if (!limits.length) return;
    if (generation !== this.generation(harnessId)) return;
    const report = this.reports[harnessId] ?? { windows: {} };
    let changed = false;
    for (const { id, label, percent, resetsAt } of limits) {
      const before = report.windows[id];
      if (before && Date.parse(before.reportedAt) > asOf) continue;
      report.windows[id] = {
        label,
        percent,
        resetsAt: resetsAt ?? null,
        reportedAt: new Date(asOf).toISOString(),
      };
      changed = true;
    }
    if (!changed) return;
    this.reports[harnessId] = report;
    this.save();
  }

  /**
   * A harness's limits that still hold now: a limit whose reset time has passed is no longer known. `reportedAt` is when
   * the newest of them was true.
   */
  current(
    harnessId: HarnessId,
    nowMs = Date.now(),
  ): { reportedAt: string; limits: Array<UsageLimitBar & { id: string }> } | null {
    const windows = this.reports[harnessId]?.windows;
    if (!windows) return null;
    let newest = 0;
    const limits: Array<UsageLimitBar & { id: string }> = [];
    for (const [id, w] of Object.entries(windows)) {
      if (!isObject(w) || typeof w.percent !== 'number' || typeof w.label !== 'string') continue;
      if (w.resetsAt && Date.parse(w.resetsAt) <= nowMs) continue;
      const at = Date.parse(w.reportedAt);
      if (Number.isFinite(at)) newest = Math.max(newest, at);
      limits.push({ id, label: w.label, percent: w.percent, resetsAt: w.resetsAt ?? null });
    }
    return limits.length ? { reportedAt: new Date(newest).toISOString(), limits } : null;
  }

  private save(): void {
    writeFileAtomic(
      this.file,
      `${JSON.stringify({ version: FILE_VERSION, harnesses: this.reports }, null, 2)}\n`,
    );
  }
}

/** Each limit as last reported in either. */
function newest(
  a: Record<string, WindowReport>,
  b: Record<string, WindowReport>,
): Record<string, WindowReport> {
  const out = { ...a };
  for (const [id, w] of Object.entries(b))
    if (!out[id] || Date.parse(out[id].reportedAt) <= Date.parse(w.reportedAt)) out[id] = w;
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A harness that can say where its plan's limits stand (`HarnessConnector.readPlanLimits`). */
interface PlanLimitsSource {
  readPlanLimits?(): Promise<PlanLimitsAnswer>;
}

/**
 * Asks the harnesses' running chats where their plans' limits stand, so the Usage Panel follows use made outside Sink
 * too (the Claude app on the same account). Only when the Usage Panel opens or its Refresh is pressed, never on a timer
 * (owner, 2026-12-19); asks that come while one is out share it. A harness with no running chat is not asked, and none
 * is started (LAYOUT.md "Usage").
 */
export class PlanLimitsAsker {
  private asking: Promise<Partial<Record<HarnessId, PlanLimitsCheck>>> | null = null;

  constructor(
    private readonly sources: () => ReadonlyArray<[HarnessId, PlanLimitsSource | undefined]>,
    private readonly reported: Pick<ReportedLimits, 'record' | 'generation'>,
    private readonly now: () => number = Date.now,
  ) {}

  /** What came of asking, for each harness that can be asked; settles when every answer is in. */
  ask(): Promise<Partial<Record<HarnessId, PlanLimitsCheck>>> {
    if (this.asking) return this.asking;
    const askedAt = this.now();
    const asks = this.sources().map(
      async ([harnessId, source]): Promise<[HarnessId, PlanLimitsCheck] | null> => {
        if (!source?.readPlanLimits) return null;
        // An answer that comes after another sign-in (or the first one Sink heard of) is the last account's.
        const generation = this.reported.generation(harnessId);
        try {
          const answer = await source.readPlanLimits();
          // No plan of its own: nothing to say about it in the Usage Panel.
          if ('none' in answer) return answer.none === 'no-plan' ? null : [harnessId, answer.none];
          this.reported.record(harnessId, answer.limits, askedAt, generation);
          return [harnessId, 'answered'];
        } catch {
          // The last report stays; the harness says why in its own log.
          return [harnessId, 'no-answer'];
        }
      },
    );
    // Each ask catches its own failure, so this always settles.
    this.asking = Promise.all(asks).then((results) => {
      this.asking = null;
      return Object.fromEntries(results.filter((r) => r !== null));
    });
    return this.asking;
  }
}

/**
 * Each installed harness's name and badge, and its plan's limits as last reported (never starts or asks a harness).
 */
export function aggregateHarnessUsage(
  harnesses: HarnessStatus[],
  addedHarnesses: readonly AddedHarness[] = [],
  reported: Pick<ReportedLimits, 'current'> | null = null,
): HarnessUsageSummary[] {
  return harnesses
    .filter((h) => h.installed)
    .map((h) => {
      const meta = harnessInfo(h.id, addedHarnesses);
      const report = reported?.current(h.id) ?? null;
      const limits: UsageLimitBar[] = (report?.limits ?? []).map(
        ({ label, percent, resetsAt }) => ({ label, percent, resetsAt: resetsAt ?? null }),
      );
      return {
        harnessId: h.id,
        displayName: h.displayName || meta.displayName,
        badge: h.badge || meta.badge,
        reportedAt: report?.reportedAt ?? null,
        hasUsage: limits.length > 0,
        limits,
      };
    });
}

/** A harness's own sign-in, as the Usage Panel needs it: whose plan, and who is signed in now. */
export interface UsageSignIn {
  harnessId: HarnessId;
  /** The plan's service ("Claude", "ChatGPT"). */
  service: string;
  /** Null: signed out; undefined: not read yet since Sink started. */
  account: { signedIn: boolean; account?: string } | null | undefined;
}

export function buildUsageSummary(deps: {
  store: SinkStore;
  harnesses: HarnessStatus[];
  reported?: Pick<ReportedLimits, 'current' | 'accountOf' | 'generation'>;
  /** The tokens each subscription and provider used. */
  tokens?: Pick<TokenUsage, 'recent'>;
  /** Providers whose service says how much of its plan is left (`provider-plan-usage.ts`). */
  planUsage?: Pick<ProviderPlanUsage, 'current'>;
  /** The harnesses that have a sign-in of their own. */
  signIns?: readonly UsageSignIn[];
  /** After asking: what came of it, per harness and per provider. */
  checked?: Partial<Record<HarnessId, PlanLimitsCheck>>;
  checkedProviders?: Record<string, ProviderPlanCheck>;
}): UsageSummaryResponse {
  const settings = deps.store.getSettings();
  const harnesses = aggregateHarnessUsage(
    deps.harnesses,
    settings.harnesses.added,
    deps.reported ?? null,
  );

  // One card per subscription (owner, 2026-12-20): each harness's own sign-in while it is signed in (or, before Sink
  // has read it since starting, while it has numbers kept from before), then the providers whose service reports.
  const sources: UsageSource[] = [];
  for (const signIn of deps.signIns ?? []) {
    const report = deps.reported?.current(signIn.harnessId) ?? null;
    const shown = signIn.account ? signIn.account.signedIn : signIn.account === undefined && report;
    if (!shown) continue;
    // The tokens of the account signed in now (another account's are kept for when it signs in again).
    const account = deps.reported?.accountOf(
      signIn.harnessId,
      deps.reported.generation(signIn.harnessId),
    );
    const tokens = account
      ? deps.tokens?.recent(signInTokensKey(signIn.harnessId, account))
      : undefined;
    sources.push({
      kind: 'sign-in',
      harnessId: signIn.harnessId,
      service: signIn.service,
      ...(signIn.account?.account ? { account: signIn.account.account } : {}),
      reportedAt: report?.reportedAt ?? null,
      limits: (report?.limits ?? []).map(({ label, percent, resetsAt }) => ({
        label,
        percent,
        resetsAt: resetsAt ?? null,
      })),
      ...(tokens ? { tokens } : {}),
    });
  }
  // Providers: those whose service reports its plan, and those whose chats used tokens lately (a local model too).
  for (const p of settings.providers) {
    const tokens = deps.tokens?.recent(providerTokensKey(p.id));
    if (!p.service && !tokens) continue;
    const now = p.service ? (deps.planUsage?.current(p) ?? null) : null;
    sources.push({
      kind: 'provider',
      providerId: p.id,
      name: p.name,
      reportsPlan: Boolean(p.service),
      reportedAt: now?.reportedAt ?? null,
      limits: now?.limits ?? [],
      ...(tokens ? { tokens } : {}),
    });
  }

  return {
    sources,
    harnesses,
    fetchedAt: new Date().toISOString(),
    ...(deps.checked ? { checked: deps.checked } : {}),
    ...(deps.checkedProviders ? { checkedProviders: deps.checkedProviders } : {}),
  };
}
