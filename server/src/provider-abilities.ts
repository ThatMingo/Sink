// What a provider's own model list says a model can do (PROVIDERS.md "What a model can do"; the rules and what each
// provider answers: docs/WORK/PROVIDER-ABILITIES.md). A field is read wherever it appears, never by the provider's name
// or address, as with context sizes. What isn't said stays unknown: missing is never read as No.
import {
  THINKING_LEVELS,
  cleanThinkingLevels,
  type ModelAbilities,
  type ModelLimits,
} from '@sink/shared';

type Json = Record<string, unknown>;

const obj = (v: unknown): Json =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};

const supported = (v: unknown): boolean | undefined => {
  const said = obj(v).supported;
  return typeof said === 'boolean' ? said : undefined;
};

/** The levels as Sink names them, in order. Off alone is no choice of levels, so it isn't one here either. */
function levelsOf(
  named: readonly unknown[],
  canTurnOff: boolean,
): ModelAbilities['thinkingLevels'] {
  const levels = cleanThinkingLevels([...named, ...(canTurnOff ? ['off'] : [])]);
  return levels?.some((l) => l !== 'off') ? levels : undefined;
}

/**
 * OpenRouter's fields, which llama-swap fills too: `reasoning` (there only for a model that thinks; `supported_efforts`
 * null means every level, left out means no choice of level), `supported_parameters` and
 * `architecture.input_modalities`.
 */
function fromOpenRouterFields(m: Json): ModelAbilities {
  const out: ModelAbilities = {};
  if (m.reasoning && typeof m.reasoning === 'object' && !Array.isArray(m.reasoning)) {
    const r = m.reasoning as Json;
    out.thinks = true;
    const efforts = r.supported_efforts;
    const named = Array.isArray(efforts)
      ? efforts
      : efforts === null
        ? THINKING_LEVELS.map((l) => l.id).filter((l) => l !== 'off')
        : [];
    // `mandatory: false` alone isn't enough: llama-swap also says it when it doesn't know, and OpenRouter's own lists
    // name `none` wherever thinking can be turned off (all 489 models looked at, 2026-12-25).
    const canTurnOff = r.mandatory !== true && (named.includes('none') || efforts === null);
    const levels = levelsOf(named, canTurnOff);
    if (levels) out.thinkingLevels = levels;
  } else if (
    Array.isArray(m.supported_parameters) &&
    m.supported_parameters.includes('reasoning')
  ) {
    out.thinks = true;
  }
  const inputs = obj(m.architecture).input_modalities;
  if (Array.isArray(inputs) && inputs.length) out.seesImages = inputs.includes('image');
  return out;
}

/** Anthropic's `capabilities`, which llama-swap fills too. */
function fromAnthropicFields(m: Json): ModelAbilities {
  const out: ModelAbilities = {};
  const caps = obj(m.capabilities);
  const thinks = supported(caps.thinking);
  if (thinks !== undefined) out.thinks = thinks;
  const effort = obj(caps.effort);
  if (thinks !== false && effort.supported === true) {
    const named = THINKING_LEVELS.map((l) => l.id).filter((l) => supported(effort[l]) === true);
    const canTurnOff = supported(obj(obj(caps.thinking).types).disabled) === true;
    const levels = levelsOf(named, canTurnOff);
    if (levels) out.thinkingLevels = levels;
  }
  const images = supported(caps.image_input);
  if (images !== undefined) out.seesImages = images;
  return out;
}

/** What one entry of a provider's model list says the model can do: only what it says. */
export function reportedAbilities(m: Json): ModelAbilities {
  return {
    // The Gemini API's own format says only whether a model thinks.
    ...(typeof m.thinking === 'boolean' ? { thinks: m.thinking } : {}),
    ...fromAnthropicFields(m),
    ...fromOpenRouterFields(m),
  };
}

/** Reported abilities as saved with a kept list, read leniently. */
export function cleanAbilities(raw: Json): ModelAbilities {
  const levels = cleanThinkingLevels(raw.thinkingLevels);
  return {
    ...(typeof raw.thinks === 'boolean' ? { thinks: raw.thinks } : {}),
    ...(levels ? { thinkingLevels: levels } : {}),
    ...(typeof raw.seesImages === 'boolean' ? { seesImages: raw.seesImages } : {}),
  };
}

/**
 * What the harnesses are told a model can do: what the user set, and where that is Not set, the provider's Yes and its
 * levels. A Yes to thinking without levels is only shown: a harness would offer its own levels then, which the provider
 * didn't list (OpenRouter leaves them out for a model with no choice of level). A provider's No is only shown too:
 * passing it on would gain nothing (Not set already offers no levels, and Pi and dsh send no pictures then), while a
 * wrong one would make Codex drop pictures it sends today and make Sink refuse them.
 */
export function abilitiesFor(
  typed: ModelLimits | undefined,
  reported: ModelAbilities,
): ModelAbilities {
  const levels =
    typed?.thinkingLevels ?? (typed?.thinks !== false ? reported.thinkingLevels : undefined);
  const thinks = typed?.thinks ?? ((reported.thinks && levels !== undefined) || undefined);
  const seesImages = typed?.seesImages ?? (reported.seesImages || undefined);
  return {
    ...(thinks !== undefined ? { thinks } : {}),
    ...(levels ? { thinkingLevels: [...levels] } : {}),
    ...(seesImages !== undefined ? { seesImages } : {}),
  };
}
