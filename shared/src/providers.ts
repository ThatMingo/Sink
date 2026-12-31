// Providers: where harnesses get their models (docs/NEW DOCS/PROVIDERS.md), and the own servers Server Stats reads
// (LOCAL-MODELS.md).
import type { ClaudeModelRole } from './settings.js';
import type { ModelAbilities, ModelLimits, ThinkingLevel } from './types.js';

export type ProviderType = 'cloud' | 'own';
export type ProviderFormat = 'openai' | 'anthropic' | 'google' | 'ollama';

export const PROVIDER_FORMATS: readonly ProviderFormat[] = [
  'openai',
  'anthropic',
  'google',
  'ollama',
];

/** The formats harnesses talk to a model in (PROVIDERS.md "Formats"); Ollama's is only for Sink's own reading. */
export type HarnessFormat = Exclude<ProviderFormat, 'ollama'>;
export const HARNESS_FORMATS: readonly HarnessFormat[] = ['openai', 'anthropic', 'google'];
export function isHarnessFormat(f: ProviderFormat): f is HarnessFormat {
  return f !== 'ollama';
}

/**
 * Whether formats can go together on one provider (PROVIDERS.md "Formats"). The Google format (the Gemini API) starts
 * its paths at a version (`…/v1beta`) that no other format shares, so a provider with it speaks it alone; a server that
 * speaks another format too is added once more for it, the way dsh asks for one provider per protocol.
 */
export function formatsProblem(formats: readonly ProviderFormat[]): string | null {
  return formats.includes('google') && formats.length > 1
    ? 'The Google format has its own address: add the server once more for its other formats.'
    : null;
}

/**
 * Server Stats on for an own server (LOCAL-MODELS.md "Local model servers"): where its numbers are, when not at the
 * standard `/metrics`, and its own dashboard, for Open dashboard.
 */
export interface ProviderStats {
  numbersAddress?: string;
  dashboardAddress?: string;
  /** Which key goes to numbers at another port of the server's computer; left out: none. */
  numbersKey?: NumbersKeyChoice;
}

/**
 * The key for numbers that aren't at the server's own port (LOCAL-MODELS.md "Numbers key"): the server's own key too,
 * or one kept only for the numbers.
 */
export type NumbersKeyChoice = 'server' | 'own';
export const NUMBERS_KEY_CHOICES: readonly NumbersKeyChoice[] = ['server', 'own'];

/** A provider, as the settings hold it: never with its key (that is kept on the server alone). */
export interface Provider {
  /** Lasting: renaming or editing a provider keeps it. */
  id: string;
  name: string;
  type: ProviderType;
  /** No format ticked: the provider offers no models to harnesses (for example a server only for Server Stats). */
  formats: ProviderFormat[];
  address: string;
  /** PROVIDERS.md "Model limits": harness settings that only fit local models. */
  localModels: boolean;
  /** A local model server for Server Stats. */
  stats?: ProviderStats;
  /** The two addresses typed for Server Stats while it is Off, so turning it On again brings them back. */
  statsWhenOff?: ProviderStats;
  /** Models added by name, for a model the provider's list doesn't show (PROVIDERS.md "Models"). */
  manualModels?: string[];
  /**
   * Own servers: the format's **Only models starting with** filter (PROVIDERS.md "Your own server"). A listed model
   * of a format with a filter is offered only when its name starts with one of the beginnings. Models added by name
   * are always offered.
   */
  modelPrefixes?: Partial<Record<ProviderFormat, string[]>>;
  /**
   * PROVIDERS.md "Model limits": the numbers the user typed in Settings → Models for this provider's models, by the
   * model's name. They win over what the provider reports.
   */
  modelLimits?: Record<string, ModelLimits>;
  /**
   * Claude Code's model roles for a chat on this provider's models (PROVIDERS.md "Harnesses and providers"): each a
   * model name of this provider. A role not chosen uses the chat's own model.
   */
  claudeRoles?: Partial<Record<ClaudeModelRole, string>>;
  /**
   * The ready-made cloud service it was added as, when that service can say how much of its plan is left (CHAT.md
   * "Usage"). A record of the owner's choice, never worked out from the address; it goes when the address moves off
   * the service's own.
   */
  service?: PlanUsageService;
}

