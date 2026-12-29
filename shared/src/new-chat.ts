import { harnessTraits, modelProviderKey } from './harnesses.js';
import type { Provider } from './providers.js';
import type { HarnessId, HarnessModelOption } from './types.js';

/**
 * The first model that may be taken when nobody chose one: never one picked by chance from a cloud provider's list,
 * where a message can cost money (owner, 2026-12-27). A cloud provider's only model is no chance pick.
 */
export function firstFreeModel(
  models: readonly Pick<HarnessModelOption, 'id'>[],
  providers: readonly Pick<Provider, 'id' | 'type'>[],
): string | undefined {
  const cloud = new Set(providers.filter((p) => p.type === 'cloud').map((p) => `sink-${p.id}`));
  const count = new Map<string, number>();
  for (const m of models) {
    const key = modelProviderKey(m.id);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return models.find((m) => {
    const key = modelProviderKey(m.id);
    return !cloud.has(key) || count.get(key) === 1;
  })?.id;
}

/**
 * The model a new chat starts with when nobody chose one: the saved default of Settings → Models, else the harness's
 * own default, else the model this harness's newest chat uses, else the first one that isn't a chance pick. Empty when
 * the owner has to choose. The one rule for the Composer and for a helper chat an agent opens.
 */
export function newChatModel(
  harnessId: HarnessId,
  models: readonly Pick<HarnessModelOption, 'id' | 'isDefault'>[],
  harnessDefault: string | null | undefined,
  saved: { defaultCodexModel?: string; defaultPiModel?: string },
  from: {
    providers: readonly Pick<Provider, 'id' | 'type'>[];
    chats: readonly { harnessId: HarnessId; model?: string | null; lastActivityAt: string }[];
  },
): string {
  const offered = (id: string | null | undefined) =>
    id && models.some((m) => m.id === id) ? id : undefined;
  const which = harnessTraits(harnessId).defaultModel;
  const savedDefault =
    which === 'codex-default'
      ? saved.defaultCodexModel?.trim()
      : which === 'pi-default'
        ? saved.defaultPiModel?.trim()
        : undefined;
  const newest = from.chats
    .filter((c) => c.harnessId === harnessId && offered(c.model))
    .reduce<(typeof from.chats)[number] | null>(
      (a, b) => (a && a.lastActivityAt >= b.lastActivityAt ? a : b),
      null,
    );
  return (
    offered(savedDefault) ??
    offered(harnessDefault) ??
    models.find((m) => m.isDefault)?.id ??
    newest?.model ??
    firstFreeModel(models, from.providers) ??
    ''
  );
}
