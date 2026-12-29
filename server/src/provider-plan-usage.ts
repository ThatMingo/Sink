// How much of a cloud service's plan is left, as the service itself says it (CHAT.md "Usage"): for a provider added
// as a ready-made service that has an address for it (`Provider.service`). Asked only when the Usage Panel opens or
// its Refresh is pressed, never on a timer, and it costs no tokens. The owner allowed code for one service here
// (2026-12-20); every service's reader is in this file and nowhere else.
import fs from 'node:fs';
import path from 'node:path';
import {
  type PlanUsageService,
  type Provider,
  type ProviderPlanCheck,
  type UsageLimitBar,
  withoutV1,
} from '@sink/shared';
import { writeFileAtomic } from './fs-utils.js';
import { askOnce, checkLimits, parseJson, type ProviderFetch } from './provider-checks.js';
import { accountOf, keyMayGoTo } from './provider-keys.js';

type Limit = UsageLimitBar & { id: string };

/** One service: where it says how much is left, and how its answer reads. */
interface ServiceReader {
  url(address: string): string;
  /** The limits in the answer, or null when it isn't the answer the service documents. */
  read(answer: unknown): Limit[] | null;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * OpenCode Go (opencode.ai/docs/go, "Usage API"): `GET <base>/v1/usage` with the key as a bearer token answers
 * `{ usage: { rolling, weekly, monthly } }`, each `{ status, percent (whole number 0 to 100), resetsAt (ISO time) }`.
 * A missing or wrong key is 401, a key without a Go plan 403.
 */
const OPENCODE_GO_WINDOWS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'rolling', label: '5-hour limit' },
  { id: 'weekly', label: 'Weekly limit' },
  { id: 'monthly', label: 'Monthly limit' },
];

export const READERS: Record<PlanUsageService, ServiceReader> = {
  'opencode-go': {
    url: (address) => `${withoutV1(address)}/v1/usage`,
    read(answer) {
      const usage = isObject(answer) ? answer.usage : undefined;
      if (!isObject(usage)) return null;
      const limits: Limit[] = [];
      for (const { id, label } of OPENCODE_GO_WINDOWS) {
        const w = usage[id];
        if (!isObject(w) || typeof w.percent !== 'number' || !Number.isFinite(w.percent)) continue;
        const resets = typeof w.resetsAt === 'string' ? Date.parse(w.resetsAt) : NaN;
        limits.push({
          id,
          label,
          percent: Math.min(100, Math.max(0, w.percent)),
          resetsAt: Number.isFinite(resets) ? new Date(resets).toISOString() : null,
        });
      }
      return limits.length ? limits : null;
    },
  },
};

/** What Sink keeps of one provider's last answer: for its service, its address and its account only. */
interface KeptAnswer {
  service: PlanUsageService;
  /** The exact address asked: never shown for another one. */
  url: string;
  /** The key's account ({@link accountOf}, a hash, never the key): another key is another account. */
  account: string;
  /** When the service said it. */
  reportedAt: string;
  limits: Limit[];
}

const FILE_NAME = 'provider-plan-usage.json';
const FILE_VERSION = 1;
/** The service's answer is a few hundred bytes: more is not its answer. */
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 10_000;

export interface ProviderPlanUsageDeps {
  dataDir: string;
  /** Settings → Providers, in their order. */
  providers: () => Provider[];
  keyFor: (provider: Provider) => string | null;
  /** For tests. */
  fetchImpl?: ProviderFetch;
  now?: () => number;
}

/**
 * The plan usage of every provider whose service can say it. Kept in Sink's data folder so the Usage Panel shows the
 * last answer after a restart, with when it was true.
 */
export class ProviderPlanUsage {
  private readonly file: string;
  private kept: Record<string, KeptAnswer> = {};
  private asking: Promise<Record<string, ProviderPlanCheck>> | null = null;

