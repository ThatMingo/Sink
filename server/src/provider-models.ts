// Each provider's models (PROVIDERS.md "Models"): checks shared while they run, the latest check of each provider, and
// each provider's last good model list, kept in Sink's own data folder. A provider that can't be reached keeps that
// list, shown as offline (review A, finding 21). Providers are checked when Sink starts, own servers every minute
// after that, and when the model picker asks for the latest lists (going public, step 4).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  limitsWithinContext,
  type ServerNumbers,
  PROVIDER_FORMATS,
  isHarnessFormat,
  type ModelLimits,
  type Provider,
  type ProviderCheck,
  type ProviderFormat,
  type ProviderModel,
  type ProviderStatus,
  PROVIDER_UNREACHABLE,
} from '@sink/shared';
import type { HarnessProvider } from './connectors/types.js';
import { readLiveNumbers } from './live-numbers.js';
import { writeFileAtomic } from './fs-utils.js';
import { RESPONSES_API, chatModels, checkProviderListed, modelListUrl } from './provider-checks.js';
import { abilitiesFor, cleanAbilities } from './provider-abilities.js';
import { accountOf } from './provider-keys.js';

const FILE_NAME = 'provider-models.json';
/** 2: each list with its list address and account (review B third re-check, 36). */
const FILE_FORMAT = 2;

const UNREACHABLE = PROVIDER_UNREACHABLE;
/** The statuses that mean the provider answered with its key accepted (a rate limit is still an accepted key). */
const ANSWERED: ReadonlySet<ProviderStatus> = new Set<ProviderStatus>([
  'online',
  'connected',
  'rate_limited',
]);

/** How long `latestChecks` waits for a provider's new answer when it has an earlier one (PR 8). */
const SLOW_AFTER_MS = 5_000;

interface KeptList {
  /** The exact address the list was read from ({@link modelListUrl}): never used for another one. */
  url: string;
  /**
   * The account the list came from ({@link accountOf}, a hash of its key; never the key): never used with another key,
   * which can be another account with other models (review B re-checks, 25 and 36).
   */
  account: string;
  models: ProviderModel[];
  /** When the provider gave this list (ISO time). */
  listedAt: string;
}

/** A provider's kept lists, by format: each belongs to this provider (by id), one list address and one account. */
interface KeptProvider {
  formats: Partial<Record<ProviderFormat, KeptList>>;
}

export interface ProviderModelsDeps {
  dataDir: string;
  /** Tests only: how long the model list waits for a provider's new answer before giving its earlier one. */
  slowAfterMs?: number;
  /** Settings → Providers, in their order. */
  providers: () => Provider[];
  /** The key Sink sends to a provider, or null. */
  keyFor: (provider: Provider) => string | null;
  /** The key the user chose for numbers at another port of the server's computer (LOCAL-MODELS.md), or null. */
  numbersKeyFor?: (provider: Provider) => string | null;
  onError?: (message: string) => void;
  /** For tests: the check itself. */
  check?: typeof checkProviderListed;
  /** For tests: how Server Stats' numbers are read. */
  liveNumbers?: typeof readLiveNumbers;
  now?: () => Date;
}

export class ProviderModels {
  private readonly file: string;
  private kept: Record<string, KeptProvider>;
  /** Checks under way, by provider: a second ask for the same provider, unchanged and with the same key, shares it. */
  private readonly running = new Map<
    string,
    { stamp: string; number: number; check: Promise<ProviderCheck> }
  >();
  /**
   * Each provider's latest check, with the stamp of what it asked with. `models` is what its lists gave, before the
   * filter and without the names added by hand: those are applied as they are saved now, each time (GPT's logic audit, 6).
   */
  private readonly latest = new Map<
    string,
    {
      stamp: string;
      check: ProviderCheck;
      models: ProviderModel[];
      address: string;
      formats: string;
      key: string;
    }
  >();
  /** Per provider: the number of the newest check started. Only that check may change what Sink knows (re-check 4, 43). */
  private readonly started = new Map<string, number>();
  private harnessListener: (() => void) | null = null;
  private harnessStamp = '';

  constructor(private readonly deps: ProviderModelsDeps) {
    this.file = path.join(deps.dataDir, FILE_NAME);
    this.kept = this.load();
  }

  /** Checks a provider now (or shares the check of it that is running). */
  check(asked: Provider): Promise<ProviderCheck> {
    // The provider as saved, without what only the screen's list adds (whether it has a key, the key's version).
    const provider = this.deps.providers().find((p) => p.id === asked.id) ?? asked;
    const key = this.deps.keyFor(provider);
    const stamp = this.stampOf(provider, key);
    // A running check is shared only while it is still the newest one of this provider: one that a newer answer
    // replaced (another key, a wait for approval) is never handed out again (review B fifth re-check, 47).
    const now = this.running.get(provider.id);
    if (now && now.stamp === stamp && now.number === this.started.get(provider.id))
      return now.check;
    const number = (this.started.get(provider.id) ?? 0) + 1;
    this.started.set(provider.id, number);
    const check = this.run(provider, key, stamp, number).finally(() => {
      if (this.running.get(provider.id)?.check === check) this.running.delete(provider.id);
    });
    this.running.set(provider.id, { stamp, number, check });
    return check;
  }