/**
 * The address without trailing slashes and without a final `/v1` in its path. Only the path is touched, never the
 * computer's name: `http://v1` stays `http://v1` (review A re-check, finding 22).
 */
export function withoutV1(address: string): string {
  const a = address.trim();
  // The computer, the path, and whatever follows the path (a query or a fragment), which stays as it is (review A
  // re-check 2, finding 22).
  const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)(.*)$/i.exec(a);
  if (!m) return a.replace(/\/+$/, '');
  const path = m[2].replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/+$/, '');
  return m[1] + path + m[3];
}

/**
 * Where Server Stats reads an own server's numbers (LOCAL-MODELS.md "Local model servers"): the numbers address the user
 * typed, or the standard Prometheus address, `/metrics` after the server's address (without a final `/v1`).
 */
export function numbersAddressOf(p: Pick<Provider, 'address' | 'stats'>): string {
  return p.stats?.numbersAddress?.trim() || `${withoutV1(p.address)}/metrics`;
}

/** The own servers with Server Stats on, in their Settings → Providers order (Auto shows the first one running). */
export function statsServers<P extends Pick<Provider, 'type' | 'stats'>>(
  providers: readonly P[],
): P[] {
  return providers.filter((p) => p.type === 'own' && p.stats);
}

/** Where Server Stats reads the models a server has loaded: Ollama's standard `/api/ps`. */
export function loadedModelsAddressOf(p: Pick<Provider, 'address'>): string {
  return `${withoutV1(p.address)}/api/ps`;
}

/** True when an address holds a user name or password (http://user:pass@host). */
export function hasSignIn(address: string): boolean {
  try {
    const u = new URL(address.trim());
    return Boolean(u.username || u.password);
  } catch {
    return false;
  }
}

/** The address without a user name or password in it: sign-in belongs in the key field, never in settings. */
export function withoutSignIn(address: string): string {
  if (!hasSignIn(address)) return address;
  const u = new URL(address.trim());
  u.username = '';
  u.password = '';
  // URL adds a slash after a bare computer and port; keep the address as it was typed.
  return /^[a-z]+:\/\/[^/]*$/i.test(address.trim())
    ? u.toString().replace(/\/$/, '')
    : u.toString();
}

/**
 * True when saved settings (as read from the file) hold an address with a user name or password: in the providers or
 * the LiteLLM address.
 */
export function savedSettingsHaveSignIn(saved: unknown): boolean {
  if (!saved || typeof saved !== 'object') return false;
  const s = saved as { providers?: unknown; litellm?: unknown };
  const addresses: unknown[] = [];
  const add = (item: unknown, ...fields: string[]) => {
    if (!item || typeof item !== 'object') return;
    for (const f of fields) addresses.push((item as Record<string, unknown>)[f]);
  };
  for (const p of Array.isArray(s.providers) ? s.providers : []) {
    add(p, 'address');
    for (const stats of ['stats', 'statsWhenOff'])
      add((p as Record<string, unknown> | null)?.[stats], 'numbersAddress', 'dashboardAddress');
  }
  add(s.litellm, 'baseUrl');
  return addresses.some((a) => typeof a === 'string' && hasSignIn(a));
}

/** Server Stats' addresses and key choice as saved, without a user name or password in them. */
function cleanStats(raw: object): ProviderStats {
  const { numbersAddress, dashboardAddress, numbersKey } = raw as Record<string, unknown>;
  return {
    ...(typeof numbersAddress === 'string' && numbersAddress
      ? { numbersAddress: withoutSignIn(numbersAddress) }
      : {}),
    ...(typeof dashboardAddress === 'string' && dashboardAddress
      ? { dashboardAddress: withoutSignIn(dashboardAddress) }
      : {}),
    ...(NUMBERS_KEY_CHOICES.includes(numbersKey as NumbersKeyChoice)
      ? { numbersKey: numbersKey as NumbersKeyChoice }
      : {}),
  };
}

