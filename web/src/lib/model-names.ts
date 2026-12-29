import { modelDisplayName, modelProviderLabel, type Provider } from '@sink/shared';

/**
 * A model in words, from its picker name alone: "qwen · PC Strata". The one way to name a model that isn't in a list at
 * hand (not offered now, or its list not known), so Sink's internal name of a provider (`sink-<id>/`) never shows.
 */
export function modelWords(
  model: string,
  providers: readonly Pick<Provider, 'id' | 'name'>[],
): string {
  return [modelDisplayName(model), modelProviderLabel(model, providers)]
    .filter(Boolean)
    .join(' · ');
}
