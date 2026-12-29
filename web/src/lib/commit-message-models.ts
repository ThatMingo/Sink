// Write message in the Git Module (GIT.md "Actions"; going public, step 7e): the models it can use besides the
// active session, each OpenAI-compatible provider's in Settings → Providers (LiteLLM is one of them since step 10b),
// and why Write message is grayed out for the chosen one.
import {
  modelProviderKey,
  PROVIDER_STATUS_LABELS,
  PROVIDER_UNREACHABLE,
  providerModelPickerId,
  type Provider,
  type ProviderCheck,
} from '@sink/shared';
import { useEffect, useState } from 'react';
import { api } from '../state/api';

/** A model chosen before step 10b by LiteLLM's own name. */
export const OLD_LITELLM_CHOICE =
  'Choose the model again in the Git Module options: LiteLLM’s models are now in its provider’s group.';

export interface CommitModelOption {
  /** What the Git Module option saves: `sink-<provider id>/<model>`. */
  id: string;
  label: string;
  /** The provider's name. */
  group: string;
}

/** Each OpenAI-compatible or Google-format provider's models from its latest check. */
export function providerCommitModels(
  providers: readonly Provider[],
  checks: readonly ProviderCheck[],
): CommitModelOption[] {
  const out: CommitModelOption[] = [];
  for (const p of providers) {
    if (!p.formats.includes('openai') && !p.formats.includes('google')) continue;
    const check = checks.find((c) => c.providerId === p.id);
    for (const m of check?.models ?? []) {
      if (m.format !== 'openai' && m.format !== 'google') continue;
      out.push({ id: providerModelPickerId(p.id, m.id), label: m.id, group: p.name });
    }
  }
  return out;
}

/**
 * Why a model can't write a message now, or null. A plain model name was LiteLLM's own before step 10b: it is chosen
 * again, from the LiteLLM provider's group.
 */
export function providerProblem(
  source: string,
  providers: readonly Provider[],
  checks: readonly ProviderCheck[] | null,
): string | null {
  const key = modelProviderKey(source);
  if (key === 'litellm') return OLD_LITELLM_CHOICE;
  const provider = providers.find((p) => `sink-${p.id}` === key);
  if (!provider) return 'The chosen model’s provider is no longer in Settings → Providers.';
  const check = checks?.find((c) => c.providerId === provider.id);
  if (check && PROVIDER_UNREACHABLE.has(check.status)) {
    return `${provider.name} can’t be reached: ${PROVIDER_STATUS_LABELS[check.status]}.`;
  }
  return null;
}

/**
 * The providers' latest checks, read again every minute while `on` (the server checks own servers as often). The first
 * read asks for fresh checks: a picker that opens shows what the providers say now (review B, finding 11).
 */
export function useProviderChecks(on: boolean): ProviderCheck[] | null {
  const [checks, setChecks] = useState<ProviderCheck[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const read = (fresh: boolean) =>
      void api
        .providerModels(fresh)
        .then((r) => live && setChecks(r.checks))
        .catch(() => undefined);
    read(true);
    const timer = setInterval(() => read(false), 60_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [on]);
  return checks;
}

/**
 * When a model picker opens, asks the server for fresh checks of the providers (a cloud service is otherwise checked
 * only when used): what changes reaches the picker with the harnesses' model lists (review B, finding 11).
 */
export function useFreshProviderChecks(open: boolean): void {
  useEffect(() => {
    if (open) void api.providerModels(true).catch(() => undefined);
  }, [open]);
}

/** Why Write message is grayed out for a model (not the active session), or undefined. */
export function commitModelProblem(
  source: string,
  providers: readonly Provider[],
  checks: readonly ProviderCheck[] | null,
): string | undefined {
  return providerProblem(source, providers, checks) ?? undefined;
}

/** The providers' checks, read only while the chosen model is a provider's. */
export const useCommitModelChecks = (source: string) =>
  useProviderChecks(modelProviderKey(source) !== 'litellm');

/** Why Write message is grayed out for the chosen model, kept up to date. */
export function useCommitModelProblem(
  source: string,
  settings: { providers: readonly Provider[] },
): string | undefined {
  const checks = useCommitModelChecks(source);
  return commitModelProblem(source, settings.providers, checks);
}