  constructor(private readonly deps: ProviderPlanUsageDeps) {
    this.file = path.join(deps.dataDir, FILE_NAME);
    try {
      const saved: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (isObject(saved) && saved.version === FILE_VERSION && isObject(saved.providers))
        for (const [id, answer] of Object.entries(saved.providers)) {
          const kept = keptAnswer(answer);
          if (kept) this.kept[id] = kept;
        }
    } catch {
      // None yet, or unreadable: the next Refresh writes it again. Nothing in it is the user's work.
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** The providers that can be asked, each with where. */
  private askable(): Array<{ provider: Provider; reader: ServiceReader; url: string }> {
    return this.deps.providers().flatMap((provider) => {
      const reader = provider.service ? READERS[provider.service] : undefined;
      return reader ? [{ provider, reader, url: reader.url(provider.address) }] : [];
    });
  }

  /**
   * Asks each provider's service how much of its plan is left; asks that come while one is out share it. Settles when
   * every answer is in, with what came of each.
   */
  ask(): Promise<Record<string, ProviderPlanCheck>> {
    if (this.asking) return this.asking;
    const asks = this.askable().map(
      async ({ provider, reader, url }): Promise<[string, ProviderPlanCheck]> => [
        provider.id,
        await this.askOne(provider, reader, url),
      ],
    );
    this.asking = Promise.all(asks).then((results) => {
      this.asking = null;
      return Object.fromEntries(results);
    });
    return this.asking;
  }

  private async askOne(
    provider: Provider,
    reader: ServiceReader,
    url: string,
  ): Promise<ProviderPlanCheck> {
    // The key goes only to the provider's own scheme, computer and port: a usage address elsewhere isn't asked.
    if (!keyMayGoTo(url, provider.address)) return 'not-asked';
    const key = this.deps.keyFor(provider);
    if (!key) return 'no-key';
    const askedAt = this.now();
    const limits = checkLimits(provider.address, {
      timeoutMs: TIMEOUT_MS,
      totalMs: TIMEOUT_MS,
      maxBytes: MAX_BYTES,
      maxTotalBytes: MAX_BYTES,
    });
    const reply = await askOnce(
      this.deps.fetchImpl ?? (fetch as unknown as ProviderFetch),
      url,
      { accept: 'application/json', authorization: `Bearer ${key}` },
      limits,
    );
    if (reply.kind !== 'http') return 'no-answer';
    if (reply.status === 401) return 'key-refused';
    if (reply.status === 403) return 'no-plan';
    if (reply.status !== 200) return 'no-answer';
    const read = reader.read(parseJson(reply.text));
    if (!read) return 'no-answer';
    // An answer about a provider that changed while it was asked (another address, service or key) isn't kept.
    const now = this.deps.providers().find((p) => p.id === provider.id);
    if (
      !now ||
      now.service !== provider.service ||
      !now.service ||
      READERS[now.service].url(now.address) !== url ||
      accountOf(this.deps.keyFor(now)) !== accountOf(key)
    )
      return 'no-answer';
    const before = this.kept[provider.id];
    // A slower answer to an older ask never replaces a newer one.
    if (before && before.url === url && Date.parse(before.reportedAt) > askedAt) return 'answered';
    this.kept[provider.id] = {
      service: now.service,
      url,
      account: accountOf(key),
      reportedAt: new Date(askedAt).toISOString(),
      limits: read,
    };
    this.save();
    return 'answered';
  }

  /**
   * A provider's last answer that still holds: for its service, address and key as they are now, without limits whose
   * reset time has passed. Null for a provider whose service says nothing, or that hasn't answered yet.
   */
  current(provider: Provider): { reportedAt: string; limits: UsageLimitBar[] } | null {
    if (!provider.service) return null;
    const kept = this.kept[provider.id];
    if (
      !kept ||
      kept.service !== provider.service ||
      kept.url !== READERS[provider.service].url(provider.address) ||
      kept.account !== accountOf(this.deps.keyFor(provider))
    )
      return null;
    const now = this.now();
    const limits = kept.limits
      .filter((l) => !l.resetsAt || Date.parse(l.resetsAt) > now)
      .map(({ label, percent, resetsAt }) => ({ label, percent, resetsAt: resetsAt ?? null }));
    return limits.length ? { reportedAt: kept.reportedAt, limits } : null;
  }

  private save(): void {
    // Only providers still in Settings → Providers are kept.
    const ids = new Set(this.deps.providers().map((p) => p.id));
    for (const id of Object.keys(this.kept)) if (!ids.has(id)) delete this.kept[id];
    writeFileAtomic(
      this.file,
      `${JSON.stringify({ version: FILE_VERSION, providers: this.kept }, null, 2)}\n`,
    );
  }
}

/** A kept answer read back from the file, or null when it isn't one. */
function keptAnswer(raw: unknown): KeptAnswer | null {
  if (!isObject(raw)) return null;
  const { service, url, account, reportedAt, limits } = raw;
  if (typeof service !== 'string' || !(service in READERS)) return null;
  if (typeof url !== 'string' || typeof account !== 'string' || typeof reportedAt !== 'string')
    return null;
  if (!Number.isFinite(Date.parse(reportedAt)) || !Array.isArray(limits)) return null;
  const read: Limit[] = [];
  for (const l of limits) {
    if (!isObject(l) || typeof l.id !== 'string' || typeof l.label !== 'string') continue;
    if (typeof l.percent !== 'number' || !Number.isFinite(l.percent)) continue;
    read.push({
      id: l.id,
      label: l.label,
      percent: l.percent,
      resetsAt: typeof l.resetsAt === 'string' ? l.resetsAt : null,
    });
  }
  return { service: service as PlanUsageService, url, account, reportedAt, limits: read };
}
