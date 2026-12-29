// Which models Pi offers: each OpenAI-compatible provider's in Settings → Providers (LiteLLM is one of them since step
// 10), by Pi's own `provider/model` names.
import { PROVIDER_TYPE_LABELS, type HarnessModelOption } from '@sink/shared';
import {
  firstProviderModel,
  modelsIn,
  goneProviderError,
  oldModelNameError,
  providerOfModel,
  savedDefaultModel,
  tickedEffort,
} from '../harness-providers.js';
import {
  PI_FORMATS,
  PI_PROVIDER_PREFIX,
  piApiOf,
  piProviderName,
  piProviders,
  piSends,
} from '../pi-models-config.js';
import type { LiteLLMRuntimeConfig } from '../types.js';
import type { PiRuntime } from './runtime.js';
import { PI_EFFORT_LEVELS } from './types.js';

/**
 * The picker's levels for a provider's model: the ticked ones, or Pi's own for a model that thinks with none ticked,
 * each only where Pi can send it on the provider's format (pi-models-config.ts, piSends).
 */
function piPickerEffort(
  m: Parameters<typeof tickedEffort>[0],
  api: Parameters<typeof piSends>[0],
): ReturnType<typeof tickedEffort> {
  const e = tickedEffort(m, PI_DEFAULT_LEVELS);
  const levels = (e.effortLevels ?? []).filter((l) => piSends(api, l.id));
  if (!levels.length) return { supportsEffort: false, effortLevels: [] };
  const start =
    levels.find((l) => l.id === e.defaultEffort) ??
    levels.find((l) => l.id === 'medium') ??
    levels[0];
  return { supportsEffort: true, effortLevels: levels, defaultEffort: start.id };
}

/** The levels Pi offers for a model that thinks, without a map: Off to High (Pi's docs: XHigh and Max are opt-in). */
const PI_DEFAULT_LEVELS = PI_EFFORT_LEVELS.filter((l) => l.id !== 'xhigh');

/** The name Sink's list has for a model Pi names in two parts: only a Settings → Providers model has the provider in it. */
export function piModelName(provider: unknown, model: unknown): string | null {
  if (typeof model !== 'string' || !model) return null;
  return typeof provider === 'string' && provider.startsWith(PI_PROVIDER_PREFIX)
    ? `${provider}/${model}`
    : model;
}

/**
 * What the chat says when the model had to stop before it was finished. Near the end of the context window Pi leaves the
 * model almost no room to answer. In a small window its own compaction often can't help: it always keeps about the newest
 * 20,000 tokens and wants 16,384 free, so there may be nothing older to shorten, while a chat of many small steps does
 * compact (Pi 1.12.0; https://github.com/earendil-works/pi/issues/12076). Pi itself says nothing then.
 */
export function cutShortMessage(
  answered: boolean,
  usedTokens: number,
  contextWindow: number | null,
): string {
  const what = answered ? 'The answer was cut off' : 'The model stopped before it could answer';
  if (!contextWindow || !usedTokens)
    return `${what}: it reached its Max output or the end of its context window (Settings → Models).`;
  if (usedTokens < contextWindow - PI_ANSWER_ROOM)
    return `${what}: it reached the most it may write in one answer (Max output in Settings → Models).`;
  const n = (tokens: number) => tokens.toLocaleString('en-US');
  const small =
    contextWindow < PI_SMALL_WINDOW
      ? ` In a small window Pi often can't compact the chat: it always keeps about the newest 20,000 tokens.`
      : '';
  return `${what}: this chat has filled the model's context window (${n(usedTokens)} of ${n(contextWindow)} tokens).${small} Start a new session, or use a model with a larger context window (Settings → Models).`;
}

/** Pi keeps this much of the window free of what the model may write, plus a little for its own rounding. */
const PI_ANSWER_ROOM = 4096 + 1024;
/** Below this, what Pi keeps and what it wants free don't both fit. */
const PI_SMALL_WINDOW = 40_000;

