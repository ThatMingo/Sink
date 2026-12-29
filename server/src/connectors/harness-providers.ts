// How a harness names the providers of Settings → Providers (going public, step 7): each provider becomes one of the
// harness's own providers, `sink-<id>`, reached through Sink's model gateway with a pass in the harness's environment
// (M3): the provider's key stays in Core. A model is named
// `<harness provider>/<model>`, the way Pi and Codex name a model from a given provider. The LiteLLM provider is one of
// them like any other (going public, step 10b): a chat from before on a LiteLLM model picks its model again, once.
import {
  THINKING_LEVELS,
  type EffortLevelOption,
  type HarnessFormat,
  type HarnessId,
  type HarnessModelOption,
  type HarnessStatus,
  type ModelLimits,
  modelDisplayName,
  signInModelName,
} from '@sink/shared';
import type { IssuedPass } from '../model-gateway.js';
import type { HarnessProvider, LiteLLMRuntimeConfig } from './types.js';

/**
 * The formats a harness talks in: one, or several for a harness that speaks more than one (Pi speaks the
 * OpenAI-compatible format and Google's own). A model belongs to the first of them that its provider offers it in.
 */
export type Formats = HarnessFormat | readonly HarnessFormat[];

function listOf(formats: Formats): readonly HarnessFormat[] {
  return typeof formats === 'string' ? [formats] : formats;
}

/** A provider's models in the harness's formats, each with the format it is in, without doubles. */
export function modelsIn(
  provider: HarnessProvider,
  formats: Formats,
): Array<
  NonNullable<HarnessProvider['models'][HarnessFormat]>[number] & { format: HarnessFormat }
> {
  const out: Array<
    NonNullable<HarnessProvider['models'][HarnessFormat]>[number] & { format: HarnessFormat }
  > = [];
  const seen = new Set<string>();
  for (const format of listOf(formats)) {
    for (const m of provider.models[format] ?? []) {
      if (seen.has(m.name)) continue;
      seen.add(m.name);
      out.push({ ...m, format });
    }
  }
  return out;
}

export const PROVIDER_PREFIX = 'sink-';

type Named = Pick<HarnessProvider, 'id'>;

/** The harness's own name for a provider. */
export function providerName(provider: Named): string {
  return `${PROVIDER_PREFIX}${provider.id}`;
}

/**
 * The environment variable a harness reads a provider's key from. Since M3 it holds the harness program's model gateway
 * pass, never the provider's key: keys never go into a harness's files or environment.
 */
export function providerKeyEnv(provider: Named): string {
  return `SINK_PROVIDER_KEY_${provider.id.replace(/[^A-Za-z0-9]/g, '_').toUpperCase()}`;
}

/**
 * A program's pass in every provider key variable the harness reads (M3): one pass for all its providers, also those
 * without a key of their own, since the gateway wants the pass for each.
 */
export function passKeys(
  providers: readonly HarnessProvider[] | undefined,
  formats: Formats,
  pass: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of providersOf(providers, formats)) out[providerKeyEnv(p)] = pass;
  return out;
}

/** A pass for a harness that may use any of its providers at any time (Pi, dsh, Codex). */
export function issueHarnessPass(
  litellm: Pick<LiteLLMRuntimeConfig, 'gateway'>,
  label: string,
  formats: Formats,
): IssuedPass {
  return litellm.gateway.issue({ label, providers: 'all', formats: listOf(formats) });
}

/** The providers a harness gets: each with models of the harness's format. */
export function providersOf(
  providers: readonly HarnessProvider[] | undefined,
  formats: Formats,
): HarnessProvider[] {
  return (providers ?? []).filter((p) => listOf(formats).some((f) => p.models[f] !== undefined));
}

/**
 * The providers' keys, only to remove them from what a harness shows (its errors, its log). The harness never gets
 * them; the list stays as a second guard in case a provider echoes its key back through the gateway.
 */
export function providerSecrets(
  providers: readonly HarnessProvider[] | undefined,
  formats: Formats,
): string[] {
  return providersOf(providers, formats).flatMap((p) => (p.key ? [p.key] : []));
}

/** A model's name in the picker and the saved session: `sink-<id>/<model>`. */
export function providerModelId(provider: Named, model: string): string {
  return `${providerName(provider)}/${model}`;
}

/**
 * The provider and model of a picker name, or null for a plain name (not a provider's). A model's own name may hold
 * slashes: the provider is the part before the first one.
 */
