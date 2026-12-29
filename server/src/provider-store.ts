// Settings → Providers and Settings → Inference, as saved (PROVIDERS.md; LOCAL-MODELS.md). The providers live in the
// settings, without keys; the keys live in their own file in Sink's private folder (`local-server-keys.json`, by
// provider id), which agents can't read. Moved out of store.ts (going public, step 3).
import crypto from 'node:crypto';
import {
  MAX_LIMIT,
  MAX_LIMITED_MODELS,
  MAX_MODEL_PREFIXES,
  PLAN_USAGE_SERVICES,
  PROVIDER_FORMATS,
  formatsProblem,
  keptService,
  cleanClaudeRoles,
  cleanLimitNumber,
  cleanModelLimits,
  cleanThinkingLevels,
  cleanModelNames,
  copyModelLimits,
  copyModelPrefixes,
  hasSignIn,
  modelPrefixProblem,
  providerAddressProblem,
  NUMBERS_KEY_CHOICES,
  THINKING_LEVELS,
  type ModelLimits,
  type NumbersKeyChoice,
  type Provider,
  type ProviderFormat,
  type ProviderStats,
  type ProviderType,
  type ProviderView,
  type SaveProviderRequest,
} from '@sink/shared';
import { writeFileAtomic } from './fs-utils.js';
import {
  ProviderSettingsError,
  SIGN_IN_PROBLEM,
  isServerAddress,
  keyProblem,
} from './provider-settings.js';

export interface ProviderStoreHost {
  readProviders(): Provider[];
  writeProviders(providers: Provider[]): void;
}

/** Thrown when an address changed and Sink has a key: the screen asks whether to keep it, and sends again. */
export class AskKeepKeyError extends ProviderSettingsError {
  /** `keyVersion` is the key asked about: the answer goes back with it, and counts only for that key. */
  constructor(name: string, keyVersion: string) {
    super(`The address of "${name}" changed. Keep the key Sink has for it?`, 409, 'ask_keep_key', {
      keyVersion,
    });
  }
}

const MAX_MODEL_NAME = 200;
const MAX_MODEL_NAMES = 200;

const sameAddress = (a: string, b: string): boolean =>
  a.trim().replace(/\/+$/, '') === b.trim().replace(/\/+$/, '');

/**
 * The keys file (`local-server-keys.json`): the keys by provider id, as an older Sink reads them, and next to them
 * three entries no provider id can have: the format, the address each key was given for, and each key's version.
 * An older Sink skips them (they are no keys).
 */
const FORMAT = '$format';
const ADDRESSES = '$addresses';
const VERSIONS = '$versions';
/** The keys file's format since keys remember their address and version (review A re-check, finding 11). */
const KEYS_FORMAT = 2;

/** The keys file's entry for a provider's key that is only for its numbers (provider ids are UUIDs, so never this). */
const numbersEntry = (id: string): string => `${id}:numbers`;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

export class ProviderStore {
  private keys: Record<string, string> = {};
  /** Keys replaced or removed since Sink started: kept in memory only, to clean text, never sent anywhere. */
  private readonly retiredKeys = new Set<string>();
  /** The address each key was given for. A key goes out only while its provider still has that address. */
  private keyAddresses: Record<string, string> = {};
  /** A new version for each key saved, so an answer to "Keep the key?" can't apply to a key it never saw. */
  private keyVersions: Record<string, string> = {};

  /**
   * `savedKeys` is the keys file as read. A key without the address it was given for is never used: there is no
   * move for keys saved before keys remembered their address (owner, 2026-12-10: such keys are entered again in
   * Settings → Providers). A newer key for the provider replaces it.
   */
  constructor(
    private readonly host: ProviderStoreHost,
    private readonly keysFile: string,
    savedKeys: Record<string, unknown>,
  ) {
    for (const [id, key] of Object.entries(savedKeys)) {
      if (!id.startsWith('$') && typeof key === 'string' && key) this.keys[id] = key;
    }
    const addresses = isRecord(savedKeys[ADDRESSES]) ? savedKeys[ADDRESSES] : {};
    const versions = isRecord(savedKeys[VERSIONS]) ? savedKeys[VERSIONS] : {};
    for (const id of Object.keys(this.keys)) {
      if (typeof addresses[id] === 'string') this.keyAddresses[id] = addresses[id];
      this.keyVersions[id] = typeof versions[id] === 'string' ? versions[id] : crypto.randomUUID();
    }
  }

