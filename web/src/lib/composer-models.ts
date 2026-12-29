import {
  harnessTraits,
  modelProviderKey,
  type HarnessId,
  type HarnessModelOption,
} from '@sink/shared';

/**
 * The models the Composer offers: the ones the harness reported, from its providers and its own sign-in. `chatModel`:
 * the model of a chat that has started. For a harness that uses one provider per chat, a model of another provider
 * says first that the chat continues under that provider (PROVIDERS.md "Harnesses and providers").
 */
export function composerModels(
  harnessId: HarnessId,
  reportedModels: readonly HarnessModelOption[],
  chatModel: string | null = null,
): HarnessModelOption[] {
  const models = new Map<string, HarnessModelOption>();
  for (const model of reportedModels) if (!models.has(model.id)) models.set(model.id, model);
  const one = chatModel !== null && harnessTraits(harnessId).providersPerSession === 'one';
  return [...models.values()].map((m) => {
    const notes = [m.description];
    if (one && modelProviderKey(m.id) !== modelProviderKey(chatModel))
      notes.push(`Continues this chat under ${(m.group ?? m.id).split(' · ')[0]}`);
    const description = notes.filter(Boolean).join('. ');
    return description ? { ...m, description } : m;
  });
}

/** The Composer's model list in groups (a provider each), in the order the models come. */
export function groupModels(
  options: readonly HarnessModelOption[],
): Array<{ label: string | null; items: HarnessModelOption[] }> {
  const byName = new Map<string, HarnessModelOption[]>();
  for (const m of options) {
    const g = m.group || m.provider || '';
    if (!byName.has(g)) byName.set(g, []);
    byName.get(g)!.push(m);
  }
  return [...byName.entries()].map(([label, items]) => ({ label: label || null, items }));
}

/** From this many models on, the list has a search field. */
export const SEARCH_FROM_MODELS = 12;

/** The models with every typed word in their name or their provider's: "claude sonnet" finds "anthropic/claude-sonnet-5". */
export function findModels(
  models: readonly HarnessModelOption[],
  query: string,
): readonly HarnessModelOption[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return models;
  return models.filter((m) => {
    const text = `${m.label} ${m.id} ${m.group ?? m.provider ?? ''}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