  /**
   * The latest check of each provider, in Settings → Providers' order. A provider never checked, changed since its
   * check or checked longer ago than `maxAgeMs` is checked first (the model picker asks with a short age).
   */
  async latestChecks(maxAgeMs = Infinity): Promise<ProviderCheck[]> {
    const providers = this.deps.providers();
    const now = this.now().getTime();
    return Promise.all(
      providers.map((p) => {
        const last = this.latest.get(p.id);
        const fresh =
          last &&
          last.stamp === this.stampOf(p, this.deps.keyFor(p)) &&
          now - Date.parse(last.check.checkedAt) <= maxAgeMs;
        if (fresh) return last.check;
        const next = this.check(p);
        // A slow list (up to 20 seconds) doesn't hold back the others: after a short wait, a provider with an earlier
        // answer to the same question gives that one, and its new answer reaches the harnesses when it comes (local-model
        // recovery, PR 8, #1).
        if (!last || last.stamp !== this.stampOf(p, this.deps.keyFor(p))) return next;
        return Promise.race([
          next,
          new Promise<ProviderCheck>((resolve) => {
            const timer = setTimeout(
              () => resolve(last.check),
              this.deps.slowAfterMs ?? SLOW_AFTER_MS,
            );
            timer.unref?.();
          }),
        ]);
      }),
    );
  }

  /** Checks every provider (when Sink starts), or only those the filter picks. Never throws. */
  async checkAll(pick: (provider: Provider) => boolean = () => true): Promise<void> {
    await Promise.all(
      this.deps
        .providers()
        .filter(pick)
        .map((p) =>
          this.check(p).catch((err) =>
            this.report(
              `Check of ${p.name} failed: ${err instanceof Error ? err.message : String(err)}`,
            ),
          ),
        ),
    );
  }

  /**
   * Settings → Providers as the harnesses use them (going public, step 7): each provider with a harness format, its
   * key, and its chat models from its latest check (a provider not checked yet offers its models added by name).
   */
  harnessProviders(): HarnessProvider[] {
    const out: HarnessProvider[] = [];
    for (const provider of this.deps.providers()) {
      const formats = provider.formats.filter(isHarnessFormat);
      if (formats.length === 0) continue;
      const key = this.deps.keyFor(provider);
      // A check of another address, other formats or another key isn't this provider's list: right after an edit, until
      // its new check, it offers only the models added by name (review B, finding 11, and its re-check: another key can
      // be another account, with other models).
      const latest = this.latest.get(provider.id);
      const asked = askedAt(provider, key);
      const current =
        latest &&
        latest.address === asked.address &&
        latest.formats === asked.formats &&
        latest.key === asked.key
          ? latest
          : undefined;
      const last = current?.check;
      // Right after Sink starts, until the first check ends: the last list this address gave this account. Its key was
      // accepted then (a refused one ends the list), so the harnesses have their models from the start.
      const kept = latest
        ? []
        : provider.formats.flatMap((f) => this.keptList(provider, f, key) ?? []);
      const listed = chatModels(provider, current?.models ?? kept.flatMap((l) => l.models), key);
      const models: HarnessProvider['models'] = {};
      for (const format of formats) {
        models[format] = listed
          .filter((m) => m.format === format)
          .map((m) => ({
            name: m.id,
            // The user's own number wins over the provider's; an output limit or an auto-compact point is never above
            // the context size (PROVIDERS.md "Model limits"; review B, finding 8).
            ...withinContext(m, provider.modelLimits?.[m.id]),
            ...abilitiesFor(provider.modelLimits?.[m.id], m),
          }));
      }
      const responsesAnswer = responsesAnswerOf(last);
      out.push({
        id: provider.id,
        name: provider.name,
        type: provider.type,
        address: provider.address,
        key,
        localModels: provider.localModels,
        offline: last ? UNREACHABLE.has(last.status) : false,
        answered: last ? ANSWERED.has(last.status) : kept.length > 0,
        responsesApi: responsesOf(last),
        ...(responsesAnswer ? { responsesApiAnswer: responsesAnswer } : {}),
        models,
      });
    }
    return out;
  }