  // ------------------------------------------------------------------------
  // Keys (never in the settings, never logged)
  // ------------------------------------------------------------------------

  /**
   * The provider's key, only while the provider still has the address the key was given for. After a save that
   * stopped half way (the address saved, the key's answer not), the key is withheld rather than sent to the new
   * address (review A, finding 11).
   */
  getKey(id: string): string | null {
    return this.keyIn(
      id,
      this.host.readProviders().find((p) => p.id === id),
    );
  }

  /** An entry of the keys file, while `provider` still has the address the key was given for. */
  private keyIn(entry: string, provider: Provider | undefined): string | null {
    const address = this.keyAddresses[entry];
    if (!provider || address === undefined || !sameAddress(address, provider.address)) return null;
    return this.keys[entry] || null;
  }

  /**
   * The key the user chose for numbers at another port of the server's computer (LOCAL-MODELS.md "Numbers key"), or
   * null: none unless chosen.
   */
  getNumbersKey(id: string): string | null {
    const provider = this.host.readProviders().find((p) => p.id === id);
    if (provider?.type !== 'own') return null;
    const choice = provider.stats?.numbersKey;
    if (choice === 'server') return this.getKey(id);
    return choice === 'own' ? this.keyIn(numbersEntry(id), provider) : null;
  }

  /** The version of the key Sink would send, or null when there is none. Not secret: it says nothing about the key. */
  keyVersion(id: string): string | null {
    return this.getKey(id) !== null ? (this.keyVersions[id] ?? null) : null;
  }

  /**
   * Every key on file, and every key replaced or removed since Sink started, so text can be cleaned of them (never
   * shown): a harness started with a key keeps it until it stops, also after the provider is removed (re-check, 18).
   */
  allKeys(): string[] {
    return [...Object.values(this.keys), ...this.retiredKeys];
  }