export function splitProviderModelId(id: string): { provider: string; model: string } | null {
  const trimmed = id.trim();
  const slash = trimmed.indexOf('/');
  if (!trimmed.startsWith(PROVIDER_PREFIX) || slash < 0) return null;
  return { provider: trimmed.slice(0, slash), model: trimmed.slice(slash + 1) };
}

/** The provider a picker name points at, with the model, or null when it is a plain name or the provider is gone. */
export function findProviderModel(
  providers: readonly HarnessProvider[] | undefined,
  formats: Formats,
  id: string,
): { provider: HarnessProvider; model: string } | null {
  const parts = splitProviderModelId(id);
  if (!parts) return null;
  const provider = providersOf(providers, formats).find((p) => providerName(p) === parts.provider);
  return provider ? { provider, model: parts.model } : null;
}

/**
 * The provider of a chat's model: null for a plain name (see oldModelNameError), 'gone' for a provider removed since
 * the model was chosen. Names starting with `sink-` belong to Sink's providers alone, so a chat whose provider is gone
 * never moves to another place that happens to offer the same name (review B re-check, finding 12).
 */
export function providerOfModel(
  litellm: { providers?: readonly HarnessProvider[] },
  formats: Formats,
  id: string,
): { provider: HarnessProvider; model: string } | null | 'gone' {
  // Any name starting with `sink-` is reserved, also one without a model part (`sink-legacy`) (review B second re-check,
  // finding 28).
  if (!isReservedModelName(id)) return null;
  return findProviderModel(litellm.providers, formats, id) ?? 'gone';
}

/**
 * A chat whose model has a plain name: LiteLLM's own road named its models so before step 10b. It is chosen again by
 * hand (no transition code, the owner's rule for step 10), and never sent anywhere meanwhile.
 */
export function oldModelNameError(id: string): Error {
  return new Error(
    `${id.trim()} was chosen before LiteLLM became one of Settings → Providers. Choose another model for this chat.`,
  );
}

/** A chat whose model's provider was removed: named by the model's own name, never by Sink's internal one. */
export function goneProviderError(id: string): Error {
  return new Error(
    `The provider of ${modelDisplayName(id.trim())} is no longer in Settings → Providers. Choose another model for this chat.`,
  );
}

/** Whether a model name is reserved for Sink's providers (`sink-…`). */
export function isReservedModelName(id: string): boolean {
  return id.trim().startsWith(PROVIDER_PREFIX);
}

/**
 * A saved default model as a harness uses it, the one rule for every place that reads it (Pi's and Codex's default,
 * their model lists, Pi's and Codex's settings files; review B third re-check, 38): a provider's model
 * (`sink-<id>/<model>`) only while that provider lists that model now; any other name never (a plain name was LiteLLM's
 * own before step 10b). A model of the harness's own sign-in counts while that sign-in is On and signed in (`signIn`:
 * the harness, for one that has a sign-in). Undefined when the saved default can't be used.
 */
export function savedDefaultModel(
  litellm: Pick<LiteLLMRuntimeConfig, 'providers' | 'signIns'>,
  saved: string | undefined,
  formats: Formats = 'openai',
  signIn?: HarnessId,
): string | undefined {
  const id = saved?.trim();
  if (!id || !isReservedModelName(id)) return undefined;
  if (signInModelName(id)) return signIn && litellm.signIns?.includes(signIn) ? id : undefined;
  const found = findProviderModel(litellm.providers, formats, id);
  const listed = found
    ? modelsIn(found.provider, formats).some((m) => m.name === found.model)
    : false;
  return listed ? id : undefined;
}

/**
 * The first model on offer from a working provider of a format, by its picker name: a chat's model when none is chosen
 * and the harness has no sign-in of its own in use. Never a chance pick from a cloud provider's list, where it can cost
 * money (owner, 2026-12-27; `firstFreeModel` in shared is the same rule for the picker).
 */
export function firstProviderModel(
  providers: readonly HarnessProvider[] | undefined,
  formats: Formats,
  needsResponses = false,
): string | undefined {
  for (const p of providersOf(providers, formats)) {
    if (!p.answered || (needsResponses && p.responsesApi === false)) continue;
    const [first, second] = modelsIn(p, formats);
    if (first && !(second && p.type === 'cloud')) return providerModelId(p, first.name);
  }
  return undefined;
}

/**
 * A harness's card when it has nothing to run on: no usable provider of its format and no own sign-in. Every harness
 * says it this one way (owner's Mac test, after a Claude Code log out, the card spoke of an unset LiteLLM).
 */