  /**
   * Server Stats' live numbers of an own server (LOCAL-MODELS.md): asked with the same key as its check.
   */
  async liveNumbers(asked: Provider, opts: { about?: boolean } = {}): Promise<ServerNumbers> {
    const provider = this.deps.providers().find((p) => p.id === asked.id) ?? asked;
    return (this.deps.liveNumbers ?? readLiveNumbers)(provider, this.deps.keyFor(provider), {
      ...opts,
      numbersKey: this.numbersKey(provider),
    });
  }

  /**
   * Checks every provider now, and own servers every `everyMs` after that (a cloud service is checked when it is
   * used or the picker opens). Returns the stop.
   */
  start(everyMs = 60_000): () => void {
    void this.checkAll();
    const timer = setInterval(() => void this.checkAll((p) => p.type === 'own'), everyMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  /**
   * A provider's kept list of one format. Each kept list is this provider's, for one list address and one account: the
   * same three are asked of every list before it is used again (review B re-checks, 25 and 36).
   */
  private keptList(
    provider: Provider,
    format: ProviderFormat,
    key: string | null,
  ): KeptList | undefined {
    const list = this.kept[provider.id]?.formats[format];
    return list &&
      list.url === modelListUrl(provider.address, format) &&
      list.account === accountOf(key)
      ? list
      : undefined;
  }

  private async run(
    provider: Provider,
    key: string | null,
    stamp: string,
    number: number,
  ): Promise<ProviderCheck> {
    const { check, listed, outcomes } = await (this.deps.check ?? checkProviderListed)(
      provider,
      key,
      { numbersKey: this.numbersKey(provider) },
    );
    // A check of a provider changed (its address, formats or key) or removed while it ran is no longer that provider's:
    // it neither becomes its latest nor changes its kept lists (review B second re-check, finding 25).
    const current = this.deps.providers().find((p) => p.id === provider.id);
    if (!current || this.stampOf(current, this.deps.keyFor(current)) !== stamp) return check;
    // Nor does one that a newer check of it replaced, even when that one asked the same (key A, then B, then A again):
    // the newest answer stands (review B fourth re-check, 43).
    if (this.started.get(provider.id) !== number) return check;
    const account = accountOf(key);
    // The kept lists from now on, one rule per format (ListOutcome): a list that failed for now stays as it was (what
    // was read of it is kept only when there was none); a refused key ends it; any other answer replaces it by what it
    // listed. A format that wasn't asked stays as it was.
    const formats: KeptProvider['formats'] = {};
    let changed = false;
    for (const f of PROVIDER_FORMATS) {
      const read = listed[f];
      const outcome = outcomes?.[f] ?? (read ? 'answered' : 'failed');
      const old = this.keptList(provider, f, key);
      let now = old;
      if (outcome === 'refused' || (outcome === 'answered' && !read)) now = undefined;
      else if (read && (outcome === 'answered' || !old))
        now = {
          url: modelListUrl(provider.address, f),
          account,
          models: read,
          listedAt: check.checkedAt,
        };
      if (now) formats[f] = now;
      if (now !== old) changed = true;
    }
    if (changed) {
      this.kept[provider.id] = { formats };
      this.save();
    }
    // What is shown of them, marked as kept: every format's list for a provider that can't be reached, otherwise the
    // lists that failed for now, next to what was read (PR 9, item #2).
    const unreachable = UNREACHABLE.has(check.status);
    const shown = provider.formats.flatMap((f) =>
      (unreachable || outcomes?.[f] === 'failed') && formats[f] ? [formats[f]] : [],
    );
    const read = provider.formats.flatMap((f) => listed[f] ?? []);
    const extra = shown
      .flatMap((l) => l.models)
      .filter((m) => !read.some((x) => x.id === m.id && x.format === m.format));
    const models = [...read, ...extra];
    if (extra.length) {
      check.models = chatModels(provider, models, key);
      check.keptFrom = shown.map((l) => l.listedAt).sort()[0];
    }
    this.latest.set(provider.id, { stamp, check, models, ...askedAt(provider, key) });
    this.providersChanged();
    return check;
  }

  /** Calls `listener` when what the harnesses get from the providers changes (models, offline, addresses, keys). */
  onHarnessChange(listener: () => void): void {
    this.harnessListener = listener;
    this.harnessStamp = this.harnessStampNow();
  }

  /** Tells the harnesses when what they get changed (after a check, or an edit in Settings → Providers). */
  providersChanged(): void {
    if (!this.harnessListener) return;
    const stamp = this.harnessStampNow();
    if (stamp === this.harnessStamp) return;
    this.harnessStamp = stamp;
    this.harnessListener();
  }

  private harnessStampNow(): string {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(this.harnessProviders()))
      .digest('hex');
  }

  /** What a check asks with: the provider's settings and its key. */
  private stampOf(provider: Provider, key: string | null): string {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(provider))
      .update('\n')
      .update(key ?? '')
      .update('\n')
      .update(this.numbersKey(provider) ?? '')
      .digest('hex');
  }