  /** Writes the keys file; Sink's copy in memory changes only once the file is written (finding 11). */
  private writeKeys(
    keys: Record<string, string>,
    addresses: Record<string, string>,
    versions: Record<string, string>,
  ): void {
    writeFileAtomic(
      this.keysFile,
      `${JSON.stringify(
        { ...keys, [FORMAT]: KEYS_FORMAT, [ADDRESSES]: addresses, [VERSIONS]: versions },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
    const kept = new Set(Object.values(keys));
    for (const old of Object.values(this.keys)) if (!kept.has(old)) this.retiredKeys.add(old);
    this.keys = keys;
    this.keyAddresses = addresses;
    this.keyVersions = versions;
  }

  /** Sets (a string), removes (null or empty) or keeps (undefined) a key; a set key belongs to `address`. */
  private saveKey(id: string, key: string | null | undefined, address: string): void {
    if (key === undefined) return;
    const keys = { ...this.keys };
    const addresses = { ...this.keyAddresses };
    const versions = { ...this.keyVersions };
    if (key && key.trim()) {
      keys[id] = key.trim();
      addresses[id] = address;
      versions[id] = crypto.randomUUID();
    } else {
      delete keys[id];
      delete addresses[id];
      delete versions[id];
    }
    this.writeKeys(keys, addresses, versions);
  }

  /** The key the server names for the LiteLLM it made (LITELLM_API_KEY), at a new Sink's first start. */
  saveFirstKey(id: string, key: string, address: string): void {
    this.saveKey(id, key, address);
  }

  /**
   * The rules for a changed address, the same for Settings → Providers and for Import (through Settings → Inference):
   * a moved address with a key on file needs a
   * yes or no to keeping the key before anything is saved (PROVIDERS.md).
   */
  private checkChange(
    current: Provider,
    nextAddress: string,
    req: { key?: string | null; keepKey?: unknown; keyVersion?: unknown },
  ): boolean {
    const moved = !sameAddress(current.address, nextAddress);
    if (req.keepKey !== undefined && typeof req.keepKey !== 'boolean')
      throw new ProviderSettingsError('Say yes or no to keeping the key.', 400);
    const version = this.keyVersion(current.id);
    // The answer counts only for the key it was given about: a key replaced since then is asked about again
    // (review A re-check, finding 9).
    if (
      moved &&
      version !== null &&
      req.key === undefined &&
      (req.keepKey === undefined || req.keyVersion !== version)
    )
      throw new AskKeepKeyError(current.name, version);
    return moved;
  }

  /**
   * Before the provider is saved: the key's answer. Only a key Sink would send now can be kept (a withheld key is
   * never moved to a new address, review A re-check 2, finding 11), and a kept key gets a new version, so an answer
   * given before this move can't apply to the next one (finding 9).
   */
  private applyKey(
    id: string,
    req: { key?: string | null; keepKey?: unknown },
    moved: boolean,
    address: string,
  ): void {
    if (req.key !== undefined) this.saveKey(id, req.key, address);
    else if (moved && req.keepKey === true && this.getKey(id) !== null)
      this.writeKeys(
        this.keys,
        { ...this.keyAddresses, [id]: address },
        { ...this.keyVersions, [id]: crypto.randomUUID() },
      );
    else if (moved) this.saveKey(id, null, address);
  }

  /** The key only for the numbers, saved with its provider: kept only while its card says so, at the same address. */
  private applyNumbersKey(next: Provider, key: string | null | undefined): void {
    const entry = numbersEntry(next.id);
    if (numbersKeyOf(next) !== 'own') {
      if (this.keys[entry]) this.saveKey(entry, null, next.address);
    } else this.saveKey(entry, key, next.address);
  }

  /**
   * The key file first, then the provider: if the provider can't be saved, the key file goes back as it was, so a
   * failed save leaves neither half changed (review A re-check 2, finding 24).
   */
  private together(keyChange: () => void, providerChange: () => void): void {
    const before = [this.keys, this.keyAddresses, this.keyVersions] as const;
    keyChange();
    try {
      providerChange();
    } catch (err) {
      if (this.keys !== before[0] || this.keyAddresses !== before[1]) this.writeKeys(...before);
      throw err;
    }
  }

  // ------------------------------------------------------------------------
  // Settings → Providers
  // ------------------------------------------------------------------------

  list(): ProviderView[] {
    return this.host.readProviders().map((p) => ({
      ...p,
      formats: [...p.formats],
      ...(p.stats ? { stats: { ...p.stats } } : {}),
      ...(p.statsWhenOff ? { statsWhenOff: { ...p.statsWhenOff } } : {}),
      ...(p.manualModels ? { manualModels: [...p.manualModels] } : {}),
      ...(p.modelPrefixes ? { modelPrefixes: copyModelPrefixes(p.modelPrefixes) } : {}),
      ...(p.modelLimits ? { modelLimits: copyModelLimits(p.modelLimits) } : {}),
      ...(p.claudeRoles ? { claudeRoles: { ...p.claudeRoles } } : {}),
      hasKey: this.getKey(p.id) !== null,
      ...(this.keyVersion(p.id) ? { keyVersion: this.keyVersion(p.id) as string } : {}),
      ...(this.keyIn(numbersEntry(p.id), p)
        ? { numbersKeyVersion: this.keyVersions[numbersEntry(p.id)] }
        : {}),
    }));
  }

  get(id: string): ProviderView {
    const found = this.list().find((p) => p.id === id);
    if (!found)
      throw new ProviderSettingsError('That provider is not in Settings → Providers.', 404);
    return found;
  }

  private checked(req: SaveProviderRequest, current: Provider | null): Provider {
    const providers = this.host.readProviders();
    const name = typeof req.name === 'string' ? req.name.trim() : '';
    if (!name) throw new ProviderSettingsError('Give the provider a name.', 400);
    if (name.length > 80)
      throw new ProviderSettingsError('The name is too long (at most 80 characters).', 400);
    if (providers.some((p) => p.id !== current?.id && p.name.toLowerCase() === name.toLowerCase()))
      throw new ProviderSettingsError(`There is already a provider named "${name}".`, 409);
    const type = req.type;
    if (type !== 'cloud' && type !== 'own')
      throw new ProviderSettingsError('Choose Cloud or Your own server.', 400);
    if (!Array.isArray(req.formats) || req.formats.some((f) => !PROVIDER_FORMATS.includes(f)))
      throw new ProviderSettingsError('Choose the formats the provider speaks.', 400);
    const formats = PROVIDER_FORMATS.filter((f) => req.formats.includes(f));
    if (type === 'cloud' && formats.length === 0)
      throw new ProviderSettingsError('Choose the format of the cloud service.', 400);
    if (type === 'cloud' && formats.includes('ollama'))
      throw new ProviderSettingsError('Ollama is a format for your own server.', 400);
    const together = formatsProblem(formats);
    if (together) throw new ProviderSettingsError(together, 400);
    const address = typeof req.address === 'string' ? req.address.trim().replace(/\/+$/, '') : '';
    const problem = providerAddressProblem(type, address);
    if (problem) throw new ProviderSettingsError(problem, 400);
    if (
      req.key !== undefined &&
      req.key !== null &&
      (typeof req.key !== 'string' || req.key.length > 4096)
    )
      throw new ProviderSettingsError('The key can not be read.', 400);
    if (typeof req.key === 'string' && req.key.trim() && keyProblem(req.key.trim()))
      throw new ProviderSettingsError(keyProblem(req.key.trim()) as string, 400);
    const { numbersApiKey } = req;
    if (numbersApiKey !== undefined && numbersApiKey !== null) {
      if (typeof numbersApiKey !== 'string' || numbersApiKey.length > 4096)
        throw new ProviderSettingsError('The key can not be read.', 400);
      const problem = numbersApiKey.trim() ? keyProblem(numbersApiKey.trim()) : null;
      if (problem) throw new ProviderSettingsError(problem, 400);
      if (req.stats?.numbersKey !== 'own')
        throw new ProviderSettingsError('Set Numbers key to Its own key first.', 400);
    }
    if (req.keepKey !== undefined && typeof req.keepKey !== 'boolean')
      throw new ProviderSettingsError('Say yes or no to keeping the key.', 400);
    if (req.localModels !== undefined && typeof req.localModels !== 'boolean')
      throw new ProviderSettingsError('Not a valid setting: localModels', 400);
    if (req.manualModels !== undefined && !Array.isArray(req.manualModels))
      throw new ProviderSettingsError('Not a valid setting: manualModels', 400);
    // Review A, finding 18: a name that can't be kept is refused with the reason, never dropped without a word.
    if (req.manualModels?.some((n) => typeof n !== 'string' || n.trim().length > MAX_MODEL_NAME))
      throw new ProviderSettingsError(`A model name is at most ${MAX_MODEL_NAME} characters.`, 400);
    if (
      req.manualModels &&
      new Set(req.manualModels.map((n) => String(n).trim()).filter(Boolean)).size > MAX_MODEL_NAMES
    )
      throw new ProviderSettingsError(`At most ${MAX_MODEL_NAMES} model names can be added.`, 400);

    let stats: ProviderStats | undefined = current?.stats;
    if (req.stats === null) stats = undefined;
    else if (req.stats !== undefined) {
      if (type !== 'own')
        throw new ProviderSettingsError('Server Stats is for your own servers.', 400);
      if (!req.stats || typeof req.stats !== 'object' || Array.isArray(req.stats))
        throw new ProviderSettingsError('Not a valid setting: stats', 400);
      for (const field of ['numbersAddress', 'dashboardAddress'] as const) {
        const value: unknown = req.stats[field];
        if (value !== undefined && value !== null && typeof value !== 'string')
          throw new ProviderSettingsError(`Not a valid setting: ${field}`, 400);
      }
      const numbersAddress = req.stats.numbersAddress?.trim() ?? '';
      const dashboardAddress = req.stats.dashboardAddress?.trim() ?? '';
      if (hasSignIn(numbersAddress) || hasSignIn(dashboardAddress))
        throw new ProviderSettingsError(SIGN_IN_PROBLEM, 400);
      if (numbersAddress && !isServerAddress(numbersAddress))
        throw new ProviderSettingsError(
          'Enter the numbers address as http://machine:port/path.',
          400,
        );
      if (dashboardAddress && !isServerAddress(dashboardAddress))
        throw new ProviderSettingsError('Enter the dashboard address as http://machine:port.', 400);
      const { numbersKey } = req.stats;
      if (numbersKey !== undefined && !NUMBERS_KEY_CHOICES.includes(numbersKey))
        throw new ProviderSettingsError('Not a valid setting: numbersKey', 400);
      stats = {
        ...(numbersAddress ? { numbersAddress } : {}),
        ...(dashboardAddress ? { dashboardAddress } : {}),
        ...(numbersKey ? { numbersKey } : {}),
      };
    }
    // Turned Off: the typed addresses stay for when it is turned On again.
    const last = type === 'own' ? (current?.stats ?? current?.statsWhenOff) : undefined;
    const statsWhenOff = last && Object.keys(last).length ? { ...last } : undefined;
    // The service a ready-made was added as: chosen when the provider is added, never by an edit, and gone once the
    // address is no longer the service's own (CHAT.md "Usage").
    if (req.service !== undefined && (current || !PLAN_USAGE_SERVICES.includes(req.service)))
      throw new ProviderSettingsError('Not a valid setting: service', 400);
    const service = keptService(current ? current.service : req.service, type, address);
    if (!current && req.service && !service)
      throw new ProviderSettingsError(
        'That service has its own address and format: add it from its ready-made entry.',
        400,
      );
    const modelPrefixes = checkedModelPrefixes(req.modelPrefixes, type, current);
    const manualModels =
      req.manualModels !== undefined
        ? cleanModelNames(req.manualModels)
        : (current?.manualModels ?? []);

    return {
      id: current?.id ?? crypto.randomUUID(),
      name,
      type,
      formats,
      address,
      localModels: typeof req.localModels === 'boolean' ? req.localModels : type === 'own',
      ...(stats ? { stats } : statsWhenOff ? { statsWhenOff } : {}),
      ...(manualModels.length ? { manualModels } : {}),
      ...(modelPrefixes ? { modelPrefixes } : {}),
      // Typed limits and Claude Code's roles are changed in Settings → Models, never by an edit of the provider.
      ...(current?.modelLimits ? { modelLimits: copyModelLimits(current.modelLimits) } : {}),
      ...(current?.claudeRoles ? { claudeRoles: { ...current.claudeRoles } } : {}),
      ...(service ? { service } : {}),
    };
  }

  add(req: SaveProviderRequest): ProviderView {
    const provider = this.checked(req, null);
    this.together(
      () => {
        this.saveKey(provider.id, req.key ? req.key : undefined, provider.address);
        this.applyNumbersKey(provider, req.numbersApiKey || undefined);
      },
      () => this.host.writeProviders([...this.host.readProviders(), provider]),
    );
    return this.get(provider.id);
  }

  /**
   * Changes a provider. A moved address with a key on file needs an answer to keeping the key (`checkChange`).
   */
  update(id: string, req: SaveProviderRequest): ProviderView {
    const current = this.host.readProviders().find((p) => p.id === id);
    if (!current)
      throw new ProviderSettingsError('That provider is not in Settings → Providers.', 404);
    const checked = this.checked(req, current);
    const moved = this.checkChange(current, checked.address, req);
    // The Numbers key was chosen for the old address: at a new one it is chosen again.
    const next = moved ? withNumbersKey(checked, undefined) : checked;
    this.together(
      () => {
        this.applyKey(id, req, moved, next.address);
        this.applyNumbersKey(next, req.numbersApiKey);
      },
      () =>
        this.host.writeProviders(this.host.readProviders().map((p) => (p.id === id ? next : p))),
    );
    return this.get(id);
  }

  /**
   * Settings → Models (PROVIDERS.md "Model limits", "What a model can do"): changes one model's own settings. A field
   * set to null goes back to what the provider reports; `null` for the whole patch is **Reset**. An output limit or
   * an auto-compact point above the context size is kept as typed and used within the context size.
   */
  setModelLimits(id: string, model: unknown, patch: unknown): ProviderView {
    const current = this.host.readProviders().find((p) => p.id === id);
    if (!current)
      throw new ProviderSettingsError('That provider is not in Settings → Providers.', 404);
    const name = typeof model === 'string' ? model.trim() : '';
    if (!name || name.length > MAX_MODEL_NAME)
      throw new ProviderSettingsError('Say which model the numbers are for.', 400);
    if (patch !== null && (typeof patch !== 'object' || Array.isArray(patch)))
      throw new ProviderSettingsError('The numbers can not be read.', 400);
    const limits: ModelLimits = { ...(current.modelLimits?.[name] ?? {}) };
    if (patch) {
      for (const [field, value] of Object.entries(patch as Record<string, unknown>)) {
        // What the model can do (local-model recovery, plan PR 2): true or false, or null for unknown again.
        if (field === 'thinks' || field === 'seesImages') {
          if (value === null) delete limits[field];
          else if (typeof value === 'boolean') limits[field] = value;
          else throw new ProviderSettingsError(`${field} is on, off or not set.`, 400);
          continue;
        }
        if (field === 'thinkingLevels') {
          if (value === null) {
            delete limits.thinkingLevels;
            continue;
          }
          const levels = Array.isArray(value) ? cleanThinkingLevels(value) : undefined;
          if (!Array.isArray(value) || (levels?.length ?? 0) !== new Set(value).size)
            throw new ProviderSettingsError(
              `Thinking levels are some of ${THINKING_LEVELS.map((l) => l.label).join(', ')}.`,
              400,
            );
          if (levels) limits.thinkingLevels = levels;
          else delete limits.thinkingLevels;
          continue;
        }
        if (
          field !== 'contextWindow' &&
          field !== 'maxOutputTokens' &&
          field !== 'autoCompactWindow'
        )
          throw new ProviderSettingsError(`Not a valid setting: ${field}`, 400);
        if (value === null) {
          delete limits[field];
          continue;
        }
        const n = cleanLimitNumber(value);
        if (n === undefined || n !== value)
          throw new ProviderSettingsError(
            `Enter a whole number of tokens from 1 to ${MAX_LIMIT.toLocaleString('en-US')}.`,
            400,
          );
        limits[field] = n;
      }
    }
    const all = { ...(current.modelLimits ?? {}) };
    if (patch && Object.keys(limits).length) all[name] = limits;
    else delete all[name];
    if (Object.keys(all).length > MAX_LIMITED_MODELS)
      throw new ProviderSettingsError(
        `At most ${MAX_LIMITED_MODELS} models of one provider can have their own numbers.`,
        400,
      );
    const { modelLimits: _old, ...rest } = current;
    const next: Provider = Object.keys(all).length ? { ...rest, modelLimits: all } : rest;
    this.host.writeProviders(this.host.readProviders().map((p) => (p.id === id ? next : p)));
    return this.get(id);
  }

  /**
   * Import settings (SETTINGS.md "Export and import"; review A re-check, finding 23): checks every imported provider
   * against what is saved now, before anything is saved, and returns the change that saves them all at once. A
   * provider changed or removed since the file was opened, a missing answer to "Keep the key?", or a provider that
   * can't be saved throws, and nothing is saved.
   */
  prepareImport(items: unknown): () => void {
    if (items === undefined) return () => undefined;
    if (!Array.isArray(items) || items.length > 200)
      throw new ProviderSettingsError('The providers in the file can not be read.', 400);
    const saved = this.host.readProviders();
    let list = [...saved];
    let keys = { ...this.keys };
    let addresses = { ...this.keyAddresses };
    let versions = { ...this.keyVersions };
    const names = new Set<string>();
    for (const raw of items as unknown[]) {
      const item = (raw && typeof raw === 'object' ? raw : {}) as {
        provider?: Partial<Provider> & { key?: unknown };
        replacesId?: unknown;
        keepKey?: unknown;
        seen?: { address?: unknown; keyVersion?: unknown };
      };
      const file = item.provider;
      if (!file || typeof file !== 'object' || file.key !== undefined)
        throw new ProviderSettingsError('The providers in the file can not be read.', 400);
      const name = typeof file.name === 'string' ? file.name.trim().toLowerCase() : '';
      if (names.has(name))
        throw new ProviderSettingsError(`The file has "${file.name}" twice.`, 400);
      names.add(name);
      const current =
        item.replacesId === undefined
          ? null
          : (saved.find((p) => p.id === item.replacesId) ?? null);
      if (item.replacesId !== undefined && !current)
        throw new ProviderSettingsError(
          'A provider was removed while this window was open. Nothing was imported: open the file again.',
          409,
        );
      if (
        current &&
        (current.address !== item.seen?.address ||
          (this.keyVersion(current.id) ?? undefined) !== (item.seen?.keyVersion ?? undefined))
      )
        throw new ProviderSettingsError(
          `${current.name} or its key changed while this window was open. Nothing was imported: open the file again.`,
          409,
        );
      const req: SaveProviderRequest = {
        name: file.name as string,
        type: file.type as ProviderType,
        formats: file.formats as ProviderFormat[],
        address: file.address as string,
        localModels: file.localModels,
        stats: file.stats ?? null,
        manualModels: file.manualModels ?? [],
        modelPrefixes: file.modelPrefixes ?? {},
        // A new provider from the file keeps the service it was added as, while its address is still the service's.
        ...(!current && keptService(file.service, file.type as ProviderType, String(file.address))
          ? { service: file.service }
          : {}),
        ...(typeof item.keepKey === 'boolean' ? { keepKey: item.keepKey } : {}),
        ...(typeof item.seen?.keyVersion === 'string' ? { keyVersion: item.seen.keyVersion } : {}),
      };
      const checked = this.checked(req, current);
      // The file's own numbers and roles replace the saved ones (the same name replaces the entry).
      const { modelLimits: _l, claudeRoles: _r, ...base } = checked;
      const limits = cleanModelLimits(file.modelLimits);
      const roles = checked.formats.includes('anthropic')
        ? cleanClaudeRoles(file.claudeRoles)
        : undefined;
      const fromFile: Provider = {
        ...base,
        ...(!base.stats && file.statsWhenOff ? { statsWhenOff: { ...file.statsWhenOff } } : {}),
        ...(limits ? { modelLimits: limits } : {}),
        ...(roles ? { claudeRoles: roles } : {}),
      };
      if (!current) {
        list = [...list, withNumbersKey(fromFile, undefined)];
        continue;
      }
      const moved = this.checkChange(current, fromFile.address, req);
      // Where a key goes is never the file's to say: the choice made here stays while both addresses are the same.
      const numbersAt = (p: Provider) => (p.stats ?? p.statsWhenOff)?.numbersAddress;
      const next = withNumbersKey(
        fromFile,
        !moved && numbersAt(current) === numbersAt(fromFile) ? numbersKeyOf(current) : undefined,
      );
      if (numbersKeyOf(next) !== 'own' && keys[numbersEntry(next.id)]) {
        keys = without(keys, numbersEntry(next.id));
        addresses = without(addresses, numbersEntry(next.id));
        versions = without(versions, numbersEntry(next.id));
      }
      if (moved) {
        if (item.keepKey === true && keys[current.id]) {
          addresses = { ...addresses, [current.id]: next.address };
          versions = { ...versions, [current.id]: crypto.randomUUID() };
        } else {
          keys = without(keys, current.id);
          addresses = without(addresses, current.id);
          versions = without(versions, current.id);
        }
      }
      list = list.map((p) => (p.id === current.id ? next : p));
    }
    const keysChanged =
      keys !== this.keys || addresses !== this.keyAddresses || versions !== this.keyVersions;
    return () =>
      this.together(
        () => {
          if (keysChanged) this.writeKeys(keys, addresses, versions);
        },
        () => this.host.writeProviders(list),
      );
  }

  remove(id: string): void {
    this.get(id);
    this.host.writeProviders(this.host.readProviders().filter((p) => p.id !== id));
    this.saveKey(id, null, '');
    if (this.keys[numbersEntry(id)]) this.saveKey(numbersEntry(id), null, '');
  }

  move(id: string, toIndex: number): ProviderView[] {
    const list = this.host.readProviders();
    const from = list.findIndex((p) => p.id === id);
    if (from < 0)
      throw new ProviderSettingsError('That provider is not in Settings → Providers.', 404);
    const [item] = list.splice(from, 1);
    list.splice(Math.max(0, Math.min(list.length, Math.floor(toIndex))), 0, item);
    this.host.writeProviders(list);
    return this.list();
  }
}

/**
 * The **Only models starting with** filters of a save (PROVIDERS.md "Your own server"): left out keeps the saved ones,
 * a format with an empty list has none. A beginning that can't be kept is refused with the reason, never dropped.
 */
/** The Numbers key chosen on a provider's card, also while its Server Stats is Off. */
const numbersKeyOf = (p: Provider): NumbersKeyChoice | undefined =>
  (p.stats ?? p.statsWhenOff)?.numbersKey;

/** A provider with another Numbers key choice (undefined: none). */
function withNumbersKey(p: Provider, numbersKey: NumbersKeyChoice | undefined): Provider {
  const set = (stats: ProviderStats): ProviderStats => {
    const { numbersKey: _old, ...rest } = stats;
    return { ...rest, ...(numbersKey ? { numbersKey } : {}) };
  };
  return {
    ...p,
    ...(p.stats ? { stats: set(p.stats) } : {}),
    ...(p.statsWhenOff ? { statsWhenOff: set(p.statsWhenOff) } : {}),
  };
}

/** A copy of a record without one entry. */
function without<T>(record: Record<string, T>, id: string): Record<string, T> {
  const { [id]: _gone, ...rest } = record;
  return rest;
}

function checkedModelPrefixes(
  raw: unknown,
  type: ProviderType,
  current: Provider | null,
): Provider['modelPrefixes'] {
  if (raw === undefined) return type === 'own' ? current?.modelPrefixes : undefined;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    throw new ProviderSettingsError('Not a valid setting: modelPrefixes', 400);
  const out: NonNullable<Provider['modelPrefixes']> = {};
  for (const [format, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!PROVIDER_FORMATS.includes(format as ProviderFormat) || !Array.isArray(list))
      throw new ProviderSettingsError('Not a valid setting: modelPrefixes', 400);
    const kept: string[] = [];
    for (const v of list) {
      if (typeof v !== 'string')
        throw new ProviderSettingsError('Not a valid setting: modelPrefixes', 400);
      const prefix = v.trim();
      const problem = modelPrefixProblem(prefix);
      if (problem) throw new ProviderSettingsError(problem, 400);
      if (prefix && !kept.includes(prefix)) kept.push(prefix);
    }
    if (kept.length > MAX_MODEL_PREFIXES)
      throw new ProviderSettingsError(
        `At most ${MAX_MODEL_PREFIXES} beginnings for one format.`,
        400,
      );
    if (kept.length) out[format as ProviderFormat] = kept;
  }
  if (!Object.keys(out).length) return undefined;
  if (type !== 'own')
    throw new ProviderSettingsError('Only models starting with is for your own servers.', 400);
  return copyModelPrefixes(out);
}