const trimAddress = (a: string): string => withoutSignIn(a.trim()).replace(/\/+$/, '');

/**
 * The first providers of a new Sink: LiteLLM, when the server names its address (LITELLM_BASE_URL). From then on it is
 * a provider like any other, changed and removed in Settings → Providers; the server's address isn't read again.
 */
export function firstProviders(serverLiteLLMAddress: string, newId: () => string): Provider[] {
  const address = trimAddress(serverLiteLLMAddress);
  if (!address) return [];
  return [
    {
      id: newId(),
      name: 'LiteLLM',
      type: 'own',
      formats: ['openai', 'anthropic'],
      address,
      localModels: true,
    },
  ];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Keeps only providers Sink can read; null when the saved settings have no provider list yet (a new Sink). */
export function cleanProviders(raw: unknown): Provider[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Provider[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (!isObj(item)) continue;
    const { id, name, type, address } = item;
    if (typeof id !== 'string' || !id || ids.has(id)) continue;
    if (typeof name !== 'string' || !name.trim()) continue;
    if (type !== 'cloud' && type !== 'own') continue;
    if (typeof address !== 'string' || !address.trim()) continue;
    const formats = Array.isArray(item.formats)
      ? PROVIDER_FORMATS.filter((f) => (item.formats as unknown[]).includes(f))
      : [];
    const provider: Provider = {
      id,
      name: name.trim(),
      type,
      formats,
      address: trimAddress(address),
      localModels: typeof item.localModels === 'boolean' ? item.localModels : type === 'own',
    };
    const stats = item.stats;
    // Server Stats On: any saved stats (a server type saved before step 12 is left out).
    if (isObj(stats) && type === 'own') provider.stats = cleanStats(stats);
    else if (isObj(item.statsWhenOff) && type === 'own') {
      const kept = cleanStats(item.statsWhenOff);
      if (Object.keys(kept).length) provider.statsWhenOff = kept;
    }
    if (Array.isArray(item.manualModels)) {
      const names = cleanModelNames(item.manualModels);
      if (names.length) provider.manualModels = names;
    }
    const prefixes = type === 'own' ? cleanModelPrefixes(item.modelPrefixes) : undefined;
    if (prefixes) provider.modelPrefixes = prefixes;
    const limits = cleanModelLimits(item.modelLimits);
    if (limits) provider.modelLimits = limits;
    const roles = cleanClaudeRoles(item.claudeRoles);
    if (roles) provider.claudeRoles = roles;
    const service = keptService(item.service, type, provider.address);
    if (service) provider.service = service;
    ids.add(id);
    out.push(provider);
  }
  return out;
}

export const cloneProviders = (providers: readonly Provider[]): Provider[] =>
  providers.map((p) => ({
    ...p,
    formats: [...p.formats],
    ...(p.stats ? { stats: { ...p.stats } } : {}),
    ...(p.statsWhenOff ? { statsWhenOff: { ...p.statsWhenOff } } : {}),
    ...(p.manualModels ? { manualModels: [...p.manualModels] } : {}),
    ...(p.modelPrefixes ? { modelPrefixes: copyModelPrefixes(p.modelPrefixes) } : {}),
    ...(p.modelLimits ? { modelLimits: copyModelLimits(p.modelLimits) } : {}),
    ...(p.claudeRoles ? { claudeRoles: { ...p.claudeRoles } } : {}),
  }));

/** A copy of a provider's typed model limits. */
export function copyModelLimits(
  limits: NonNullable<Provider['modelLimits']>,
): NonNullable<Provider['modelLimits']> {
  const out: NonNullable<Provider['modelLimits']> = {};
  for (const [name, l] of Object.entries(limits))
    out[name] = { ...l, ...(l.thinkingLevels ? { thinkingLevels: [...l.thinkingLevels] } : {}) };
  return out;
}

/** The thinking levels Settings → Models offers, in order, with their names (local-model recovery, plan PR 2). */
export const THINKING_LEVELS: ReadonlyArray<{ id: ThinkingLevel; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'XHigh' },
  { id: 'max', label: 'Max' },
];