  private numbersKey(provider: Provider): string | null {
    return this.deps.numbersKeyFor?.(provider) ?? null;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private load(): Record<string, KeptProvider> {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        this.report(`Could not read ${FILE_NAME}: ${String(err)}`);
      return {};
    }
    try {
      const saved = JSON.parse(raw) as { providers?: unknown };
      return readKept(saved.providers);
    } catch (err) {
      this.report(
        `Could not read ${FILE_NAME}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return {};
    }
  }

  private save(): void {
    // Only providers that are still in Settings → Providers.
    const ids = new Set(this.deps.providers().map((p) => p.id));
    for (const id of Object.keys(this.kept)) if (!ids.has(id)) delete this.kept[id];
    try {
      writeFileAtomic(
        this.file,
        `${JSON.stringify({ $format: FILE_FORMAT, providers: this.kept })}\n`,
        { mode: 0o600 },
      );
    } catch (err) {
      this.report(
        `Could not save ${FILE_NAME}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private report(message: string): void {
    this.deps.onError?.(message);
  }
}

/**
 * The kept lists as saved, read leniently: what can't be read is left out, and so is a list saved without its list
 * address and account (before review B's re-checks): whose it was is unknown, and the next check saves it again.
 */
function readKept(raw: unknown): Record<string, KeptProvider> {
  const out: Record<string, KeptProvider> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    const formats = (entry as { formats?: unknown } | null)?.formats;
    if (!formats || typeof formats !== 'object') continue;
    const kept: KeptProvider = { formats: {} };
    for (const f of PROVIDER_FORMATS) {
      const list = (formats as Record<string, unknown>)[f] as
        { url?: unknown; account?: unknown; models?: unknown; listedAt?: unknown } | undefined;
      if (!list || typeof list.url !== 'string' || typeof list.account !== 'string') continue;
      if (typeof list.listedAt !== 'string' || !Array.isArray(list.models)) continue;
      kept.formats[f] = {
        url: list.url,
        account: list.account,
        listedAt: list.listedAt,
        models: list.models.flatMap((m: unknown) => {
          const model = m as Partial<ProviderModel> | null;
          if (!model || typeof model.id !== 'string' || !model.id) return [];
          return [
            {
              id: model.id,
              format: f,
              ...(typeof model.contextWindow === 'number'
                ? { contextWindow: model.contextWindow }
                : {}),
              ...(typeof model.maxOutputTokens === 'number'
                ? { maxOutputTokens: model.maxOutputTokens }
                : {}),
              ...cleanAbilities(m as Record<string, unknown>),
            },
          ];
        }),
      };
    }
    if (Object.keys(kept.formats).length) out[id] = kept;
  }
  return out;
}

/** What a check asked: the address and formats it read the lists of, and with which key (as a hash, never the key). */
function askedAt(
  provider: Provider,
  key: string | null,
): { address: string; formats: string; key: string } {
  return {
    address: provider.address,
    formats: [...provider.formats].sort().join(','),
    key: accountOf(key),
  };
}

/**
 * A model's limits for the harnesses (PROVIDERS.md "Model limits"): each number the user typed, otherwise the
 * provider's; the output limit and the auto-compact point never above the context size, and none at all without a known
 * context size (typed or reported), since Sink sets a harness's limits only for a model whose context size is known
 * (review B re-check, finding 8).
 */
function withinContext(m: ProviderModel, typed: ModelLimits | undefined): ModelLimits {
  if (!(typed?.contextWindow ?? m.contextWindow)) return {};
  const limits = limitsWithinContext({
    contextWindow: typed?.contextWindow ?? m.contextWindow,
    maxOutputTokens: typed?.maxOutputTokens ?? m.maxOutputTokens,
    autoCompactWindow: typed?.autoCompactWindow,
  });
  return {
    ...(limits.contextWindow ? { contextWindow: limits.contextWindow } : {}),
    ...(limits.maxOutputTokens ? { maxOutputTokens: limits.maxOutputTokens } : {}),
    ...(limits.autoCompactWindow ? { autoCompactWindow: limits.autoCompactWindow } : {}),
  };
}

/** Whether a check found the Responses API: true or false once asked, null before. */
function responsesOf(check: ProviderCheck | undefined): boolean | null {
  const answer = check?.answers.find((a) => a.what === RESPONSES_API);
  return answer ? answer.result === 'found' : null;
}

/** The provider's own words when it didn't offer the Responses API (already without its key). */
function responsesAnswerOf(check: ProviderCheck | undefined): string | undefined {
  const answer = check?.answers.find((a) => a.what === RESPONSES_API);
  return answer && answer.result !== 'found' ? answer.detail?.slice(0, 200) : undefined;
}
