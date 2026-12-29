import {
  modelProviderKey,
  modelProviderLabel,
  type HarnessModelOption,
  type Provider,
} from '@sink/shared';
import { modelWords } from '../../lib/model-names';
import type { SinkPopupEntry } from '../primitives';

/** A harness's models as rows of a picker in Settings: in the model picker's order, one heading per provider. */
export function modelEntries(
  models: readonly HarnessModelOption[],
  chosen: string,
  choose: (id: string) => void,
): SinkPopupEntry[] {
  let shown = '';
  return models.flatMap((m): SinkPopupEntry[] => {
    const group = m.group || m.provider || '';
    const heading = group && group !== shown ? [{ type: 'section' as const, label: group }] : [];
    shown = group;
    return [
      ...heading,
      {
        id: m.id,
        label: m.label || m.id,
        ...(m.description ? { second: m.description } : {}),
        chosen: chosen === m.id,
        onClick: () => choose(m.id),
      },
    ];
  });
}

/**
 * The chosen model in words, and apart from them why it can't be used now: a picker cuts a long name short, never the
 * reason (`second` of SinkPill).
 */
export function chosenModel(
  models: readonly HarnessModelOption[],
  chosen: string,
  none: string,
  providers: readonly Pick<Provider, 'id' | 'name'>[],
): { label: string; note?: string } {
  if (!chosen) return { label: none };
  const found = models.find((m) => m.id === chosen);
  if (found)
    return { label: `${found.label || found.id}${found.group ? ` · ${found.group}` : ''}` };
  const removed =
    modelProviderKey(chosen) !== 'litellm' && modelProviderLabel(chosen, providers) === null;
  return {
    label: modelWords(chosen, providers),
    note: removed ? 'provider removed' : 'not offered now',
  };
}