export function noModelsYet(
  harnessName: string,
  formats: Formats,
  ownSignIn: boolean,
): Required<Pick<HarnessStatus, 'disconnectReason' | 'modelsFrom'>> & {
  connectionState: 'disconnected';
  statusLabel: string;
} {
  const names: Record<HarnessFormat, string> = {
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    google: 'Google',
  };
  const kind = listOf(formats)
    .map((f) => names[f])
    .join(' or ');
  return {
    connectionState: 'disconnected',
    statusLabel: 'No models yet',
    modelsFrom: ownSignIn ? 'sign-in-or-provider' : 'provider',
    disconnectReason: `${harnessName} has no models to run on yet. Add a provider with ${kind}-format models in Settings → Providers${ownSignIn ? ', or sign in with its own account' : ''}.`,
  };
}

/** A turn that came without a model: there is none, or Sink takes none by itself. The Composer asks before it sends. */
export function noModelChosen(
  harnessName: string,
  formats: Formats,
  ownSignIn: boolean,
  providers: readonly HarnessProvider[] | undefined,
): Error {
  if (!hasUsableProvider(providers, formats))
    return new Error(noModelsYet(harnessName, formats, ownSignIn).disconnectReason);
  return new Error(
    'No model is chosen for this chat. Choose one in the message box, then send again.',
  );
}

/**
 * The request switches every OpenAI-compatible provider gets in Pi's and dsh's files (both use pi-ai). pi-ai sends
 * `store: false` to every server it doesn't know by name, and some servers refuse a field they don't know (Google:
 * "Unknown name \"store\"", owner's Mac test 2026-12-14). `false` is OpenAI's own default, so leaving the field out
 * asks the same of every server that knows it.
 */
export const OPENAI_COMPAT = Object.freeze({ supportsStore: false });

/**
 * Whether a harness has a model to run on: one of a provider of its format whose last check got through with its key
 * (review B, finding 14, and its re-check, 19), or that is away now and keeps its last list, shown as offline
 * (PROVIDERS.md "Models"; the owner's live test, 2026-12-22). Codex also needs the provider's Responses API not to be
 * missing.
 */
export function hasUsableProvider(
  providers: readonly HarnessProvider[] | undefined,
  formats: Formats,
  needsResponses = false,
): boolean {
  // A refused key or no check yet is no way in, even with models added by name (review B re-check, finding 19).
  return providersOf(providers, formats).some(
    (p) =>
      (p.answered || p.offline) &&
      modelsIn(p, formats).length > 0 &&
      !(needsResponses && p.responsesApi === false),
  );
}

/**
 * The effort picker for a provider's model, from what the user said in Settings → Models (local-model recovery, plan
 * PRs 3 to 5): Thinks Yes offers the ticked levels, or the harness's own `fallback` levels when none is ticked; Thinks
 * No or Not set offers none, as before. Starts at Medium when offered (the old pickers' default), else the first level.
 */
export function tickedEffort(
  m: Pick<ModelLimits, 'thinks' | 'thinkingLevels'>,
  fallback: readonly EffortLevelOption[],
): Pick<HarnessModelOption, 'supportsEffort' | 'effortLevels' | 'defaultEffort'> {
  if (!m.thinks) return { supportsEffort: false, effortLevels: [] };
  const levels: EffortLevelOption[] = m.thinkingLevels?.length
    ? THINKING_LEVELS.filter((l) => m.thinkingLevels!.includes(l.id)).map((l) => ({
        id: l.id,
        label: l.label,
      }))
    : fallback.map((l) => ({ ...l }));
  if (!levels.length) return { supportsEffort: false, effortLevels: [] };
  const start = levels.find((l) => l.id === 'medium') ?? levels[0];
  return { supportsEffort: true, effortLevels: levels, defaultEffort: start.id };
}

/**
 * A provider's model by its picker name, with what the user said it can do with pictures in Settings → Models, or
 * null for a name that is no provider's model (local-model recovery, plan PR 6).
 */
export function providerModelImages(
  providers: readonly HarnessProvider[] | undefined,
  id: string | null | undefined,
): { name: string; seesImages?: boolean } | null {
  const parts = id ? splitProviderModelId(id) : null;
  if (!parts) return null;
  const provider = (providers ?? []).find((p) => providerName(p) === parts.provider);
  if (!provider) return null;
  for (const list of Object.values(provider.models)) {
    const m = list?.find((entry) => entry.name === parts.model);
    if (m)
      return { name: m.name, ...(m.seesImages !== undefined ? { seesImages: m.seesImages } : {}) };
  }
  return null;
}
