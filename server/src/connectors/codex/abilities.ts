// What the user said a model can do in Settings → Models (PROVIDERS.md "What a model can do"), in Codex's own terms
// (local-model recovery, plan PR 4): its effort names (`none` for Off) and its model list's `supported_reasoning_levels`,
// `default_reasoning_level` and `input_modalities` (codex-rs protocol, openai_models.rs).
import type { EffortLevelOption, HarnessModelOption, ModelLimits } from '@sink/shared';
import { tickedEffort } from '../harness-providers.js';
import type { CodexCatalogModelEntry, CodexCatalogReasoningLevel } from '../codex-rpc.js';

/** Codex's own levels for a model that thinks with none ticked: its usual Low, Medium and High. */
const CODEX_DEFAULT_LEVELS: EffortLevelOption[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];

/** Codex's name for a level: Off is its `none`, the rest are the same words. */
const codexEffort = (id: string): CodexCatalogReasoningLevel['effort'] =>
  (id === 'off' ? 'none' : id) as CodexCatalogReasoningLevel['effort'];

/** The picker's levels for a provider's model, by Codex's own names (Off shown as Off, sent as `none`). */
export function codexTickedEffort(
  m: Pick<ModelLimits, 'thinks' | 'thinkingLevels'>,
): Pick<HarnessModelOption, 'supportsEffort' | 'effortLevels' | 'defaultEffort'> {
  const e = tickedEffort(m, CODEX_DEFAULT_LEVELS);
  return {
    supportsEffort: e.supportsEffort,
    effortLevels: (e.effortLevels ?? []).map((l) => ({ ...l, id: codexEffort(l.id) })),
    ...(e.defaultEffort ? { defaultEffort: codexEffort(e.defaultEffort) } : {}),
  };
}

/**
 * The fields of a provider model's entry in Codex's model list. Not set says nothing: no levels (as before), and no
 * `input_modalities`, which Codex reads as text and pictures (its own default for a list without them).
 */
export function codexCatalogAbilities(
  m: Pick<ModelLimits, 'thinks' | 'thinkingLevels' | 'seesImages'>,
): Pick<
  CodexCatalogModelEntry,
  'supported_reasoning_levels' | 'default_reasoning_level' | 'input_modalities'
> {
  const e = codexTickedEffort(m);
  return {
    supported_reasoning_levels: (e.effortLevels ?? []).map((l) => ({
      effort: l.id as CodexCatalogReasoningLevel['effort'],
      description: l.label,
    })),
    ...(e.defaultEffort ? { default_reasoning_level: e.defaultEffort } : {}),
    ...(m.seesImages !== undefined
      ? { input_modalities: m.seesImages ? ['text', 'image'] : ['text'] }
      : {}),
  };
}