export function createPiModels(pi: PiRuntime): PiModels {
  const { getLiteLLM } = pi;

  function resolveDefaultPiModel(litellmConfig: LiteLLMRuntimeConfig): string | null {
    // The one rule for a saved default (review B third re-check, 38), then the first model on offer.
    return (
      savedDefaultModel(litellmConfig, litellmConfig.defaultPiModel, PI_FORMATS) ??
      firstProviderModel(litellmConfig.providers, PI_FORMATS) ??
      null
    );
  }

  /** A Settings → Providers model, by Pi's own `provider/model` name (going public, step 7). */
  function providerModel(litellm: LiteLLMRuntimeConfig, modelId: string) {
    if (!modelId.startsWith(PI_PROVIDER_PREFIX)) return null;
    const slash = modelId.indexOf('/');
    if (slash < 0) return null;
    const provider = piProviders(litellm.providers).find(
      (p) => piProviderName(p) === modelId.slice(0, slash),
    );
    const name = modelId.slice(slash + 1);
    return provider ? (modelsIn(provider, PI_FORMATS).find((m) => m.name === name) ?? null) : null;
  }

  function getModelContextWindow(modelId: string | null | undefined): number | null {
    if (!modelId) return null;
    return providerModel(getLiteLLM(), modelId)?.contextWindow ?? null;
  }

  function mergeModels(litellmConfig: LiteLLMRuntimeConfig): HarnessModelOption[] {
    const byId = new Map<string, HarnessModelOption>();
    const saved = savedDefaultModel(litellmConfig, litellmConfig.defaultPiModel, PI_FORMATS);

    // Settings → Providers (going public, step 7): each provider's OpenAI-compatible models, as their own group, named
    // the way Pi names them (`provider/model`). A provider that can't be reached keeps its last list, saying so.
    for (const p of piProviders(litellmConfig.providers)) {
      for (const m of modelsIn(p, PI_FORMATS)) {
        const id = `${piProviderName(p)}/${m.name}`;
        if (byId.has(id)) continue;
        byId.set(id, {
          id,
          label: m.name,
          provider: piProviderName(p),
          // PROVIDERS.md "Models": each group's heading shows the provider's name and type.
          group: `${p.name} · ${PROVIDER_TYPE_LABELS[p.type]}`,
          ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}),
          ...(p.offline ? { description: `${p.name} is offline` } : {}),
          // Settings → Models: the ticked levels, or Pi's own (Off to High) for a model that thinks with none ticked.
          ...piPickerEffort(m, piApiOf(p, '').api),
          ...(id === saved ? { isDefault: true } : {}),
        });
      }
    }

    return Array.from(byId.values());
  }

  function resolveProviderAndModelId(
    requestedModel: string,
    litellm: LiteLLMRuntimeConfig = pi.getLiteLLM(),
  ): {
    provider: string;
    modelId: string;
  } {
    const trimmed = requestedModel.trim();
    // A Settings → Providers model: `sink-<provider id>/<model>` (the model's own name may hold slashes). One whose
    // provider is gone is refused (review B re-check, 12, and the second re-check, 28).
    const found = providerOfModel(litellm, PI_FORMATS, trimmed);
    if (found === 'gone') throw goneProviderError(trimmed);
    if (found) return { provider: piProviderName(found.provider), modelId: found.model };
    // A plain name was LiteLLM's own before step 10b: chosen again by hand.
    throw oldModelNameError(trimmed);
  }

  return { resolveDefaultPiModel, getModelContextWindow, mergeModels, resolveProviderAndModelId };
}

export interface PiModels {
  resolveDefaultPiModel(litellmConfig: LiteLLMRuntimeConfig): string | null;
  getModelContextWindow(modelId: string | null | undefined): number | null;
  mergeModels(litellmConfig: LiteLLMRuntimeConfig): HarnessModelOption[];
  /** Pi's provider and model for a chat's model, with the turn's settings (or the latest). */
  resolveProviderAndModelId(
    requestedModel: string,
    litellm?: LiteLLMRuntimeConfig,
  ): { provider: string; modelId: string };
}