/** Ticked thinking levels, read leniently: known levels only, each once, in THINKING_LEVELS order; none is undefined. */
export function cleanThinkingLevels(raw: unknown): ThinkingLevel[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const levels = THINKING_LEVELS.map((l) => l.id).filter((id) => raw.includes(id));
  return levels.length ? levels : undefined;
}

const LIMIT_FIELDS = ['contextWindow', 'maxOutputTokens', 'autoCompactWindow'] as const;
export const CLAUDE_ROLE_NAMES = ['opus', 'sonnet', 'haiku', 'subagent'] as const;

/** A limit the user typed: a whole number of tokens from 1 to 100 million, or nothing. */
export function cleanLimitNumber(v: unknown): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  const n = Math.round(v);
  return n > 0 && n <= MAX_LIMIT ? n : undefined;
}

/**
 * A model's own settings, read leniently: whole positive numbers, true or false for Thinks and Sees images, known
 * thinking levels; nothing kept is undefined.
 */
export function cleanLimits(raw: unknown): ModelLimits | undefined {
  if (!isObj(raw)) return undefined;
  const out: ModelLimits = {};
  for (const f of LIMIT_FIELDS) {
    const n = cleanLimitNumber(raw[f]);
    if (n !== undefined) out[f] = n;
  }
  if (typeof raw.thinks === 'boolean') out.thinks = raw.thinks;
  const levels = cleanThinkingLevels(raw.thinkingLevels);
  if (levels) out.thinkingLevels = levels;
  if (typeof raw.seesImages === 'boolean') out.seesImages = raw.seesImages;
  return Object.keys(out).length ? out : undefined;
}

/** A provider's typed limits by model name, read leniently (at most 500 models, names as for Add model by name). */
export function cleanModelLimits(raw: unknown): Provider['modelLimits'] {
  if (!isObj(raw)) return undefined;
  const out: NonNullable<Provider['modelLimits']> = {};
  for (const [rawName, entry] of Object.entries(raw)) {
    const name = rawName.trim();
    if (!name || name.length > 200) continue;
    const limits = cleanLimits(entry);
    if (limits) out[name] = limits;
    if (Object.keys(out).length >= MAX_LIMITED_MODELS) break;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Claude Code's roles for a provider, read leniently: each a model name. */
export function cleanClaudeRoles(raw: unknown): Provider['claudeRoles'] {
  if (!isObj(raw)) return undefined;
  const out: NonNullable<Provider['claudeRoles']> = {};
  for (const role of CLAUDE_ROLE_NAMES) {
    const v = raw[role];
    if (typeof v === 'string' && v.trim() && v.trim().length <= 200) out[role] = v.trim();
  }
  return Object.keys(out).length ? out : undefined;
}

/** A copy of the **Only models starting with** filters. */
export function copyModelPrefixes(
  prefixes: NonNullable<Provider['modelPrefixes']>,
): NonNullable<Provider['modelPrefixes']> {
  const out: NonNullable<Provider['modelPrefixes']> = {};
  for (const f of PROVIDER_FORMATS) {
    const list = prefixes[f];
    if (list?.length) out[f] = [...list];
  }
  return out;
}

/** Why one beginning of an **Only models starting with** filter can't be kept, or null. */
export function modelPrefixProblem(prefix: string): string | null {
  if (prefix.length > MAX_MODEL_PREFIX_LENGTH)
    return `A beginning is at most ${MAX_MODEL_PREFIX_LENGTH} characters.`;
  // eslint-disable-next-line no-control-regex -- control characters are what this refuses
  if (/[\u0000-\u001f\u007f]/.test(prefix))
    return 'A beginning can only hold printable characters.';
  return null;
}

/**
 * Saved **Only models starting with** filters, read leniently: each beginning trimmed, without doubles; a beginning
 * that can't be kept, a format Sink doesn't know or too many beginnings are left out. Undefined when none is left.
 */
export function cleanModelPrefixes(raw: unknown): Provider['modelPrefixes'] {
  if (!isObj(raw)) return undefined;
  const out: NonNullable<Provider['modelPrefixes']> = {};
  for (const f of PROVIDER_FORMATS) {
    const list = raw[f];
    if (!Array.isArray(list)) continue;
    const kept: string[] = [];
    for (const v of list) {
      if (typeof v !== 'string') continue;
      const prefix = v.trim();
      if (!prefix || modelPrefixProblem(prefix) || kept.includes(prefix)) continue;
      kept.push(prefix);
      if (kept.length >= MAX_MODEL_PREFIXES) break;
    }
    if (kept.length) out[f] = kept;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Model names added by hand: trimmed, no doubles, at most 200, each at most 200 characters. */
export function cleanModelNames(raw: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const name = v.trim();
    if (!name || name.length > 200 || out.includes(name)) continue;
    out.push(name);
    if (out.length >= 200) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Settings → Providers: what the screen gets and sends (going public, step 3)
// ---------------------------------------------------------------------------------------------------------------

/** A provider as Settings → Providers shows it: never with its key. */
export interface ProviderView extends Provider {
  /** Whether Sink keeps a key for it. */
  hasKey: boolean;
  /** Changes each time the key is replaced; sent back with an answer to "Keep the key?". Says nothing about the key. */
  keyVersion?: string;
  /** Only while Sink keeps a key of its own for the numbers (`numbersKey: 'own'`); changes with each new one. */
  numbersKeyVersion?: string;
}

/**
 * A ready-made cloud service that says how much of its plan is left, at an address of its own (CHAT.md "Usage"; the
 * owner's OK for code for one service, 2026-12-20). Its reader is in the server (`provider-plan-usage.ts`).
 */
export type PlanUsageService = 'opencode-go';
export const PLAN_USAGE_SERVICES: readonly PlanUsageService[] = ['opencode-go'];

/** A ready-made cloud service (PROVIDERS.md "Cloud"). Sign-in is added per service once it has been checked. */
export interface CloudPreset {
  id: string;
  name: string;
  address: string;
  format: HarnessFormat;
  /** The service says how much of its plan is left: the provider keeps it (`Provider.service`). */
  service?: PlanUsageService;
}

export const CLOUD_PRESETS: readonly CloudPreset[] = [
  { id: 'anthropic', name: 'Anthropic', address: 'https://api.anthropic.com', format: 'anthropic' },
  { id: 'openai', name: 'OpenAI', address: 'https://api.openai.com/v1', format: 'openai' },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    address: 'https://openrouter.ai/api/v1',
    format: 'openai',
  },
  {
    id: 'google',
    name: 'Google',
    address: 'https://generativelanguage.googleapis.com/v1beta',
    format: 'google',
  },
  {
    id: 'opencode-go',
    name: 'OpenCode Go',
    address: 'https://opencode.ai/inference/go/v1',
    format: 'openai',
    service: 'opencode-go',
  },
];

/**
 * The plan-usage service a cloud provider keeps: only one it was added as, and only while its address is still that
 * service's own (the key would go nowhere else anyway; this keeps the Usage Panel from asking a moved provider).
 */
export function keptService(
  service: unknown,
  type: ProviderType,
  address: string,
): PlanUsageService | undefined {
  if (type !== 'cloud' || typeof service !== 'string') return undefined;
  const preset = CLOUD_PRESETS.find((p) => p.service === service);
  return preset?.service && trimAddress(preset.address) === trimAddress(address)
    ? preset.service
    : undefined;
}

export interface SaveProviderRequest {
  name: string;
  type: ProviderType;
  formats: ProviderFormat[];
  address: string;
  /** A new key; null removes it; left out keeps the one Sink has. */
  key?: string | null;
  /** After an address change: keep the key Sink has (PROVIDERS.md "Keys and sign-ins"). Asked when left out. */
  keepKey?: boolean;
  /** The version of the key the answer to "Keep the key?" was about; a key replaced since is asked about again. */
  keyVersion?: string;
  localModels?: boolean;
  stats?: ProviderStats | null;
  /** A new key only for the numbers (`stats.numbersKey: 'own'`); null removes it; left out keeps it. */
  numbersApiKey?: string | null;
  manualModels?: string[];
  /**
   * Add only: the ready-made service chosen (`CloudPreset.service`). Kept while the address stays the service's own;
   * an edit can't set it.
   */
  service?: PlanUsageService;
  /** Own servers only. Left out keeps the filters; a format with an empty list has none. */
  modelPrefixes?: Partial<Record<ProviderFormat, string[]>>;
}

/** Own server: online, offline, not running, key refused. Cloud: connected, key not valid, out of credit, ... */
export type ProviderStatus =
  | 'online'
  | 'offline'
  | 'not_running'
  | 'key_refused'
  | 'connected'
  | 'key_not_valid'
  | 'key_missing'
  | 'out_of_credit'
  | 'rate_limited'
  | 'cant_reach';

/** The statuses that mean the provider can't be reached: its last list shows, as offline. */
export const PROVIDER_UNREACHABLE: ReadonlySet<ProviderStatus> = new Set<ProviderStatus>([
  'offline',
  'not_running',
  'cant_reach',
]);

/** A provider type's name on screen (Settings → Providers, the model picker's group headings). */
export const PROVIDER_TYPE_LABELS: Record<ProviderType, string> = {
  cloud: 'Cloud',
  own: 'Your own server',
};

export const PROVIDER_STATUS_LABELS: Record<ProviderStatus, string> = {
  online: 'Online',
  offline: 'Offline',
  not_running: 'Not running',
  key_refused: 'Key refused',
  connected: 'Connected',
  key_not_valid: 'Key not valid',
  key_missing: 'Key missing',
  out_of_credit: 'Out of credit',
  rate_limited: 'Rate limited',
  cant_reach: "Can't reach",
};

/** One thing Sink asked a provider (PROVIDERS.md "What a provider offers"). */
export interface ProviderAnswer {
  /** What it is for: "Model list", "Context sizes", "Responses API (Codex)", "Live numbers". */
  what: string;
  /** The address Sink asked, for the user to see. Never with a key. */
  address: string;
  result: 'found' | 'not_reported' | 'refused' | 'no_answer' | 'redirected' | 'error';
  /** The provider's own words, as plain text with any key removed. */
  detail?: string;
}

/** A model a provider offers, with the numbers and abilities its own list reports. */
export interface ProviderModel extends ModelAbilities {
  id: string;
  format: ProviderFormat;
  contextWindow?: number;
  maxOutputTokens?: number;
  /** Added by name, not in the provider's list. */
  byName?: boolean;
}

export interface ProviderCheck {
  providerId: string;
  status: ProviderStatus;
  /** The provider's error message, word for word, as plain text with any key removed. */
  message?: string;
  answers: ProviderAnswer[];
  models: ProviderModel[];
  checkedAt: string;
  /**
   * The provider can't be reached, or its model list didn't come (no answer in time, its own error), and `models`
   * holds its last list (PROVIDERS.md "Models"): when that list was read (the oldest of its formats' lists).
   */
  keptFrom?: string;
}

/** At most this many beginnings in one format's **Only models starting with** filter, each at most this long. */
export const MAX_MODEL_PREFIXES = 10;
/** The most models of one provider with typed limits, and the largest number a limit can have. */
export const MAX_LIMITED_MODELS = 500;
export const MAX_LIMIT = 100_000_000;
export const MAX_MODEL_PREFIX_LENGTH = 100;

/** Whether a listed model passes its format's **Only models starting with** filter. */
export function passesModelPrefixes(
  prefixes: Provider['modelPrefixes'],
  format: ProviderFormat,
  name: string,
): boolean {
  const list = prefixes?.[format];
  return !list || list.length === 0 || list.some((p) => name.startsWith(p));
}

/** Whether an address can be used for a provider of this type: https for cloud, http or https for own servers. */
export function providerAddressProblem(type: ProviderType, address: string): string | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return 'Enter the full address, such as https://api.example.com/v1.';
  }
  if (!url.hostname) return 'Enter the full address, such as https://api.example.com/v1.';
  if (url.username || url.password)
    return 'Leave the sign-in out of the address; use the key field.';
  if (type === 'cloud' && url.protocol !== 'https:') return 'A cloud address starts with https://.';
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    return 'The address starts with http:// or https://.';
  if (url.search || url.hash) return 'Leave out anything after ? or #.';
  return null;
}

/**
 * PROVIDERS.md "Model limits": an output limit or an auto-compact point is never above the model's context size.
 * Without a known context size the numbers stay as they are.
 */
export function limitsWithinContext(limits: ModelLimits): ModelLimits {
  const context = limits.contextWindow;
  if (!context) return { ...limits };
  return {
    ...limits,
    ...(limits.maxOutputTokens !== undefined
      ? { maxOutputTokens: Math.min(limits.maxOutputTokens, context) }
      : {}),
    ...(limits.autoCompactWindow !== undefined
      ? { autoCompactWindow: Math.min(limits.autoCompactWindow, context) }
      : {}),
  };
}

/** One computer under Settings → Models' **Model machines** (PROVIDERS.md "Model machines"). */
export interface ModelMachine {
  /** The computer's name in the own servers' addresses (such as `studio.local`). */
  host: string;
  /** The own servers on it, in Settings → Providers' order. */
  servers: string[];
  /** Online when any of its servers' computers answered Sink's own check; null when none has been checked yet. */
  online: boolean | null;
  /** The servers on it that aren't running while the computer itself answers. */
  notRunning: string[];
}

/** A machine's state in words: that a computer is on says nothing yet about the model server on it. */
export function machineState(m: Pick<ModelMachine, 'servers' | 'online' | 'notRunning'>): string {
  if (m.online === null) return 'not checked yet';
  if (!m.online) return 'offline';
  if (!m.notRunning.length) return 'online';
  return m.servers.length === 1
    ? 'online, but its server is not running'
    : `online, but not running: ${m.notRunning.join(', ')}`;
}

/** Statuses that say nothing answered at that computer. */
const MACHINE_NO_ANSWER: ReadonlySet<ProviderStatus> = new Set<ProviderStatus>([
  'offline',
  'cant_reach',
]);

/**
 * The computers the own servers run on (PROVIDERS.md "Model machines"): each computer once, however many servers or
 * ports it has, online when any of them answered Sink's own check (Not running still means the computer answered).
 * Only the own servers' own computers: never the ones behind a server that passes requests on, such as LiteLLM.
 */
export function modelMachines(
  providers: readonly Pick<Provider, 'id' | 'name' | 'type' | 'address'>[],
  checks: readonly Pick<ProviderCheck, 'providerId' | 'status'>[],
): ModelMachine[] {
  const byHost = new Map<string, ModelMachine>();
  for (const p of providers) {
    if (p.type !== 'own') continue;
    let host: string;
    try {
      host = new URL(p.address).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (!host) continue;
    const machine = byHost.get(host) ?? { host, servers: [], online: null, notRunning: [] };
    byHost.set(host, machine);
    machine.servers.push(p.name);
    const status = checks.find((c) => c.providerId === p.id)?.status;
    if (!status) continue;
    if (status === 'not_running') machine.notRunning.push(p.name);
    machine.online = machine.online === true || !MACHINE_NO_ANSWER.has(status);
  }
  return [...byHost.values()];
}
